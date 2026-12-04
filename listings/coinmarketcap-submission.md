# CoinMarketCap submission — Crypto Junkie (JUNKIE)

Form: <https://coinmarketcap.com/request/> → **1 - [New Listing] Add cryptoasset**

Use that option only. CMC discards requests filed under the wrong option.

## Why it is not on CMC yet

Nothing is broken; there is nothing for CMC to index yet.

- CMC's automatic pages come from **DEXScan**, which reads tokens trading in a pool on a DEX it
  covers. JUNKIE trades on this launchpad's own bonding curve, which is not a DEX pool, so DEXScan
  has no pair to read and no page is created.
- A **tracked** listing additionally requires active trading with material volume on an exchange or
  DEX that CMC tracks. The curve is at `0.00004 / 15 BNB` (0.0003%), so there is no market yet.
- The curve graduates at **15 BNB of real quote**, which creates the PancakeSwap Infinity pool.
  That pool is the first thing an aggregator can price or index.

## Fields

| Field | Value |
| --- | --- |
| Coin/token name | Crypto Junkie |
| Symbol | JUNKIE |
| Platform / chain | BNB Smart Chain (BEP-20), chain ID 56 |
| Contract address | `0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d` |
| Website | https://crypto-junkie.vercel.app |
| Explorer | https://bscscan.com/token/0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d |
| Total supply | 1,000,000,000 JUNKIE |
| Circulating supply | see below |
| Contract verified | yes, source published on BscScan |
| Launch date | 2026-12-04 |

## Description (third person, as CMC asks)

Crypto Junkie is a BEP-20 token on BNB Smart Chain that launches and trades on a constant-product
bonding curve operated by its own launchpad, rather than on an external DEX pair. When the curve
holds 15 BNB of real quote asset it graduates automatically, locking the token side into a
PancakeSwap Infinity pool. The launchpad, its contracts and the token's source are verified on
BscScan.

## Machine-readable metadata

`https://crypto-junkie.vercel.app/api/token/0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d`

Returns name, symbol, decimals, logo, description, socials, deployer and curve address as JSON.

## Logo

`listings/logo-256.png` (256×256 PNG) — also pinned at
`ipfs://bafkreihuwk2rtpcf4ibtdz5d3enbusxmpwno7dctmrw6y225jgz34sgeqe`.

## Before submitting

1. **Graduate the curve** (15 BNB of buys) so a PancakeSwap Infinity pool exists. Without a pair,
   expect an untracked or rejected outcome.
2. **Fill in socials and a description** — the token's on-chain description and socials are empty
   and cannot be changed, so put them on the website instead; reviewers check the site.
3. **Add real trading volume.** CMC's criteria say "material volume"; a launch with one 0.00004 BNB
   buy will not qualify no matter how the form is filled.
