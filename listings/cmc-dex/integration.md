# Crypto Junkie — on-chain integration surface

Everything a wallet, aggregator or CoinMarketCap DexScan team needs to list, price and trade
Crypto Junkie launches on BNB Smart Chain. No REST API, no API key, no Crypto Junkie
infrastructure: the events and view functions below are the whole supported surface.

Written to match the shape of `genius.fun/docs/integrate`, because CMC already ingests that
launchpad and this stack is a GPL-2.0-or-later fork of it deployed under a **different factory
address** — which is why it needs its own integration mapping even though the contracts match.

## Network and contracts

| | |
| --- | --- |
| Chain | BNB Smart Chain mainnet, `chainId 56` |
| Factory (venue) | `0x76348e0589c18cb878e38b906bd4b2300ec62d2d` |
| Launch deployer | `0x5ed725675c8b73ad3cd8e5d466d5718b701ffaf9` |
| Graduation executor | `0xaa379bf8b2e761ffad3e2494f72a0cdde53dea53` |
| Router (curve + pool swaps) | `0x2973fe5bbc3cd3e97e09102601557448798ca43d` |
| Fee escrow | `0x2553941724aed7adf7aab90e0280eee672d97da1` |
| Locker | `0x94c03226612f4382e5ad45287495dfa7676c19ed` |
| Buyback vault | `0x45676cbd4acaa8e300c7de9dc9b92718703b2140` |
| Pool hook (Infinity) | `0xc49eccdaf0b48fddac3c49b55c1be23a8eb47b87` |
| Compiler | solc 0.8.26, optimizer 200, viaIR, cancun |

All of the above are verified on BscScan.

## 1. Discovering a launch

`CryptoJunkieLaunchFactory` emits, once per token:

```solidity
event TokenLaunched(
    address indexed token,
    address indexed curve,
    address indexed deployer,
    address pairToken,          // quote asset: 0x0 for native BNB, or an ERC20
    uint256 launchConfigId,
    uint256 graduationThreshold // quote units, e.g. 15e18 for a BNB launch
);
```

**The `curve` address is the pair.** It is the contract that holds reserves, quotes prices and
emits trades — exactly how `0x765894b0bf666940f953d5e72191aaf92bc0900a` (a Genius curve) appears
on CMC DexScan as a BNB-pair market. A curve address never changes; there is no pool address to
resolve until graduation.

Token and curve are deployed by `CryptoJunkieLaunchDeployer` with CREATE2, then the curve is
wired to the token in `initialize()`. Both are verified per launch.

## 2. Pricing the curve

```solidity
function getReserves() external view returns (uint256 quoteReserve, uint256 tokenReserve);
function realQuoteReserve() external view returns (uint256); // excludes virtual quote and pending fees
function tokenReserve() external view returns (uint256);
function quoteReserve() external view returns (uint256);
```

`getReserves()` returns the **tradeable** reserves: `phantomQuote + trackedQuote − quoteFeeBalance
− creatorTaxBalance`, and `trackedTokens`. Price is constant product on those reserves:

```
price (quote per token) = quoteReserve / tokenReserve
```

Opening terms for the live configuration: `phantomQuote = 6 BNB`, supply `1,000,000,000`,
`graduationThreshold = 15 BNB`. Fees (0.5% curve fee plus a launch-window snipe tax) are charged
on top and excluded from the reserves, so `getReserves()` is the correct input for price, FDV and
liquidity — do not use the contract's token/quote balances, which include unswept fees.

## 3. Trades

```solidity
event CurveBuy(address indexed buyer, address indexed recipient, uint256 quoteIn, uint256 tokensOut, uint256 fee, uint256 tax);
event CurveSell(address indexed seller, address indexed recipient, uint256 tokensIn, uint256 quoteOut, uint256 fee, uint256 tax);
event SnipeTaxCharged(address indexed recipient, uint256 amount);
```

`quoteIn` / `quoteOut` are the traded amounts; `fee` and `tax` are reported separately because the
fee splits across protocol, buyback and creator while the tax is paid to the creator in full.
Volume should be computed from `quoteIn + quoteOut`, not from token balances.

## 4. Graduation

```solidity
event CurveCompleted(address recipient, uint256 quoteOut, uint256 tokenOut);   // on the curve
event PoolGraduated(address indexed token, uint256 positionId, uint256 tokenAmount, uint256 pairTokenAmount); // on the factory
```

When raised quote reaches `graduationThreshold`, the curve stops quoting and liquidity is seeded
into a **PancakeSwap Infinity** pool (singleton `PoolManager`
`0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b`), with the position deposited in `CryptoJunkieLaunchLocker`
(`0x94c03226612f4382e5ad45287495dfa7676c19ed`). Pools are `PoolId`-keyed entries inside the
singleton, not separate contracts — an indexer that only enumerates per-pool contracts will not see
post-graduation liquidity. Treat the curve as the pair until `PoolGraduated`, then switch to the
Infinity pool.

## 5. URLs

- Portal: <https://crypto-junkie.vercel.app>
- Per-token page: `https://crypto-junkie.vercel.app/#/token/<tokenAddress>`
- Launch page: `https://crypto-junkie.vercel.app/#/launch`
- Integration spec (public): `https://crypto-junkie.vercel.app/#/integrate`
- Metadata (name, symbol, logo, curve): `https://crypto-junkie.vercel.app/api/token/<tokenAddress>`
- Status: no status page exists yet.

## 6. Live example

| | |
| --- | --- |
| Token | `0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d` (Crypto Junkie, JUNKIE) |
| Curve (pair) | `0x2C1D73a7c59dE35585ba645169cFA274A8Ed782A` |
| Launched | via `CryptoJunkieLaunchAndBuy`, atomically with a 0.00004 BNB dev buy |
| Curve reserves | 6.00004 BNB / 999,993,366.71 JUNKIE → price 6.00008e-9 BNB |
| Graduation | 15 BNB (currently 0.00027%) |
| PancakeSwap V3 pool | `0x20D1ec91443b767E371C256d8499157f6641B425` (JUNKIE/WBNB, 0.25%, seeded at the curve price) |

The V3 pool above exists because CMC's DEX coverage is certain for V3 factory pools and, at the
time of writing, unverified for Infinity pools. It is a companion venue, not a replacement for the
curve.
