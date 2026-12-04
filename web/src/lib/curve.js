// Bonding-curve maths, mirroring CryptoJunkieBondingCurve.sol and CryptoJunkieBondingCurveMath.sol
// exactly (integer division, same rounding). All amounts are BigInt in the token's base units.

export const BPS = 10_000n;

const ceilDiv = (a, b) => (a + b - 1n) / b;

/** Constant-product output with no fee: floor(amountIn * reserveOut / (reserveIn + amountIn)). */
export function getAmountOut(amountIn, reserveIn, reserveOut) {
  if (amountIn === 0n || reserveIn === 0n || reserveOut === 0n) return 0n;
  return (amountIn * reserveOut) / (reserveIn + amountIn);
}

/** Inverse with the library's +1 rounding: floor(amountOut * reserveIn / (reserveOut - amountOut)) + 1. */
export function getAmountIn(amountOut, reserveIn, reserveOut) {
  if (amountOut === 0n || reserveIn === 0n || reserveOut <= amountOut) return 0n;
  return (amountOut * reserveIn) / (reserveOut - amountOut) + 1n;
}

/**
 * Quote a buy. Fees and the anti-snipe tax come off the quote leg first, then the net amount
 * moves the constant-product curve. When the buy would take more than the sellable allocation,
 * the contract clamps it to what is left and refunds the rest of `quoteIn`.
 *
 * @returns {{tokensOut: bigint, spent: bigint, refund: bigint, fee: bigint, tax: bigint, snipe: bigint}}
 */
export function quoteBuy({ quoteIn, quoteReserve, tokenReserve, sellable, feeBps, creatorTaxBps = 0n, snipeBps = 0n }) {
  const maxSnipe = BPS - feeBps - creatorTaxBps - 100n;
  if (snipeBps > maxSnipe) snipeBps = maxSnipe;

  let spent = quoteIn;
  let fee = (spent * feeBps) / BPS;
  let tax = (spent * creatorTaxBps) / BPS;
  let snipe = (spent * snipeBps) / BPS;
  let tokensOut = getAmountOut(spent - fee - tax - snipe, quoteReserve, tokenReserve);

  if (tokensOut > sellable) {
    tokensOut = sellable;
    const net = getAmountIn(sellable, quoteReserve, tokenReserve);
    const denom = BPS - feeBps - creatorTaxBps - snipeBps;
    spent = ceilDiv(net * BPS, denom);
    if (spent > quoteIn) spent = quoteIn;
    fee = (spent * feeBps) / BPS;
    tax = (spent * creatorTaxBps) / BPS;
    snipe = (spent * snipeBps) / BPS;
  }

  return { tokensOut, spent, refund: quoteIn - spent, fee, tax, snipe };
}

/**
 * Quote a sell. The gross quote is the constant-product output; the trade fee and the creator
 * tax are taken from it.
 *
 * @returns {{quoteOut: bigint, gross: bigint, fee: bigint, tax: bigint}}
 */
export function quoteSell({ tokensIn, quoteReserve, tokenReserve, feeBps, creatorTaxBps = 0n }) {
  const gross = getAmountOut(tokensIn, tokenReserve, quoteReserve);
  const fee = (gross * feeBps) / BPS;
  const tax = (gross * creatorTaxBps) / BPS;
  return { quoteOut: gross - fee - tax, gross, fee, tax };
}

/** The anti-snipe tax for a recipient right now: startBps >> ((elapsed * 14) / window). */
export function currentSnipeTaxBps({ startBps, windowSeconds, launchedAt, now, exempt = false }) {
  if (exempt || startBps === 0n) return 0n;
  const elapsed = BigInt(now) - launchedAt;
  if (elapsed < 0n || elapsed >= windowSeconds) return 0n;
  return startBps >> ((elapsed * 14n) / windowSeconds);
}

/** Spot price in quote units per token unit, as a Number. */
export function spotPrice(quoteReserve, tokenReserve) {
  if (tokenReserve === 0n) return 0;
  return Number(quoteReserve) / Number(tokenReserve);
}
