#!/usr/bin/env node
// Verifies the deployed stack on BscScan without Foundry, through the Etherscan V2 API.
//
//   BSCSCAN_API_KEY=… node scripts/verify-node.mjs                # all contracts
//   BSCSCAN_API_KEY=… node scripts/verify-node.mjs --only factory # one contract
//   node scripts/verify-node.mjs --dry-run                        # build payloads, submit nothing
//
// BNB Smart Chain (chain 56) is paid-tier only on Etherscan V2: the key must belong to a plan
// that covers it (Lite or above). Free keys are rejected with "Free API access is not supported
// for this chain".
//
// Verification reproduces the deployed bytecode, so the compiler version and settings here must
// match what produced it: solc 0.8.26, optimizer 200, viaIR, cancun, bytecodeHash none.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { encodeAbiParameters } from 'viem';
import { DEPLOYABLES, SOLC_VERSION, contractsDir, rootDir, standardJsonInput } from './solidity.mjs';
import { latestManifest, parseArgs } from './lib.mjs';

const args = parseArgs();
const dryRun = Boolean(args['dry-run']);
const key = process.env.BSCSCAN_API_KEY || process.env.ETHERSCAN_API_KEY || '';
const manifest = await latestManifest();
if (!manifest) throw new Error('No contracts/deployments/<chainId>.json found. Deploy first.');
const data = manifest.data;
const chainId = Number(args['chain-id'] || data.chainId || 56);
if (chainId === 31337) throw new Error('The newest manifest is from the local fork. Deploy to a real chain first.');
if (!key && !dryRun) throw new Error('Missing BSCSCAN_API_KEY (or ETHERSCAN_API_KEY).');

const endpoint = `https://api.etherscan.io/v2/api?chainid=${chainId}`;

// Constructor arguments, from the manifest. The initial owner of every admin contract was the
// deployer: the one-time wiring is onlyOwner and ran before any handover.
const owner = data.deployer;
const ctorArgs = {
  feeEscrow: [],
  foundationVault: [data.foundationController],
  hook: [
    data.poolManager,
    data.feeEscrow,
    data.protocolFeeRecipient,
    BigInt(data.protocolFeeShareBps),
    BigInt(data.hookFeeBps),
    owner,
  ],
  locker: [owner, data.positionManager],
  buybackVault: [owner, data.hook, data.feeEscrow],
  factory: [
    owner,
    data.poolManager,
    data.positionManager,
    data.permit2,
    data.locker,
    data.hook,
    data.feeEscrow,
    data.buybackVault,
    BigInt(data.launchFee),
  ],
  launchDeployer: [data.factory],
  graduationExecutor: [data.positionManager, data.permit2, data.locker, data.factory],
  router: [data.factory, owner],
};

const toStrings = (types, values) => values.map((value, i) => (types[i] === 'address' ? String(value) : value));

const artifactsPath = join(rootDir, '.tools', 'artifacts.json');
const artifacts = existsSync(artifactsPath) ? JSON.parse(await readFile(artifactsPath, 'utf8')) : {};

const selected = args.only ? DEPLOYABLES.filter((d) => d.key === args.only) : DEPLOYABLES;
if (selected.length === 0) throw new Error(`Unknown --only ${args.only}. Options: ${DEPLOYABLES.map((d) => d.key).join(', ')}`);

async function verifyOne(entry) {
  const address = data[entry.key];
  if (!address || /^0x0{40}$/i.test(address)) return { key: entry.key, skipped: true };
  if (!artifacts[entry.name]) throw new Error(`No compiled artifact for ${entry.name}. Run: node scripts/compile-node.mjs`);

  // Only the sources this contract needs, so each request stays small.
  const { input } = await standardJsonInput([entry.source], {
    [entry.source]: { [entry.name]: ['abi', 'evm.bytecode.object'] },
  });

  const abi = artifacts[entry.name].abi;
  const ctor = abi.find((item) => item.type === 'constructor');
  const types = (ctor?.inputs ?? []).map((input) => input.type);
  const values = toStrings(types, ctorArgs[entry.key] ?? []);
  const encodedArgs = ctor ? encodeAbiParameters(ctor.inputs, values).slice(2) : '';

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
    licenseType: '4', // GNU GPLv2
    constructorArguements: encodedArgs,
  });

  if (dryRun) {
    const sources = Object.keys(input.sources).length;
    const bytes = body.toString().length;
    console.log(
      `- ${entry.key.padEnd(18)} ${address}  sources=${String(sources).padStart(2)}  args=${encodedArgs.length / 2}B  payload=${(bytes / 1024).toFixed(0)}KB`,
    );
    return { key: entry.key, dryRun: true };
  }

  const submit = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  }).then((r) => r.json());

  if (submit.status !== '1') {
    return { key: entry.key, address, error: `${submit.message}: ${submit.result}` };
  }
  const guid = submit.result;
  process.stdout.write(`- ${entry.key.padEnd(18)} ${address}  submitted, waiting`);

  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const status = await fetch(`${endpoint}&module=contract&action=checkverifystatus&guid=${guid}&apikey=${key}`).then((r) => r.json());
    const text = String(status.result ?? '');
    if (/Pending/i.test(text)) {
      process.stdout.write('.');
      continue;
    }
    process.stdout.write('\n');
    if (/Pass|Already Verified/i.test(text)) return { key: entry.key, address, verified: true };
    return { key: entry.key, address, error: text };
  }
  process.stdout.write('\n');
  return { key: entry.key, address, error: 'timed out waiting for the verifier' };
}

console.log(`${dryRun ? 'Dry run' : 'Verifying'} chain ${chainId} from ${manifest.file}\n`);
if (!dryRun) console.log(`Compiler ${SOLC_VERSION}, optimizer 200, viaIR, cancun, bytecodeHash none\n`);

const results = [];
for (const entry of selected) results.push(await verifyOne(entry));

if (dryRun) {
  console.log('\nDry run: payloads built, nothing submitted. Add BSCSCAN_API_KEY (paid plan) to verify.');
  process.exit(0);
}

console.log('');
for (const result of results) {
  if (result.skipped) console.log(`  ${result.key.padEnd(18)} not deployed, skipped`);
  else if (result.verified) console.log(`  ${result.key.padEnd(18)} verified`);
  else console.log(`  ${result.key.padEnd(18)} FAILED  ${result.error}`);
}

const failed = results.filter((r) => r.error).length;
console.log(failed === 0 ? '\nAll contracts verified.' : `\n${failed} contract(s) still unverified — the usual cause is a settings mismatch.`);
process.exit(failed === 0 ? 0 : 1);
