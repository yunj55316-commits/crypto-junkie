# Getting Crypto Junkie indexed without paying

Four free routes, in the order that makes each one easier than the last. Everything below costs £0.
Each needs your own account or email — none can be submitted by a script, and none has a paid
prerequisite.

## What is already true

| | |
| --- | --- |
| CMC DexScan pages | `https://dex.coinmarketcap.com/token/bsc/0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d` (JUNKIE), `…/0x36e3BC9aD06a798eEA1B5B7f65f4197C6aed861f` (JUNKIE2) — unverified, market data `--` |
| GeckoTerminal | both tokens exist; V3 pools indexed with live prices |
| Contracts | token + curve verified on BscScan for both launches |
| Metadata | `https://crypto-junkie.vercel.app/api/token/<address>`, logo through a reachable gateway |
| Public spec | `https://crypto-junkie.vercel.app/#/integrate` |

The gap is the same everywhere: **no indexer maps the Crypto Junkie factory**, so no curve is read
as a market. That is a venue request, not a token request.

## 1. GeckoTerminal DEX listing — free, the keystone

<https://about.geckoterminal.com/dex-chain-listing> (EVM DEX addition; they also link a Google
Form from the CoinGecko help article on EVM DEX listing).

GeckoTerminal states plainly: **"Listing on GeckoTerminal is FREE."** They process DEX/Chain
requests within 5 working days.

Fill in:

```
DEX name         Crypto Junkie
Network          BNB Smart Chain (chainId 56)
Factory          0x76348e0589c18cb878e38b906bd4b2300ec62d2d
Router           0x2973fe5bbc3cd3e97e09102601557448798ca43d
Website          https://crypto-junkie.vercel.app
Spec             https://crypto-junkie.vercel.app/#/integrate
Example pair     0x24DB6d7657550E463767e8F66c9F0eE175dd8d96 (JUNKIE2 curve)
```

Expected friction: the stack is a custom Genius.fun v4.2 fork, and their supported-forks list
(Algebra, Balancer, Camelot, Cetus, Curve, KyberSwap…) does not include it. They may ask for an
adapter or decline; the answer tells you where you stand for every other indexer, because
DexScreener and others lean on the same listings.

## 2. CoinGecko token listing — free

<https://www.coingecko.com/en/coins/new> (request form). Free, evaluated by their team, usually
needs a tradeable market on a DEX they already index — so this follows step 1.

Values to use: name, symbol, chain 56, contract addresses above, website, logo
`listings/logo-256.png`, description from `info.json`.

## 3. CoinMarketCap venue request — free

Form **2 – [New Listing] Add exchange**:
<https://support.coinmarketcap.com/hc/en-us/requests/new?ticket_form_id=360000493132>

Subject: `Crypto Junkie - JUNKIE - Add exchange (BNB Chain launchpad, bonding-curve DEX)`
Body: copy from `listings/cmc-dex/submission.md`. Cite the live spec URL and the existing DexScan
page for JUNKIE. No timeline, no guaranteed reply.

## 4. Trust Wallet assets — free GitHub PR

Files are ready for both tokens at
`listings/trustwallet/blockchains/smartchain/assets/<address>/{logo.png,info.json}` (256×256 PNG).
Fork `github.com/trustwallet/assets`, add the folders, open the PR with the text in
`listings/trustwallet/PR.md`. There is no fee for the official repo.

## Do not pay for any of this

| Vendor asking | What it is | Verdict |
| --- | --- | --- |
| ~2.5 BNB "Trust Wallet listing" | third-party reseller of a free GitHub PR | skip |
| GeckoTerminal Fast Pass, $199 | paid prioritisation of a *token info* update | skip until step 1 lands |
| DexScreener Enhanced Token Info | paid info display | skip |
| CMC Priority, $30K + $20K/yr | paid integration | never at this stage |

## What I could not do

No GitHub CLI, no GitHub credentials and no access to your CMC/CoinGecko accounts in this
environment, so every submission above is prepared but unsent. `gh` is not installed and there is
no git identity configured, which is also why the Trust Wallet PR could not be opened from here.
