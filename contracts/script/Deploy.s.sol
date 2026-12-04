// SPDX-License-Identifier: GPL-2.0-or-later
// Crypto Junkie edition (2026): one-shot deployment of the whole launchpad. See NOTICE.md.
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {Vm} from "forge-std/Vm.sol";

import {Stack, StackConfig} from "./StackTypes.sol";
import {StackDeployer} from "./CryptoJunkieStack.sol";
import {CryptoJunkieLaunchFactory} from "../src/CryptoJunkieLaunchFactory.sol";

/// @notice Reads the deployment environment. Kept in its own contract so that `Deploy.run`
/// stays small: the IR optimizer inlines every internal helper into it, and a `run` that
/// mixed twenty-five cheatcode calls with the whole stack deployment needed more memory
/// than a small build machine has.
contract DeployConfigReader {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    // PancakeSwap Infinity (CL) on BNB Smart Chain, chain id 56.
    address constant BSC_POOL_MANAGER = 0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b;
    address constant BSC_POSITION_MANAGER = 0x55f4c8abA71A1e923edC303eb4fEfF14608cC226;
    address constant BSC_PERMIT2 = 0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768;

    function read(address deployer)
        external
        view
        returns (
            StackConfig memory c,
            CryptoJunkieLaunchFactory.LaunchConfig memory lc,
            address finalOwner,
            bool enableLaunches
        )
    {
        bool isBsc = block.chainid == 56;
        c.poolManager = vm.envOr("POOL_MANAGER", isBsc ? BSC_POOL_MANAGER : address(0));
        c.positionManager = vm.envOr("POSITION_MANAGER", isBsc ? BSC_POSITION_MANAGER : address(0));
        c.permit2 = vm.envOr("PERMIT2", isBsc ? BSC_PERMIT2 : address(0));
        require(
            c.poolManager != address(0) && c.positionManager != address(0) && c.permit2 != address(0),
            "set POOL_MANAGER, POSITION_MANAGER and PERMIT2 for this chain"
        );

        // The broadcaster owns every admin contract while the one-time wiring runs.
        c.owner = deployer;
        c.protocolFeeRecipient = vm.envOr("PROTOCOL_FEE_RECIPIENT", deployer);
        c.feeSweepOperator = vm.envOr("FEE_SWEEP_OPERATOR", deployer);
        c.foundationController = vm.envOr("FOUNDATION_CONTROLLER", address(0));

        c.launchFee = vm.envOr("LAUNCH_FEE", uint256(0.002 ether));
        c.snipeTaxStartBps = vm.envOr("SNIPE_TAX_START_BPS", uint256(9900));
        c.snipeTaxSeconds = vm.envOr("SNIPE_TAX_SECONDS", uint256(15));
        c.maxCreatorTaxBps = vm.envOr("MAX_CREATOR_TAX_BPS", uint256(0));

        c.protocolFeeShareBps = uint16(vm.envOr("PROTOCOL_FEE_SHARE_BPS", uint256(3000)));
        c.hookFeeBps = uint16(vm.envOr("HOOK_FEE_BPS", uint256(200)));
        c.buybackBurnBps = uint16(vm.envOr("BUYBACK_BURN_BPS", uint256(2000)));
        c.maxInternalPriceImpactBps = uint16(vm.envOr("MAX_INTERNAL_PRICE_IMPACT_BPS", uint256(300)));

        c.foundationDestinationBps = uint16(vm.envOr("FOUNDATION_DESTINATION_BPS", uint256(100)));
        c.foundationPlatformBps = uint16(vm.envOr("FOUNDATION_PLATFORM_BPS", uint256(50)));
        c.foundationCreatorBps = uint16(vm.envOr("FOUNDATION_CREATOR_BPS", uint256(25)));
        c.foundationBuybackBps = uint16(vm.envOr("FOUNDATION_BUYBACK_BPS", uint256(25)));

        lc.supply = vm.envOr("LAUNCH_SUPPLY", uint256(1_000_000_000e18));
        lc.curveFeeBps = vm.envOr("CURVE_FEE_BPS", uint256(50));
        lc.phantomQuote = vm.envOr("PHANTOM_QUOTE", uint256(6 ether));
        lc.graduationThreshold = vm.envOr("GRADUATION_THRESHOLD", uint256(15 ether));
        lc.poolFee = 0; // the graduated pool must have no core LP fee; the hook is the only fee layer
        lc.tickSpacing = int24(uint24(vm.envOr("TICK_SPACING", uint256(200))));
        lc.enabled = true;

        finalOwner = vm.envOr("OWNER", deployer);
        enableLaunches = vm.envOr("ENABLE_LAUNCHES", true);
    }
}

/// @notice Writes `deployments/<chainId>.json` and prints the result.
contract DeployReporter {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function report(
        Stack memory s,
        StackConfig memory c,
        CryptoJunkieLaunchFactory.LaunchConfig memory lc,
        uint256 configId,
        address deployer,
        address finalOwner,
        bool launchesEnabled
    ) external {
        string memory obj = "cryptoJunkie";
        vm.serializeUint(obj, "chainId", block.chainid);
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeAddress(obj, "owner", finalOwner);
        vm.serializeAddress(obj, "protocolFeeRecipient", c.protocolFeeRecipient);
        vm.serializeAddress(obj, "feeSweepOperator", c.feeSweepOperator);
        vm.serializeAddress(obj, "foundationController", c.foundationController);
        vm.serializeAddress(obj, "poolManager", c.poolManager);
        vm.serializeAddress(obj, "positionManager", c.positionManager);
        vm.serializeAddress(obj, "permit2", c.permit2);
        vm.serializeAddress(obj, "feeEscrow", address(s.feeEscrow));
        vm.serializeAddress(obj, "foundationVault", address(s.foundationVault));
        vm.serializeAddress(obj, "hook", address(s.hook));
        vm.serializeAddress(obj, "locker", address(s.locker));
        vm.serializeAddress(obj, "buybackVault", address(s.buybackVault));
        vm.serializeAddress(obj, "factory", address(s.factory));
        vm.serializeAddress(obj, "launchDeployer", address(s.launchDeployer));
        vm.serializeAddress(obj, "graduationExecutor", address(s.graduationExecutor));
        vm.serializeAddress(obj, "router", address(s.router));
        vm.serializeUint(obj, "launchConfigId", configId);
        vm.serializeUint(obj, "launchFee", c.launchFee);
        vm.serializeUint(obj, "snipeTaxStartBps", c.snipeTaxStartBps);
        vm.serializeUint(obj, "snipeTaxSeconds", c.snipeTaxSeconds);
        vm.serializeUint(obj, "maxCreatorTaxBps", c.maxCreatorTaxBps);
        vm.serializeUint(obj, "hookFeeBps", c.hookFeeBps);
        vm.serializeUint(obj, "protocolFeeShareBps", c.protocolFeeShareBps);
        vm.serializeUint(obj, "buybackBurnBps", c.buybackBurnBps);
        vm.serializeUint(obj, "maxInternalPriceImpactBps", c.maxInternalPriceImpactBps);
        vm.serializeUint(obj, "foundationDestinationBps", c.foundationDestinationBps);
        vm.serializeUint(obj, "foundationPlatformBps", c.foundationPlatformBps);
        vm.serializeUint(obj, "foundationCreatorBps", c.foundationCreatorBps);
        vm.serializeUint(obj, "foundationBuybackBps", c.foundationBuybackBps);
        vm.serializeUint(obj, "supply", lc.supply);
        vm.serializeUint(obj, "curveFeeBps", lc.curveFeeBps);
        vm.serializeUint(obj, "phantomQuote", lc.phantomQuote);
        vm.serializeUint(obj, "graduationThreshold", lc.graduationThreshold);
        vm.serializeUint(obj, "tickSpacing", uint256(int256(lc.tickSpacing)));
        vm.serializeBool(obj, "launchesEnabled", launchesEnabled);
        string memory json = vm.serializeUint(obj, "startBlock", block.number);

        vm.createDir("deployments", true);
        string memory path = string.concat("deployments/", vm.toString(block.chainid), ".json");
        vm.writeJson(json, path);

        console2.log("chainId            ", block.chainid);
        console2.log("factory            ", address(s.factory));
        console2.log("router             ", address(s.router));
        console2.log("hook               ", address(s.hook));
        console2.log("feeEscrow          ", address(s.feeEscrow));
        console2.log("locker             ", address(s.locker));
        console2.log("buybackVault       ", address(s.buybackVault));
        console2.log("launchDeployer     ", address(s.launchDeployer));
        console2.log("graduationExecutor ", address(s.graduationExecutor));
        console2.log("foundationVault    ", address(s.foundationVault));
        console2.log("launchConfigId     ", configId);
        console2.log("fee regime         ", c.foundationController == address(0) ? "legacy" : "foundation");
        console2.log("owner              ", finalOwner);
        console2.log("manifest           ", path);
        if (finalOwner != deployer) {
            console2.log("ownership handover started: the new owner must call acceptOwnership() on 5 contracts");
        }
    }
}

/// @notice Deploys and wires the Crypto Junkie stack, registers the default launch config,
/// enables launches and writes `deployments/<chainId>.json` for the portal.
///
/// @dev The broadcaster (`PRIVATE_KEY`) becomes the initial owner of every admin contract,
/// because the one-time wiring calls are `onlyOwner`. Set `OWNER` to a different address to
/// start the Ownable2Step handover at the end of the run; that address then has to call
/// `acceptOwnership()` on the hook, locker, buyback vault, factory and router.
///
/// Required environment:
///   PRIVATE_KEY              deployer key (needs a little native value for gas and 1 wei)
///
/// Optional environment (defaults are the production values of the launchpad this is based on):
///   POOL_MANAGER, POSITION_MANAGER, PERMIT2   PancakeSwap Infinity singletons (default: BSC mainnet)
///   OWNER                     final owner of the admin contracts (default: deployer)
///   PROTOCOL_FEE_RECIPIENT    launch-fee destination and platform-share key (default: deployer)
///   FEE_SWEEP_OPERATOR        may run the internal buyback/burn conversions (default: deployer)
///   FOUNDATION_CONTROLLER     set to enable the four-way Foundation fee regime; 0 = legacy regime
///   LAUNCH_FEE                native launch fee in wei (default 0.002 ether)
///   SNIPE_TAX_START_BPS       opening anti-snipe tax, 0 disables it (default 9900)
///   SNIPE_TAX_SECONDS         anti-snipe window (default 15)
///   MAX_CREATOR_TAX_BPS       ceiling for the creator tax (default 0)
///   HOOK_FEE_BPS              legacy-regime total trade fee (default 200)
///   PROTOCOL_FEE_SHARE_BPS    legacy-regime protocol share of the fee (default 3000)
///   BUYBACK_BURN_BPS          legacy-regime buyback slice of the creator share (default 2000)
///   MAX_INTERNAL_PRICE_IMPACT_BPS  cap for the internal buyback swap (default 300)
///   FOUNDATION_*_BPS          destination/platform/creator/buyback split (default 100/50/25/25)
///   LAUNCH_SUPPLY, CURVE_FEE_BPS, PHANTOM_QUOTE, GRADUATION_THRESHOLD, TICK_SPACING
///   ENABLE_LAUNCHES           false leaves the factory paused after deployment
///
/// Usage:
///   forge script script/Deploy.s.sol:Deploy --rpc-url $BSC_RPC_URL --broadcast
contract Deploy is Script {
    function run() external returns (Stack memory s) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);

        // Both helpers run outside the broadcast window, so they are never sent as transactions.
        (
            StackConfig memory c,
            CryptoJunkieLaunchFactory.LaunchConfig memory lc,
            address finalOwner,
            bool enableLaunches
        ) = new DeployConfigReader().read(deployer);

        vm.startBroadcast(pk);
        s = StackDeployer.deploy(c);
        uint256 configId = s.factory.addLaunchConfig(lc);
        if (enableLaunches) s.factory.setLaunchEnabled(true);
        if (finalOwner != deployer) StackDeployer.handOverOwnership(s, finalOwner);
        vm.stopBroadcast();

        new DeployReporter().report(s, c, lc, configId, deployer, finalOwner, enableLaunches);
    }
}
