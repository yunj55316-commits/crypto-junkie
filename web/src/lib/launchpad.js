// Read side of the launchpad: factory state, launched tokens, curve state and trade history.
// Every function takes a viem public client and the address book, so the same code runs in the
// browser and in the Node scripts.
import { zeroAddress } from 'viem';
import { abis } from '../abis/index.js';
import { clPoolManagerAbi, erc20Abi } from './external.js';
import { poolSpotPrice } from './pool.js';

// A token's logo is immutable on chain, so a corrected image for an existing launch is served from
// here. Keyed by lowercase address; /api/token/<address> reads the same list, so the portal and the
// published metadata agree.
const CURATED_LOGOS = {
  '0x9a1bd58aa96a4d679d158b5d8e714f73c045c89d': 'https://ipfs.sintral.me/ipfs/QmcggfPZGzw7xMdWUMt86PAfmGE4CPqi82VngXC9rWiq3N',
  '0x36e3bc9ad06a798eea1b5b7f65f4197c6aed861f': 'https://ipfs.sintral.me/ipfs/QmcggfPZGzw7xMdWUMt86PAfmGE4CPqi82VngXC9rWiq3N',
};

function curatedLogo(address) {
  return CURATED_LOGOS[String(address || '').toLowerCase()] || '';
}

export const PHASE = { NotGraduated: 0, Swept: 1, PoolCreated: 2, Rescued: 3 };
export const PHASE_LABEL = ['Bonding curve', 'Graduating', 'Graduated', 'Rescued'];

const factoryAbi = abis.CryptoJunkieLaunchFactory;
const curveAbi = abis.CryptoJunkieBondingCurve;
const tokenAbi = abis.CryptoJunkieLauncherToken;
const hookAbi = abis.CryptoJunkieMemeHook;

const eventOf = (abi, name) => abi.find((item) => item.type === 'event' && item.name === name);
export const tokenLaunchedEvent = eventOf(factoryAbi, 'TokenLaunched');
export const poolGraduatedEvent = eventOf(factoryAbi, 'PoolGraduated');
export const curveBuyEvent = eventOf(curveAbi, 'CurveBuy');
export const curveSellEvent = eventOf(curveAbi, 'CurveSell');

// viem decodes uint8/uint16/uint24 as numbers and wider integers as BigInt. Everything the
// portal does arithmetic on is normalised to BigInt here, so callers never have to care.
const big = (value) => BigInt(value);

const factory = (a) => ({ address: a.factory, abi: factoryAbi });
const hook = (a) => ({ address: a.hook, abi: hookAbi });

/** Global settings of the deployed stack. */
export async function loadFactoryState(client, a) {
  const [launchFee, launchEnabled, configCount, snipeTaxStartBps, snipeTaxSeconds, maxCreatorTaxBps, feePolicy, foundationPolicy, protocolFeeRecipient, feeSweepOperator] =
    await Promise.all([
      client.readContract({ ...factory(a), functionName: 'launchFee' }),
      client.readContract({ ...factory(a), functionName: 'launchEnabled' }),
      client.readContract({ ...factory(a), functionName: 'launchConfigCount' }),
      client.readContract({ ...factory(a), functionName: 'snipeTaxStartBps' }),
      client.readContract({ ...factory(a), functionName: 'snipeTaxSeconds' }),
      client.readContract({ ...factory(a), functionName: 'maxCreatorTaxBps' }),
      client.readContract({ ...hook(a), functionName: 'currentFeePolicy' }),
      client.readContract({ ...hook(a), functionName: 'currentFoundationFeePolicy' }),
      client.readContract({ ...hook(a), functionName: 'protocolFeeRecipient' }),
      client.readContract({ ...hook(a), functionName: 'feeSweepOperator' }),
    ]);
  const config = configCount > 0n ? await client.readContract({ ...factory(a), functionName: 'getLaunchConfig', args: [0n] }) : null;
  const foundationEnabled = foundationPolicy.foundationVault !== zeroAddress;
  return {
    launchFee: big(launchFee),
    launchEnabled,
    configCount: big(configCount),
    snipeTaxStartBps: big(snipeTaxStartBps),
    snipeTaxSeconds: big(snipeTaxSeconds),
    maxCreatorTaxBps: big(maxCreatorTaxBps),
    feePolicy: {
      ...feePolicy,
      protocolFeeShareBps: big(feePolicy.protocolFeeShareBps),
      buybackBurnBps: big(feePolicy.buybackBurnBps),
      hookFeeBps: big(feePolicy.hookFeeBps),
      maxInternalPriceImpactBps: big(feePolicy.maxInternalPriceImpactBps),
    },
    foundationPolicy: {
      ...foundationPolicy,
      destinationBps: big(foundationPolicy.destinationBps),
      platformBps: big(foundationPolicy.platformBps),
      creatorBps: big(foundationPolicy.creatorBps),
      buybackBps: big(foundationPolicy.buybackBps),
    },
    foundationEnabled,
    protocolFeeRecipient,
    feeSweepOperator,
    config: config
      ? {
          ...config,
          supply: big(config.supply),
          curveFeeBps: big(config.curveFeeBps),
          phantomQuote: big(config.phantomQuote),
          graduationThreshold: big(config.graduationThreshold),
        }
      : null,
  };
}

/**
 * Scans `TokenLaunched` logs between two blocks. The step size adapts to whatever the RPC
 * accepts, so public nodes with small `eth_getLogs` windows still work.
 */
export async function scanLaunches(client, factoryAddress, fromBlock, toBlock, onProgress) {
  const out = [];
  let from = fromBlock;
  let step = 20_000n;
  while (from <= toBlock) {
    const to = from + step - 1n > toBlock ? toBlock : from + step - 1n;
    try {
      const logs = await client.getLogs({ address: factoryAddress, event: tokenLaunchedEvent, fromBlock: from, toBlock: to });
      for (const log of logs) {
        out.push({
          token: log.args.token,
          curve: log.args.curve,
          deployer: log.args.deployer,
          pairToken: log.args.pairToken,
          configId: log.args.launchConfigId,
          graduationThreshold: log.args.graduationThreshold,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash,
          logIndex: log.logIndex,
        });
      }
      onProgress?.(to, toBlock);
      from = to + 1n;
    } catch (err) {
      if (step <= 500n) throw err;
      step /= 2n;
    }
  }
  return out;
}

export const launchKey = (launch) => `${launch.transactionHash}:${launch.logIndex}`;

/** Merges a cached list with freshly scanned launches, newest first. */
export function mergeLaunches(cached, fresh) {
  const byKey = new Map();
  for (const launch of [...cached, ...fresh]) byKey.set(launchKey(launch), launch);
  return [...byKey.values()].sort((x, y) =>
    y.blockNumber === x.blockNumber ? Number(y.logIndex - x.logIndex) : Number(y.blockNumber - x.blockNumber),
  );
}

/** Everything the portal shows about one launch. */
export async function loadLaunchDetails(client, a, launch) {
  const curve = { address: launch.curve, abi: curveAbi };
  const token = { address: launch.token, abi: tokenAbi };
  const f = factory(a);
  const [
    name,
    symbol,
    decimals,
    totalSupply,
    info,
    reserves,
    sellable,
    reserved,
    launchSupply,
    realQuote,
    feeBalance,
    phantomQuote,
    feeBps,
    creatorTaxBps,
    graduated,
    readyToGraduate,
    launchedAt,
    snipeTaxStartBps,
    snipeTaxSeconds,
    toFoundation,
    buybackEnabled,
    isNativeQuote,
    record,
  ] = await Promise.all([
    client.readContract({ ...token, functionName: 'name' }),
    client.readContract({ ...token, functionName: 'symbol' }),
    client.readContract({ ...token, functionName: 'decimals' }),
    client.readContract({ ...token, functionName: 'totalSupply' }),
    client.readContract({ ...token, functionName: 'getTokenInfo' }),
    client.readContract({ ...curve, functionName: 'getReserves' }),
    client.readContract({ ...curve, functionName: 'sellableTokens' }),
    client.readContract({ ...curve, functionName: 'reservedTokens' }),
    client.readContract({ ...curve, functionName: 'launchSupply' }),
    client.readContract({ ...curve, functionName: 'realQuoteReserve' }),
    client.readContract({ ...curve, functionName: 'quoteFeeBalance' }),
    client.readContract({ ...curve, functionName: 'phantomQuote' }),
    client.readContract({ ...curve, functionName: 'feeBps' }),
    client.readContract({ ...curve, functionName: 'creatorTaxBps' }),
    client.readContract({ ...curve, functionName: 'graduated' }),
    client.readContract({ ...curve, functionName: 'readyToGraduate' }),
    client.readContract({ ...curve, functionName: 'launchedAt' }),
    client.readContract({ ...curve, functionName: 'snipeTaxStartBps' }),
    client.readContract({ ...curve, functionName: 'snipeTaxSeconds' }),
    client.readContract({ ...curve, functionName: 'toFoundation' }),
    client.readContract({ ...curve, functionName: 'buybackEnabled' }),
    client.readContract({ ...curve, functionName: 'isNativeQuote' }),
    client.readContract({ ...f, functionName: 'getLaunchedToken', args: [launch.token] }),
  ]);

  const [quoteReserve, tokenReserve] = reserves;
  const details = {
    ...launch,
    name,
    symbol,
    decimals,
    totalSupply: big(totalSupply),
    decimals: Number(decimals),
    logo: curatedLogo(launch.token) || info[1],
    description: info[2],
    socials: info[3],
    creatorFeeRecipient: record.creatorFeeRecipient,
    phase: Number(record.phase),
    poolFee: Number(record.poolFee),
    tickSpacing: Number(record.tickSpacing),
    graduationThreshold: big(record.graduationThreshold),
    quoteReserve: big(quoteReserve),
    tokenReserve: big(tokenReserve),
    sellable: big(sellable),
    reserved: big(reserved),
    launchSupply: big(launchSupply),
    realQuote: big(realQuote),
    feeBalance: big(feeBalance),
    phantomQuote: big(phantomQuote),
    feeBps: big(feeBps),
    creatorTaxBps: big(creatorTaxBps),
    graduated,
    readyToGraduate,
    launchedAt: big(launchedAt),
    snipeTaxStartBps: big(snipeTaxStartBps),
    snipeTaxSeconds: big(snipeTaxSeconds),
    toFoundation,
    buybackEnabled,
    isNativeQuote,
    pool: null,
  };
  details.price = tokenReserve > 0n ? Number(quoteReserve) / Number(tokenReserve) : 0;
  // price is in BNB per whole token, so the supply is counted in whole tokens.
  const wholeSupply = Number(totalSupply) / 10 ** Number(decimals);
  details.marketCap = details.price * wholeSupply;
  details.progress = record.graduationThreshold > 0n ? Math.min(1, Number(realQuote) / Number(record.graduationThreshold)) : 0;

  if (record.phase === PHASE.PoolCreated) {
    const [poolId, poolKey] = await Promise.all([
      client.readContract({ ...f, functionName: 'poolIdFor', args: [launch.token] }),
      client.readContract({ ...f, functionName: 'poolKeyFor', args: [launch.token] }),
    ]);
    const slot0 = await client.readContract({
      address: a.poolManager,
      abi: clPoolManagerAbi,
      functionName: 'getSlot0',
      args: [poolId],
    });
    details.pool = { poolId, poolKey, sqrtPriceX96: slot0[0], tick: slot0[1] };
    // The curve is empty after graduation, so the pool price is the token's price.
    const tokenIsCurrency0 = poolKey.currency0.toLowerCase() === launch.token.toLowerCase();
    details.tokenIsCurrency0 = tokenIsCurrency0;
    details.price = poolSpotPrice({
      sqrtPriceX96: slot0[0],
      tokenIsCurrency0,
      tokenDecimals: decimals,
      quoteDecimals: 18,
    });
    details.marketCap = details.price * wholeSupply;
    details.progress = 1;
  }
  return details;
}

/** Buy and sell history of one curve, oldest first. */
export async function loadTrades(client, curveAddress, fromBlock, toBlock) {
  const [buys, sells] = await Promise.all([
    client.getLogs({ address: curveAddress, event: curveBuyEvent, fromBlock, toBlock }),
    client.getLogs({ address: curveAddress, event: curveSellEvent, fromBlock, toBlock }),
  ]);
  const trades = [
    ...buys.map((log) => ({
      type: 'buy',
      who: log.args.recipient,
      quote: log.args.quoteIn,
      tokens: log.args.tokensOut,
      // CurveBuy reports the anti-snipe tax inside `fee`; the creator tax is separate.
      fee: log.args.fee + log.args.tax,
      blockNumber: log.blockNumber,
      logIndex: log.logIndex,
      transactionHash: log.transactionHash,
    })),
    ...sells.map((log) => ({
      type: 'sell',
      who: log.args.seller,
      quote: log.args.quoteOut,
      tokens: log.args.tokensIn,
      fee: log.args.fee + log.args.tax,
      blockNumber: log.blockNumber,
      logIndex: log.logIndex,
      transactionHash: log.transactionHash,
    })),
  ];
  return trades.sort((x, y) =>
    x.blockNumber === y.blockNumber ? Number(x.logIndex - y.logIndex) : Number(x.blockNumber - y.blockNumber),
  );
}

/** Spot price after each trade, starting from the launch price. */
export function priceSeries(details, trades) {
  let q = Number(details.launchSupply) > 0 ? Number(details.phantomQuote ?? 0n) : 0;
  let t = Number(details.launchSupply);
  const points = [{ blockNumber: details.blockNumber, price: t > 0 ? q / t : 0 }];
  for (const trade of trades) {
    if (trade.type === 'buy') {
      q += Number(trade.quote - trade.fee);
      t -= Number(trade.tokens);
    } else {
      q -= Number(trade.quote + trade.fee);
      t += Number(trade.tokens);
    }
    if (t > 0 && q > 0) points.push({ blockNumber: trade.blockNumber, price: q / t });
  }
  // Once the pool exists the curve is empty, so the pool's live price closes the series.
  if (details.pool && details.price > 0) {
    points.push({ blockNumber: (trades.at(-1)?.blockNumber ?? details.blockNumber) + 1n, price: details.price });
  }
  return points;
}

/** Native and token balances of one account. */
export async function loadBalances(client, account, tokens) {
  const [native, ...tokenBalances] = await Promise.all([
    client.getBalance({ address: account }),
    ...tokens.map((token) =>
      client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account] }).catch(() => 0n),
    ),
  ]);
  return { native, tokens: Object.fromEntries(tokens.map((token, i) => [token, tokenBalances[i]])) };
}

/** Claimable native revenue of one account in the shared fee escrow. */
export async function loadEscrowBalance(client, a, account) {
  return client.readContract({ address: a.feeEscrow, abi: abis.CryptoJunkieFeeEscrow, functionName: 'balanceOf', args: [account] });
}

/** The legacy buyback-and-lock vest of one token. */
export async function loadBuybackVest(client, a, token) {
  const vault = { address: a.buybackVault, abi: abis.CryptoJunkieBuybackVault };
  const [totalLocked, totalReleased, vestingStart, releasable] = await Promise.all([
    client.readContract({ ...vault, functionName: 'totalLocked', args: [token] }),
    client.readContract({ ...vault, functionName: 'totalReleased', args: [token] }),
    client.readContract({ ...vault, functionName: 'vestingStart', args: [token] }),
    client.readContract({ ...vault, functionName: 'releasable', args: [token] }),
  ]);
  return { totalLocked, totalReleased, vestingStart, releasable };
}

/** The snipe-tax exemption flag of one account on one curve. */
export async function loadSnipeExempt(client, curveAddress, account) {
  return client.readContract({ address: curveAddress, abi: curveAbi, functionName: 'snipeTaxExempt', args: [account] });
}
