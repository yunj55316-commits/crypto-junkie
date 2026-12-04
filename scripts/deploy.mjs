#!/usr/bin/env node
// Deploys the Crypto Junkie stack with the Foundry script and points the portal at it.
//
//   PRIVATE_KEY=0x… node scripts/deploy.mjs --rpc https://bsc-rpc.publicnode.com
//   PRIVATE_KEY=0x… node scripts/deploy.mjs --rpc https://… --dry-run     (simulate only)
//
// Every other setting is read by contracts/script/Deploy.s.sol from the environment; see
// contracts/.env.example. On success the addresses are written to
// web/src/generated/deployment.js, which the portal imports.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { contractsDir, forge, latestManifest, parseArgs, root, writeManifest } from './lib.mjs';

const args = parseArgs();
const dryRun = Boolean(args['dry-run']);

// The deploy script reads its configuration from the environment, so contracts/.env is loaded
// first: before the key and the roles are read, and before forge starts. Keeping PRIVATE_KEY in
// that file rather than on the command line also keeps it out of the shell history.
const envFile = join(contractsDir, '.env');
if (existsSync(envFile)) {
  const text = await readFile(envFile, 'utf8');
  for (const line of text.split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    const value = match[2].replace(/^["']|["']$/g, '');
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
}

const rpc = args.rpc || process.env.RPC_URL || process.env.BSC_RPC_URL;
const privateKey = process.env.PRIVATE_KEY;

if (!rpc) {
  console.error('Missing RPC URL. Pass --rpc <url> or set BSC_RPC_URL.');
  process.exit(1);
}
if (!privateKey) {
  console.error('Missing PRIVATE_KEY. Set it in contracts/.env (or the environment). It deploys the stack and becomes the initial owner.');
  process.exit(1);
}

// Verification is opt-in with --verify. BscScan is reached through the Etherscan V2 API, which
// takes one key and a chainid; chain 56 needs a paid Etherscan plan.
const verify = Boolean(args.verify);
const chainId = Number(args['chain-id'] || 56);
const explorerKey = process.env.BSCSCAN_API_KEY || process.env.ETHERSCAN_API_KEY || '';
if (verify && dryRun) {
  console.error('--verify needs a broadcast. Drop --dry-run.');
  process.exit(1);
}
if (verify && !explorerKey) {
  console.error('Missing BSCSCAN_API_KEY (or ETHERSCAN_API_KEY) for --verify.');
  process.exit(1);
}

const forgeArgs = ['script', 'script/Deploy.s.sol:Deploy', '--rpc-url', rpc, '-vv'];
// The key stays in the environment: the Solidity script broadcasts with vm.startBroadcast(pk),
// so it never has to appear on the forge command line.
if (!dryRun) forgeArgs.push('--broadcast');
if (verify) {
  // forge verifies every contract the broadcast deployed, taking the constructor arguments from
  // the recorded deployment rather than the command line.
  forgeArgs.push('--verify', '--verifier', 'etherscan', '--verifier-url', `https://api.etherscan.io/v2/api?chainid=${chainId}`);
}

console.log(dryRun ? 'Simulating the deployment…' : 'Deploying…');
const env = { ...process.env, PRIVATE_KEY: privateKey };
// Foundry reads the explorer key from the environment, so it is never on the command line.
if (verify) env.ETHERSCAN_API_KEY = explorerKey;
const { code } = await forge(forgeArgs, { env });
if (code !== 0) {
  console.error('forge script failed.');
  process.exit(code);
}

const manifest = await latestManifest();
if (!manifest) {
  console.error('The deploy script did not write contracts/deployments/<chainId>.json.');
  process.exit(1);
}

console.log(`\nManifest: ${manifest.file}`);
for (const key of ['factory', 'router', 'hook', 'feeEscrow', 'locker', 'buybackVault', 'foundationVault', 'launchDeployer', 'graduationExecutor']) {
  console.log(`  ${key.padEnd(20)} ${manifest.data[key]}`);
}

if (dryRun) {
  console.log('\nDry run: nothing was broadcast and the portal was not pointed at these addresses.');
  process.exit(0);
}

const out = await writeManifest({ ...manifest.data, chainId: Number(manifest.data.chainId) });
console.log(`\nPortal manifest written to ${out}`);
if (verify) {
  const explorer = chainId === 97 ? 'https://testnet.bscscan.com' : 'https://bscscan.com';
  console.log(`\nVerification submitted. Check ${explorer}/address/${manifest.data.factory}`);
  console.log('If a contract did not get verified, retry it with: npm run verify:contracts');
} else {
  console.log('Re-run with --verify to publish the sources on BscScan.');
}
console.log(`Start the portal with: npm run dev   (then open ${root}/web)`);
