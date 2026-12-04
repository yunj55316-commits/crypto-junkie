#!/usr/bin/env node
// Launches a token on the deployed stack and buys it in the same transaction, exactly as the
// portal's Launch page does (`launchAndBuy` on the router, config 0, native quote).
//
//   node scripts/launch-token.mjs --name "Crypto Junkie" --symbol JUNKIE --logo <url> \
//        --first-buy 0.00004 --dry-run
//
// The dry run simulates the whole flow against live state: it reverts on bad parameters, shows
// the predicted token and curve addresses, and reports how many tokens the dev buy receives.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { createPublicClient, createWalletClient, formatEther, formatGwei, http, parseEther, parseGwei, parseEventLogs, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bsc } from 'viem/chains';
import { contractsDir, parseArgs, root } from './lib.mjs';

const args = parseArgs();
const dryRun = Boolean(args['dry-run']);
const gasPrice = parseGwei(args['gas-price'] || '0.05');

if (!args.name || !args.symbol) throw new Error('--name and --symbol are required.');
if (!args.logo && !args['logo-file']) {
  throw new Error('Pass --logo <url> or --logo-file <path>: the token metadata is immutable after launch.');
}

const env = { ...process.env };
const envFile = join(contractsDir, '.env');
if (existsSync(envFile)) {
  for (const line of (await readFile(envFile, 'utf8')).split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && env[match[1]] === undefined) env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}
if (!env.PRIVATE_KEY) throw new Error('Missing PRIVATE_KEY in contracts/.env.');

const artifacts = JSON.parse(await readFile(join(root, '.tools', 'artifacts.json'), 'utf8'));
const deployment = JSON.parse(await readFile(join(contractsDir, 'deployments', '56.json'), 'utf8'));
const factoryAbi = artifacts.CryptoJunkieLaunchFactory.abi;
const routerAbi = artifacts.CryptoJunkieLaunchAndBuy.abi;

// Read-back ABI for the launched token. It is deployed per launch by CREATE2, not one of the
// nine deployables, so it is deliberately absent from artifacts.json.
const tokenAbi = [
  { type: 'function', name: 'name', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'curve', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  {
    type: 'function',
    name: 'getTokenInfo',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'tokenDeployer', type: 'address' },
      { name: 'tokenLogo', type: 'string' },
      { name: 'tokenDescription', type: 'string' },
      {
        name: 'tokenSocials',
        type: 'tuple',
        components: [
          { name: 'twitter', type: 'string' },
          { name: 'telegram', type: 'string' },
          { name: 'discord', type: 'string' },
          { name: 'website', type: 'string' },
          { name: 'farcaster', type: 'string' },
        ],
      },
    ],
  },
];

const account = privateKeyToAccount(env.PRIVATE_KEY);
const transport = http(args.rpc || env.BSC_RPC_URL || 'https://bsc-dataseed.binance.org');
const publicClient = createPublicClient({ chain: bsc, transport });
const walletClient = createWalletClient({ account, chain: bsc, transport });

const symbol = args.symbol.toUpperCase();
const firstBuy = args['first-buy'] ? parseEther(String(args['first-buy'])) : 0n;
const description = args.description ? String(args.description) : '';

/** Pins an image through Pinata and returns its public gateway URL. */
async function pinLogo(filePath) {
  if (!existsSync(filePath)) throw new Error(`No file at ${filePath}`);
  // The Pinata credentials live with the portal, so read web/.env.local as well as the environment.
  // Reading only one of them silently fell back to the default gateway once already, and the
  // gateway is part of an immutable on-chain string.
  const webEnv = join(root, 'web', '.env.local');
  const webVars = existsSync(webEnv) ? await readFile(webEnv, 'utf8') : '';
  const fromWeb = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(webVars)?.[1]?.trim();

  const jwt = env.PINATA_JWT || fromWeb('PINATA_JWT');
  if (!jwt) throw new Error('No PINATA_JWT in the environment or web/.env.local.');

  const extension = extname(filePath).slice(1).toLowerCase();
  const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  const contentType = types[extension];
  if (!contentType) throw new Error(`Unsupported logo type .${extension}; use png, jpg, webp or gif.`);

  const name = basename(filePath);
  const form = new FormData();
  form.append('file', new Blob([await readFile(filePath)], { type: contentType }), name);
  form.append('network', 'public');
  form.append('name', name);

  const response = await fetch('https://uploads.pinata.cloud/v3/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}` },
    body: form,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Pinata rejected the logo (${response.status}): ${JSON.stringify(payload).slice(0, 300)}`);
  const cid = payload?.data?.cid;
  if (!cid) throw new Error('Pinata did not return a CID.');
  const gateway = (args.gateway || env.PINATA_GATEWAY || fromWeb('PINATA_GATEWAY') || 'https://gateway.pinata.cloud').replace(
    /\/+$/,
    '',
  );
  console.log(`pinned      ${cid} (${name}, ${(await readFile(filePath)).length} bytes)`);
  return `${gateway}/ipfs/${cid}`;
}

const logo = args['logo-file'] ? await pinLogo(String(args['logo-file'])) : String(args.logo);

// On-chain caps, enforced by CryptoJunkieLaunchDeployer.
const LIMITS = { name: 64, symbol: 16, logo: 512, description: 2048, social: 256 };
const bytes = (text) => Buffer.byteLength(text);
for (const [field, limit] of [['name', LIMITS.name], ['symbol', LIMITS.symbol], ['logo', LIMITS.logo], ['description', LIMITS.description]]) {
  const value = field === 'name' ? args.name : field === 'symbol' ? symbol : field === 'logo' ? logo : description;
  if (bytes(value) > limit) throw new Error(`${field} is ${bytes(value)} bytes; the cap is ${limit}.`);
}

const launchFee = await publicClient.readContract({ address: deployment.factory, abi: factoryAbi, functionName: 'launchFee' });
const config = await publicClient.readContract({ address: deployment.factory, abi: factoryAbi, functionName: 'getLaunchConfig', args: [0n] });
if (!config.enabled) throw new Error('Launch config 0 is disabled.');
const canLaunch = await publicClient.readContract({ address: deployment.factory, abi: factoryAbi, functionName: 'canLaunch', args: [account.address] });
if (!canLaunch) throw new Error(`${account.address} may not launch right now.`);

const expectedEconomics = await publicClient.readContract({
  address: deployment.factory,
  abi: factoryAbi,
  functionName: 'previewLaunchEconomics',
  args: [0n, zeroAddress],
});

const params = {
  name: args.name,
  symbol,
  logo,
  description,
  socials: {
    twitter: args.twitter || '',
    telegram: args.telegram || '',
    discord: args.discord || '',
    website: args.website || '',
    farcaster: args.farcaster || '',
  },
  creatorFeeRecipient: account.address,
  creatorTaxBps: Number(args['creator-tax-bps'] || 0),
  buybackEnabled: args.buyback === undefined ? false : args.buyback !== 'false',
  expectedEconomics,
  salt: args.salt || `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')}`,
};

const call = {
  address: deployment.router,
  abi: routerAbi,
  functionName: 'launchAndBuy',
  args: [params, 0n, zeroAddress, firstBuy, 0n, account.address, false, [account.address]],
  value: launchFee + firstBuy,
};

const balance = await publicClient.getBalance({ address: account.address });
console.log(`deployer    ${account.address}`);
console.log(`balance     ${formatEther(balance)} BNB`);
console.log(`name        ${args.name} (${bytes(args.name)}B)`);
console.log(`symbol      ${symbol} (${bytes(symbol)}B)`);
console.log(`logo        ${logo} (${bytes(logo)}B)`);
console.log(`dev buy     ${formatEther(firstBuy)} BNB`);
console.log(`launch fee  ${formatEther(launchFee)} BNB`);
console.log(`total value ${formatEther(call.value)} BNB`);
console.log(`mode        ${dryRun ? 'dry run (simulated)' : 'BROADCAST'}\n`);

// Simulation gives the token/curve addresses and the dev buy's output, and reverts on any
// parameter the contracts reject.
const { result, request } = await publicClient.simulateContract({ ...call, account });
const [predictedToken, predictedCurve, tokensOut] = result;

console.log(`token       ${predictedToken}`);
console.log(`curve       ${predictedCurve}`);
console.log(`dev buy out ${formatEther(tokensOut)} tokens`);
console.log(`gas         ${request.gas ?? 'n/a'}`);

if (dryRun) {
  console.log('\nDry run: simulated only, nothing broadcast.');
  process.exit(0);
}

// 1% slippage floor on the atomic buy; the launch economics are already pinned by the digest.
const minTokensOut = (tokensOut * 99n) / 100n;
const hash = await walletClient.writeContract({
  ...call,
  args: [params, 0n, zeroAddress, firstBuy, minTokensOut, account.address, false, [account.address]],
  account,
  chain: bsc,
  gas: request.gas ? (request.gas * 12n) / 10n : undefined,
  gasPrice,
  type: 'legacy',
});
console.log(`\nbroadcast   ${hash}`);
const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
if (receipt.status !== 'success') throw new Error(`launch reverted: ${hash}`);

const [event] = parseEventLogs({ abi: factoryAbi, eventName: 'TokenLaunched', logs: receipt.logs });
const token = event?.args?.token ?? predictedToken;
const curve = event?.args?.curve ?? predictedCurve;

const [name, onchainSymbol, info, curveAddress] = await Promise.all([
  publicClient.readContract({ address: token, abi: tokenAbi, functionName: 'name' }),
  publicClient.readContract({ address: token, abi: tokenAbi, functionName: 'symbol' }),
  publicClient.readContract({ address: token, abi: tokenAbi, functionName: 'getTokenInfo' }),
  publicClient.readContract({ address: token, abi: tokenAbi, functionName: 'curve' }),
]);

console.log(`\ngas used    ${receipt.gasUsed}  (${formatEther(receipt.gasUsed * gasPrice)} BNB at ${formatGwei(gasPrice)} gwei)`);
console.log(`token       ${token}`);
console.log(`curve       ${curveAddress}${curveAddress === curve ? '' : ` (event said ${curve})`}`);
console.log(`on chain    ${name} / ${onchainSymbol}`);
console.log(`logo        ${info[1]}`);
console.log(`explorer    https://bscscan.com/token/${token}`);
console.log(`metadata    https://crypto-junkie.vercel.app/api/token/${token}`);
