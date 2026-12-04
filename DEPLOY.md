# Deploy runbook

Everything needed to take this launchpad live is in place; nothing has been broadcast yet. Work
top to bottom — each step is independent of the next except where said so.

Target: **BNB Smart Chain mainnet (chain 56)**, Foundry for the contracts, Vercel for the portal,
Pinata for token logos. A testnet pass on chain 97 costs a few cents and catches almost
everything, so do that first if you are unsure.

## Live: BNB Smart Chain mainnet

Deployed at **0.05 gwei** (the network floor) for **0.00121 BNB** in total gas.

| Contract | Address |
| --- | --- |
| factory | `0x76348e0589c18cb878e38b906bd4b2300ec62d2d` |
| router | `0x2973fe5bbc3cd3e97e09102601557448798ca43d` |
| hook | `0xc49eccdaf0b48fddac3c49b55c1be23a8eb47b87` |
| feeEscrow | `0x2553941724aed7adf7aab90e0280eee672d97da1` |
| locker | `0x94c03226612f4382e5ad45287495dfa7676c19ed` |
| buybackVault | `0x45676cbd4acaa8e300c7de9dc9b92718703b2140` |
| launchDeployer | `0x5ed725675c8b73ad3cd8e5d466d5718b701ffaf9` |
| graduationExecutor | `0xaa379bf8b2e761ffad3e2494f72a0cdde53dea53` |
| foundationVault | not deployed (legacy fee regime) |

Owner, protocol fee recipient and fee sweep operator are all `0x9e975d3024b9551e28245b4cEC92e4deb1a5fb64`.
Launch config `0` is registered and launches are enabled. Portal: <https://crypto-junkie.vercel.app>.

Every source is **verified on BscScan** (Etherscan V2, chain 56, solc 0.8.26 / optimizer 200 / viaIR /
cancun / bytecodeHash none). `foundationVault` has no address because it was not deployed.

---

## 0. What the operator has to supply

Nothing below can be filled in from the repository, so have it ready before step 1.

| Item | Used for | Notes |
| --- | --- | --- |
| Deployer private key, funded with BNB | `contracts/.env` → `PRIVATE_KEY` | Becomes the initial owner of every admin contract. Use a fresh key, not one you hold assets on. |
| Owner address | `contracts/.env` → `OWNER` | Final owner; a multisig is the right answer. Requires `acceptOwnership()` on 5 contracts afterwards. |
| Protocol fee recipient | `PROTOCOL_FEE_RECIPIENT` | Launch fees land here. Defaults to the deployer. |
| Fee sweep operator | `FEE_SWEEP_OPERATOR` | Runs the internal buyback/burn conversions. Defaults to the deployer. |
| RPC URL | `--rpc` or `BSC_RPC_URL` | A public node works to deploy; a paid node makes the portal feel much faster. |
| Etherscan V2 API key | `BSCSCAN_API_KEY` | **Chain 56 verification needs a paid Etherscan plan.** |
| Pinata JWT | Vercel env → `PINATA_JWT` | Scope `org:files:write`. Optional dedicated gateway as `PINATA_GATEWAY`. |
| Domain | Vercel project | A custom domain is what the CMC / Trust Wallet submissions should point at. |

Economics (`LAUNCH_FEE`, `GRADUATION_THRESHOLD`, fee split, anti-snipe) all have documented
defaults in `contracts/.env.example`. Change them there, not in the Solidity.

---

## 1. Deploy the contracts

```bash
cd contracts
cp .env.example .env          # PRIVATE_KEY, OWNER, roles, BSCSCAN_API_KEY
cd ..
npm install
npm run deploy -- --rpc https://bsc-rpc.publicnode.com --dry-run   # simulate, spends nothing
npm run deploy -- --rpc https://bsc-rpc.publicnode.com            # broadcast
```

### Without Foundry

Foundry's Windows build needs the Universal C runtime, which some machines lack (`api-ms-win-crt-*
dll`). The stack can be deployed with `solc` and `viem` instead, in the same order as
`contracts/script/CryptoJunkieStack.sol` and with the same defaults:

```bash
npm run compile:contracts                                   # solc 0.8.26, viaIR, cancun
npm run deploy:node -- --dry-run                            # price every step, spend nothing
npm run deploy:node -- --gas-price 0.05                     # broadcast
git diff web/src/generated/deployment.js                     # the addresses the portal now uses
```

`--gas-price` defaults to 0.05 gwei, the BSC floor. `chain 56` is assumed; the ABI and bytecode
come from `.tools/artifacts.json`, and the manifest is written exactly as the Foundry script
writes it. Verification is not covered by this path.

- `PRIVATE_KEY` is read from `contracts/.env`, so it never appears on the command line.
- A dry run still writes `contracts/deployments/<chainId>.json` with simulated addresses.
  Delete it before a real run, or the portal will import fake addresses.
- On success the script writes `web/src/generated/deployment.js`. The portal reads its addresses
  from that file, so it has to exist before the Vercel build.
- If `OWNER` is not the deployer, the new owner must call `acceptOwnership()` on the hook,
  locker, buyback vault, factory and router.

## 2. Verify on BscScan

```bash
npm run deploy -- --rpc <url> --verify    # verify in the same run as the broadcast
npm run verify:contracts                  # or retry contract-by-contract afterwards
```

Verification goes through the Etherscan V2 API (`api.etherscan.io/v2/api?chainid=56`), which
takes one key for every Etherscan-run explorer. `npm run verify:contracts` reads constructor
arguments back from the on-chain creation code, so it needs no extra input.

**Chain 56 is paid-tier only on Etherscan V2.** A free API key is rejected for BSC regardless of
the contract; the key has to belong to Lite ($49/month) or above. Source and ABI *reads* stay free
on every chain, but publishing new source does not.

Without Foundry, submit the same payloads directly:

```bash
node scripts/verify-node.mjs --dry-run                 # build every request, submit nothing
BSCSCAN_API_KEY=… node scripts/verify-node.mjs         # submit and poll
BSCSCAN_API_KEY=… node scripts/verify-node.mjs --only factory
```

It rebuilds each standard-JSON input from `scripts/solidity.mjs` with the settings that produced
the bytecode (0.8.26, optimizer 200, viaIR, cancun, bytecodeHash none) and takes the constructor
arguments from `contracts/deployments/56.json`. Those settings do reproduce the deployments:
`feeEscrow`, which has no immutables, is byte-identical to its on-chain code, and the other seven
differ only inside their immutable slots.

The per-launch token and bonding-curve contracts are deployed at runtime with CREATE2 by
`CryptoJunkieLaunchDeployer`, so the stack verification does not cover them. Verify a launch with:

```bash
BSCSCAN_API_KEY=… node scripts/verify-launch.mjs --token 0x…        # token + its curve
node scripts/verify-launch.mjs --token 0x… --dry-run                # build payloads only
```

Constructor arguments are read back from the deployed contracts, and the fee policy frozen into
the curve is checked against the hook's live policy first, so a drifted parameter fails before a
useless request is submitted.

## 3. Portal on Vercel, logos on Pinata

In Vercel, import the repo with **root directory `web`**; `web/vercel.json` pins the framework,
the build command and the output directory. Set the environment:

```
PINATA_JWT        # from app.pinata.cloud, scope org:files:write
PINATA_GATEWAY    # optional: yourgateway.mypinata.cloud
BSC_RPC_URL       # optional, used by /api/token
PUBLIC_SITE_URL   # https://your-domain.com
```

Then deploy. `/rpc` is rewritten to a public BSC node so browsers never hit CORS; point
`VITE_RPC_URL` at your own node if you prefer.

Two serverless functions come with the portal:

- `POST /api/upload` — the launch form posts the image here, the JWT pins it to IPFS and the
  public gateway URL comes back. The URL is ~70 bytes, under the 512-byte `logo` cap the
  launch deployer enforces on chain.
- `GET /api/token/<address>` — name, symbol, decimals, logo, description and socials as JSON,
  read live from chain and cached 5 minutes. This is the document CMC and Trust Wallet
  reviewers expect you to hand them.

Local development: `npx vercel dev` serves the functions, and `npm run dev` proxies `/api` to it.

## 4. Launch the first coin

Connect a wallet on the deployed portal → **Launch**. The form takes the logo as a file upload
(dragged or chosen), then name, symbol, description and socials, then the optional first buy in
the same transaction.

A square PNG, 256×256 or larger, is what the listing services want. The on-chain `logo` field
holds the IPFS gateway URL, so the image keeps resolving even if the portal is resurrected
somewhere else.

## 5. What listing actually takes

There is no automatic CMC listing for a new launchpad token, and no launchpad can promise one.
What you can control is how easy the submission is:

- **CoinMarketCap** — submit through their token update/request form. They want a logo, a
  description, socials and a market with visible liquidity. `/api/token/<address>` and the IPFS
  logo cover the first three.
- **Trust Wallet** — a pull request to `github.com/trustwallet/assets` adding
  `blockchains/smartchain/assets/0x…/logo.png` (256×256 PNG) plus `info.json`. Again, all the
  content already exists on chain and at the metadata URL.
- **Pricing before graduation** — the token trades on the launchpad's own bonding curve, which
  no aggregator reads. A *price* appears only once a DEX pool exists: either the PancakeSwap
  Infinity pool the curve graduates into, or a V3 pool seeded with `scripts/seed-v3-pool.mjs`
  (below).

## 5a. Launches so far

| | Token | Curve (pair) | V3 pool |
| --- | --- | --- | --- |
| Crypto Junkie (JUNKIE) | `0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d` | `0x2C1D73a7c59dE35585ba645169cFA274A8Ed782A` | `0x20D1ec91443b767E371C256d8499157f6641B425` |
| Junkie Coin (JUNKIE2) | `0x36e3BC9aD06a798eEA1B5B7f65f4197C6aed861f` | `0x24DB6d7657550E463767e8F66c9F0eE175dd8d96` | `0x232ead5Ce3CC52AEbF39BA4a9e0516061786766D` |

Both tokens and both curves are verified on BscScan. Both curves sit at a 6.00004 BNB / 15 BNB
opening with a 0.00004 BNB dev buy (6,633.289 tokens), and both V3 pools are seeded at the curve
price. GeckoTerminal indexed each pool within a couple of minutes; DexScreener and CMC lag.

JUNKIE2 launch tx `0x669fff33…a1c4`, 4,895,330 gas (0.0002448 BNB at 0.05 gwei), carrying
0.00204 BNB: the 0.002 launch fee plus the dev buy. The fee recipient is the deployer's own
address, so the fee does not leave the project.

## 5b. JUNKIE's PancakeSwap V3 pool

CMC's DEX indexer reads PancakeSwap **V3 factory pools**; it has no reader for a bonding curve.
So JUNKIE has one, opened at the curve's spot price and seeded with the deployer's JUNKIE:

| | |
| --- | --- |
| Pool | `0x20D1ec91443b767E371C256d8499157f6641B425` |
| Pair | JUNKIE / WBNB, fee 2500 (0.25%), tick spacing 50 |
| Seeded | 6,633.25 JUNKIE + 0.0000398 WBNB (~$0.02) |
| Init price | 6.00008e-9 BNB per JUNKIE (1 BNB = 166.66M JUNKIE) |
| Create tx | `0x07c73cbd…fa81f` (4.81M gas) · Mint tx `0x6f1f60e4…f1e20` |
| Visibility | GeckoTerminal indexes it already; CMC and DexScreener lag by hours |

```bash
node scripts/seed-v3-pool.mjs              # dry run: prices the pool, prints gas
node scripts/seed-v3-pool.mjs --broadcast  # create + mint
```

Things to know before using it:

- The position is an NFT held by the deployer. Burning it withdraws the liquidity; the pool then
  sits at zero liquidity and indexers drop it.
- A V3 pool **bypasses the curve**: no curve fee, no snipe tax, and buys split between the two
  venues. That is the trade for indexer visibility.
- Liquidity this thin means the pool cannot absorb a real trade. It exists so the token has a
  price a market-data provider can read, not as a market.
- `--bnb`/`--fee`/`--tick-span` are not wired yet; the script prices off the curve and pairs the
  deployer's whole JUNKIE balance.

## 6. Cost

| Item | Roughly |
| --- | --- |
| Stack deployment (9 contracts) | 0.03 – 0.08 BNB at 1 gwei |
| Each launch | `LAUNCH_FEE` (0.002 BNB default) + gas |
| BscScan verification | a paid Etherscan plan (required for chain 56) |
| Portal | Vercel free tier is enough |
| Logos | Pinata free tier is enough |

## 7. Read before broadcasting

- The contracts have **not been audited**, and nothing has ever been deployed to a real chain.
- This is a rebranded port of Genius.fun v4.2 under **GPL-2.0-or-later**. If you deploy it, or
  host a portal built on it, you have to publish the corresponding source and keep the notices
  in `contracts/NOTICE.md`.
- The owner has broad powers (fee policy, launch config, whitelist, rescue). Handing ownership
  to a multisig before launching is strongly advised.
- The portal is the only thing that writes logos. Every other action is a direct contract call,
  so the contracts keep working if the site does.
