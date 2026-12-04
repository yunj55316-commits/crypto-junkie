#!/usr/bin/env node
// Deploys the Crypto Junkie stack without Foundry: solc builds the bytecode (scripts/compile-node.mjs)
// and viem broadcasts the same transaction sequence as contracts/script/CryptoJunkieStack.sol.
//
//   node scripts/deploy-node.mjs --dry-run     # simulate every step, spend nothing
//   node scripts/deploy-node.mjs               # broadcast
//
// Settings mirror contracts/script/Deploy.s.sol, including its defaults and environment overrides.
// BSC's current minimum gas price is 0.05 gwei, which is what gets used unless --gas-price says otherwise.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, encodeDeployData, encodeFunctionData, formatEther, formatGwei, getContractAddress, http, parseGwei } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bsc } from 'viem/chains';
import { contractsDir, parseArgs, root, writeManifest } from './lib.mjs';

const args = parseArgs();
const dryRun = Boolean(args['dry-run']);
const gasPrice = parseGwei(args['gas-price'] || '0.05');
const confirmations = 1;

// contracts/.env first, so PRIVATE_KEY never has to be on the command line.
const envFile = join(contractsDir, '.env');
const env = { ...process.env };
if (existsSync(envFile)) {
  for (const line of (await readFile(envFile, 'utf8')).split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    if (env[match[1]] === undefined) env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}

const rpc = args.rpc || env.BSC_RPC_URL || env.RPC_URL;
const privateKey = env.PRIVATE_KEY;
if (!rpc) throw new Error('Missing RPC: pass --rpc <url> or set BSC_RPC_URL in contracts/.env.');
if (!privateKey) throw new Error('Missing PRIVATE_KEY in contracts/.env.');

const artifactsPath = join(root, '.tools', 'artifacts.json');
if (!existsSync(artifactsPath)) throw new Error('No artifacts. Run: node scripts/compile-node.mjs');
const artifacts = JSON.parse(await readFile(artifactsPath, 'utf8'));

const account = privateKeyToAccount(privateKey);
const chain = bsc;
const publicClient = createPublicClient({ chain, transport: http(rpc) });
const walletClient = createWalletClient({ account, chain, transport: http(rpc) });

// ── configuration (mirrors DeployConfigReader.read) ─────────────────────────────────────────────
const BSC_POOL_MANAGER = '0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b';
const BSC_POSITION_MANAGER = '0x55f4c8abA71A1e923edC303eb4fEfF14608cC226';
const BSC_PERMIT2 = '0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768';
const ZERO = '0x0000000000000000000000000000000000000000';

const num = (key, fallback) => (env[key] === undefined || env[key] === '' ? fallback : BigInt(env[key]));
const addr = (key, fallback) =>
  env[key] === undefined || env[key] === '' || env[key] === ZERO ? fallback : env[key];

const c = {
  poolManager: addr('POOL_MANAGER', BSC_POOL_MANAGER),
  positionManager: addr('POSITION_MANAGER', BSC_POSITION_MANAGER),
  permit2: addr('PERMIT2', BSC_PERMIT2),
  owner: account.address,
  protocolFeeRecipient: addr('PROTOCOL_FEE_RECIPIENT', account.address),
  feeSweepOperator: addr('FEE_SWEEP_OPERATOR', account.address),
  foundationController: addr('FOUNDATION_CONTROLLER', ZERO),
  launchFee: num('LAUNCH_FEE', 2_000_000_000_000_000n),
  snipeTaxStartBps: num('SNIPE_TAX_START_BPS', 9900n),
  snipeTaxSeconds: num('SNIPE_TAX_SECONDS', 15n),
  maxCreatorTaxBps: num('MAX_CREATOR_TAX_BPS', 0n),
  protocolFeeShareBps: Number(num('PROTOCOL_FEE_SHARE_BPS', 3000n)),
  hookFeeBps: Number(num('HOOK_FEE_BPS', 200n)),
  buybackBurnBps: Number(num('BUYBACK_BURN_BPS', 2000n)),
  maxInternalPriceImpactBps: Number(num('MAX_INTERNAL_PRICE_IMPACT_BPS', 300n)),
  foundationDestinationBps: Number(num('FOUNDATION_DESTINATION_BPS', 100n)),
  foundationPlatformBps: Number(num('FOUNDATION_PLATFORM_BPS', 50n)),
  foundationCreatorBps: Number(num('FOUNDATION_CREATOR_BPS', 25n)),
  foundationBuybackBps: Number(num('FOUNDATION_BUYBACK_BPS', 25n)),
  supply: num('LAUNCH_SUPPLY', 1_000_000_000n * 10n ** 18n),
  curveFeeBps: num('CURVE_FEE_BPS', 50n),
  phantomQuote: num('PHANTOM_QUOTE', 6n * 10n ** 18n),
  graduationThreshold: num('GRADUATION_THRESHOLD', 15n * 10n ** 18n),
  tickSpacing: Number(num('TICK_SPACING', 200n)),
  finalOwner: addr('OWNER', account.address),
  enableLaunches: env.ENABLE_LAUNCHES === undefined ? true : env.ENABLE_LAUNCHES !== 'false',
};

for (const [key, value] of Object.entries({ poolManager: 20, positionManager: 20, permit2: 20 })) {
  const code = await publicClient.getCode({ address: c[key] });
  if (!code || code === '0x') throw new Error(`${key} has no code at ${c[key]} on chain 56.`);
}

// ── transaction plumbing ────────────────────────────────────────────────────────────────────────
let gasSpent = 0n;
let step = 0;
// A dry run does not broadcast, so the address each deployment lands on is derived from the next
// nonce instead. That keeps the addresses non-zero, which the constructors require.
let nextNonce = await publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' });

function label(text) {
  step += 1;
  console.log(`${String(step).padStart(2, ' ')}. ${text}`);
}

async function send(description, { data, to, value = 0n }) {
  const nonce = nextNonce;
  nextNonce += 1;
  const created = to === undefined ? getContractAddress({ from: account.address, nonce: BigInt(nonce) }) : null;
  let gasEstimate;
  let note = '';
  try {
    gasEstimate = await publicClient.estimateGas({ account: account.address, data, to, value });
  } catch (error) {
    // A constructor may call contracts that only exist once earlier steps have been broadcast, so
    // a simulation against live chain state cannot price it. Only a dry run tolerates that.
    if (!dryRun) throw error;
    gasEstimate = to === undefined ? 6_000_000n : 400_000n;
    note = ' (unverified: depends on earlier deployments)';
  }
  // Unused gas on a legacy transaction is refunded, so the buffer costs nothing.
  const gas = (gasEstimate * 12n) / 10n;
  gasSpent += gasEstimate;
  if (dryRun) {
    console.log(`    ok  gas≈${gasEstimate}  ≤${formatEther(gas * gasPrice)} BNB  @ ${created ?? to}${note}`);
    return { contractAddress: created, status: 'success', gasUsed: gasEstimate, dryRun: true };
  }
  const hash = await walletClient.sendTransaction({ account, chain, data, to, value, gas, gasPrice, type: 'legacy' });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`${description} reverted: ${hash}`);
  gasSpent += receipt.gasUsed - gasEstimate;
  console.log(`    ok  ${description}  gas=${receipt.gasUsed}  ${hash}`);
  return receipt;
}

async function deploy(name, args = [], value = 0n) {
  const artifact = artifacts[name];
  if (!artifact) throw new Error(`No artifact for ${name}; re-run scripts/compile-node.mjs.`);
  const data = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode, args });
  const receipt = await send(`deploy ${name}`, { data, value });
  return receipt?.contractAddress ?? null;
}

// Per-contract ABIs, looked up as the stack is built.
const abiOf = (name) => {
  const artifact = artifacts[name];
  if (!artifact) throw new Error(`No artifact for ${name}`);
  return artifact.abi;
};

async function write(contractName, address, functionName, callArgs = [], description = functionName) {
  label(`${contractName}.${description}${address ? ` → ${address}` : ''}`);
  const data = encodeFunctionData({ abi: abiOf(contractName), functionName, args: callArgs });
  return send(description, { data, to: address });
}

// ── the stack, in the same order as StackDeployer.deploy ───────────────────────────────────────
const balance = await publicClient.getBalance({ address: account.address });
console.log(`chain      ${chain.id}`);
console.log(`deployer   ${account.address}`);
console.log(`balance    ${formatEther(balance)} BNB`);
console.log(`gas price  ${formatGwei(gasPrice)} gwei`);
console.log(`mode       ${dryRun ? 'dry run (no transactions)' : 'BROADCAST'}\n`);

label(`deploy CryptoJunkieFeeEscrow`);
const feeEscrow = await deploy('CryptoJunkieFeeEscrow');

label('deploy CryptoJunkieMemeHook');
const hook = await deploy('CryptoJunkieMemeHook', [
  c.poolManager,
  feeEscrow ?? ZERO,
  c.protocolFeeRecipient,
  c.protocolFeeShareBps,
  c.hookFeeBps,
  c.owner,
]);

label('deploy CryptoJunkieLaunchLocker');
const locker = await deploy('CryptoJunkieLaunchLocker', [c.owner, c.positionManager]);

label('deploy CryptoJunkieBuybackVault');
const buybackVault = await deploy('CryptoJunkieBuybackVault', [c.owner, hook ?? ZERO, feeEscrow ?? ZERO]);

label('deploy CryptoJunkieLaunchFactory');
const factory = await deploy('CryptoJunkieLaunchFactory', [
  c.owner,
  c.poolManager,
  c.positionManager,
  c.permit2,
  locker ?? ZERO,
  hook ?? ZERO,
  feeEscrow ?? ZERO,
  buybackVault ?? ZERO,
  c.launchFee,
]);

label('deploy CryptoJunkieLaunchDeployer');
const launchDeployer = await deploy('CryptoJunkieLaunchDeployer', [factory ?? ZERO]);

label('deploy CryptoJunkieGraduationExecutor');
const graduationExecutor = await deploy('CryptoJunkieGraduationExecutor', [
  c.positionManager,
  c.permit2,
  locker ?? ZERO,
  factory ?? ZERO,
]);

label('deploy CryptoJunkieLaunchAndBuy');
const router = await deploy('CryptoJunkieLaunchAndBuy', [factory ?? ZERO, c.owner]);

// One-time wiring.
await write('CryptoJunkieMemeHook', hook, 'setFactory', [factory ?? ZERO]);
await write('CryptoJunkieMemeHook', hook, 'setBuybackVault', [buybackVault ?? ZERO]);
await write('CryptoJunkieMemeHook', hook, 'setFeeSweepOperator', [c.feeSweepOperator]);
await write('CryptoJunkieMemeHook', hook, 'setBuybackBurnBps', [c.buybackBurnBps]);
await write('CryptoJunkieMemeHook', hook, 'setMaxInternalPriceImpactBps', [c.maxInternalPriceImpactBps]);
await write('CryptoJunkieLaunchLocker', locker, 'setFactory', [factory ?? ZERO]);
await write('CryptoJunkieBuybackVault', buybackVault, 'setFactory', [factory ?? ZERO]);
await write('CryptoJunkieLaunchFactory', factory, 'setLaunchDeployer', [launchDeployer ?? ZERO]);
await write('CryptoJunkieLaunchFactory', factory, 'setGraduationExecutor', [graduationExecutor ?? ZERO]);
await write('CryptoJunkieLaunchFactory', factory, 'setLaunchForwarder', [router ?? ZERO]);
await write('CryptoJunkieLaunchFactory', factory, 'setSnipeTaxStartBps', [c.snipeTaxStartBps]);
await write('CryptoJunkieLaunchFactory', factory, 'setSnipeTaxSeconds', [c.snipeTaxSeconds]);
await write('CryptoJunkieLaunchFactory', factory, 'setMaxCreatorTaxBps', [c.maxCreatorTaxBps]);

// Default launch configuration, then open the gate.
const launchConfig = [
  c.supply,
  c.curveFeeBps,
  c.phantomQuote,
  c.graduationThreshold,
  0, // poolFee: the graduated pool must not carry a core LP fee
  c.tickSpacing,
  true,
];
await write('CryptoJunkieLaunchFactory', factory, 'addLaunchConfig', [launchConfig], 'addLaunchConfig');
if (c.enableLaunches) {
  await write('CryptoJunkieLaunchFactory', factory, 'setLaunchEnabled', [true], 'setLaunchEnabled');
}

const spent = formatEther(gasSpent * gasPrice);
console.log(`\n${dryRun ? 'estimated' : 'actual'} cost: ${spent} BNB at ${formatGwei(gasPrice)} gwei`);
if (dryRun) {
  console.log('Dry run: no transaction was broadcast and no manifest was written.');
  process.exit(0);
}

// ── manifest ───────────────────────────────────────────────────────────────────────────────────
const launchConfigId = Number(await publicClient.readContract({
  address: factory,
  abi: abiOf('CryptoJunkieLaunchFactory'),
  functionName: 'launchConfigCount',
})) - 1;

const manifest = {
  chainId: chain.id,
  deployer: account.address,
  owner: c.finalOwner,
  protocolFeeRecipient: c.protocolFeeRecipient,
  feeSweepOperator: c.feeSweepOperator,
  foundationController: c.foundationController,
  poolManager: c.poolManager,
  positionManager: c.positionManager,
  permit2: c.permit2,
  feeEscrow,
  foundationVault: ZERO,
  hook,
  locker,
  buybackVault,
  factory,
  launchDeployer,
  graduationExecutor,
  router,
  launchConfigId,
  launchFee: c.launchFee.toString(),
  snipeTaxStartBps: c.snipeTaxStartBps.toString(),
  snipeTaxSeconds: c.snipeTaxSeconds.toString(),
  maxCreatorTaxBps: c.maxCreatorTaxBps.toString(),
  hookFeeBps: c.hookFeeBps,
  protocolFeeShareBps: c.protocolFeeShareBps,
  buybackBurnBps: c.buybackBurnBps,
  maxInternalPriceImpactBps: c.maxInternalPriceImpactBps,
  foundationDestinationBps: c.foundationDestinationBps,
  foundationPlatformBps: c.foundationPlatformBps,
  foundationCreatorBps: c.foundationCreatorBps,
  foundationBuybackBps: c.foundationBuybackBps,
  supply: c.supply.toString(),
  curveFeeBps: c.curveFeeBps.toString(),
  phantomQuote: c.phantomQuote.toString(),
  graduationThreshold: c.graduationThreshold.toString(),
  tickSpacing: c.tickSpacing,
  launchesEnabled: c.enableLaunches,
  startBlock: Number(await publicClient.getBlockNumber()),
};

await mkdir(join(contractsDir, 'deployments'), { recursive: true });
const manifestFile = join(contractsDir, 'deployments', `${chain.id}.json`);
await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
const portalFile = await writeManifest(manifest);

console.log(`\nmanifest   ${manifestFile}`);
console.log(`portal     ${portalFile}`);
for (const key of ['feeEscrow', 'hook', 'locker', 'buybackVault', 'factory', 'launchDeployer', 'graduationExecutor', 'router']) {
  console.log(`  ${key.padEnd(20)} ${manifest[key]}`);
}
console.log(`  ${'launchConfigId'.padEnd(20)} ${manifest.launchConfigId}`);
if (c.finalOwner.toLowerCase() !== account.address.toLowerCase()) {
  console.log(`\nOwnership handover started. ${c.finalOwner} must call acceptOwnership() on the hook, locker, buyback vault, factory and router.`);
}
