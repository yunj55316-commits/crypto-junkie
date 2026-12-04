# crypto_junkie

A token launchpad for BNB Smart Chain, with its contracts and its web portal.

A token launched here does not start on a DEX. It starts on a bonding curve that belongs to
the launchpad, and it graduates into a PancakeSwap Infinity pool once the curve has raised
enough real liquidity. The portal lets anyone launch a token, trade it on the curve, watch it
graduate, and then trade it on PancakeSwap.

```
contracts/   Foundry project: the launchpad contracts, deploy script and fork tests
web/         The portal (React + viem, built with Vite)
scripts/     Deploy, demo, state and ABI-export commands
abis/        Plain ABI JSON for every contract, for integrators
```

The contracts are a rebranded port of the verified Genius.fun v4.2 launchpad, adapted to
PancakeSwap Infinity. Licensing, provenance and the list of changes are in
[`contracts/NOTICE.md`](contracts/NOTICE.md).

## How it works

**1. Launch.** Anyone pays the launch fee (0.002 BNB by default) and supplies a name, symbol,
description and optional links. The factory deploys the token and its own bonding curve in
one transaction. The launcher can attach a first buy, which lands in that same transaction,
before anyone else can trade.

**2. Trade on the curve.** The curve is a constant-product market maker. Its pricing
reserves are a virtual 6 BNB plus the real BNB collected so far, against the tokens the
curve still holds:

```
tokensOut = netBnb × tokens / (quoteReserve + netBnb)
```

Every trade on the curve pays a 0.5% fee, plus the creator's own tax if the launch has one.
In the standard regime 30% of that fee goes to the protocol, 20% of what is left buys the
token off the curve and locks it in a five-year vest, and the rest goes to the creator.
Protocol and creator revenue accrues in a shared escrow and is claimed from the Portfolio
page.

For the first seconds after launch (15 by default) buys pay an extra anti-snipe tax that
starts at 99% and halves fourteen times across the window, so a bot cannot take the launch
price in the first block. The launcher and the creator fee recipient are exempt.

**3. Graduate.** When the curve holds 15 BNB of real liquidity it is full: the last tokens on
the curve have been sold at the terminal price. The final buy sweeps the curve automatically.
Anyone can then create the pool, which makes the token's PancakeSwap Infinity pool at that
terminal price, mints a full-range liquidity position and locks it in the launchpad's locker.
The liquidity can never be removed.

**4. Trade on PancakeSwap.** After graduation the token trades on its own Infinity pool. The
portal routes those swaps through PancakeSwap's Universal Router, so it is the same
liquidity any other PancakeSwap interface sees. The launchpad's hook takes 2% of every
swap, plus the creator's tax, and splits it the same way. Selling from the portal needs a
one-time Permit2 approval.

Each launch freezes its own economics when it is created, and a launcher pins the terms they
were quoted, so a later change by the owner cannot alter an existing launch. The owner can
pause new launches, change the launch fee and adjust the protocol's share of fees; the owner
cannot mint tokens or take the locked liquidity.

## Try it locally

```
npm install
npm run demo
```

This starts an Anvil fork of BNB Smart Chain on `127.0.0.1:8545`, deploys the stack, launches
three sample tokens (one graduated, one part-way up its curve, one brand new) and serves the
portal on `http://localhost:5173`. Open the Connect menu and pick a demo wallet; every wallet
holds test BNB from the fork. Nothing is spent on a real chain. `Ctrl-C` stops everything.

## Commands

| Command | What it does |
| --- | --- |
| `npm run demo` | Fork, deploy, seed and serve the portal (above) |
| `npm run build:contracts` | Compile the contracts and print contract sizes |
| `npm run test:contracts` | Run the fork tests (needs `BSC_RPC_URL`) |
| `npm run deploy -- --rpc <url>` | Deploy the stack and point the portal at it (needs `PRIVATE_KEY` in `contracts/.env`) |
| `npm run deploy -- --rpc <url> --verify` | Same, and publish the sources on BscScan (needs `BSCSCAN_API_KEY`) |
| `npm run verify:contracts` | Retry BscScan verification one contract at a time |
| `npm run state` | Print the live factory state, launches and demo-wallet balances |
| `npm run abis` | Re-export `abis/` and the portal's ABI module from the build |
| `npm run dev` / `npm run build` / `npm run preview` | The portal alone |

`scripts/forge.sh` wraps forge with the skip flags a small machine needs: the deploy script
and the test stack helper each inline the whole stack deployment and are compiled as separate
units (`compilation_restrictions` in `contracts/foundry.toml`). Set `FORGE_FULL=1` on a
machine with 4 GB or more to run forge without the flags.

## Deploying for real

```
cd contracts
cp .env.example .env        # PRIVATE_KEY, roles, economics; every value is documented
cd ..
npm run deploy -- --rpc https://bsc-rpc.publicnode.com --dry-run
npm run deploy -- --rpc https://bsc-rpc.publicnode.com --verify
npm run state               # check the deployment
npm run build               # build the portal
```

`DEPLOY.md` is the full runbook: what to supply, verification, the Vercel project and its
`PINATA_JWT`, and what CMC / Trust Wallet submissions actually need.

The deploy script writes `contracts/deployments/<chainId>.json` and
`web/src/generated/deployment.js`, which is the file the portal reads its addresses from.
Add `--dry-run` to simulate without broadcasting; note that a dry run still writes a manifest
with simulated addresses, so delete it if you did not broadcast.

The broadcaster becomes the initial owner of every admin contract, because the one-time
wiring calls are owner-only. Set `OWNER` to a different address to start the two-step
handover at the end of the run; that address then has to call `acceptOwnership()` on the
hook, locker, buyback vault, factory and router.

To host the portal, deploy the `web` directory as a static site (on Vercel: root directory
`web`, build `npm run build`, output `dist`). `web/vercel.json` proxies `/rpc` to a public
BSC node; point `VITE_RPC_URL` at your own node if you prefer.

## What has been checked, and what has not

* The 11 fork tests pass against BNB Smart Chain state: launch state, buy and sell quotes,
  the four-way fee split, graduation, swaps on the graduated pool through both the pool
  manager and the Universal Router, escrow claims, the five-year buyback vest and the
  decaying snipe tax.
* The portal was exercised end to end in a headless browser against a local fork: launch
  with a first buy, buy and sell on the curve, a buy on the graduated pool, the portfolio
  and the docs. Graduation itself (the buy that fills the curve, then pool creation) runs
  through the same portal code in `npm run demo`.
* The deploy script was simulated against BNB Smart Chain mainnet, not broadcast.
* Nothing has been deployed to mainnet or testnet, and the contracts have not been audited.
  Launching a token on a real chain spends real BNB; read `contracts/NOTICE.md` and the
  contract sources first.
