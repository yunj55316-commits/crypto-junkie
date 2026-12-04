#!/usr/bin/env node
// Compiles the deployable contracts with solc, without Foundry.
//
// The Windows binary in .tools/solc.exe is used when present, otherwise `solc` from PATH.
// Settings mirror contracts/foundry.toml (0.8.26, cancun, optimizer 200, viaIR, bytecodeHash none),
// and every source reachable from the nine deployables is handed to solc up front.
//
//   node scripts/compile-node.mjs            # writes .tools/artifacts.json
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEPLOYABLES, LAUNCH_CONTRACTS, contractsDir, rootDir, solcBinary, standardJsonInput } from './solidity.mjs';

const solcBin = solcBinary();
const { sources, input } = await standardJsonInput([...DEPLOYABLES, ...LAUNCH_CONTRACTS].map((entry) => entry.source), {
  '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] },
});

console.log(`solc: ${solcBin}`);
console.log(`sources: ${sources.size}`);

const started = Date.now();
const child = spawn(solcBin, ['--standard-json'], { cwd: contractsDir });
let stdout = '';
let stderr = '';
child.stdout.on('data', (chunk) => (stdout += chunk));
child.stderr.on('data', (chunk) => (stderr += chunk));
child.stdin.end(JSON.stringify(input));

const code = await new Promise((resolve) => child.on('exit', resolve));
if (stderr.trim()) console.error(stderr.trim().slice(0, 4000));
if (code !== 0) {
  console.error(`solc exited ${code}`);
  process.exit(code || 1);
}

let output;
try {
  output = JSON.parse(stdout);
} catch {
  console.error('solc did not return JSON:', stdout.slice(0, 2000));
  process.exit(1);
}

const errors = (output.errors || []).filter((e) => e.severity === 'error');
for (const e of output.errors || []) {
  const where = (e.formattedMessage ?? e.message).split('\n')[0];
  if (e.severity === 'error') console.error(where);
  else if (!/Warning: SPDX|This declaration shadows/.test(e.message)) console.warn(where);
}
if (errors.length) {
  console.error(`\n${errors.length} compile error(s).`);
  process.exit(1);
}

// Only the nine deployables are kept: libraries are inlined by viaIR, and vendored contracts can
// share names across packages.
const wanted = new Set([...DEPLOYABLES, ...LAUNCH_CONTRACTS].map((entry) => entry.name));
const artifacts = {};
for (const [path, contracts] of Object.entries(output.contracts || {})) {
  for (const [name, artifact] of Object.entries(contracts)) {
    if (!wanted.has(name)) continue;
    const bytecode = artifact.evm?.bytecode?.object ?? '';
    if (!bytecode) continue;
    artifacts[name] = {
      source: path,
      abi: artifact.abi,
      bytecode: `0x${bytecode}`,
      deployedBytecode: `0x${artifact.evm?.deployedBytecode?.object ?? ''}`,
      deployedSize: (artifact.evm?.deployedBytecode?.object?.length ?? 0) / 2,
    };
  }
}

await mkdir(join(rootDir, '.tools'), { recursive: true });
const out = join(rootDir, '.tools', 'artifacts.json');
await writeFile(out, JSON.stringify(artifacts, null, 2));

console.log(`compiled in ${((Date.now() - started) / 1000).toFixed(1)}s -> ${out}\n`);
for (const entry of DEPLOYABLES) {
  const artifact = artifacts[entry.name];
  console.log(`  ${entry.name.padEnd(34)} ${artifact ? `${artifact.deployedSize} bytes` : 'MISSING'}`);
}
