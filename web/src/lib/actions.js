// Write side of the launchpad. Every function takes a context:
//   { publicClient, walletClient, address, chain, addresses }
// and resolves with the transaction receipt.
import { zeroAddress } from 'viem';
import { abis } from '../abis/index.js';
import { erc20Abi, permit2Abi, universalRouterAbi } from './external.js';
import { COMMAND_INFI_SWAP, encodePoolSwap } from './pool.js';

/** Replays a reverted transaction with eth_call to get a readable reason. */
async function revertReason(ctx, hash) {
  try {
    const tx = await ctx.publicClient.getTransaction({ hash });
    await ctx.publicClient.call({ account: tx.from, to: tx.to, data: tx.input, value: tx.value, blockNumber: tx.blockNumber });
  } catch (err) {
    return err.shortMessage || err.message || 'Transaction reverted on chain';
  }
  return 'Transaction reverted on chain';
}

async function send(ctx, request) {
  const hash = await ctx.walletClient.writeContract({ ...request, account: ctx.address, chain: ctx.chain });
  const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
  // viem resolves reverted receipts instead of throwing, so check explicitly.
  if (receipt.status === 'reverted') throw new Error(await revertReason(ctx, hash));
  return receipt;
}

/** Buys tokens on the bonding curve. For a native-quote launch `quoteIn` is sent as value. */
export async function buyOnCurve(ctx, { curve, quoteIn, minTokensOut, recipient, isNativeQuote = true }) {
  return send(ctx, {
    address: curve,
    abi: abis.CryptoJunkieBondingCurve,
    functionName: 'buy',
    args: [quoteIn, minTokensOut, recipient],
    value: isNativeQuote ? quoteIn : 0n,
  });
}

/** Sells tokens back to the bonding curve, approving the exact amount first if needed. */
export async function sellOnCurve(ctx, { curve, token, tokensIn, minQuoteOut, recipient }) {
  const allowance = await ctx.publicClient.readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [ctx.address, curve],
  });
  if (allowance < tokensIn) {
    await send(ctx, { address: token, abi: erc20Abi, functionName: 'approve', args: [curve, tokensIn] });
  }
  return send(ctx, {
    address: curve,
    abi: abis.CryptoJunkieBondingCurve,
    functionName: 'sell',
    args: [tokensIn, minQuoteOut, recipient],
  });
}

/** 32 random bytes for the launch salt, so a retried launch never collides with an old one. */
export function randomSalt() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Reads the economics digest a launch must pin, so the launcher agrees with the factory. */
export async function loadExpectedEconomics(client, a, configId = 0n, pairToken = zeroAddress) {
  return client.readContract({
    address: a.factory,
    abi: abis.CryptoJunkieLaunchFactory,
    functionName: 'previewLaunchEconomics',
    args: [configId, pairToken],
  });
}

/**
 * Launches a token. With a first buy the call goes through the launch-and-buy router in one
 * transaction; without one it goes straight to the factory.
 */
export async function launchToken(ctx, { params, configId = 0n, firstBuy = 0n, minTokensOut = 0n, toFoundation, exemptions = [], launchFee }) {
  const { addresses: a } = ctx;
  if (firstBuy > 0n) {
    // The launch-and-buy router requires an explicit creator fee recipient; the factory's
    // own "default to the launcher" rule only exists on the direct path.
    const withRecipient =
      params.creatorFeeRecipient === zeroAddress ? { ...params, creatorFeeRecipient: ctx.address } : params;
    return send(ctx, {
      address: a.router,
      abi: abis.CryptoJunkieLaunchAndBuy,
      functionName: 'launchAndBuy',
      args: [withRecipient, configId, zeroAddress, firstBuy, minTokensOut, ctx.address, toFoundation, exemptions],
      value: launchFee + firstBuy,
    });
  }
  return send(ctx, {
    address: a.factory,
    abi: abis.CryptoJunkieLaunchFactory,
    functionName: 'launchToken',
    args: [params, configId, zeroAddress, toFoundation, exemptions],
    value: launchFee,
  });
}

/** Step 1 of graduation, only needed when the automatic sweep at the end of a buy did not land. */
export async function graduate(ctx, { token }) {
  return send(ctx, { address: ctx.addresses.factory, abi: abis.CryptoJunkieLaunchFactory, functionName: 'graduate', args: [token] });
}

/** Step 2 of graduation: creates the PancakeSwap Infinity pool. Permissionless. */
export async function createGraduatedPool(ctx, { token }) {
  return send(ctx, {
    address: ctx.addresses.factory,
    abi: abis.CryptoJunkieLaunchFactory,
    functionName: 'createGraduatedPool',
    args: [token],
  });
}

/** Withdraws the caller's native revenue from the shared fee escrow. */
export async function claimEscrow(ctx) {
  return send(ctx, { address: ctx.addresses.feeEscrow, abi: abis.CryptoJunkieFeeEscrow, functionName: 'claim' });
}

/** Creator: hands future fee sweeps to another address. */
export async function transferCreatorRecipient(ctx, { token, newRecipient }) {
  return send(ctx, {
    address: ctx.addresses.factory,
    abi: abis.CryptoJunkieLaunchFactory,
    functionName: 'transferCreatorFeeRecipient',
    args: [token, newRecipient],
  });
}

/** Creator (legacy regime only): turns the buyback-and-lock leg on or off for future trades. */
export async function setBuybackEnabled(ctx, { token, enabled }) {
  return send(ctx, {
    address: ctx.addresses.factory,
    abi: abis.CryptoJunkieLaunchFactory,
    functionName: 'setBuybackEnabled',
    args: [token, enabled],
  });
}

/** Releases the vested part of a legacy buyback-and-lock position to its two beneficiaries. */
export async function releaseBuybackVest(ctx, { token }) {
  return send(ctx, { address: ctx.addresses.buybackVault, abi: abis.CryptoJunkieBuybackVault, functionName: 'release', args: [token] });
}

/** Makes sure Permit2 can pull `amount` of `token` from the caller for the Universal Router. */
async function ensurePermit2(ctx, token, amount) {
  const { addresses: a } = ctx;
  const erc20Allowance = await ctx.publicClient.readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [ctx.address, a.permit2],
  });
  if (erc20Allowance < amount) {
    await send(ctx, { address: token, abi: erc20Abi, functionName: 'approve', args: [a.permit2, amount] });
  }
  const [allowed, expiration] = await ctx.publicClient.readContract({
    address: a.permit2,
    abi: permit2Abi,
    functionName: 'allowance',
    args: [ctx.address, token, a.universalRouter],
  });
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (allowed < amount || expiration <= now) {
    await send(ctx, {
      address: a.permit2,
      abi: permit2Abi,
      functionName: 'approve',
      args: [token, a.universalRouter, amount, now + 3600n],
    });
  }
}

/**
 * Exact-input swap on a graduated pool through PancakeSwap's Universal Router.
 * `nativeIn` sends BNB as value; otherwise the token is pulled through Permit2.
 */
export async function swapOnPool(ctx, { poolKey, zeroForOne, amountIn, amountOutMin, currencyIn, currencyOut, nativeIn }) {
  const input = encodePoolSwap({ poolKey, zeroForOne, amountIn, amountOutMin, currencyIn, currencyOut });
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
  if (!nativeIn) await ensurePermit2(ctx, currencyIn, amountIn);
  return send(ctx, {
    address: ctx.addresses.universalRouter,
    abi: universalRouterAbi,
    functionName: 'execute',
    args: [COMMAND_INFI_SWAP, [input], deadline],
    value: nativeIn ? amountIn : 0n,
  });
}
