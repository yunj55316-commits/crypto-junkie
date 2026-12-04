#!/usr/bin/env node
// Prints the live state of a deployment: factory settings, every launch, its curve state and
// the wallet balances of the demo accounts.
//
//   node scripts/state.mjs                         uses the manifest the portal is pointed at
//   node scripts/state.mjs --rpc http://127.0.0.1:8545
import { createPublicClient, fallback, formatEther, http } from 'viem';
import { bsc, bscTestnet } from 'viem/chains';
import { parseArgs, root } from './lib.mjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const args = parseArgs();
const { default: manifest } = await import('../web/src/generated/deployment.js');
const chainId = Number(args.chain || manifest.chainId || 56);
const rpc = args.rpc || process.env.RPC_URL || (chainId === 31337 ? 'http://127.0.0.1:8545' : process.env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com');
const chain = chainId === 31337 ? { id: 31337, name: 'Local fork', nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } : chainId === 97 ? bscTestnet : bsc;
const client = createPublicClient({ chain, transport: fallback([http(rpc)]) });
const { loadFactoryState, loadLaunchDetails, scanLaunches, loadBalances } = await import('../web/src/lib/launchpad.js');
const { fmtBnb, fmtTokens } = await import('../web/src/lib/format.js');

const addresses = { ...manifest };
if (!addresses.factory) {
  console.error('No deployment in web/src/generated/deployment.js. Run `npm run deploy` or `npm run demo` first.');
  process.exit(1);
}

const head = await client.getBlockNumber();
const from = manifest.startBlock ? BigInt(manifest.startBlock) : head > 200_000n ? head - 200_000n : 0n;
const factory = await loadFactoryState(client, addresses);
console.log(`chain ${chainId} · block ${head} · rpc ${rpc}`);
console.log(`factory ${addresses.factory}`);
console.log(
  `  launch fee ${fmtBnb(factory.launchFee)} BNB · launches ${factory.launchEnabled ? 'enabled' : 'paused'} · configs ${factory.configCount} · ` +
    `snipe ${factory.snipeTaxStartBps} bps / ${factory.snipeTaxSeconds}s · max creator tax ${factory.maxCreatorTaxBps} bps · regime ${factory.foundationEnabled ? 'foundation' : 'legacy'}`,
);

const launches = await scanLaunches(client, addresses.factory, from, head);
console.log(`\n${launches.length} launch(es) since block ${from}`);
for (const launch of launches.reverse()) {
  const d = await loadLaunchDetails(client, addresses, launch);
  console.log(`\n  ${d.name} ($${d.symbol}) ${d.token}`);
  console.log(`    curve ${d.curve} · phase ${d.phase} · ${(d.progress * 100).toFixed(1)}% to graduation`);
  console.log(`    price ${d.price.toPrecision(6)} BNB · mcap ${d.marketCap.toFixed(2)} BNB · real quote ${fmtBnb(d.realQuote)} BNB`);
  console.log(`    supply ${fmtTokens(d.totalSupply, d.decimals, 0)} · sellable ${fmtTokens(d.sellable, d.decimals, 0)} · fee ${d.feeBps} bps + creator ${d.creatorTaxBps} bps`);
  if (d.pool) console.log(`    pool ${d.pool.poolId} · tick ${d.pool.tick}`);
}

if (Array.isArray(manifest.demoAccounts) && manifest.demoAccounts.length) {
  console.log('\ndemo wallets');
  const tokens = launches.map((launch) => launch.token);
  for (const [index, account] of manifest.demoAccounts.entries()) {
    const balances = await loadBalances(client, account.address, tokens);
    const held = tokens.filter((token) => balances.tokens[token] > 0n).length;
    console.log(`  #${index} ${account.address} · ${Number(formatEther(balances.native)).toFixed(3)} BNB · holds ${held} token(s)`);
  }
}
console.log(`\n(${root})`);
