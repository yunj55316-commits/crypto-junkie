// Post-graduation trading on the PancakeSwap Infinity CL pool through PancakeSwap's Universal
// Router. The encodings were verified against the live deployment in
// contracts/test/CryptoJunkieLaunchpad.t.sol::test_GraduatedPoolSwapsThroughTheUniversalRouter.
import { concatHex, encodeAbiParameters, toHex } from 'viem';
import { POOL_KEY_COMPONENTS, clQuoterAbi } from './external.js';

// Universal Router command and Infinity Router actions.
export const COMMAND_INFI_SWAP = '0x10';
const ACTION_SETTLE = 0x0b;
const ACTION_CL_SWAP_EXACT_IN_SINGLE = 0x06;
const ACTION_TAKE_ALL = 0x0f;

/**
 * Builds the single INFI_SWAP input for an exact-input swap on one CL pool:
 *   SETTLE(currencyIn, amountIn, payerIsUser)      pull the input from the caller
 *   CL_SWAP_EXACT_IN_SINGLE(poolKey, zeroForOne, amountIn, amountOutMinimum, hookData)
 *   TAKE_ALL(currencyOut, amountOutMinimum)        send the whole output to the caller
 * Native BNB is currency address(0); the router settles it from msg.value.
 */
export function encodePoolSwap({ poolKey, zeroForOne, amountIn, amountOutMin, currencyIn, currencyOut }) {
  const actions = concatHex([
    toHex(ACTION_SETTLE, { size: 1 }),
    toHex(ACTION_CL_SWAP_EXACT_IN_SINGLE, { size: 1 }),
    toHex(ACTION_TAKE_ALL, { size: 1 }),
  ]);
  const settle = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'bool' }], [currencyIn, amountIn, true]);
  const swap = encodeAbiParameters(
    [
      { type: 'tuple', components: POOL_KEY_COMPONENTS },
      { type: 'bool' },
      { type: 'uint128' },
      { type: 'uint128' },
      { type: 'bytes' },
    ],
    [poolKey, zeroForOne, amountIn, amountOutMin, '0x'],
  );
  const take = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [currencyOut, amountOutMin]);
  return encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], [actions, [settle, swap, take]]);
}

/** Quotes an exact-input pool swap with the CL quoter (includes the launchpad hook's fee). */
export async function quotePoolSwap(client, a, { poolKey, zeroForOne, amountIn }) {
  const { result } = await client.simulateContract({
    address: a.quoter,
    abi: clQuoterAbi,
    functionName: 'quoteExactInputSingle',
    args: [{ poolKey, zeroForOne, exactAmount: amountIn, hookData: '0x' }],
  });
  return result[0];
}

/** Spot price of the token in quote units, from the pool's sqrtPriceX96. */
export function poolSpotPrice({ sqrtPriceX96, tokenIsCurrency0, tokenDecimals, quoteDecimals }) {
  if (!sqrtPriceX96 || sqrtPriceX96 === 0n) return 0;
  // currency1 per currency0 in base units, scaled by 1e36 to keep precision for tiny prices.
  const raw = Number((sqrtPriceX96 * sqrtPriceX96 * 10n ** 36n) / (1n << 192n)) / 1e36;
  if (raw === 0) return 0;
  const decimals = 10 ** (Number(tokenDecimals) - Number(quoteDecimals));
  return tokenIsCurrency0 ? raw * decimals : decimals / raw;
}
