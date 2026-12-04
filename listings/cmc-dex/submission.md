# Submitting Crypto Junkie's curve to CoinMarketCap DexScan

## Why this, and not a token listing

CMC already renders a Genius.fun **bonding curve** as a live market:

<https://coinmarketcap.com/dexscan/bsc/0x765894b0bf666940f953d5e72191aaf92bc0900a>

That page is a token page ("USD𖼊", FDV $4K, liquidity $0.35, 24h volume $0.17, 4 holders) built
from on-chain data, labelled *"not verified by CoinMarketCap"* — an **unverified listing**, which
CMC's criteria describe as "DEX pair pages created through automated processes using on-chain
data but have not been reviewed by CMC".

The trivial size proves volume is not the gate. The gate is that **CMC has mapped the Genius.fun
factory as a venue**. Crypto Junkie runs the same contracts under a different factory
(`0x76348e0589c18cb878e38b906bd4b2300ec62d2d`), so CMC has no mapping for it and no page exists
for JUNKIE at all — the address just redirects to trending.

So the request to send is a **venue** request, not a token request.

## Which form

- Form: **2 – [New Listing] Add exchange**
  <https://support.coinmarketcap.com/hc/en-us/requests/new?ticket_form_id=360000493132>
- From: `yunj55316@gmail.com` (use a `cryptojunkie` domain address later — CMC prioritises
  requests from an exchange-domain email)
- Subject, in their required format:
  `Crypto Junkie - JUNKIE - Add exchange (BNB Chain launchpad, bonding-curve DEX)`

## Body to paste

```
Venue: Crypto Junkie (bonding-curve launchpad and DEX)
Chain: BNB Smart Chain, chainId 56
Website: https://crypto-junkie.vercel.app
Factory: 0x76348e0589c18cb878e38b906bd4b2300ec62d2d
Launch deployer: 0x5ed725675c8b73ad3cd8e5d466d5718b701ffaf9
Graduation executor: 0xaa379bf8b2e761ffad3e2494f72a0cdde53dea53

Crypto Junkie is a permissionless launchpad: each launch deploys a token and its own bonding-curve
contract via CREATE2. The curve is the market — it holds the quote reserves and emits every trade.
This is the same on-chain shape you already index for Genius.fun (e.g. curve
0x765894b0bf666940f953d5e72191aaf92bc0900a appears on DexScan), but under a different factory
address, so it needs its own venue mapping.

Pair discovery:  TokenLaunched(token, curve, deployer, pairToken, launchConfigId, graduationThreshold)
                 emitted by the factory; the `curve` address is the pair.
Pricing:         price = getReserves().quoteReserve / getReserves().tokenReserve (constant product;
                 reserves exclude virtual quote and pending fees).
Trades:          CurveBuy(buyer, recipient, quoteIn, tokensOut, fee, tax)
                 CurveSell(seller, recipient, tokensIn, quoteOut, fee, tax)
Graduation:      CurveCompleted(...) on the curve, PoolGraduated(token, positionId, tokenAmount, pairTokenAmount)
                 on the factory. Liquidity then moves to a PancakeSwap Infinity pool; until then the
                 curve is the market.

Live example:    JUNKIE (Crypto Junkie), token 0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d
                 curve 0x2C1D73a7c59dE35585ba645169cFA274A8Ed782A
                 token page https://crypto-junkie.vercel.app/#/token/0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d
                 metadata   https://crypto-junkie.vercel.app/api/token/0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d
                 PancakeSwap V3 pool 0x20D1ec91443b767E371C256d8499157f6641B425 (JUNKIE/WBNB, 0.25%)

There is no REST or WebSocket API; the events and view functions above are the supported surface
and are sufficient to list, price and trade launches. Full spec:
https://crypto-junkie.vercel.app/#/integrate

Contracts are verified on BscScan and covered by GPL-2.0-or-later notices (fork of Genius.fun
v4.2, published at contracts/NOTICE.md).
```

Attach or link `listings/cmc-dex/integration.md`.

## What to expect

- **Free queue:** no timeline, no guarantee. CMC states meeting the guidelines "does not guarantee
  a listing". Expect weeks, and expect silence if declined (they are not obliged to reply).
- **CMC Priority (CMCP):** CMC's paid track quotes **$30K for integration** plus $20K/year
  maintenance for items like this. Not worth it at this stage; it exists if a partner ever funds
  it.
- **Meanwhile, the automatic path:** CMC builds unverified DexScan pages from on-chain data for
  venues it already maps. **PancakeSwap is one of them**, so the JUNKIE/WBNB V3 pool
  `0x20D1ec91443b767E371C256d8499157f6641B425` can produce a JUNKIE page on its own, without any
  request. That page would be thin (liquidity ~$0.04, no volume) but it is a real CMC URL and it
  is the one that can be cited in the venue request above.
- **A token page is a separate, later thing.** Becoming *tracked* (ranked, with a price on the
  main site) needs material volume on a tracked venue plus a token request. The curve integration
  is the prerequisite, not the finish line.

## Checklist before sending

1. Confirm `https://crypto-junkie.vercel.app/#/token/0x9A1bd58a…` loads and shows the logo.
2. Check whether `https://coinmarketcap.com/dexscan/bsc/0x20D1ec91443b767E371C256d8499157f6641B425`
   resolves yet; if it does, put that URL in the form's "Website 2 / dexscan URL" field.
3. The public spec page is live at `https://crypto-junkie.vercel.app/#/integrate`; confirm it
   renders before sending, and cite that URL rather than a local file.
4. Send from a project-domain email if one exists; otherwise the Gmail is fine to start.
