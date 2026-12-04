import { useEffect, useRef, useState } from 'react';
import { CHAIN_NAME } from '../config.js';
import { shortAddress } from '../lib/format.js';
import { Link, useRoute } from '../router.jsx';
import { useLaunchpad, useWallet } from '../state.jsx';

const NAV = [
  { to: '/', label: 'Explore' },
  { to: '/launch', label: 'Launch' },
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/docs', label: 'How it works' },
  { to: '/integrate', label: 'Integrate' },
];

export default function Header() {
  const { path } = useRoute();
  const { wallet, connectInjected, connectDemo, disconnect, demoAccounts } = useWallet();
  const { factory } = useLaunchpad();
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    const onClick = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  return (
    <header className="header">
      <Link to="/" className="brand">
        <span className="brand-mark" aria-hidden="true" />
        crypto<span className="accent">_junkie</span>
      </Link>
      <nav className="nav">
        {NAV.map((item) => (
          <Link key={item.to} to={item.to} className={path === item.to ? 'active' : ''}>
            {item.label}
          </Link>
        ))}
      </nav>
      <div className="header-right">
        <span className={`pill ${factory?.launchEnabled ? 'ok' : 'warn'}`}>
          {CHAIN_NAME}
          {factory && !factory.launchEnabled ? ' · launches paused' : ''}
        </span>
        <div className="wallet" ref={menuRef}>
          <button className={wallet.address ? 'btn ghost' : 'btn'} onClick={() => setOpen((value) => !value)} disabled={wallet.connecting}>
            {wallet.connecting ? 'Connecting…' : wallet.address ? shortAddress(wallet.address) : 'Connect'}
          </button>
          {open ? (
            <div className="menu">
              {wallet.address ? (
                <>
                  <div className="menu-label">{wallet.mode === 'demo' ? 'Demo wallet' : 'Connected'}</div>
                  <div className="mono small">{wallet.address}</div>
                  <button
                    className="btn ghost block"
                    onClick={() => {
                      disconnect();
                      setOpen(false);
                    }}
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="btn block"
                    onClick={() => {
                      setOpen(false);
                      connectInjected();
                    }}
                  >
                    Browser wallet
                  </button>
                  {demoAccounts.length > 0 ? (
                    <>
                      <div className="menu-label">Demo wallets (local fork)</div>
                      {demoAccounts.map((account, index) => (
                        <button
                          key={account.address}
                          className="btn ghost block"
                          onClick={() => {
                            setOpen(false);
                            connectDemo(index);
                          }}
                        >
                          #{index} {shortAddress(account.address)}
                        </button>
                      ))}
                    </>
                  ) : null}
                  {wallet.error ? <div className="error small">{wallet.error}</div> : null}
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
