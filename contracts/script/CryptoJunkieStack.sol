// SPDX-License-Identifier: GPL-2.0-or-later
// Crypto Junkie edition (2026): deployment helper shared by script/Deploy.s.sol and the tests.
// The wiring order mirrors the Genius.fun v4.2 production deployment.
pragma solidity ^0.8.26;

import {ICLPoolManager} from "infinity-core/src/pool-cl/interfaces/ICLPoolManager.sol";
import {ICLPositionManager} from "infinity-periphery/src/pool-cl/interfaces/ICLPositionManager.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";

import {CryptoJunkieFeeEscrow} from "../src/CryptoJunkieFeeEscrow.sol";
import {CryptoJunkieFoundationVault} from "../src/CryptoJunkieFoundationVault.sol";
import {CryptoJunkieMemeHook} from "../src/hooks/CryptoJunkieMemeHook.sol";
import {CryptoJunkieLaunchLocker} from "../src/CryptoJunkieLaunchLocker.sol";
import {CryptoJunkieBuybackVault} from "../src/CryptoJunkieBuybackVault.sol";
import {CryptoJunkieLaunchFactory} from "../src/CryptoJunkieLaunchFactory.sol";
import {CryptoJunkieLaunchDeployer} from "../src/CryptoJunkieLaunchDeployer.sol";
import {CryptoJunkieGraduationExecutor} from "../src/CryptoJunkieGraduationExecutor.sol";
import {CryptoJunkieLaunchAndBuy} from "../src/CryptoJunkieLaunchAndBuy.sol";
import {ICryptoJunkieMemeHook} from "../src/interfaces/ICryptoJunkieMemeHook.sol";
import {ICryptoJunkieFeeEscrow} from "../src/interfaces/ILaunchpadV2.sol";
import {Stack, StackConfig} from "./StackTypes.sol";

/// @notice Deploys and wires the whole launchpad. `config.owner` becomes the initial owner of
/// every Ownable2Step contract, so the wiring calls must be sent by that address (the deploy
/// script broadcasts from it). Hand ownership to the final owner with
/// `StackDeployer.handOverOwnership` once the wiring is verified.
library StackDeployer {
    /// @dev The hook constructor caps the protocol share at 5,000 bps and the hook fee at 1,000 bps.
    function deploy(StackConfig memory c) internal returns (Stack memory s) {
        require(c.poolManager != address(0) && c.positionManager != address(0) && c.permit2 != address(0), "zero dex");
        require(c.owner != address(0), "zero owner");
        require(c.protocolFeeRecipient != address(0) && c.feeSweepOperator != address(0), "zero role");

        s.feeEscrow = new CryptoJunkieFeeEscrow();
        if (c.foundationController != address(0)) {
            // 1 wei is forwarded to the controller to prove it can receive native value.
            s.foundationVault = new CryptoJunkieFoundationVault{value: 1}(c.foundationController);
        }
        s.hook = new CryptoJunkieMemeHook(
            ICLPoolManager(c.poolManager),
            ICryptoJunkieFeeEscrow(address(s.feeEscrow)),
            c.protocolFeeRecipient,
            c.protocolFeeShareBps,
            c.hookFeeBps,
            c.owner
        );
        s.locker = new CryptoJunkieLaunchLocker(c.owner, c.positionManager);
        s.buybackVault = new CryptoJunkieBuybackVault(c.owner, s.hook, s.feeEscrow);
        s.factory = new CryptoJunkieLaunchFactory(
            c.owner,
            ICLPoolManager(c.poolManager),
            ICLPositionManager(c.positionManager),
            IAllowanceTransfer(c.permit2),
            s.locker,
            ICryptoJunkieMemeHook(address(s.hook)),
            s.feeEscrow,
            s.buybackVault,
            c.launchFee
        );
        s.launchDeployer = new CryptoJunkieLaunchDeployer(address(s.factory));
        s.graduationExecutor = new CryptoJunkieGraduationExecutor(
            ICLPositionManager(c.positionManager), IAllowanceTransfer(c.permit2), s.locker, address(s.factory)
        );
        s.router = new CryptoJunkieLaunchAndBuy(s.factory, c.owner);

        // One-time wiring.
        s.hook.setFactory(address(s.factory));
        s.hook.setBuybackVault(s.buybackVault);
        s.hook.setFeeSweepOperator(c.feeSweepOperator);
        s.hook.setBuybackBurnBps(c.buybackBurnBps);
        s.hook.setMaxInternalPriceImpactBps(c.maxInternalPriceImpactBps);
        if (c.foundationController != address(0)) {
            s.hook.setFoundationVault(address(s.foundationVault));
            s.hook.setFoundationFeePolicy(
                c.foundationDestinationBps, c.foundationPlatformBps, c.foundationCreatorBps, c.foundationBuybackBps
            );
        }
        s.locker.setFactory(address(s.factory));
        s.buybackVault.setFactory(address(s.factory));
        s.factory.setLaunchDeployer(s.launchDeployer);
        s.factory.setGraduationExecutor(s.graduationExecutor);
        s.factory.setLaunchForwarder(address(s.router));

        s.factory.setSnipeTaxStartBps(c.snipeTaxStartBps);
        s.factory.setSnipeTaxSeconds(c.snipeTaxSeconds);
        s.factory.setMaxCreatorTaxBps(c.maxCreatorTaxBps);
    }

    /// @notice Starts the two-step ownership transfer of every admin contract to `newOwner`.
    /// `newOwner` must call `acceptOwnership()` on each contract afterwards.
    function handOverOwnership(Stack memory s, address newOwner) internal {
        s.hook.transferOwnership(newOwner);
        s.locker.transferOwnership(newOwner);
        s.buybackVault.transferOwnership(newOwner);
        s.factory.transferOwnership(newOwner);
        s.router.transferOwnership(newOwner);
    }
}
