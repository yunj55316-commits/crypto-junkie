import { useEffect, useMemo, useState } from 'react';
import { formatEther, formatUnits, parseEther } from 'viem';
import { NATIVE_SYMBOL, SLIPPAGE_PRESETS_BPS } from '../config.js';
import { buyOnCurve, sellOnCurve } from '../lib/actions.js';
import { publicClient } from '../lib/client.js';
import { BPS, currentSnipeTaxBps, quoteBuy, quoteSell } from '../lib/curve.js';
import { errorMessage, fmtBnb, fmtBps, fmtTokens, parseAmount, snipeWindowLeft } from '../lib/format.js';
import { loadBalances, loadSnipeExempt } from '../lib/launchpad.js';
import { useLaunchpad, useToast, useWallet } from '../state.jsx';

/** Buy and sell on the launchpad's own bonding curve. Nothing here touches PancakeSwap. */
export default function TradePanel({ d }) {
  const { wallet, txContext } = useWallet();
  const { refresh, lastUpdated } = useLaunchpad();
  const { push } = useToast();
  const [side, setSide] = useState('buy');
  const [amount, setAmount] = useState('');
  const [slippageBps, setSlippageBps] = useState(100);
  const [pending, setPending] = useState(false);
  const [balance, setBalance] = useState({ native: 0n, token: 0n });
  const [exempt, setExempt] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (!wallet.address) return undefined;
    let cancelled = false;
    loadBalances(publicClient, wallet.address, [d.token])
      .then(({ native, tokens }) => {
        if (!cancelled) setBalance({ native, token: tokens[d.token] ?? 0n });
      })
      .catch(() => {});
    loadSnipeExempt(publicClient, d.curve, wallet.address)
      .then((value) => {
        if (!cancelled) setExempt(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [wallet.address, d.token, d.curve, lastUpdated]);

  const windowLeft = snipeWindowLeft(d.launchedAt, d.snipeTaxSeconds);
  useEffect(() => {
    if (d.snipeTaxStartBps === 0n || windowLeft === 0) return undefined;
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, [d.snipeTaxStartBps, windowLeft]);

  const snipeBps = BigInt(currentSnipeTaxBps({
    startBps: d.snipeTaxStartBps,
    windowSeconds: d.snipeTaxSeconds,
    launchedAt: d.launchedAt,
    now,
    exempt,
  }));

  const quote = useMemo(() => {
    if (side === 'buy') {
      const quoteIn = parseAmount(amount);
      if (quoteIn === 0n) return null;
      return quoteBuy({
        quoteIn,
        quoteReserve: d.quoteReserve,
        tokenReserve: d.tokenReserve,
        sellable: d.sellable,
        feeBps: d.feeBps,
        creatorTaxBps: d.creatorTaxBps,
        snipeBps,
      });
    }
    const tokensIn = parseAmount(amount, d.decimals);
    if (tokensIn === 0n) return null;
    return quoteSell({
      tokensIn,
      quoteReserve: d.quoteReserve,
      tokenReserve: d.tokenReserve,
      feeBps: d.feeBps,
      creatorTaxBps: d.creatorTaxBps,
    });
  }, [side, amount, d.quoteReserve, d.tokenReserve, d.sellable, d.feeBps, d.creatorTaxBps, d.decimals, snipeBps]);

  const tradable = d.phase === 0 && !d.graduated && !d.readyToGraduate && d.isNativeQuote;

  function setMax() {
    if (side === 'buy') {
      const max = balance.native > parseEther('0.01') ? balance.native - parseEther('0.01') : 0n;
      setAmount(formatEther(max));
    } else {
      setAmount(formatUnits(balance.token, d.decimals));
    }
  }

  async function submit() {
    if (!txContext || !quote) return;
    setPending(true);
    try {
      const keep = BPS - BigInt(slippageBps);
      if (side === 'buy') {
        await buyOnCurve(txContext, {
          curve: d.curve,
          quoteIn: parseAmount(amount),
          minTokensOut: (quote.tokensOut * keep) / BPS,
          recipient: wallet.address,
          isNativeQuote: d.isNativeQuote,
        });
        push(`Bought ${fmtTokens(quote.tokensOut, d.decimals)} ${d.symbol}`, 'success');
      } else {
        await sellOnCurve(txContext, {
          curve: d.curve,
          token: d.token,
          tokensIn: parseAmount(amount, d.decimals),
          minQuoteOut: (quote.quoteOut * keep) / BPS,
          recipient: wallet.address,
        });
        push(`Sold for ${fmtBnb(quote.quoteOut)} ${NATIVE_SYMBOL}`, 'success');
      }
      setAmount('');
      await refresh();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="card panel">
      <div className="tabs">
        <button className={side === 'buy' ? 'active' : ''} onClick={() => setSide('buy')}>
          Buy
        </button>
        <button className={side === 'sell' ? 'active' : ''} onClick={() => setSide('sell')}>
          Sell
        </button>
      </div>

      <label className="field">
        <span className="field-label">
          {side === 'buy' ? `${NATIVE_SYMBOL} to spend` : `${d.symbol} to sell`}
          <button className="link" onClick={setMax} type="button">
            max
          </button>
        </span>
        <input
          inputMode="decimal"
          placeholder="0.0"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          disabled={!tradable}
        />
        <span className="field-hint">
          balance: {side === 'buy' ? `${fmtBnb(balance.native)} ${NATIVE_SYMBOL}` : `${fmtTokens(balance.token, d.decimals)} ${d.symbol}`}
        </span>
      </label>

      <div className="quote">
        {quote ? (
          side === 'buy' ? (
            <>
              <div className="row">
                <span>You receive</span>
                <strong>
                  {fmtTokens(quote.tokensOut, d.decimals)} {d.symbol}
                </strong>
              </div>
              <div className="row muted small">
                <span>Trade fee ({fmtBps(d.feeBps + d.creatorTaxBps)})</span>
                <span>
                  {fmtBnb(quote.fee + quote.tax)} {NATIVE_SYMBOL}
                </span>
              </div>
              {snipeBps > 0n ? (
                <div className="row warn small">
                  <span>Anti-snipe tax ({fmtBps(snipeBps)}, {windowLeft}s left)</span>
                  <span>
                    {fmtBnb(quote.snipe)} {NATIVE_SYMBOL}
                  </span>
                </div>
              ) : null}
              {quote.refund > 0n ? (
                <div className="row muted small">
                  <span>Refund (this buy fills the curve)</span>
                  <span>
                    {fmtBnb(quote.refund)} {NATIVE_SYMBOL}
                  </span>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="row">
                <span>You receive</span>
                <strong>
                  {fmtBnb(quote.quoteOut)} {NATIVE_SYMBOL}
                </strong>
              </div>
              <div className="row muted small">
                <span>Trade fee ({fmtBps(d.feeBps + d.creatorTaxBps)})</span>
                <span>
                  {fmtBnb(quote.fee + quote.tax)} {NATIVE_SYMBOL}
                </span>
              </div>
            </>
          )
        ) : (
          <div className="muted small">Enter an amount to see the quote.</div>
        )}
      </div>

      <div className="row small muted">
        <span>Max slippage</span>
        <span className="chips">
          {SLIPPAGE_PRESETS_BPS.map((bps) => (
            <button key={bps} type="button" className={`chip ${slippageBps === bps ? 'active' : ''}`} onClick={() => setSlippageBps(bps)}>
              {bps / 100}%
            </button>
          ))}
        </span>
      </div>

      {!tradable ? (
        <div className="notice small">
          {d.readyToGraduate || d.graduated
            ? 'The curve is full. Trading continues on the PancakeSwap pool once it is created.'
            : !d.isNativeQuote
              ? 'This launch is paired with an ERC-20 token. The portal only trades native-BNB pairs.'
              : 'Trading is closed for this launch.'}
        </div>
      ) : null}

      <button className="btn primary block" onClick={submit} disabled={!tradable || !quote || pending || !txContext}>
        {pending ? 'Confirm in wallet…' : !txContext ? 'Connect a wallet' : side === 'buy' ? `Buy ${d.symbol}` : `Sell ${d.symbol}`}
      </button>
      <p className="muted small center">Traded on the launchpad's own bonding curve. No DEX is involved until graduation.</p>
    </div>
  );
}
