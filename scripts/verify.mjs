#!/usr/bin/env node
// Verifies the deployed stack on BscScan, one contract at a time, from the newest manifest.
//
// Use this when `npm run deploy -- --verify` reported a contract it could not verify: running
// forge once per contract makes a partial failure cheap to retry.
//
//   BSCSCAN_API_KEY=… npm run verify:contracts
//   BSCSCAN_API_KEY=… npm run verify:contracts -- --chain-id 97
//
// Constructor arguments are read back from the on-chain creation code, so nothing here has to
// know the deployment parameters.
import { forge, latestManifest, parseArgs } from './lib.mjs';

// Manifest key -> [source file, contract name] as forge expects them.
const CONTRACTS = {
  feeEscrow: ['src/CryptoJunkieFeeEscrow.sol', 'CryptoJunkieFeeEscrow'],
  foundationVault: ['src/CryptoJunkieFoundationVault.sol', 'CryptoJunkieFoundationVault'],
  hook: ['src/hooks/CryptoJunkieMemeHook.sol', 'CryptoJunkieMemeHook'],
  locker: ['src/CryptoJunkieLaunchLocker.sol', 'CryptoJunkieLaunchLocker'],
  buybackVault: ['src/CryptoJunkieBuybackVault.sol', 'CryptoJunkieBuybackVault'],
  factory: ['src/CryptoJunkieLaunchFactory.sol', 'CryptoJunkieLaunchFactory'],
  launchDeployer: ['src/CryptoJunkieLaunchDeployer.sol', 'CryptoJunkieLaunchDeployer'],
  graduationExecutor: ['src/CryptoJunkieGraduationExecutor.sol', 'CryptoJunkieGraduationExecutor'],
  router: ['src/CryptoJunkieLaunchAndBuy.sol', 'CryptoJunkieLaunchAndBuy'],
};

const args = parseArgs();
const key = process.env.BSCSCAN_API_KEY || process.env.ETHERSCAN_API_KEY;
if (!key) {
  console.error('Missing BSCSCAN_API_KEY (or ETHERSCAN_API_KEY). Chain 56 needs a paid Etherscan plan.');
  process.exit(1);
}

const manifest = await latestManifest();
if (!manifest) {
  console.error('No contracts/deployments/<chainId>.json found. Deploy first.');
  process.exit(1);
}

const chainId = Number(args['chain-id'] || manifest.data.chainId || 56);
if (chainId === 31337) {
  console.error('The newest manifest is from the local fork (31337). Deploy to a real chain first, or pass --chain-id.');
  process.exit(1);
}
const verifierUrl = `https://api.etherscan.io/v2/api?chainid=${chainId}`;
console.log(`Verifying chain ${chainId} from ${manifest.file}\n`);

let failed = 0;
for (const [field, [file, name]] of Object.entries(CONTRACTS)) {
  const address = manifest.data[field];
  if (!address || /^0x0{40}$/i.test(address)) {
    console.log(`- ${field.padEnd(18)} not deployed, skipped`);
    continue;
  }
  console.log(`\n== ${field} ${address}`);
  const { code } = await forge(
    [
      'verify-contract',
      address,
      `${file}:${name}`,
      '--verifier',
      'etherscan',
      '--verifier-url',
      verifierUrl,
      '--guess-constructor-args',
      '--watch',
    ],
    { env: { ...process.env, ETHERSCAN_API_KEY: key } },
  );
  if (code !== 0) failed += 1;
}

console.log(failed === 0 ? '\nAll contracts verified.' : `\n${failed} contract(s) still unverified — see the output above.`);
process.exit(failed === 0 ? 0 : 1);
