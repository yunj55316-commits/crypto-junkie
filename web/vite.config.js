import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The portal never talks to an RPC from the browser directly by default: `/rpc` is proxied by
// this dev server (and by the rewrite in vercel.json in production), which keeps the browser
// origin out of the request and avoids CORS problems with public nodes. `/anvil` proxies a local
// fork used by `npm run demo`.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const bscRpc = env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com';
  const anvilRpc = env.ANVIL_RPC_URL || 'http://127.0.0.1:8545';

  const proxy = {
    '/rpc': { target: bscRpc, changeOrigin: true, rewrite: (p) => p.replace(/^\/rpc/, '') },
    '/anvil': { target: anvilRpc, changeOrigin: true, rewrite: (p) => p.replace(/^\/anvil/, '') },
    // The Pinata upload and token-metadata functions live in api/ and run under Vercel. Vite does
    // not serve them, so dev forwards /api to `npx vercel dev` (default 127.0.0.1:3000).
    '/api': { target: env.VERCEL_DEV_URL || 'http://127.0.0.1:3000', changeOrigin: true, rewrite: (p) => p },
  };
  for (const entry of Object.values(proxy)) {
    entry.configure = (instance) => {
      instance.on('proxyReq', (proxyReq) => {
        proxyReq.removeHeader('origin');
        proxyReq.removeHeader('referer');
      });
    };
  }

  return {
    plugins: [react()],
    server: { host: '0.0.0.0', port: 5173, allowedHosts: true, proxy },
    preview: { host: '0.0.0.0', port: 4173, allowedHosts: true, proxy },
  };
});
