# Getting the logo onto CoinMarketCap

## What CMC's own criteria say

From <https://support.coinmarketcap.com/hc/en-us/articles/360043659351-Listings-Criteria>, Section B.3:

> **Unverified Listing** - DEX pair pages that are created through automated processes using on-chain
> data but have not been reviewed by CMC. Unverified listings may **not** contain information such as
> project name, websites, socials, and **logos**.

Both JUNKIE and JUNKIE2 pages (`dex.coinmarketcap.com/token/bsc/<address>`) are unverified listings.
They serve `s2.coinmarketcap.com/static/cloud/img/dex/default-icon-day-v3.svg` — the placeholder.
Genius's own token (`0x2682b8197E93C08A9A1db9CB4D43937112b6b358`) serves byte-for-byte that same
placeholder, so Genius has no CMC logo either. A logo is a property of a **Verified Listing** only.

## What "verified" requires (Section B.1)

1. Uses smart contracts to function — met.
2. **Functional website and block explorer** — met (`crypto-junkie.vercel.app`, BscScan, both
   contracts verified).
3. **Actively traded on at least one CMC-tracked exchange with material volume** — this is the blocker.
   A bonding curve is not an exchange CMC tracks. PancakeSwap is, but both V3 pools have ~zero volume.
4. **A representative of the project CMC can reach** — the form's contact email.

A logo cannot be bought into an unverified listing; CMC Priority (CMCP) only applies to attributes of
assets that already have a page, and it is paid. The free route is the ordinary request form.

## The one form to file

<https://coinmarketcap.com/request/> → option **1 - [New Listing] Add cryptoasset**

Free tier. Turnaround is "days to months/years" and not guaranteed. Do not file twice, do not email
support, do not use any paid middleman — CMC blacklists projects that try.

### Answers for JUNKIE

- Name: `Crypto Junkie`
- Symbol: `JUNKIE`
- Chain / type: `BNB Smart Chain (BEP20)`
- Contract: `0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d`
- Website: `https://crypto-junkie.vercel.app`
- Explorer: `https://bscscan.com/token/0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d`
- Logo: the 256x256 file at `listings/logo-256.png` (also pinned at
  `https://ipfs.sintral.me/ipfs/QmcggfPZGzw7xMdWUMt86PAfmGE4CPqi82VngXC9rWiq3N`)
- Decimal: 18 · Total supply: 1,000,000,000
- Description: `Crypto Junkie is the launch token of the Crypto Junkie launchpad on BNB Smart Chain.
  It trades on its own bonding curve, which holds the quote reserve and graduates the token at a
  15 BNB threshold.`
- Markets: `https://bscscan.com/address/0x20D1ec91443b767E371C256d8499157f6641B425` (PancakeSwap V3
  JUNKIE/WBNB pool) — state plainly that current volume is minimal.

### Answers for JUNKIE2

- Name: `Junkie Coin` · Symbol: `JUNKIE2` · Chain: `BNB Smart Chain (BEP20)`
- Contract: `0x36e3BC9aD06a798eEA1B5B7f65f4197C6aed861f`
- Explorer: `https://bscscan.com/token/0x36e3BC9aD06a798eEA1B5B7f65f4197C6aed861f`
- Same logo, same website, 18 decimals, supply 1,000,000,000
- Description: `Junkie Coin is a community launch on the Crypto Junkie launchpad, trading on its own
  bonding curve on BNB Smart Chain until that curve graduates.`

## Honest expectation

Filing is free and costs nothing but time. Approval is unlikely while the tokens have no volume on a
CMC-tracked exchange, because B.1.3 is a hard guideline. Volume, not paperwork, is what turns the
placeholder into a logo — and CMC says outright that no one can be paid to shortcut it.

## Why Genius appears to have a logo (checked 2026-12-04)

Genius — `GENIUS`, BNB Chain `0x1f12b85aac097e43aa1555b2881e98a51090e9a6` — is the reference
this project was measured against, so both assets were compared directly.

| Surface | Genius (GENIUS) | This launchpad (JUNKIE) |
| --- | --- | --- |
| CMC DEXScan token page | `default-icon-day-v3.svg` | `default-icon-day-v3.svg` |
| CMC coin page | `/currencies/genius-coin`, UCID 10948 | none |
| CMC-hosted logo file | `s2.coinmarketcap.com/static/img/coins/64x64/10948.png` — 200, 4,029 bytes | none |
| Entry in `trustwallet/assets` | none (GitHub code search: 0 results) | open PR #39031 |

What this establishes:

1. The DEXScan page (`dex.coinmarketcap.com/token/bsc/<address>/`) renders the same placeholder
   for both assets, so its icon is not fed by anything a project can publish.
2. Genius's logo is on its *reviewed coin page*, and the file is hosted on CMC's own CDN. It was
   uploaded to CMC during review; it is not read from IPFS, from on-chain metadata, or from a
   token list.
3. Genius is not in `trustwallet/assets` at all, so whatever logo the Trust Wallet app shows for it
   comes from one of the supplementary sources that repository's README refers to — not from a
   repository entry.

Conclusion: there is no free publication route to the DEXScan icon. The coin-page logo follows
from a verified listing, and that request is the form in this directory.
