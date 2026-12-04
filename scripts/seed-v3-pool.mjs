#!/usr/bin/env node
// Creates a PancakeSwap V3 pool for a launched token and seeds it with a position, priced off the
// bonding curve's current spot. CMC's DEX indexer reads V3 factory pools, unlike the curve itself.
//
//   node scripts/seed-v3-pool.mjs                 # dry run: computes and prices everything
//   node scripts/seed-v3-pool.mjs --broadcast     # actually create the pool and mint
//
// This opens a second venue that bypasses the curve's fee and snipe tax, so it is opt-in. The
// position is an NFT held by the deployer and can be burned later to withdraw the liquidity.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, formatEther, formatGwei, http, parseGwei } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bsc } from 'viem/chains';
import { contractsDir, parseArgs, root } from './lib.mjs';

const args = parseArgs();
const broadcast = Boolean(args.broadcast);
const gasPrice = parseGwei(args['gas-price'] || '0.05');
const FEE = Number(args.fee || 2500);
const TICK_SPACING = FEE === 100 ? 1 : FEE === 500 ? 10 : FEE === 2500 ? 50 : 200;

const NPM = '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'; // PancakeSwap V3 NonfungiblePositionManager
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';

const env = { ...process.env };
const envFile = join(contractsDir, '.env');
if (existsSync(envFile)) {
  for (const line of (await readFile(envFile, 'utf8')).split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && env[match[1]] === undefined) env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}
if (!env.PRIVATE_KEY) throw new Error('Missing PRIVATE_KEY in contracts/.env.');

const deployment = JSON.parse(await readFile(join(contractsDir, 'deployments', '56.json'), 'utf8'));
const token = args.token || '0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d';
const curve = args.curve || '0x2C1D73a7c59dE35585ba645169cFA274A8Ed782A';

const account = privateKeyToAccount(env.PRIVATE_KEY);
const transport = http(args.rpc || env.BSC_RPC_URL || 'https://bsc-dataseed.binance.org');
const publicClient = createPublicClient({ chain: bsc, transport });
const walletClient = createWalletClient({ account, chain: bsc, transport });

const erc20Abi = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ type: 'address' }, { type: 'address' }], outputs: [{ type: 'uint256' }] },
];
const wbnbAbi = [
  ...erc20Abi,
  { type: 'function', name: 'deposit', stateMutability: 'payable', inputs: [], outputs: [] },
];
const curveAbi = [
  { type: 'function', name: 'phantomQuote', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'trackedQuote', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'trackedTokens', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
];
const npmAbi = [
  {
    type: 'function',
    name: 'createAndInitializePoolIfNecessary',
    stateMutability: 'payable',
    inputs: [
      { type: 'address', name: 'token0' },
      { type: 'address', name: 'token1' },
      { type: 'uint24', name: 'fee' },
      { type: 'uint160', name: 'sqrtPriceX96' },
    ],
    outputs: [{ type: 'address', name: 'pool' }],
  },
  {
    type: 'function',
    name: 'mint',
    stateMutability: 'payable',
    inputs: [
      {
        type: 'tuple',
        name: 'params',
        components: [
          { type: 'address', name: 'token0' },
          { type: 'address', name: 'token1' },
          { type: 'uint24', name: 'fee' },
          { type: 'int24', name: 'tickLower' },
          { type: 'int24', name: 'tickUpper' },
          { type: 'uint256', name: 'amount0Desired' },
          { type: 'uint256', name: 'amount1Desired' },
          { type: 'uint256', name: 'amount0Min' },
          { type: 'uint256', name: 'amount1Min' },
          { type: 'address', name: 'recipient' },
          { type: 'uint256', name: 'deadline' },
        ],
      },
    ],
    outputs: [
      { type: 'uint256', name: 'tokenId' },
      { type: 'uint128', name: 'liquidity' },
      { type: 'uint256', name: 'amount0' },
      { type: 'uint256', name: 'amount1' },
    ],
  },
  { type: 'function', name: 'refundETH', stateMutability: 'payable', inputs: [], outputs: [] },
];

const sqrt = (value) => {
  if (value < 2n) return value;
  let x = value;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + value / x) / 2n;
  }
  return x;
};

// ── price off the curve ────────────────────────────────────────────────────────────────────────
const [phantomQuote, trackedQuote, trackedTokens] = await Promise.all(
  ['phantomQuote', 'trackedQuote', 'trackedTokens'].map((functionName) =>
    publicClient.readContract({ address: curve, abi: curveAbi, functionName }),
  ),
);
if (trackedTokens === 0n) throw new Error('Curve has no token reserve.');

const quoteReserve = phantomQuote + trackedQuote;
const price = Number(quoteReserve) / Number(trackedTokens); // WBNB per JUNKIE, both 18 decimals
const sqrtPriceX96 = sqrt((quoteReserve << 192n) / trackedTokens);
const tick = Math.floor(Math.log(price) / Math.log(1.0001));
const alignDown = (value) => Math.floor(value / TICK_SPACING) * TICK_SPACING;
const alignUp = (value) => Math.ceil(value / TICK_SPACING) * TICK_SPACING;
const span = TICK_SPACING * Number(args['tick-span'] || 1000);
const tickLower = alignDown(tick - span);
const tickUpper = alignUp(tick + span);

// ── amounts ───────────────────────────────────────────────────────────────────────────────────
const [tokenBalance, wbnbBalance, bnbBalance] = await Promise.all([
  publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] }),
  publicClient.readContract({ address: WBNB, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] }),
  publicClient.getBalance({ address: account.address }),
]);

const token0 = BigInt(token) < BigInt(WBNB) ? token : WBNB;
const token1 = token0 === token ? WBNB : token;
const wbnbPerToken = BigInt(Math.floor(price * 1e18));
const desiredWbnb = (tokenBalance * wbnbPerToken) / 10n ** 18n;
const useWbnb = desiredWbnb < wbnbBalance ? desiredWbnb : wbnbBalance;

console.log(`token       ${token}`);
console.log(`curve       ${curve}`);
console.log(`NPM         ${NPM}`);
console.log(`fee         ${FEE} (tick spacing ${TICK_SPACING})`);
console.log(`token0      ${token0 === token ? 'JUNKIE' : 'WBNB'}   token1 ${token1 === token ? 'JUNKIE' : 'WBNB'}`);
console.log(`\ncurve price ${price} WBNB per JUNKIE  (1 BNB = ${Math.round(1 / price).toLocaleString()} JUNKIE)`);
console.log(`sqrtPriceX96 ${sqrtPriceX96}`);
console.log(`tick        ${tick}   range [${tickLower}, ${tickUpper}]`);
console.log(`\nbalances    JUNKIE ${formatEther(tokenBalance)}  WBNB ${formatEther(wbnbBalance)}  BNB ${formatEther(bnbBalance)}`);
console.log(`position    ${formatEther(tokenBalance)} JUNKIE + ${formatEther(useWbnb)} WBNB`);
console.log(`value       ~${formatEther((tokenBalance * wbnbPerToken) / 10n ** 18n)} BNB`);

if (useWbnb === 0n) throw new Error('No WBNB to pair; wrap some BNB first.');

const deadline = BigInt(Math.floor(Date.now() / 1000) + 900);
const mintParams = {
  token0,
  token1,
  fee: FEE,
  tickLower,
  tickUpper,
  amount0Desired: token0 === token ? tokenBalance : useWbnb,
  amount1Desired: token1 === token ? tokenBalance : useWbnb,
  amount0Min: 0n,
  amount1Min: 0n,
  recipient: account.address,
  deadline,
};

const createCall = {
  address: NPM,
  abi: npmAbi,
  functionName: 'createAndInitializePoolIfNecessary',
  args: [token0, token1, FEE, sqrtPriceX96],
};
const mintCall = { address: NPM, abi: npmAbi, functionName: 'mint', args: [mintParams] };

const createGas = await publicClient.estimateContractGas({ ...createCall, account });
console.log(`\ncreate gas  ${createGas}  (~${formatEther(createGas * gasPrice)} BNB at ${formatGwei(gasPrice)} gwei)`);

if (!broadcast) {
  // The pool does not exist yet, so mint cannot be priced against live state; the figure below is
  // the typical cost of a first mint and is replaced by a real estimate during the broadcast.
  console.log('mint gas    ~350000 (estimated; priced live after the pool exists)');
  console.log('\nDry run: nothing broadcast. Re-run with --broadcast to create the pool and mint.');
  process.exit(0);
}

async function send(label, request) {
  const hash = await walletClient.writeContract({ ...request, account, chain: bsc, gasPrice, type: 'legacy' });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  console.log(`${label.padEnd(12)} ${hash}  gas=${receipt.gasUsed}`);
  return receipt;
}

// Approvals first: exact amounts, so nothing extra stays approved.
for (const [asset, amount] of [
  [token, tokenBalance],
  [WBNB, useWbnb],
]) {
  const allowance = await publicClient.readContract({ address: asset, abi: erc20Abi, functionName: 'allowance', args: [account.address, NPM] });
  if (allowance < amount) {
    await send(`approve ${asset === token ? 'JUNKIE' : 'WBNB'}`, {
      address: asset,
      abi: erc20Abi,
      functionName: 'approve',
      args: [NPM, amount],
      gas: 120_000n,
    });
  }
}

await send('create pool', { ...createCall, gas: (createGas * 12n) / 10n });

const mintGas = await publicClient.estimateContractGas({ ...mintCall, account });
const receipt = await send('mint', { ...mintCall, gas: (mintGas * 12n) / 10n });

const poolAddress = await publicClient.readContract({ ...createCall });
console.log(`\npool        ${poolAddress}`);
console.log(`position    NFT minted to ${account.address} (tx ${receipt.transactionHash})`);
console.log(`explorer    https://bscscan.com/address/${poolAddress}`);
console.log(`\nCMC reads V3 factory pools; give it minutes to hours to pick this up. Burn the position NFT to withdraw later.`);
