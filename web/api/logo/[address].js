// GET /api/logo/<address>.png — the token's logo, served from this domain.
//
// Token lists and DEX front ends fetch logos by URL, and an IPFS gateway URL is a poor one: it can
// be rate-limited, blocked on some networks, or slow on first load. Serving the bytes from here
// gives every consumer one stable, cacheable, CORS-friendly image URL on the launchpad's own
// domain, while the bytes still come from the pinned CID.
//
// If no gateway can be reached the request redirects to the gateway URL instead of failing, so a
// consumer still ends up with the image.
import { isAddress } from 'viem';
import deployment from '../../src/generated/deployment.js';
import { curatedLogo } from '../../src/lib/curatedLogos.js';

const chainId = Number(deployment.chainId || 56);
const RPC_URL = process.env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com';

const GATEWAYS = [
  (process.env.PINATA_GATEWAY || '').trim().replace(/\/+$/, ''),
  'https://ipfs.sintral.me',
  'https://ipfs.io',
].filter(Boolean);

async function onChainLogo(address) {
  const { createPublicClient, http } = await import('viem');
  const { bsc, bscTestnet } = await import('viem/chains');
  const client = createPublicClient({
    chain: chainId === 97 ? bscTestnet : bsc,
    transport: http(RPC_URL),
  });
  const info = await client.readContract({
    address,
    abi: [
      {
        type: 'function',
        name: 'getTokenInfo',
        stateMutability: 'view',
        inputs: [],
        outputs: [
          { name: 'tokenDeployer', type: 'address' },
          { name: 'tokenLogo', type: 'string' },
          { name: 'tokenDescription', type: 'string' },
          {
            name: 'tokenSocials',
            type: 'tuple',
            components: [
              { name: 'twitter', type: 'string' },
              { name: 'telegram', type: 'string' },
              { name: 'discord', type: 'string' },
              { name: 'website', type: 'string' },
              { name: 'farcaster', type: 'string' },
            ],
          },
        ],
      },
    ],
    functionName: 'getTokenInfo',
  });
  return (info && info[1]) || '';
}

const cidOf = (url) => /\/ipfs\/([A-Za-z0-9]+)/.exec(url || '')?.[1] || '';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD');
    res.statusCode = 405;
    return res.end('GET only.');
  }

  const address = req.query?.address;
  if (!address || !isAddress(address)) {
    res.statusCode = 400;
    return res.end('Pass a token address: /api/logo/<address>.png');
  }

  let logo = curatedLogo(address);
  if (!logo) {
    try {
      logo = await onChainLogo(address);
    } catch {
      logo = '';
    }
  }

  if (!logo) {
    res.statusCode = 404;
    return res.end('No logo for that token.');
  }

  const cid = cidOf(logo);
  if (!cid) {
    // Hosted somewhere other than IPFS — hand the caller straight to it.
    res.statusCode = 302;
    res.setHeader('location', logo);
    return res.end();
  }

  for (const gateway of GATEWAYS) {
    try {
      const upstream = await fetch(`${gateway}/ipfs/${cid}`);
      if (!upstream.ok) continue;
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (!bytes.length) continue;
      res.statusCode = 200;
      res.setHeader('content-type', upstream.headers.get('content-type') || 'image/png');
      res.setHeader('content-length', String(bytes.length));
      res.setHeader('access-control-allow-origin', '*');
      // The bytes behind a CID never change, so this can be cached hard.
      res.setHeader('cache-control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000');
      return res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch {
      // try the next gateway
    }
  }

  res.statusCode = 302;
  res.setHeader('location', `${GATEWAYS[0]}/ipfs/${cid}`);
  res.end();
}
