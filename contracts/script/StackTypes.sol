// SPDX-License-Identifier: GPL-2.0-or-later
// Crypto Junkie edition (2026): stack configuration and address book, shared by the deployment
// script, the deploy helper and the tests. See NOTICE.md.
pragma solidity ^0.8.26;

import {CryptoJunkieFeeEscrow} from "../src/CryptoJunkieFeeEscrow.sol";
import {CryptoJunkieFoundationVault} from "../src/CryptoJunkieFoundationVault.sol";
import {CryptoJunkieMemeHook} from "../src/hooks/CryptoJunkieMemeHook.sol";
import {CryptoJunkieLaunchLocker} from "../src/CryptoJunkieLaunchLocker.sol";
import {CryptoJunkieBuybackVault} from "../src/CryptoJunkieBuybackVault.sol";
import {CryptoJunkieLaunchFactory} from "../src/CryptoJunkieLaunchFactory.sol";
import {CryptoJunkieLaunchDeployer} from "../src/CryptoJunkieLaunchDeployer.sol";
import {CryptoJunkieGraduationExecutor} from "../src/CryptoJunkieGraduationExecutor.sol";
import {CryptoJunkieLaunchAndBuy} from "../src/CryptoJunkieLaunchAndBuy.sol";

/// @notice Everything the stack needs from the chain and from the operator.
struct StackConfig {
    // PancakeSwap Infinity (CL) singletons of the target chain.
    address poolManager;
    address positionManager;
    address permit2;
    // Roles.
    address owner; // initial owner of every admin contract (hand over to the final owner afterwards)
    address protocolFeeRecipient; // launch-fee destination and escrow key of the platform share
    address feeSweepOperator; // may execute the internal buyback / burn conversions
    address foundationController; // controller of the Foundation vault; address(0) = legacy fee regime
    // Launch economics.
    uint256 launchFee; // native, paid once per launch
    uint256 snipeTaxStartBps; // 0 disables the launch-window tax
    uint256 snipeTaxSeconds;
    uint256 maxCreatorTaxBps;
    // Legacy fee regime (used when foundationController == address(0)).
    uint16 protocolFeeShareBps;
    uint16 hookFeeBps;
    uint16 buybackBurnBps;
    uint16 maxInternalPriceImpactBps;
    // Foundation fee regime (used when foundationController != address(0)).
    uint16 foundationDestinationBps;
    uint16 foundationPlatformBps;
    uint16 foundationCreatorBps;
    uint16 foundationBuybackBps;
}

/// @notice The deployed contracts of one launchpad instance.
struct Stack {
    CryptoJunkieFeeEscrow feeEscrow;
    CryptoJunkieFoundationVault foundationVault;
    CryptoJunkieMemeHook hook;
    CryptoJunkieLaunchLocker locker;
    CryptoJunkieBuybackVault buybackVault;
    CryptoJunkieLaunchFactory factory;
    CryptoJunkieLaunchDeployer launchDeployer;
    CryptoJunkieGraduationExecutor graduationExecutor;
    CryptoJunkieLaunchAndBuy router;
}
