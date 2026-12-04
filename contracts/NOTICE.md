# NOTICE

This directory contains the **Crypto Junkie** launchpad. It is a rebranded copy of the
verified source code of the Genius.fun launchpad stack, version 4.2, as published on
Sourcify for BNB Smart Chain (chain id 56). The launch mechanics are unchanged: tokens
trade on the launchpad's own constant-product bonding curve until they graduate, and only
then does a PancakeSwap Infinity concentrated-liquidity pool get created.

## Licence

The stack as a whole is distributed under the **GNU General Public License, version 2 or
later (GPL-2.0-or-later)**, because it links GPL-2.0-or-later files with MIT-licensed
ones. Each file keeps the `SPDX-License-Identifier` line it was published with, and the
original copyright lines are kept verbatim. If you deploy or redistribute this code, you
must comply with GPL-2.0-or-later for the combined work: publish the complete
corresponding source, keep these notices, and license your modifications under the same
terms.

| File | SPDX | Origin |
| --- | --- | --- |
| `src/CryptoJunkieLaunchFactory.sol` | GPL-2.0-or-later | Genius.fun v4.2; derived from `PonsV2LaunchFactory.sol` (Pons v2, MIT); ported to PancakeSwap Infinity CL |
| `src/hooks/CryptoJunkieMemeHook.sol` | GPL-2.0-or-later | Genius.fun v4.2; design derived from `PonsV2MemeHook` (Pons v2, MIT); written against PancakeSwap Infinity `ICLHooks` |
| `src/CryptoJunkieGraduationExecutor.sol` | GPL-2.0-or-later | Genius.fun v4.2; derived from `PonsV2GraduationExecutor` (Pons v2, MIT); inlines PancakeSwap Infinity `TickMath`, `LiquidityAmounts`, `Actions` |
| `src/CryptoJunkieGraduationGuard.sol` | GPL-2.0-or-later | Genius.fun v4.2; derived from `PonsV2GraduationGuard` (Pons v2, MIT); inlines PancakeSwap Infinity `Tick`, `TickMath`, `LiquidityAmounts` |
| `src/libraries/CryptoJunkieGraduationMath.sol` | GPL-2.0-or-later | Genius.fun v4.2; derived from `PonsV2GraduationMath` (Pons v2, MIT); `FullMath` from PancakeSwap Infinity |
| `src/CryptoJunkieBondingCurve.sol` | MIT | Genius.fun v4.2 |
| `src/CryptoJunkieLauncherToken.sol` | MIT | Genius.fun v4.2 |
| `src/CryptoJunkieLaunchDeployer.sol` | MIT | Genius.fun v4.2 |
| `src/CryptoJunkieLaunchLocker.sol` | MIT | Genius.fun v4.2 |
| `src/CryptoJunkieBuybackVault.sol` | MIT | Genius.fun v4.2 |
| `src/CryptoJunkieFeeEscrow.sol` | MIT | Genius.fun v4.2 |
| `src/CryptoJunkieFoundationVault.sol` | MIT | Genius.fun v4.2 |
| `src/CryptoJunkieLaunchAndBuy.sol` | MIT | Genius.fun v4.2 |
| `src/libraries/CryptoJunkieBondingCurveMath.sol` | MIT | Genius.fun v4.2 |
| `src/interfaces/*.sol` | MIT | Genius.fun v4.2 |
| `script/*.sol`, `test/**/*.sol` | GPL-2.0-or-later | written for this edition |

## What was changed

* Every `Genius` identifier was renamed to `CryptoJunkie` (18 files). No logic was
  changed; the sources still compile with the original settings (solc 0.8.26, optimizer
  200 runs, `viaIR`, Cancun).
* One notice line was added under the original header of each file.
* `script/`, `test/` and the deployment tooling are new.

## Third-party code vendored under `lib/`

| Directory | Project | Licence |
| --- | --- | --- |
| `lib/openzeppelin-contracts/` | OpenZeppelin Contracts v5 | MIT |
| `lib/infinity-core/` | PancakeSwap Infinity core (CL) | GPL-2.0-or-later |
| `lib/infinity-periphery/` | PancakeSwap Infinity periphery | GPL-2.0-or-later |
| `lib/permit2/` | Uniswap Permit2 (interfaces only) | MIT |
| `lib/forge-std/` | Foundry standard library v1.9.7 | MIT OR Apache-2.0 |

The PancakeSwap, OpenZeppelin and Permit2 files were copied from the dependency trees
that the verified upstream deployments vendored, as recorded in their compiler metadata.
They carry no package manifest or tag of their own, so the table gives the project, not a
release number. The OpenZeppelin file headers read "last updated" between v5.0.0 and
v5.6.0, which places that tree at v5.6.0 or later. `lib/forge-std/` is the tagged v1.9.7
release.

## Attribution

* **Genius.fun** — the verified v4.1 and v4.2 contracts this was built from
  (`GeniusLaunchFactory` `0x78EAE9537C0ef90DFe9B7ae964682Fe8138afe31`, v4.2 factory
  `0x37eE8AeE29C5efd3C1A7edA6dF3F510779928a37`), fetched from
  `https://sourcify.dev/server/v2/contract/56/<address>`.
* **Pons** — the original launchpad design (`github.com/ponsdotdev/ponsfamily`, MIT), from
  which Genius.fun was forked.
* **PancakeSwap** — Infinity CL core and periphery, which this stack uses for the
  post-graduation pool.

## No affiliation or endorsement

This edition is not published, endorsed or supported by Genius.fun, Pons or PancakeSwap.
"Genius", "Genius.fun", "Pons" and "PancakeSwap" are marks of their respective owners and
are used here only to describe the origin of the code. The software is provided as is,
without warranty of any kind; the launchpad contracts give their owner broad administrative
powers (fee policy, launch config, whitelist, rescue functions), so review them before
pointing a portal at a deployment.
