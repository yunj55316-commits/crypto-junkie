# Trust Wallet assets PR

The only free registry that puts a logo in front of wallets and aggregators without a paid listing.
Two tokens share one logo file; both go in the same PR.

## Files to add

```
blockchains/smartchain/assets/0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d/logo.png
blockchains/smartchain/assets/0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d/info.json
blockchains/smartchain/assets/0x36e3BC9aD06a798eEA1B5B7f65f4197C6aed861f/logo.png
blockchains/smartchain/assets/0x36e3BC9aD06a798eEA1B5B7f65f4197C6aed861f/info.json
```

`logo.png` is 256×256 (they reject larger), from `listings/logo-256.png`. `info.json` holds name,
symbol and decimals only.

Fork `github.com/trustwallet/assets`, add the files on a branch, open the PR. Their CI validates the
PNG size and the `info.json` schema; a bot comments with any complaints.

## PR title

```
Add Crypto Junkie (JUNKIE) and Junkie Coin (JUNKIE2) on BNB Smart Chain
```

## PR body

```
Adds two tokens launched on the Crypto Junkie launchpad, both verified on BscScan:

- JUNKIE  0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d
- JUNKIE2 0x36e3BC9aD06a798eEA1B5B7f65f4197C6aed861f

Both are 18-decimal ERC20 tokens on BNB Smart Chain (chain 56). Contract source, name, symbol and
logo are public on chain; metadata is also served at
https://crypto-junkie.vercel.app/api/token/<address>. The same 256×256 logo is used for both.
```

## Why not CMC

CoinMarketCap does not read a token's on-chain logo. A logo appears on CMC only after a page exists
and CMC's team sets it (via their token form, or CMCP), or through a registry CMC sources from. With
no page at all, there is nothing for a logo to attach to — which is why the venue integration in
`listings/cmc-dex/` comes first.

## Opened

PR #39031 — https://github.com/trustwallet/assets/pull/39031

Filed from branch `add-crypto-junkie-tokens` on the `yunj55316-commits/assets` fork: four files, two
folders. No allowlist entry is needed (`blockchains/smartchain/allowlist.json` no longer exists).
Note their README says brand-new tokens are not accepted and non-minimal circulation is required,
so a maintainer may close this.

## Outcome

PR #39031 is open and mergeable; `merge-fee-bot` confirmed "Files OK: 4". It will not merge for free:
the bot posted label `Payment Status: Requested` and asks for **500 TWT or 2.5 BNB** to
`0xb193020dA5757c0982e857d70A363Db8994EcA9b` before a review is placed. That is Trust Wallet's own
merge fee, not a reseller — so the 2.5 BNB quote was genuine and this route is not free.

The bot also flags two content requirements we do not meet without inventing channels:

- at least 2 `links` entries (x, telegram, github, reddit...)
- at least 1 item in `tags`

Do not fabricate social URLs to satisfy those; add them only once the accounts exist.
