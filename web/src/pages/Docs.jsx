import { useEffect } from 'react';
import { NATIVE_SYMBOL } from '../config.js';
import { fmtBnb, fmtBps } from '../lib/format.js';
import { useLaunchpad } from '../state.jsx';

export default function Docs() {
  const { factory } = useLaunchpad();
  const config = factory?.config;

  useEffect(() => {
    document.title = 'crypto_junkie · how it works';
  }, []);

  const curveFee = config ? Number(config.curveFeeBps) / 100 : 0.5;
  const poolFee = factory ? Number(factory.feePolicy.hookFeeBps) / 100 : 2;
  const protocolShare = factory ? Number(factory.feePolicy.protocolFeeShareBps) / 100 : 30;
  const buybackShare = factory ? Number(factory.feePolicy.buybackBurnBps) / 100 : 20;
  const threshold = config ? fmtBnb(config.graduationThreshold, 0) : '15';
  const phantom = config ? fmtBnb(config.phantomQuote, 0) : '6';

  return (
    <article className="docs">
      <h1>How crypto_junkie works</h1>
      <p className="lead">
        A token launched here does not start on a DEX. It starts on a bonding curve that belongs to the launchpad, and
        it graduates into a PancakeSwap Infinity pool once enough real liquidity has been raised.
      </p>

      <h2>1. Launch</h2>
      <p>
        Anyone pays the launch fee ({factory ? fmtBnb(factory.launchFee, 3) : '0.002'} {NATIVE_SYMBOL}) and supplies a
        name, symbol, description and optional links. The launchpad deploys two contracts in one transaction: the token
        with a fixed supply, and its own curve. The launcher can attach a first buy, which lands in the same
        transaction, before anyone else can trade.
      </p>

      <h2>2. Trade on the curve</h2>
      <p>
        The curve is a constant-product market maker. Its pricing reserves are a virtual {phantom} {NATIVE_SYMBOL} plus
        the real {NATIVE_SYMBOL} collected so far, against the tokens it still holds. Buying adds {NATIVE_SYMBOL} and
        removes tokens; selling does the reverse. The price rises as the curve fills, so the first buyers get the lowest
        price.
      </p>
      <pre className="formula">tokensOut = netBnb × tokens / (quoteReserve + netBnb)</pre>
      <p>
        Every trade on the curve pays a {curveFee}% fee, plus the creator's own tax if the launch has one. In the
        standard regime {protocolShare}% of that fee goes to the protocol, {buybackShare}% of what is left buys the
        token off the curve and locks it in a five-year vest, and the rest goes to the creator. Revenue for the
        protocol and the creator accrues in a shared escrow and is claimed from the Portfolio page.
      </p>
      <p>
        For the first {factory ? factory.snipeTaxSeconds.toString() : '15'} seconds after launch, buys pay an extra
        anti-snipe tax that starts at {factory ? fmtBps(factory.snipeTaxStartBps) : '99%'} and halves fourteen times
        across the window. It exists so a bot cannot buy the first block at the launch price. The launcher and the
        creator fee recipient are exempt by default.
      </p>

      <h2>3. Graduate</h2>
      <p>
        When the curve holds {threshold} {NATIVE_SYMBOL} of real liquidity, it is full: the last tokens on the curve
        have been sold at the terminal price. The final buy sweeps the curve automatically. Anyone can then call
        create-pool, which creates the token's PancakeSwap Infinity pool at that terminal price, mints a full-range
        liquidity position and locks it in the launchpad's locker. The liquidity cannot be removed, so the pool stays
        tradable forever.
      </p>

      <h2>4. Trade on PancakeSwap</h2>
      <p>
        After graduation the token trades on its own PancakeSwap Infinity pool. The portal routes those swaps through
        PancakeSwap's Universal Router, so the liquidity is the same one any other PancakeSwap interface sees. The
        launchpad's hook takes {poolFee}% of every swap, plus the creator's tax, and splits it the same way. Selling
        from the portal needs a one-time Permit2 approval.
      </p>

      <h2>What the owner can and cannot do</h2>
      <ul>
        <li>The owner can pause new launches, change the launch fee and add launch configurations.</li>
        <li>The owner can change the protocol's share of trading fees and the buyback burn rate.</li>
        <li>The owner cannot mint tokens, take the locked liquidity or change a launch's economics after it exists.</li>
        <li>Each launch freezes its own economics when it is created. A launcher pins the terms they were quoted, so a later change cannot alter their launch.</li>
      </ul>

      <h2>Reading a token page</h2>
      <ul>
        <li>
          <strong>Progress bar</strong>: real {NATIVE_SYMBOL} in the curve against the graduation threshold.
        </li>
        <li>
          <strong>On the curve / Graduated</strong>: whether trades execute on the launchpad curve or on PancakeSwap.
        </li>
        <li>
          <strong>Anti-snipe tax</strong>: shown on the buy quote while the launch window is open.
        </li>
        <li>
          <strong>Creator tax</strong>: the launcher's own fee on every trade, capped by the factory.
        </li>
      </ul>
    </article>
  );
}
