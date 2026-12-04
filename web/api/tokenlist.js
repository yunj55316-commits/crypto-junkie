// GET /api/tokenlist — every token launched through this factory, as a Uniswap Token List.
//
// Wallets, DEX front ends and aggregators that speak the Token List standard subscribe to a URL
// and re-read it, so a token launched here becomes discoverable with its name, symbol, decimals
// and logo as soon as the launch exists — nobody has to hand-build an entry per token.
//
// Directory listings — CoinMarketCap, CoinGecko, Trust Wallet's assets repo — still review each
// asset by hand. This endpoint covers the machine-readable half, which is the part a launchpad
// can make self-serve.
import { createPublicClient, http } from 'viem';
import { bsc, bscTestnet } from 'viem/chains';
import deployment from '../src/generated/deployment.js';
import { curatedLogo } from '../src/lib/curatedLogos.js';

const FACTORY = deployment.factory;
const START_BLOCK = BigInt(deployment.startBlock || 0);

const tokenLaunchedEvent = {
  type: 'event',
  name: 'TokenLaunched',
  inputs: [
    { name: 'token', type: 'address', indexed: true },
    { name: 'curve', type: 'address', indexed: true },
    { name: 'deployer', type: 'address', indexed: true },
    { name: 'pairToken', type: 'address', indexed: false },
    { name: 'launchConfigId', type: 'uint256', indexed: false },
    { name: 'graduationThreshold', type: 'uint256', indexed: false },
  ],
};

const SOCIALS = [
  { name: 'twitter', type: 'string' },
  { name: 'telegram', type: 'string' },
  { name: 'discord', type: 'string' },
  { name: 'website', type: 'string' },
  { name: 'farcaster', type: 'string' },
];

const tokenAbi = [
  { type: 'function', name: 'name', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  {
    type: 'function',
    name: 'getTokenInfo',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'tokenDeployer', type: 'address' },
      { name: 'tokenLogo', type: 'string' },
      { name: 'tokenDescription', type: 'string' },
      { name: 'tokenSocials', type: 'tuple', components: SOCIALS },
    ],
  },
];

const chainId = Number(deployment.chainId || 56);
const chain = chainId === 97 ? bscTestnet : bsc;

// Providers differ wildly in how wide an eth_getLogs window they accept, and the configured one
// may refuse outright, so scanning walks a short list of endpoints and uses the first that answers.
const RPC_URLS = [...new Set([process.env.BSC_RPC_URL, 'https://bsc-rpc.publicnode.com'].filter(Boolean))];
const clients = RPC_URLS.map((url) => createPublicClient({ chain, transport: http(url) }));
let active = null;


// Logo URLs are published on this domain so consumers fetch one stable, CORS-friendly image
// instead of depending on an IPFS gateway they may block.
function siteOrigin(req) {
  const configured = (process.env.PUBLIC_SITE_URL || '').trim().replace(/[/]+$/, '');
  if (configured) return configured;
  const host = (req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '';
  const proto = (req.headers && req.headers['x-forwarded-proto']) || 'https';
  return host ? proto + '://' + host : '';
}

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('cache-control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=1200');
  res.end(JSON.stringify(body, null, 2));
};

// Providers cap how wide an eth_getLogs window may be, so the step halves until the node accepts
// it. A provider that refuses even a small window is skipped for the next one.
async function scanWith(client, fromBlock, toBlock) {
  const logs = [];
  let from = fromBlock;
  let step = 5_000n;
  while (from <= toBlock) {
    const to = from + step - 1n > toBlock ? toBlock : from + step - 1n;
    try {
      logs.push(...(await client.getLogs({ address: FACTORY, event: tokenLaunchedEvent, fromBlock: from, toBlock: to })));
      from = to + 1n;
    } catch (err) {
      if (step <= 100n) throw err;
      step /= 2n;
    }
  }
  return logs;
}

async function scanLaunches(fromBlock, toBlock) {
  let lastError;
  for (const client of clients) {
    try {
      const logs = await scanWith(client, fromBlock, toBlock);
      active = client;
      return logs;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function describeBatch(addresses) {
  const client = active || clients[0];
  return Promise.all(
    addresses.map(async (address) => {
      const token = { address, abi: tokenAbi };
      const [name, symbol, decimals, info] = await Promise.all([
        client.readContract({ ...token, functionName: 'name' }),
        client.readContract({ ...token, functionName: 'symbol' }),
        client.readContract({ ...token, functionName: 'decimals' }),
        client.readContract({ ...token, functionName: 'getTokenInfo' }).catch(() => null),
      ]);
      const logo = curatedLogo(address) || (info && info[1]) || '';
      const entry = { chainId, address, name, symbol, decimals: Number(decimals) };
      if (logo) entry.logoURI = logo;
      return entry;
    }),
  );
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return json(res, 405, { error: 'GET only.' });
  }
  if (!FACTORY) return json(res, 503, { error: 'No factory deployed for this chain.' });

  try {
    const latest = await clients.reduce(
      (chainPromise, client) => chainPromise.catch(() => client.getBlockNumber()),
      Promise.reject(new Error('no endpoint configured')),
    );
    const logs = await scanLaunches(START_BLOCK, latest);

    // Oldest launch first, and one entry per token.
    const seen = new Set();
    const addresses = [];
    for (const log of logs) {
      const key = String(log.args.token).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        addresses.push(log.args.token);
      }
    }

    const tokens = [];
    for (let i = 0; i < addresses.length; i += 10) {
      tokens.push(...(await describeBatch(addresses.slice(i, i + 10))));
    }

    // Point every logo at this domain; the list stays valid even if a gateway misbehaves.
    const origin = siteOrigin(req);
    if (origin) {
      for (const token of tokens) {
        if (token.logoURI) token.logoURI = origin + '/api/logo/' + token.address + '.png';
      }
    }

    return json(res, 200, {
      name: 'Crypto Junkie Launches',
      timestamp: new Date().toISOString(),
      version: { major: 1, minor: 0, patch: tokens.length },
      logoURI: tokens.find((t) => t.logoURI)?.logoURI || '',
      keywords: ['launchpad', 'memecoin', 'bsc', 'crypto-junkie'],
      tokens,
    });
  } catch (err) {
    return json(res, 500, {
      error: 'Could not build the token list.',
      detail: err.shortMessage || err.message,
    });
  }
}
