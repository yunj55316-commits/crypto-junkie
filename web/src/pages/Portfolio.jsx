import { useCallback, useEffect, useState } from 'react';
import { ADDRESSES, NATIVE_SYMBOL } from '../config.js';
import { PhaseBadge, TokenAvatar } from '../components/common.jsx';
import { claimEscrow, releaseBuybackVest, transferCreatorRecipient } from '../lib/actions.js';
import { publicClient } from '../lib/client.js';
import { errorMessage, fmtBnb, fmtTokens, shortAddress } from '../lib/format.js';
import { loadBalances, loadBuybackVest, loadEscrowBalance } from '../lib/launchpad.js';
import { Link } from '../router.jsx';
import { useLaunchpad, useToast, useWallet } from '../state.jsx';

export default function Portfolio() {
  const { details, lastUpdated, refresh } = useLaunchpad();
  const { wallet, txContext } = useWallet();
  const { push } = useToast();
  const [holdings, setHoldings] = useState([]);
  const [escrow, setEscrow] = useState(0n);
  const [vests, setVests] = useState([]);
  const [pending, setPending] = useState('');

  useEffect(() => {
    document.title = 'crypto_junkie · portfolio';
  }, []);

  const load = useCallback(async () => {
    if (!wallet.address) return;
    const account = wallet.address;
    const lower = account.toLowerCase();
    const tokens = details.map((d) => d.token);
    const [balances, escrowBalance] = await Promise.all([
      tokens.length ? loadBalances(publicClient, account, tokens) : Promise.resolve({ native: 0n, tokens: {} }),
      loadEscrowBalance(publicClient, ADDRESSES, account).catch(() => 0n),
    ]);
    setEscrow(escrowBalance);
    setHoldings(
      details
        .map((d) => ({ d, balance: balances.tokens[d.token] ?? 0n }))
        .filter((item) => item.balance > 0n),
    );
    const owned = details.filter((d) => d.buybackEnabled && (d.deployer.toLowerCase() === lower || d.creatorFeeRecipient.toLowerCase() === lower));
    const loaded = await Promise.all(
      owned.map((d) =>
        loadBuybackVest(publicClient, ADDRESSES, d.token)
          .then((vest) => ({ d, ...vest }))
          .catch(() => null),
      ),
    );
    setVests(loaded.filter((item) => item && item.totalLocked > 0n));
  }, [wallet.address, details]);

  useEffect(() => {
    load().catch(() => {});
  }, [load, lastUpdated]);

  async function run(key, fn, message) {
    if (!txContext) return;
    setPending(key);
    try {
      await fn();
      push(message, 'success');
      await refresh();
      await load();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setPending('');
    }
  }

  if (!wallet.address) {
    return <div className="empty">Connect a wallet to see your launches, holdings and fees.</div>;
  }

  const created = details.filter(
    (d) => d.deployer.toLowerCase() === wallet.address.toLowerCase() || d.creatorFeeRecipient.toLowerCase() === wallet.address.toLowerCase(),
  );

  return (
    <div className="portfolio">
      <div className="card">
        <div className="row">
          <h2>Portfolio</h2>
          <span className="right mono small">{wallet.address}</span>
        </div>
        <div className="stats">
          <div className="stat">
            <div className="stat-label">Claimable fees</div>
            <div className="stat-value">
              {fmtBnb(escrow)} {NATIVE_SYMBOL}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Launches</div>
            <div className="stat-value">{created.length}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Tokens held</div>
            <div className="stat-value">{holdings.length}</div>
          </div>
        </div>
        <button className="btn primary" onClick={() => run('claim', () => claimEscrow(txContext), 'Fees claimed.')} disabled={!txContext || escrow === 0n || pending !== ''}>
          {pending === 'claim' ? 'Confirm in wallet…' : 'Claim fees'}
        </button>
      </div>

      <div className="card">
        <h3>Holdings</h3>
        {holdings.length === 0 ? (
          <div className="empty">No tokens from this launchpad yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
            <thead>
              <tr>
                <th>Token</th>
                <th>Status</th>
                <th>Balance</th>
                <th>Curve liquidity</th>
              </tr>
            </thead>
            <tbody>
              {holdings.map(({ d, balance }) => (
                <tr key={d.token}>
                  <td>
                    <Link to={`/token/${d.token}`} className="row">
                      <TokenAvatar token={d.token} logo={d.logo} symbol={d.symbol} size={28} />
                      <span>
                        {d.name} <span className="muted">${d.symbol}</span>
                      </span>
                    </Link>
                  </td>
                  <td>
                    <PhaseBadge phase={d.phase} ready={d.readyToGraduate} />
                  </td>
                  <td>{fmtTokens(balance, d.decimals)}</td>
                  <td>
                    {fmtBnb(d.realQuote, 3)} {NATIVE_SYMBOL}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
            </div>
        )}
      </div>

      <div className="card">
        <h3>Your launches</h3>
        {created.length === 0 ? (
          <div className="empty">You have not launched a token yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
            <thead>
              <tr>
                <th>Token</th>
                <th>Fee recipient</th>
                <th>Creator tax</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {created.map((d) => (
                <tr key={d.token}>
                  <td>
                    <Link to={`/token/${d.token}`}>
                      {d.name} <span className="muted">${d.symbol}</span>
                    </Link>
                  </td>
                  <td>{shortAddress(d.creatorFeeRecipient)}</td>
                  <td>{(Number(d.creatorTaxBps) / 100).toFixed(2)}%</td>
                  <td className="right">
                    <button
                      className="btn ghost small"
                      onClick={() => {
                        const next = window.prompt('New creator fee recipient (0x…)', d.creatorFeeRecipient);
                        if (next) run(`recipient-${d.token}`, () => transferCreatorRecipient(txContext, { token: d.token, newRecipient: next }), 'Fee recipient updated.');
                      }}
                      disabled={pending !== ''}
                    >
                      Change recipient
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
            </div>
        )}
      </div>

      {vests.length > 0 ? (
        <div className="card">
          <h3>Buyback and lock</h3>
          <p className="muted small">Tokens bought back on the open market and released linearly over five years.</p>
          <div className="table-wrap">
            <table className="table">
            <thead>
              <tr>
                <th>Token</th>
                <th>Locked</th>
                <th>Released</th>
                <th>Releasable</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {vests.map((vest) => (
                <tr key={vest.d.token}>
                  <td>
                    {vest.d.name} <span className="muted">${vest.d.symbol}</span>
                  </td>
                  <td>{fmtTokens(vest.totalLocked, vest.d.decimals)}</td>
                  <td>{fmtTokens(vest.totalReleased, vest.d.decimals)}</td>
                  <td>{fmtTokens(vest.releasable, vest.d.decimals)}</td>
                  <td className="right">
                    <button
                      className="btn ghost small"
                      onClick={() => run(`vest-${vest.d.token}`, () => releaseBuybackVest(txContext, { token: vest.d.token }), 'Vested tokens released.')}
                      disabled={pending !== '' || vest.releasable === 0n}
                    >
                      Release
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
            </div>
        </div>
      ) : null}
    </div>
  );
}
