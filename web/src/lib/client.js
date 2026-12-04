// viem clients. The public client batches reads through Multicall3; writes go through either
// the browser wallet (EIP-1193) or, on a local fork, one of the public Anvil keys.
import { createPublicClient, createWalletClient, custom, fallback, http } from 'viem';
import { bsc, bscTestnet } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { CHAIN_ID, IS_LOCAL_FORK, PANCAKESWAP, RPC_FALLBACK_URL, RPC_URL } from '../config.js';

export const localFork = {
  id: 31337,
  name: 'Local BSC fork',
  nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  contracts: { multicall3: { address: PANCAKESWAP.multicall3 } },
};

export const chain = IS_LOCAL_FORK ? localFork : CHAIN_ID === 97 ? bscTestnet : bsc;

const transports = [http(RPC_URL, { retryCount: 1 })];
if (RPC_FALLBACK_URL && RPC_FALLBACK_URL !== RPC_URL) transports.push(http(RPC_FALLBACK_URL, { retryCount: 1 }));

export const publicClient = createPublicClient({
  chain,
  transport: fallback(transports),
  batch: { multicall: { wait: 40 } },
});

export const injectedProvider = () => (typeof window !== 'undefined' ? window.ethereum : undefined);

export function createInjectedWalletClient() {
  const provider = injectedProvider();
  if (!provider) throw new Error('No browser wallet found');
  return createWalletClient({ chain, transport: custom(provider) });
}

export function createDemoWalletClient(privateKey) {
  return createWalletClient({ account: privateKeyToAccount(privateKey), chain, transport: http(RPC_URL) });
}
