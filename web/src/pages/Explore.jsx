import { useEffect, useMemo, useState } from 'react';
import { Spinner, TokenCard } from '../components/common.jsx';
import { fmtBnb, fmtBps, fmtNumber } from '../lib/format.js';
import { PHASE } from '../lib/launchpad.js';
import { useLaunchpad } from '../state.jsx';

const SORTS = {
  new: { label: 'Newest', compare: (a, b) => Number(b.blockNumber - a.blockNumber) },
  hot: { label: 'Closest to graduation', compare: (a, b) => b.progress - a.progress },
  mcap: { label: 'Market cap', compare: (a, b) => b.marketCap - a.marketCap },
};

export default function Explore() {
  const { status, error, details, factory, progress, refresh } = useLaunchpad();
  const config = factory?.config;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('new');

  useEffect(() => {
    document.title = 'crypto_junkie · explore';
  }, []);

  const list = useMemo(() => {
    const text = query.trim().toLowerCase();
    const filtered = details.filter((d) => {
      if (filter === 'curve' && (d.phase !== PHASE.NotGraduated || d.readyToGraduate)) return false;
      if (filter === 'graduated' && d.phase !== PHASE.PoolCreated) return false;
      if (!text) return true;
      return (
        d.name.toLowerCase().includes(text) ||
        d.symbol.toLowerCase().includes(text) ||
        d.token.toLowerCase().includes(text) ||
        d.deployer.toLowerCase().includes(text)
      );
    });
    return filtered.sort(SORTS[sort].compare);
  }, [details, query, filter, sort]);

  if (status === 'unconfigured') {
    return (
      <section className="hero">
        <h1>crypto_junkie</h1>
        <p>
          This portal is not connected to a deployment yet. Run <code>npm run deploy</code> against a local fork (or set the
          addresses in <code>web/src/generated/deployment.json</code>), then reload.
        </p>
      </section>
    );
  }

  return (
    <>
      <section className="hero">
        <h1>
          Trade the curve.
          <br />
          <span className="accent">Graduate to PancakeSwap.</span>
        </h1>
        <p>
          Every token starts on the launchpad's own bonding curve, priced by a constant-product formula with a virtual
          6&nbsp;BNB reserve. When the curve holds {config ? fmtBnb(config.graduationThreshold, 0) : '15'} BNB of real
          liquidity, the launchpad creates a PancakeSwap Infinity pool and locks the liquidity for good.
        </p>
        <div className="stats">
          <div className="stat">
            <div className="stat-label">Launch fee</div>
            <div className="stat-value">{factory ? `${fmtBnb(factory.launchFee, 3)} BNB` : '–'}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Curve fee</div>
            <div className="stat-value">{config ? fmtBps(config.curveFeeBps) : '–'}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Pool fee</div>
            <div className="stat-value">{factory ? fmtBps(factory.feePolicy.hookFeeBps) : '–'}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Total supply</div>
            <div className="stat-value">{config ? fmtNumber(Number(config.supply) / 1e18, 0) : '–'}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Launches</div>
            <div className="stat-value">{details.length}</div>
          </div>
        </div>
      </section>

      <section className="toolbar">
        <input className="search" placeholder="Search name, symbol or address" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="chips">
          {[
            ['all', 'All'],
            ['curve', 'On the curve'],
            ['graduated', 'Graduated'],
          ].map(([key, label]) => (
            <button key={key} className={`chip ${filter === key ? 'active' : ''}`} onClick={() => setFilter(key)}>
              {label}
            </button>
          ))}
        </div>
        <select value={sort} onChange={(event) => setSort(event.target.value)}>
          {Object.entries(SORTS).map(([key, { label }]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </section>

      {status === 'loading' ? (
        <Spinner label={progress ? `Scanning launches… block ${progress.done} of ${progress.end}` : 'Loading launches…'} />
      ) : null}
      {status === 'error' ? (
        <div className="card">
          <p className="error">Could not read the chain: {error}</p>
          <button className="btn" onClick={refresh}>
            Retry
          </button>
        </div>
      ) : null}

      {status === 'ready' && list.length === 0 ? (
        <div className="empty">{details.length === 0 ? 'No tokens have been launched yet. Be the first.' : 'Nothing matches that search.'}</div>
      ) : null}

      <section className="grid">
        {list.map((d) => (
          <TokenCard key={d.token} d={d} />
        ))}
      </section>
    </>
  );
}
