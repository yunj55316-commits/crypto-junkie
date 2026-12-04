#!/usr/bin/env node
// One command to see the portal working end to end, without spending anything:
//
//   node scripts/demo.mjs            start a BSC fork, deploy, seed sample launches, serve the portal
//   node scripts/demo.mjs --reset    same, but re-run the deployment and the seed
//
// It starts an Anvil fork of BNB Smart Chain on 127.0.0.1:8545, deploys the stack with the
// Foundry script, launches a few tokens through the same code the portal uses, then starts the
// web dev server. The portal shows demo wallets in its Connect menu. Ctrl-C stops everything.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, http, parseEther, parseEventLogs, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ANVIL_KEYS, contractsDir, forge, latestManifest, parseArgs, root, run, sleep, waitForRpc, writeManifest } from './lib.mjs';

const args = parseArgs();
const FORK_RPC = process.env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com';
const ANVIL_PORT = Number(process.env.ANVIL_PORT || 8545);
const ANVIL_URL = `http://127.0.0.1:${ANVIL_PORT}`;
const WEB_PORT = Number(process.env.WEB_PORT || 5173);
const STATE_FILE = join(contractsDir, 'deployments', '31337.json');

const log = (message) => console.log(`\n[36m▸ ${message}[0m`);
const step = (message) => console.log(`  ${message}`);

const chain = {
  id: 31337,
  name: 'Local BSC fork',
  nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
  rpcUrls: { default: { http: [ANVIL_URL] } },
};
const publicClient = createPublicClient({ chain, transport: http(ANVIL_URL) });
const wallets = ANVIL_KEYS.map((key) => {
  const account = privateKeyToAccount(key);
  return { address: account.address, privateKey: key, client: createWalletClient({ account, chain, transport: http(ANVIL_URL) }) };
});
const contextFor = (index, addresses) => ({
  publicClient,
  walletClient: wallets[index].client,
  address: wallets[index].address,
  chain,
  addresses,
});

async function startAnvil() {
  log(`Starting an Anvil fork of BNB Smart Chain on port ${ANVIL_PORT}`);
  const child = spawn('anvil', ['--fork-url', FORK_RPC, '--port', String(ANVIL_PORT), '--chain-id', '31337', '--silent'], {
    cwd: root,
    env: { ...process.env, PATH: `${process.env.HOME}/.foundry/bin:${process.env.PATH}` },
    stdio: 'ignore',
  });
  child.on('exit', (code) => {
    if (!stopping) console.error(`anvil exited (${code})`);
  });
  if (!(await waitForRpc(ANVIL_URL, 90_000))) {
    child.kill();
    throw new Error('anvil did not start. Check BSC_RPC_URL and that port 8545 is free.');
  }
  step('fork is up');
  return child;
}

async function deploy() {
  log('Deploying the Crypto Junkie stack (forge script)');
  const env = {
    ...process.env,
    PRIVATE_KEY: ANVIL_KEYS[0],
    // The fork keeps chain id 31337, so the script's BSC defaults do not apply: pass the
    // PancakeSwap Infinity singletons the fork exposes.
    POOL_MANAGER: '0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b',
    POSITION_MANAGER: '0x55f4c8abA71A1e923edC303eb4fEfF14608cC226',
    PERMIT2: '0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768',
    // A longer anti-snipe window and a creator-tax ceiling, so both are visible in the portal.
    SNIPE_TAX_SECONDS: '60',
    MAX_CREATOR_TAX_BPS: '500',
  };
  const { code } = await forge(
    ['script', 'script/Deploy.s.sol:Deploy', '--rpc-url', ANVIL_URL, '--broadcast', '-vv'],
    { env },
  );
  if (code !== 0) throw new Error('forge script failed');
  const manifest = await latestManifest();
  if (!manifest || Number(manifest.data.chainId) !== 31337) throw new Error('deploy script did not write a 31337 manifest');
  return manifest.data;
}

async function warp(seconds) {
  await publicClient.request({ method: 'evm_increaseTime', params: [seconds] });
  await publicClient.request({ method: 'evm_mine', params: [] });
}

async function seed(addresses) {
  const { launchToken, loadExpectedEconomics, buyOnCurve, sellOnCurve, createGraduatedPool, swapOnPool } = await import(
    '../web/src/lib/actions.js'
  );
  const { abis } = await import('../web/src/abis/index.js');
  const factoryAbi = abis.CryptoJunkieLaunchFactory;
  const curveAbi = abis.CryptoJunkieBondingCurve;

  const launched = async (receipt) => {
    const [event] = parseEventLogs({ abi: factoryAbi, eventName: 'TokenLaunched', logs: receipt.logs });
    return { token: event.args.token, curve: event.args.curve };
  };

  const launch = async (index, { name, symbol, description, logo, creatorTaxBps = 0, firstBuy, toFoundation = false }) => {
    const ctx = contextFor(index, addresses);
    const expectedEconomics = await loadExpectedEconomics(publicClient, addresses, 0n, zeroAddress);
    const receipt = await launchToken(ctx, {
      params: {
        name,
        symbol,
        logo,
        description,
        socials: { twitter: '', telegram: '', discord: '', website: '', farcaster: '' },
        creatorFeeRecipient: zeroAddress,
        creatorTaxBps,
        buybackEnabled: true,
        expectedEconomics,
        salt: `0x${Buffer.from(`${name}:${Date.now()}`).toString('hex').padEnd(64, '0').slice(0, 64)}`,
      },
      configId: 0n,
      firstBuy,
      minTokensOut: 0n,
      toFoundation,
      exemptions: [],
      launchFee: await publicClient.readContract({ address: addresses.factory, abi: factoryAbi, functionName: 'launchFee' }),
    });
    const pair = await launched(receipt);
    step(`${name} ($${symbol}) launched: ${pair.token}`);
    return pair;
  };

  const buy = async (index, pair, bnb) => {
    const ctx = contextFor(index, addresses);
    const receipt = await buyOnCurve(ctx, { curve: pair.curve, quoteIn: parseEther(String(bnb)), minTokensOut: 0n, recipient: ctx.address });
    const [event] = parseEventLogs({ abi: curveAbi, eventName: 'CurveBuy', logs: receipt.logs });
    step(`wallet #${index} bought with ${bnb} BNB → ${event ? (Number(event.args.tokensOut) / 1e18).toLocaleString(undefined, { maximumFractionDigits: 0 }) : '?'} ${pair.symbol}`);
  };

  const sellHalf = async (index, pair) => {
    const ctx = contextFor(index, addresses);
    const balance = await publicClient.readContract({
      address: pair.token,
      abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }],
      functionName: 'balanceOf',
      args: [ctx.address],
    });
    await sellOnCurve(ctx, { curve: pair.curve, token: pair.token, tokensIn: balance / 2n, minQuoteOut: 0n, recipient: ctx.address });
    step(`wallet #${index} sold half of its ${pair.symbol}`);
  };

  const poolKeyFor = (token) =>
    publicClient.readContract({ address: addresses.factory, abi: factoryAbi, functionName: 'poolKeyFor', args: [token] });

  log('Seeding sample launches');
  const bnb = (value) => parseEther(String(value));

  // 1. A token that goes all the way: curve, graduation, pool.
  const a = { symbol: 'JUNKIE', ...(await launch(0, {
    name: 'Junkie Coin',
    symbol: 'JUNKIE',
    description: 'The first token of the demo. It trades on the curve, graduates and keeps trading on PancakeSwap Infinity.',
    logo: '',
    firstBuy: bnb(1),
  })) };
  await warp(70);
  await buy(1, a, 30); // fills the curve and triggers the automatic sweep
  await createGraduatedPool(contextFor(0, addresses), { token: a.token });
  step('Junkie Coin graduated into a PancakeSwap Infinity pool');

  const poolKey = await poolKeyFor(a.token);
  const tokenIsCurrency0 = poolKey.currency0.toLowerCase() === a.token.toLowerCase();
  await swapOnPool(contextFor(2, addresses), {
    poolKey,
    zeroForOne: !tokenIsCurrency0,
    amountIn: bnb(0.5),
    amountOutMin: 0n,
    currencyIn: zeroAddress,
    currencyOut: a.token,
    nativeIn: true,
  });
  step('wallet #2 bought JUNKIE on the pool through the Universal Router');
  const held = await publicClient.readContract({
    address: a.token,
    abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }],
    functionName: 'balanceOf',
    args: [wallets[2].address],
  });
  await swapOnPool(contextFor(2, addresses), {
    poolKey,
    zeroForOne: tokenIsCurrency0,
    amountIn: held / 2n,
    amountOutMin: 0n,
    currencyIn: a.token,
    currencyOut: zeroAddress,
    nativeIn: false,
  });
  step('wallet #2 sold half of it back (Permit2 path)');

  // 2. A token part-way up its curve, with a creator tax.
  const b = { symbol: 'DEGEN', ...(await launch(0, {
    name: 'Curve Degen',
    symbol: 'DEGEN',
    description: 'Part-way up the bonding curve. Its creator charges a 2.5% tax on every trade.',
    logo: '',
    creatorTaxBps: 250,
    firstBuy: bnb(1.5),
  })) };
  await warp(70);
  await buy(1, b, 3);
  await buy(2, b, 2);
  await sellHalf(1, b);
  await buy(3, b, 1);

  // 3. A token launched a moment ago, still inside the anti-snipe window.
  const c = { symbol: 'FRESH', ...(await launch(0, {
    name: 'Fresh Launch',
    symbol: 'FRESH',
    description: 'Launched seconds ago. Buys still pay the decaying anti-snipe tax.',
    logo: '',
    firstBuy: bnb(0.2),
  })) };
  await buy(4, c, 0.1);

  return [a, b, c];
}

async function startWeb() {
  log(`Starting the portal on http://localhost:${WEB_PORT}`);
  const child = spawn('npm', ['--workspace', 'web', 'run', 'dev', '--', '--port', String(WEB_PORT)], { cwd: root, stdio: 'inherit' });
  return child;
}

let stopping = false;
const children = [];
function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

try {
  let anvil = null;
  const alreadyRunning = await waitForRpc(ANVIL_URL, 1500);
  if (!alreadyRunning) {
    anvil = await startAnvil();
    children.push(anvil);
  } else {
    step(`reusing the anvil node already listening on ${ANVIL_PORT}`);
  }

  let manifest = null;
  // A manifest is only reusable together with the fork it was deployed to.
  if (!args.reset && alreadyRunning && existsSync(STATE_FILE)) {
    const { readFile } = await import('node:fs/promises');
    manifest = JSON.parse(await readFile(STATE_FILE, 'utf8'));
    log(`Reusing the existing deployment at ${manifest.factory} (pass --reset to redeploy)`);
  } else {
    manifest = await deploy();
  }

  const addresses = {
    ...manifest,
    factory: manifest.factory,
    router: manifest.router,
    hook: manifest.hook,
    feeEscrow: manifest.feeEscrow,
    locker: manifest.locker,
    buybackVault: manifest.buybackVault,
    launchDeployer: manifest.launchDeployer,
    graduationExecutor: manifest.graduationExecutor,
    poolManager: manifest.poolManager,
    positionManager: manifest.positionManager,
    permit2: manifest.permit2,
    universalRouter: '0xd9C500DfF816a1Da21A48A732d3498Bf09dc9AEB',
    quoter: '0xd0737C9762912dD34c3271197E362Aa736Df0926',
  };

  if (!args['no-seed'] && !alreadyRunning) {
    const seeded = await seed(addresses);
    manifest = { ...manifest, startBlock: Number(await publicClient.getBlockNumber()) - 400 };
    await writeManifest({
      ...manifest,
      chainId: 31337,
      factory: manifest.factory,
      router: manifest.router,
      hook: manifest.hook,
      feeEscrow: manifest.feeEscrow,
      locker: manifest.locker,
      buybackVault: manifest.buybackVault,
      launchDeployer: manifest.launchDeployer,
      graduationExecutor: manifest.graduationExecutor,
      demoAccounts: wallets.map(({ address, privateKey }) => ({ address, privateKey })),
      seededTokens: seeded.map((item) => ({ symbol: item.symbol, token: item.token, curve: item.curve })),
    });
    await sleep(100);
  } else if (!existsSync(join(root, 'web', 'src', 'generated', 'deployment.js'))) {
    await writeManifest({ ...manifest, chainId: 31337, demoAccounts: wallets.map(({ address, privateKey }) => ({ address, privateKey })) });
  }

  log('Ready');
  console.log(`  Portal      http://localhost:${WEB_PORT}`);
  console.log(`  Factory     ${manifest.factory}`);
  console.log('  Wallets     use the Connect menu; every wallet is funded with test BNB from the fork.');
  console.log('  Stop        Ctrl-C\n');
  children.push(await startWeb());
} catch (err) {
  console.error(`\n${err.stack || err}`);
  shutdown();
}
