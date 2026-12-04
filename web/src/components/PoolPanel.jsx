import { useEffect, useMemo, useState } from 'react';
import { formatEther, formatUnits, parseEther } from 'viem';
import { ADDRESSES, NATIVE_SYMBOL, SLIPPAGE_PRESETS_BPS } from '../config.js';
import { swapOnPool } from '../lib/actions.js';
import { publicClient } from '../lib/client.js';
import { BPS } from '../lib/curve.js';
import { errorMessage, fmtBnb, fmtPrice, fmtTokens, parseAmount } from '../lib/format.js';
import { loadBalances } from '../lib/launchpad.js';
import { poolSpotPrice, quotePoolSwap } from '../lib/pool.js';
import { useLaunchpad, useToast, useWallet } from '../state.jsx';

const ZERO = '0x0000000000000000000000000000000000000000';

/**
 * Trading after graduation: an exact-input swap on the token's PancakeSwap Infinity CL pool,
 * routed through PancakeSwap's Universal Router.
 */
export default function PoolPanel({ d }) {
  const { wallet, txContext } = useWallet();
  const { refresh, lastUpdated } = useLaunchpad();
  const { push } = useToast();
  const [side, setSide] = useState('buy');
  const [amount, setAmount] = useState('');
  const [slippageBps, setSlippageBps] = useState(100);
  const [pending, setPending] = useState(false);
  const [out, setOut] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [balance, setBalance] = useState({ native: 0n, token: 0n });

  const tokenIsCurrency0 = d.tokenIsCurrency0 ?? d.pool.poolKey.currency0.toLowerCase() === d.token.toLowerCase();
  const buy = side === 'buy';
  const currencyIn = buy ? ZERO : d.token;
  const currencyOut = buy ? d.token : ZERO;
  const zeroForOne = buy ? !tokenIsCurrency0 : tokenIsCurrency0;
  const inDecimals = buy ? 18 : d.decimals;
  const outDecimals = buy ? d.decimals : 18;
  const amountIn = parseAmount(amount, inDecimals);

  useEffect(() => {
    if (!wallet.address) return undefined;
    let cancelled = false;
    loadBalances(publicClient, wallet.address, [d.token])
      .then(({ native, tokens }) => {
        if (!cancelled) setBalance({ native, token: tokens[d.token] ?? 0n });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [wallet.address, d.token, lastUpdated]);

  useEffect(() => {
    if (amountIn === 0n) {
      setOut(null);
      return undefined;
    }
    let cancelled = false;
    setQuoting(true);
    const id = setTimeout(() => {
      quotePoolSwap(publicClient, ADDRESSES, { poolKey: d.pool.poolKey, zeroForOne, amountIn })
        .then((value) => {
          if (!cancelled) setOut(value);
        })
        .catch(() => {
          if (!cancelled) setOut(null);
        })
        .finally(() => {
          if (!cancelled) setQuoting(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [amountIn, d.pool.poolKey, zeroForOne, lastUpdated]);

  const price = useMemo(
    () => poolSpotPrice({ sqrtPriceX96: d.pool.sqrtPriceX96, tokenIsCurrency0, tokenDecimals: d.decimals, quoteDecimals: 18 }),
    [d.pool.sqrtPriceX96, tokenIsCurrency0, d.decimals],
  );

  function setMax() {
    if (buy) {
      const max = balance.native > parseEther('0.01') ? balance.native - parseEther('0.01') : 0n;
      setAmount(formatEther(max));
    } else {
      setAmount(formatUnits(balance.token, d.decimals));
    }
  }

  async function submit() {
    if (!txContext || amountIn === 0n) return;
    setPending(true);
    try {
      const minimum = out ? (out * (BPS - BigInt(slippageBps))) / BPS : 0n;
      await swapOnPool(txContext, {
        poolKey: d.pool.poolKey,
        zeroForOne,
        amountIn,
        amountOutMin: minimum,
        currencyIn,
        currencyOut,
        nativeIn: buy,
      });
      push(buy ? `Bought ${d.symbol} on PancakeSwap` : `Sold ${d.symbol} on PancakeSwap`, 'success');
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
      <p className="muted small">
        This token has graduated. Trades go to its PancakeSwap Infinity pool through the Universal Router.
        {buy ? ' Selling needs a Permit2 approval first.' : ''}
      </p>

      <label className="field">
        <span className="field-label">
          {buy ? `${NATIVE_SYMBOL} to spend` : `${d.symbol} to sell`}
          <button className="link" onClick={setMax} type="button">
            max
          </button>
        </span>
        <input inputMode="decimal" placeholder="0.0" value={amount} onChange={(event) => setAmount(event.target.value)} />
        <span className="field-hint">
          balance: {buy ? `${fmtBnb(balance.native)} ${NATIVE_SYMBOL}` : `${fmtTokens(balance.token, d.decimals)} ${d.symbol}`}
        </span>
      </label>

      <div className="quote">
        <div className="row">
          <span>You receive</span>
          <strong>
            {quoting ? '…' : out === null ? '–' : `${fmtTokens(out, outDecimals)} ${buy ? d.symbol : NATIVE_SYMBOL}`}
          </strong>
        </div>
        <div className="row muted small">
          <span>Pool price</span>
          <span>
            {fmtPrice(price)} {NATIVE_SYMBOL}
          </span>
        </div>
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

      <button className="btn primary block" onClick={submit} disabled={pending || !txContext || amountIn === 0n || out === null}>
        {pending ? 'Confirm in wallet…' : !txContext ? 'Connect a wallet' : buy ? `Buy ${d.symbol}` : `Sell ${d.symbol}`}
      </button>
    </div>
  );
}
