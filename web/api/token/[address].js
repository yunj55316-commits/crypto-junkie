// GET /api/token/<address> — the token's metadata as a plain JSON document.
//
// Every launched token keeps its name, symbol, logo URL, description and socials on chain. CMC,
// Trust Wallet and the token-list ecosystem all want that in one machine-readable place, so this
// serves it from a stable, cacheable URL:
//
//   https://<portal>/api/token/0xToken
//
// The image is an IPFS gateway URL pinned through /api/upload, so it resolves for anyone.
import { createPublicClient, http, isAddress } from 'viem';
import { bsc, bscTestnet } from 'viem/chains';
import deployment from '../../src/generated/deployment.js';

const RPC_URL = process.env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com';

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
  { type: 'function', name: 'curve', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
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

// The logo string is immutable once the token is launched, and early launches pinned it to
// gateway.pinata.cloud. When a different gateway is configured, serve the same CID through it
// instead of repeating a host that may be unreachable for the caller. Only known IPFS gateway
// hosts are rewritten, so a logo hosted anywhere else is returned untouched.
// A token's logo is fixed in its constructor and cannot be changed afterwards, so a corrected
// image has to be served from here. Keyed by lowercase address: this endpoint and the portal's
// token list both read it, while `logoOnChain` still reports what the contract itself holds.
const LOGO_OVERRIDES = {
  '0x9a1bd58aa96a4d679d158b5d8e714f73c045c89d': 'QmcggfPZGzw7xMdWUMt86PAfmGE4CPqi82VngXC9rWiq3N',
  '0x36e3bc9ad06a798eea1b5b7f65f4197c6aed861f': 'QmcggfPZGzw7xMdWUMt86PAfmGE4CPqi82VngXC9rWiq3N',
};

// The curated CID is wrapped in the same gateway URL shape as an on-chain logo, so resolveLogo()
// rewrites both identically.
function overrideLogo(address) {
  const cid = LOGO_OVERRIDES[address.toLowerCase()];
  return cid ? `https://gateway.pinata.cloud/ipfs/${cid}` : '';
}

const GATEWAY_HOSTS = [
  'gateway.pinata.cloud',
  'ipfs.io',
  'dweb.link',
  'cloudflare-ipfs.com',
  'ipfs.filebase.io',
  'ipfs.sintral.me',
  'nftstorage.link',
  'w3s.link',
];

function resolveLogo(raw) {
  if (!raw) return '';
  const configured = (process.env.PINATA_GATEWAY || '').trim().replace(/\/+$/, '');
  if (!configured) return raw;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  const [root, cid] = url.pathname.split('/').filter(Boolean);
  if (root !== 'ipfs' || !cid) return raw;
  if (!/^(bafy|bafk|baef|Qm)[A-Za-z0-9]+$/.test(cid)) return raw;
  if (!GATEWAY_HOSTS.includes(url.hostname)) return raw;
  return `${configured}/ipfs/${cid}`;
}

const chainId = Number(deployment.chainId || 56);
const chain = chainId === 97 ? bscTestnet : bsc;
const explorer = chainId === 97 ? 'https://testnet.bscscan.com' : 'https://bscscan.com';

const client = createPublicClient({ chain, transport: http(RPC_URL) });

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('cache-control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
  res.end(JSON.stringify(body, null, 2));
};

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return json(res, 405, { error: 'GET only.' });
  }
  const address = req.query?.address;
  if (!address || !isAddress(address)) {
    return json(res, 400, { error: 'Pass a token address: /api/token/0x…' });
  }

  const token = { address, abi: tokenAbi };
  try {
    const [name, symbol, decimals, info, curve] = await Promise.all([
      client.readContract({ ...token, functionName: 'name' }),
      client.readContract({ ...token, functionName: 'symbol' }),
      client.readContract({ ...token, functionName: 'decimals' }),
      client.readContract({ ...token, functionName: 'getTokenInfo' }),
      client.readContract({ ...token, functionName: 'curve' }),
    ]);

    const [deployer, logo, description, socials] = info;
    const curated = overrideLogo(address);
    const displayLogo = resolveLogo(curated || logo);
    const links = Object.fromEntries(
      Object.entries(socials || {}).filter(([key, value]) => SOCIALS.some((s) => s.name === key) && value),
    );

    return json(res, 200, {
      chainId,
      address,
      type: 'ERC20',
      name,
      symbol,
      decimals: Number(decimals),
      logoURI: displayLogo,
      logo: displayLogo,
      image: displayLogo,
      logoSource: curated ? 'curated' : 'onchain',
      logoOnChain: logo || '',
      description: description || '',
      links,
      deployer,
      curve,
      explorer: `${explorer}/token/${address}`,
      launchpad: {
        factory: deployment.factory || '',
        site: process.env.PUBLIC_SITE_URL || '',
      },
    });
  } catch (err) {
    // A wrong address, an EOA or a token that is not from this launchpad all land here.
    return json(res, 404, {
      error: 'No launchpad token at that address on this chain.',
      detail: err.shortMessage || err.message,
    });
  }
}
