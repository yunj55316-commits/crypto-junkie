// Shared Solidity source discovery for the Foundry-free tooling.
//
// solc's standard-JSON input has no remappings: a source unit's name must equal the string its
// importers use. Keys therefore stay in import namespace ("@openzeppelin/contracts/…",
// "infinity-core/…") and are mapped to disk here.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, posix, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
export const contractsDir = join(rootDir, 'contracts');

// Mirrors contracts/remappings.txt.
export const remappings = [
  ['@openzeppelin/contracts/', 'lib/openzeppelin-contracts/contracts/'],
  ['forge-std/', 'lib/forge-std/src/'],
  ['infinity-core/', 'lib/infinity-core/'],
  ['infinity-periphery/', 'lib/infinity-periphery/'],
  ['permit2/', 'lib/permit2/'],
];

/** The nine deployables, as manifest key / source unit / contract name. */
export const DEPLOYABLES = [
  { key: 'feeEscrow', source: 'src/CryptoJunkieFeeEscrow.sol', name: 'CryptoJunkieFeeEscrow' },
  { key: 'foundationVault', source: 'src/CryptoJunkieFoundationVault.sol', name: 'CryptoJunkieFoundationVault' },
  { key: 'hook', source: 'src/hooks/CryptoJunkieMemeHook.sol', name: 'CryptoJunkieMemeHook' },
  { key: 'locker', source: 'src/CryptoJunkieLaunchLocker.sol', name: 'CryptoJunkieLaunchLocker' },
  { key: 'buybackVault', source: 'src/CryptoJunkieBuybackVault.sol', name: 'CryptoJunkieBuybackVault' },
  { key: 'factory', source: 'src/CryptoJunkieLaunchFactory.sol', name: 'CryptoJunkieLaunchFactory' },
  { key: 'launchDeployer', source: 'src/CryptoJunkieLaunchDeployer.sol', name: 'CryptoJunkieLaunchDeployer' },
  { key: 'graduationExecutor', source: 'src/CryptoJunkieGraduationExecutor.sol', name: 'CryptoJunkieGraduationExecutor' },
  { key: 'router', source: 'src/CryptoJunkieLaunchAndBuy.sol', name: 'CryptoJunkieLaunchAndBuy' },
];

/** Deployed per launch by the factory, so they need their own verification. */
export const LAUNCH_CONTRACTS = [
  { source: 'src/CryptoJunkieLauncherToken.sol', name: 'CryptoJunkieLauncherToken' },
  { source: 'src/CryptoJunkieBondingCurve.sol', name: 'CryptoJunkieBondingCurve' },
];

export const solcBinary = () =>
  existsSync(join(rootDir, '.tools', 'solc.exe')) ? join(rootDir, '.tools', 'solc.exe') : 'solc';

const toReal = (key) => {
  for (const [prefix, target] of remappings) {
    if (key.startsWith(prefix)) return join(contractsDir, (target + key.slice(prefix.length)).split('/').join(sep));
  }
  return join(contractsDir, key.split('/').join(sep));
};

function resolveImport(importer, spec) {
  if (spec.startsWith('.')) return posix.normalize(posix.join(posix.dirname(importer), spec));
  for (const [prefix] of remappings) {
    if (spec.startsWith(prefix)) return posix.normalize(spec);
  }
  // A vendored file importing its own package root by bare path, e.g. "src/types/PoolId.sol".
  if (!existsSync(toReal(spec))) {
    for (const [, target] of remappings) {
      if (existsSync(join(contractsDir, (target + spec).split('/').join(sep)))) return posix.normalize(target + spec);
    }
  }
  return posix.normalize(spec);
}

const importRe = /(?:^|[\s;])import\s+(?:[^;'"]*?\s+from\s+)?["']([^"']+)["']/g;

/** Collects every source reachable from `entries`, keyed by source unit name. */
export async function collectSources(entries = DEPLOYABLES.map((d) => d.source)) {
  const sources = new Map();

  async function collect(key, from) {
    if (sources.has(key)) return;
    const real = toReal(key);
    if (!existsSync(real)) throw new Error(`unresolved import "${key}" (imported by ${from})`);
    const content = await readFile(real, 'utf8');
    sources.set(key, content);
    const pending = [];
    for (const match of content.matchAll(importRe)) pending.push(resolveImport(key, match[1]));
    for (const next of pending) await collect(next, key);
  }

  for (const entry of entries) await collect(entry, '<entry>');
  return sources;
}

/** Compiler settings shared by the local build and the verification payload. */
export const COMPILER_SETTINGS = {
  optimizer: { enabled: true, runs: 200 },
  viaIR: true,
  evmVersion: 'cancun',
  metadata: { bytecodeHash: 'none' },
};

export const SOLC_VERSION = 'v0.8.26+commit.8a97fa7a';

/** Standard-JSON input for solc and for Etherscan's `solidity-standard-json-input`. */
export async function standardJsonInput(entries, outputSelection) {
  const sources = await collectSources(entries);
  return {
    sources,
    input: {
      language: 'Solidity',
      sources: Object.fromEntries([...sources].map(([path, content]) => [path, { content }])),
      settings: { ...COMPILER_SETTINGS, outputSelection },
    },
  };
}
