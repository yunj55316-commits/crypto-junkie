#!/usr/bin/env node
// Verifies a launched token and its bonding curve on BscScan.
//
//   BSCSCAN_API_KEY=… node scripts/verify-launch.mjs --token 0x…            # submit and poll
//   node scripts/verify-launch.mjs --token 0x… --dry-run                    # build payloads only
//
// Both contracts are deployed per launch by CryptoJunkieLaunchDeployer through CREATE2, so the
// stack verification does not cover them and their constructor arguments have to come from the
// launch itself. Every argument is read back from the deployed contracts and then checked against
// the fee policy that produced it, so a drifted parameter fails loudly instead of submitting a
// request that cannot match.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createPublicClient, encodeAbiParameters, http, isAddress } from 'viem';
import { bsc } from 'viem/chains';
import { LAUNCH_CONTRACTS, SOLC_VERSION, contractsDir, rootDir, standardJsonInput } from './solidity.mjs';
import { parseArgs } from './lib.mjs';

const args = parseArgs();
const dryRun = Boolean(args['dry-run']);
if (!args.token || !isAddress(args.token)) throw new Error('Pass --token 0x… of a launched token.');

const artifacts = JSON.parse(await readFile(join(rootDir, '.tools', 'artifacts.json'), 'utf8'));
for (const entry of LAUNCH_CONTRACTS) {
  if (!artifacts[entry.name]) throw new Error(`No artifact for ${entry.name}. Run: node scripts/compile-node.mjs`);
}

const deployment = JSON.parse(await readFile(join(contractsDir, 'deployments', '56.json'), 'utf8'));
const key = process.env.BSCSCAN_API_KEY || process.env.ETHERSCAN_API_KEY || '';
if (!key && !dryRun) throw new Error('Missing BSCSCAN_API_KEY (or ETHERSCAN_API_KEY).');
const chainId = Number(args['chain-id'] || 56);
const endpoint = `https://api.etherscan.io/v2/api?chainid=${chainId}`;

const client = createPublicClient({ chain: bsc, transport: http(process.env.BSC_RPC_URL || 'https://bsc-dataseed.binance.org') });

const tokenAbi = [
  { type: 'function', name: 'name', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'logo', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'description', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'deployer', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'curve', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'launchFactory', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'totalSupply', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  {
    type: 'function',
    name: 'socials',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'twitter', type: 'string' },
      { name: 'telegram', type: 'string' },
      { name: 'discord', type: 'string' },
      { name: 'website', type: 'string' },
      { name: 'farcaster', type: 'string' },
    ],
  },
];

const read = (address, abi, functionName) => client.readContract({ address, abi, functionName });
const token = args.token;

const [name, symbol, logo, description, socials, deployer, curve, launchFactory, supply] = await Promise.all([
  read(token, tokenAbi, 'name'),
  read(token, tokenAbi, 'symbol'),
  read(token, tokenAbi, 'logo'),
  read(token, tokenAbi, 'description'),
  read(token, tokenAbi, 'socials'),
  read(token, tokenAbi, 'deployer'),
  read(token, tokenAbi, 'curve'),
  read(token, tokenAbi, 'launchFactory'),
  read(token, tokenAbi, 'totalSupply'),
]);

console.log(`token       ${token}  ${name} / ${symbol}`);
console.log(`curve       ${curve}`);
console.log(`deployer    ${deployer}`);
console.log(`factory     ${launchFactory}`);
if (launchFactory.toLowerCase() !== deployment.factory.toLowerCase()) {
  throw new Error(`Token's factory ${launchFactory} is not the deployed factory ${deployment.factory}.`);
}

// Curve immutables.
const curveAbi = artifacts.CryptoJunkieBondingCurve.abi;
const policy = await read(deployment.hook, artifacts.CryptoJunkieMemeHook.abi, 'currentFeePolicy');
const [
  pairToken,
  curveDeployer,
  curveFactory,
  feePolicy,
  protocolFeeRecipient,
  buybackBurnBps,
  protocolFeeShareBps,
  maxInternalPriceImpactBps,
  feeEscrow,
  buybackVault,
  phantomQuote,
  feeBps,
  creatorTaxBps,
  buybackEnabled,
  graduationThreshold,
] = await Promise.all([
  read(curve, curveAbi, 'pairToken'),
  read(curve, curveAbi, 'deployer'),
  read(curve, curveAbi, 'factory'),
  read(curve, curveAbi, 'feePolicy'),
  read(curve, curveAbi, 'protocolFeeRecipient'),
  read(curve, curveAbi, 'buybackBurnBps'),
  read(curve, curveAbi, 'protocolFeeShareBps'),
  read(curve, curveAbi, 'maxInternalPriceImpactBps'),
  read(curve, curveAbi, 'feeEscrow'),
  read(curve, curveAbi, 'buybackVault'),
  read(curve, curveAbi, 'phantomQuote'),
  read(curve, curveAbi, 'feeBps'),
  read(curve, curveAbi, 'creatorTaxBps'),
  read(curve, curveAbi, 'buybackEnabled'),
  read(curve, curveAbi, 'graduationThreshold'),
]);

// The snapshot the curve froze must match the four values it exposes, or the reconstruction below
// is wrong and the request could never match the on-chain bytecode.
const snapshot = {
  protocolFeeRecipient: policy.protocolFeeRecipient,
  protocolFeeShareBps: policy.protocolFeeShareBps,
  buybackBurnBps: policy.buybackBurnBps,
  hookFeeBps: policy.hookFeeBps,
  maxInternalPriceImpactBps: policy.maxInternalPriceImpactBps,
};
const frozen = { protocolFeeRecipient, protocolFeeShareBps, buybackBurnBps, maxInternalPriceImpactBps };
for (const [field, value] of Object.entries(frozen)) {
  if (snapshot[field].toString().toLowerCase() !== value.toString().toLowerCase()) {
    throw new Error(
      `Fee policy drifted: curve.${field}=${value} but the hook now reports ${snapshot[field]}. ` +
        'The launch-time snapshot cannot be reconstructed from current state.',
    );
  }
}

const tokenArgs = [name, symbol, logo, description, socials, deployer, curve, launchFactory, supply];
const curveArgs = [
  pairToken,
  curveDeployer,
  curveFactory,
  feePolicy,
  [snapshot.protocolFeeRecipient, snapshot.protocolFeeShareBps, snapshot.buybackBurnBps, snapshot.hookFeeBps, snapshot.maxInternalPriceImpactBps],
  feeEscrow,
  buybackVault,
  phantomQuote,
  feeBps,
  creatorTaxBps,
  buybackEnabled,
  graduationThreshold,
];

async function submit(address, entry, values) {
  const { input } = await standardJsonInput([entry.source], {
    [entry.source]: { [entry.name]: ['abi', 'evm.bytecode.object'] },
  });
  const abi = artifacts[entry.name].abi;
  const ctor = abi.find((item) => item.type === 'constructor');
  const encoded = ctor ? encodeAbiParameters(ctor.inputs, values).slice(2) : '';

  const body = new URLSearchParams({
    module: 'contract',
    action: 'verifysourcecode',
    apikey: key,
    contractaddress: address,
    sourceCode: JSON.stringify(input),
    codeformat: 'solidity-standard-json-input',
    contractname: `${entry.source}:${entry.name}`,
    compilerversion: SOLC_VERSION,
    optimizationUsed: '1',
    runs: '200',
    evmversion: 'cancun',
    licenseType: '4',
    constructorArguements: encoded,
  });

  if (dryRun) {
    console.log(`- ${entry.name.padEnd(28)} ${address}  sources=${Object.keys(input.sources).length}  args=${encoded.length / 2}B`);
    return { entry, dryRun: true };
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  }).then((r) => r.json());
  if (response.status !== '1') return { entry, address, error: `${response.message}: ${response.result}` };

  const guid = response.result;
  process.stdout.write(`- ${entry.name.padEnd(28)} ${address}  submitted, waiting`);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const status = await fetch(`${endpoint}&module=contract&action=checkverifystatus&guid=${guid}&apikey=${key}`).then((r) => r.json());
    const text = String(status.result ?? '');
    if (/Pending/i.test(text)) {
      process.stdout.write('.');
      continue;
    }
    process.stdout.write('\n');
    return /Pass|Already Verified/i.test(text) ? { entry, address, verified: true } : { entry, address, error: text };
  }
  process.stdout.write('\n');
  return { entry, address, error: 'timed out waiting for the verifier' };
}

console.log(`\n${dryRun ? 'Dry run' : 'Verifying'} chain ${chainId}\n`);
const results = [
  await submit(token, LAUNCH_CONTRACTS[0], tokenArgs),
  await submit(curve, LAUNCH_CONTRACTS[1], curveArgs),
];

if (dryRun) {
  console.log('\nDry run: payloads built, nothing submitted.');
  process.exit(0);
}

console.log('');
for (const result of results) {
  console.log(`  ${result.entry.name.padEnd(28)} ${result.verified ? 'verified' : `FAILED  ${result.error}`}`);
}
const failed = results.filter((r) => r.error).length;
process.exit(failed === 0 ? 0 : 1);
