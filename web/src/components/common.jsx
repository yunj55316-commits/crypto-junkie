import { useState } from 'react';
import { avatarGradient, fmtBnb, fmtNumber, fmtPrice, shortAddress } from '../lib/format.js';
import { PHASE } from '../lib/launchpad.js';
import { Link } from '../router.jsx';

// A logo is stored on chain as one gateway URL, but the bytes live on IPFS and any gateway can
// serve the same CID. Some networks cannot reach individual gateways (Cloudflare-fronted ones
// are commonly filtered), so a failed load is retried through others before giving up.
const IPFS_GATEWAY_FALLBACKS = ['https://ipfs.sintral.me', 'https://ipfs.filebase.io'];

export function TokenAvatar({ token, logo, symbol, size = 40 }) {
  const [attempt, setAttempt] = useState(0);
  const cid = /\/ipfs\/([A-Za-z0-9]+)/.exec(logo || '')?.[1];
  const sources = logo ? [logo, ...(cid ? IPFS_GATEWAY_FALLBACKS.map((gateway) => `${gateway}/ipfs/${cid}`) : [])] : [];
  const src = sources[attempt];
  if (src) {
    return (
      <img
        key={src}
        className="avatar"
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        onError={() => setAttempt(attempt + 1)}
      />
    );
  }
  return (
    <div className="avatar" style={{ width: size, height: size, background: avatarGradient(token) }}>
      {(symbol || '?').slice(0, 2)}
    </div>
  );
}

export function PhaseBadge({ phase, ready }) {
  if (phase === PHASE.PoolCreated) return <span className="badge graduated">Graduated</span>;
  if (phase === PHASE.Swept) return <span className="badge graduating">Creating pool</span>;
  if (phase === PHASE.Rescued) return <span className="badge rescued">Rescued</span>;
  if (ready) return <span className="badge graduating">Filled</span>;
  return <span className="badge live">On the curve</span>;
}

export function ProgressBar({ value }) {
  const pct = Math.max(0, Math.min(100, (value || 0) * 100));
  return (
    <div className="progress">
      <div className="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Sparkline({ points, height = 180 }) {
  if (!points || points.length < 2) return <div className="empty">No trades yet. The price moves on the first buy.</div>;
  const width = 720;
  const prices = points.map((point) => point.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const range = max - min || 1;
  const pad = 10;
  const coords = points.map((point, i) => {
    const x = pad + (i / (points.length - 1)) * (width - 2 * pad);
    const y = height - pad - ((point.price - min) / range) * (height - 2 * pad);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const up = prices[prices.length - 1] >= prices[0];
  return (
    <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Price history">
      <polyline
        fill="none"
        stroke={up ? 'var(--up)' : 'var(--down)'}
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}

export function Stat({ label, value, hint }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </div>
  );
}

export function TokenCard({ d }) {
  return (
    <Link to={`/token/${d.token}`} className="card token-card">
      <div className="row top">
        <TokenAvatar token={d.token} logo={d.logo} symbol={d.symbol} />
        <div className="grow">
          <div className="token-name">{d.name}</div>
          <div className="muted small ellipsis">
            ${d.symbol} · by {shortAddress(d.deployer)}
          </div>
        </div>
      </div>
      <p className="desc">{d.description || 'No description.'}</p>
      <ProgressBar value={d.progress} />
      <div className="row small muted">
        <span>
          {d.phase === PHASE.PoolCreated
            ? `pool ${fmtPrice(d.price)} BNB`
            : `${fmtBnb(d.realQuote, 3)} / ${fmtBnb(d.graduationThreshold, 0)} BNB`}
        </span>
        <span className="right">
          <PhaseBadge phase={d.phase} ready={d.readyToGraduate} />
        </span>
      </div>
      <div className="row small muted">
        <span>mcap {fmtNumber(d.marketCap, 2)} BNB</span>
        <span className="right">{(d.progress * 100).toFixed(d.progress >= 1 ? 0 : 1)}%</span>
      </div>
    </Link>
  );
}

export function Spinner({ label = 'Loading…' }) {
  return <div className="empty">{label}</div>;
}
