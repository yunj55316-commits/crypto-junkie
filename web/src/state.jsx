import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ADDRESSES, CHAIN_ID, CHAIN_NAME, DEMO_ACCOUNTS, EXPLORER_URL, IS_CONFIGURED, RPC_URL, START_BLOCK } from './config.js';
import { chain, createDemoWalletClient, createInjectedWalletClient, injectedProvider, publicClient } from './lib/client.js';
import { errorMessage } from './lib/format.js';
import { loadFactoryState, loadLaunchDetails, mergeLaunches, scanLaunches } from './lib/launchpad.js';

const MAX_DETAILS = 60;
const REFRESH_MS = 15_000;
const LOOKBACK_WITHOUT_START_BLOCK = 200_000n;
const BIGINT_FIELDS = ['graduationThreshold', 'blockNumber', 'configId'];

const LaunchpadContext = createContext(null);
const WalletContext = createContext(null);
const ToastContext = createContext(null);

/* ------------------------------------------------------------------ launches */

const cacheKey = `crypto-junkie:launches:${CHAIN_ID}:${ADDRESSES.factory}`;
const serialize = (launch) =>
  Object.fromEntries(Object.entries(launch).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]));
const deserialize = (launch) =>
  Object.fromEntries(Object.entries(launch).map(([key, value]) => [key, BIGINT_FIELDS.includes(key) ? BigInt(value) : value]));

function readCache() {
  try {
    const raw = globalThis.localStorage?.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { lastBlock: BigInt(parsed.lastBlock), launches: parsed.launches.map(deserialize) };
  } catch {
    return null;
  }
}

function writeCache(lastBlock, launches) {
  try {
    globalThis.localStorage?.setItem(
      cacheKey,
      JSON.stringify({ lastBlock: lastBlock.toString(), launches: launches.map(serialize) }),
    );
  } catch {
    // Storage full or unavailable: the portal still works, it just rescans next time.
  }
}

export function LaunchpadProvider({ children }) {
  const [state, setState] = useState({
    status: IS_CONFIGURED ? 'loading' : 'unconfigured',
    error: null,
    factory: null,
    launches: [],
    details: [],
    progress: null,
    lastUpdated: 0,
  });
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (!IS_CONFIGURED || busy.current) return;
    busy.current = true;
    try {
      const latest = await publicClient.getBlockNumber();
      let cached = readCache();
      if (cached && cached.lastBlock > latest) cached = null; // the chain was reset (new fork)
      const fromBlock = cached ? cached.lastBlock + 1n : START_BLOCK || (latest > LOOKBACK_WITHOUT_START_BLOCK ? latest - LOOKBACK_WITHOUT_START_BLOCK : 0n);
      const fresh = await scanLaunches(publicClient, ADDRESSES.factory, fromBlock, latest, (done, end) =>
        setState((prev) => ({ ...prev, progress: { done, end } })),
      );
      const launches = mergeLaunches(cached?.launches ?? [], fresh);
      writeCache(latest, launches);
      const factory = await loadFactoryState(publicClient, ADDRESSES);
      const details = (
        await Promise.all(
          launches.slice(0, MAX_DETAILS).map((launch) => loadLaunchDetails(publicClient, ADDRESSES, launch).catch(() => null)),
        )
      ).filter(Boolean);
      setState({ status: 'ready', error: null, factory, launches, details, progress: null, lastUpdated: Date.now() });
    } catch (err) {
      setState((prev) => ({ ...prev, status: prev.factory ? 'ready' : 'error', error: errorMessage(err), progress: null }));
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(id);
  }, [refresh]);

  const getDetails = useCallback(
    (token) => state.details.find((item) => item.token.toLowerCase() === token.toLowerCase()) ?? null,
    [state.details],
  );

  // Adds a launch the caller just created, so the token page can open before the next scan
  // picks it up. The periodic refresh still runs and fills in the full details.
  const registerLaunch = useCallback((launch) => {
    setState((prev) => ({ ...prev, launches: mergeLaunches(prev.launches, [launch]) }));
  }, []);

  const fetchDetails = useCallback(
    async (token) => {
      const launch = state.launches.find((item) => item.token.toLowerCase() === token.toLowerCase());
      if (!launch) return null;
      return loadLaunchDetails(publicClient, ADDRESSES, launch);
    },
    [state.launches],
  );

  const value = useMemo(
    () => ({ ...state, refresh, getDetails, fetchDetails, registerLaunch }),
    [state, refresh, getDetails, fetchDetails, registerLaunch],
  );
  return <LaunchpadContext.Provider value={value}>{children}</LaunchpadContext.Provider>;
}

export const useLaunchpad = () => useContext(LaunchpadContext);

/* -------------------------------------------------------------------- wallet */

async function switchChain(provider, chainId) {
  const hex = `0x${chainId.toString(16)}`;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (err) {
    if (err.code !== 4902) throw err;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: hex,
          chainName: CHAIN_NAME,
          nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
          rpcUrls: [RPC_URL],
          blockExplorerUrls: EXPLORER_URL ? [EXPLORER_URL] : [],
        },
      ],
    });
  }
}

const EMPTY_WALLET = { mode: null, address: null, client: null, error: null, connecting: false };

export function WalletProvider({ children }) {
  const [wallet, setWallet] = useState(EMPTY_WALLET);

  const connectInjected = useCallback(async () => {
    const provider = injectedProvider();
    if (!provider) {
      setWallet((prev) => ({ ...prev, error: 'No browser wallet found. Install one, or use a demo wallet on a local fork.' }));
      return;
    }
    setWallet((prev) => ({ ...prev, connecting: true, error: null }));
    try {
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      const current = Number(await provider.request({ method: 'eth_chainId' }));
      if (current !== CHAIN_ID) await switchChain(provider, CHAIN_ID);
      setWallet({ mode: 'injected', address: accounts[0], client: createInjectedWalletClient(), error: null, connecting: false });
    } catch (err) {
      setWallet((prev) => ({ ...prev, connecting: false, error: errorMessage(err) }));
    }
  }, []);

  const connectDemo = useCallback((index = 0) => {
    const account = DEMO_ACCOUNTS[index];
    if (!account) return;
    setWallet({ mode: 'demo', address: account.address, client: createDemoWalletClient(account.privateKey), error: null, connecting: false });
  }, []);

  const disconnect = useCallback(() => setWallet(EMPTY_WALLET), []);

  useEffect(() => {
    const provider = injectedProvider();
    if (!provider?.on) return undefined;
    const onAccounts = (accounts) =>
      setWallet((prev) =>
        prev.mode !== 'injected' ? prev : accounts.length ? { ...prev, address: accounts[0] } : EMPTY_WALLET,
      );
    const onChain = () => window.location.reload();
    provider.on('accountsChanged', onAccounts);
    provider.on('chainChanged', onChain);
    return () => {
      provider.removeListener?.('accountsChanged', onAccounts);
      provider.removeListener?.('chainChanged', onChain);
    };
  }, []);

  // What the action helpers need.
  const txContext = useMemo(
    () =>
      wallet.client && wallet.address
        ? { publicClient, walletClient: wallet.client, address: wallet.address, chain, addresses: ADDRESSES }
        : null,
    [wallet],
  );

  const value = useMemo(
    () => ({ wallet, txContext, connectInjected, connectDemo, disconnect, demoAccounts: DEMO_ACCOUNTS }),
    [wallet, txContext, connectInjected, connectDemo, disconnect],
  );
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export const useWallet = () => useContext(WalletContext);

/* -------------------------------------------------------------------- toasts */

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, kind = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => setToasts((prev) => prev.filter((toast) => toast.id !== id)), kind === 'error' ? 9000 : 5000);
  }, []);
  const value = useMemo(() => ({ toasts, push }), [toasts, push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.kind}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
