// Browser-side configuration. Everything chain-specific comes from the deployment manifest that
// scripts/deploy.mjs (or scripts/demo.mjs) writes into src/generated/deployment.json.
import deployment from './generated/deployment.js';

const env = import.meta.env ?? {};

export const CHAIN_ID = Number(env.VITE_CHAIN_ID || deployment.chainId || 56);
export const IS_LOCAL_FORK = CHAIN_ID === 31337;
export const NATIVE_SYMBOL = 'BNB';

// Relative by default: the dev server (and vercel.json in production) proxies /rpc upstream.
export const RPC_URL =
  env.VITE_RPC_URL || (IS_LOCAL_FORK ? `${globalThis.location?.origin ?? ''}/anvil` : `${globalThis.location?.origin ?? ''}/rpc`);
export const RPC_FALLBACK_URL =
  env.VITE_RPC_FALLBACK_URL || (IS_LOCAL_FORK ? '' : 'https://bsc-rpc.publicnode.com');

export const CHAIN_NAME =
  CHAIN_ID === 56 ? 'BNB Smart Chain' : CHAIN_ID === 97 ? 'BSC Testnet' : IS_LOCAL_FORK ? 'Local BSC fork' : `Chain ${CHAIN_ID}`;

export const EXPLORER_URL =
  CHAIN_ID === 56 ? 'https://bscscan.com' : CHAIN_ID === 97 ? 'https://testnet.bscscan.com' : '';

// PancakeSwap Infinity singletons on BNB Smart Chain. A deployment on another chain overrides
// them through the manifest.
export const PANCAKESWAP = {
  poolManager: '0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b',
  positionManager: '0x55f4c8abA71A1e923edC303eb4fEfF14608cC226',
  vault: '0x238a358808379702088667322f80aC48bAd5e6c4',
  permit2: '0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768',
  universalRouter: '0xd9C500DfF816a1Da21A48A732d3498Bf09dc9AEB',
  quoter: '0xd0737C9762912dD34c3271197E362Aa736Df0926',
  wbnb: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  multicall3: '0xcA11bde05977b3631167028862bE2a173976CA11',
};

// Addresses of the deployed Crypto Junkie stack.
export const ADDRESSES = {
  factory: deployment.factory || '',
  router: deployment.router || '',
  hook: deployment.hook || '',
  feeEscrow: deployment.feeEscrow || '',
  locker: deployment.locker || '',
  buybackVault: deployment.buybackVault || '',
  foundationVault: deployment.foundationVault || '',
  launchDeployer: deployment.launchDeployer || '',
  graduationExecutor: deployment.graduationExecutor || '',
  ...PANCAKESWAP,
  ...(deployment.poolManager ? { poolManager: deployment.poolManager } : {}),
  ...(deployment.positionManager ? { positionManager: deployment.positionManager } : {}),
  ...(deployment.permit2 ? { permit2: deployment.permit2 } : {}),
};

export const DEPLOYMENT = deployment;
export const START_BLOCK = BigInt(deployment.startBlock || 0);
export const IS_CONFIGURED = Boolean(ADDRESSES.factory);

// Demo wallets exist only for a local fork: they are the public Anvil keys.
export const DEMO_ACCOUNTS = IS_LOCAL_FORK && Array.isArray(deployment.demoAccounts) ? deployment.demoAccounts : [];

export const SLIPPAGE_PRESETS_BPS = [50, 100, 300, 1000];
