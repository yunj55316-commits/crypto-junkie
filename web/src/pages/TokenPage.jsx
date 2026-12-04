import { useCallback, useEffect, useMemo, useState } from 'react';
import { NATIVE_SYMBOL } from '../config.js';
import { PhaseBadge, ProgressBar, Sparkline, Stat, TokenAvatar } from '../components/common.jsx';
import PoolPanel from '../components/PoolPanel.jsx';
import TradePanel from '../components/TradePanel.jsx';
import { createGraduatedPool, graduate } from '../lib/actions.js';
import { publicClient } from '../lib/client.js';
import {
  errorMessage,
  explorerLink,
  fmtBnb,
  fmtBps,
  fmtNumber,
  fmtPrice,
  fmtTokens,
  shortAddress,
  timeAgo,
} from '../lib/format.js';
import { PHASE, PHASE_LABEL, loadTrades, priceSeries } from '../lib/launchpad.js';
import { useLaunchpad, useToast, useWallet } from '../state.jsx';
import { useRoute } from '../router.jsx';

const TRADE_LOOKBACK = 200_000n;

export default function TokenPage({ token }) {
  const { details, getDetails, fetchDetails, lastUpdated, refresh } = useLaunchpad();
  const { txContext } = useWallet();
  const { push } = useToast();
  const { navigate } = useRoute();
  const [trades, setTrades] = useState([]);
  const [pending, setPending] = useState(false);

  const cached = getDetails(token);
  const [d, setD] = useState(cached);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const fresh = await fetchDetails(token);
        if (cancelled) return;
        if (fresh) setD(fresh);
        else setFailed(true);
      } catch (err) {
        if (!cancelled) {
          setFailed(true);
          push(errorMessage(err), 'error');
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [token, fetchDetails, lastUpdated, push]);

  // Keep the freshly polled values from the context while the page is open.
  const live = cached && (!d || cached.blockNumber >= d.blockNumber) ? cached : d;

  useEffect(() => {
    if (live) document.title = `${live.name} (${live.symbol}) · crypto_junkie`;
  }, [live]);

  useEffect(() => {
    if (!live) return undefined;
    let cancelled = false;
    const latest = publicClient.getBlockNumber();
    Promise.all([latest, publicClient.getBlock({ blockTag: 'latest' })])
      .then(async ([head, block]) => {
        const from = live.blockNumber > head - TRADE_LOOKBACK ? live.blockNumber : head - TRADE_LOOKBACK;
        const logs = await loadTrades(publicClient, live.curve, from, head);
        if (!cancelled) setTrades(logs.map((trade) => ({ ...trade, timestamp: block.timestamp })));
      })
      .catch(() => {
        if (!cancelled) setTrades([]);
      });
    return () => {
      cancelled = true;
    };
  }, [live?.curve, live?.blockNumber, lastUpdated]);

  const series = useMemo(() => (live ? priceSeries(live, trades) : []), [live, trades]);

  const runGraduation = useCallback(
    async (step) => {
      if (!txContext || !live) return;
      setPending(true);
      try {
        if (step === 'graduate') await graduate(txContext, { token: live.token });
        else await createGraduatedPool(txContext, { token: live.token });
        push(step === 'graduate' ? 'Curve swept.' : 'PancakeSwap pool created.', 'success');
        await refresh();
      } catch (err) {
        push(errorMessage(err), 'error');
      } finally {
        setPending(false);
      }
    },
    [txContext, live, push, refresh],
  );

  if (failed && !live) {
    return (
      <div className="empty">
        <p>No launch found for {shortAddress(token)}.</p>
        <button className="btn" onClick={() => navigate('/')}>
          Back to explore
        </button>
      </div>
    );
  }
  if (!live) return <div className="empty">Loading token…</div>;

  const socials = Object.entries(live.socials || {}).filter(([, value]) => value);
  const needsSweep = live.readyToGraduate && !live.graduated;
  const needsPool = live.phase === PHASE.Swept;

  return (
    <div className="token-page">
      <div className="col">
        <div className="card">
          <div className="row">
            <TokenAvatar token={live.token} logo={live.logo} symbol={live.symbol} size={56} />
            <div className="grow">
              <h2>
                {live.name} <span className="muted">${live.symbol}</span>
              </h2>
              <div className="muted small">
                by{' '}
                <a href={explorerLink(live.deployer)} target="_blank" rel="noreferrer">
                  {shortAddress(live.deployer)}
                </a>{' '}
                · launched {timeAgo(live.launchedAt)} ·{' '}
                <a href={explorerLink(live.token)} target="_blank" rel="noreferrer">
                  {shortAddress(live.token)}
                </a>
              </div>
            </div>
            <PhaseBadge phase={live.phase} ready={live.readyToGraduate} />
          </div>
          {live.description ? <p className="desc">{live.description}</p> : null}
          {socials.length > 0 ? (
            <div className="chips">
              {socials.map(([name, value]) => (
                <a key={name} className="chip" href={value} target="_blank" rel="noreferrer">
                  {name}
                </a>
              ))}
            </div>
          ) : null}
        </div>

        <div className="card">
          <div className="row">
            <h3>{live.phase === PHASE.PoolCreated ? 'Pool price' : 'Curve price'}</h3>
            <span className="right price">{fmtPrice(live.price)} {NATIVE_SYMBOL}</span>
          </div>
          <Sparkline points={series} />
          <div className="stats">
            <Stat label="Market cap" value={`${fmtNumber(live.marketCap, 2)} ${NATIVE_SYMBOL}`} />
            <Stat label="Curve liquidity" value={`${fmtBnb(live.realQuote, 3)} ${NATIVE_SYMBOL}`} />
            <Stat label="Supply" value={fmtTokens(live.totalSupply, live.decimals, 0)} />
            <Stat label="Trades" value={trades.length} />
          </div>
          <div className="row small muted">
            <span>
              {live.phase === PHASE.PoolCreated
                ? 'Graduated. Liquidity is locked in the PancakeSwap Infinity position.'
                : `${fmtBnb(live.realQuote, 3)} of ${fmtBnb(live.graduationThreshold, 0)} ${NATIVE_SYMBOL} to graduation`}
            </span>
            <span className="right">{(live.progress * 100).toFixed(1)}%</span>
          </div>
          <ProgressBar value={live.progress} />
        </div>

        {needsSweep || needsPool ? (
          <div className="card notice">
            <h3>{needsSweep ? 'The curve is full' : 'The curve is swept'}</h3>
            <p className="small">
              {needsSweep
                ? 'The final buy did not run the automatic sweep. Anyone can run it now.'
                : 'Anyone can create the PancakeSwap Infinity pool now. The launchpad mints a full-range position and locks it.'}
            </p>
            <button className="btn primary" onClick={() => runGraduation(needsSweep ? 'graduate' : 'pool')} disabled={!txContext || pending}>
              {pending ? 'Confirm in wallet…' : needsSweep ? 'Sweep the curve' : 'Create the pool'}
            </button>
          </div>
        ) : null}

        <div className="card">
          <h3>Trades</h3>
          {trades.length === 0 ? (
            <div className="empty">No trades yet.</div>
          ) : (
            <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Side</th>
                  <th>Account</th>
                  <th>{NATIVE_SYMBOL}</th>
                  <th>{live.symbol}</th>
                  <th>Fee</th>
                </tr>
              </thead>
              <tbody>
                {[...trades].reverse().slice(0, 50).map((trade) => (
                  <tr key={`${trade.transactionHash}-${trade.logIndex}`}>
                    <td className={trade.type === 'buy' ? 'up' : 'down'}>{trade.type}</td>
                    <td>
                      <a href={explorerLink(trade.who)} target="_blank" rel="noreferrer">
                        {shortAddress(trade.who)}
                      </a>
                    </td>
                    <td>{fmtBnb(trade.quote, 4)}</td>
                    <td>{fmtTokens(trade.tokens, live.decimals)}</td>
                    <td>{fmtBnb(trade.fee, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>

        <div className="card">
          <h3>Details</h3>
          <dl className="details">
            <dt>Status</dt>
            <dd>{PHASE_LABEL[live.phase] ?? 'Unknown'}</dd>
            <dt>Curve</dt>
            <dd>
              <a href={explorerLink(live.curve)} target="_blank" rel="noreferrer">
                {shortAddress(live.curve)}
              </a>
            </dd>
            <dt>Trade fee</dt>
            <dd>{fmtBps(live.feeBps)}</dd>
            <dt>Creator tax</dt>
            <dd>{fmtBps(live.creatorTaxBps)}</dd>
            <dt>Anti-snipe</dt>
            <dd>
              {live.snipeTaxStartBps === 0n
                ? 'off'
                : `${fmtBps(live.snipeTaxStartBps)} decaying over ${live.snipeTaxSeconds.toString()} s`}
            </dd>
            <dt>Creator fees go to</dt>
            <dd>
              <a href={explorerLink(live.creatorFeeRecipient)} target="_blank" rel="noreferrer">
                {shortAddress(live.creatorFeeRecipient)}
              </a>
            </dd>
            <dt>Buyback and lock</dt>
            <dd>{live.buybackEnabled ? 'on' : 'off'}</dd>
            {live.pool ? (
              <>
                <dt>Pool id</dt>
                <dd className="mono small">{live.pool.poolId}</dd>
                <dt>Tick spacing</dt>
                <dd>{live.tickSpacing}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </div>

      <aside className="col side">
        {live.phase === PHASE.PoolCreated && live.pool ? <PoolPanel d={live} /> : <TradePanel d={live} />}
      </aside>
    </div>
  );
}
