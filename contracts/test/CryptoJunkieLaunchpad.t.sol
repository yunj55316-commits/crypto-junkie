// SPDX-License-Identifier: GPL-2.0-or-later
// Crypto Junkie edition (2026): end-to-end tests of the launchpad against the real
// PancakeSwap Infinity deployment on a BNB Smart Chain fork.
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";

import {ICLPoolManager} from "infinity-core/src/pool-cl/interfaces/ICLPoolManager.sol";
import {IVault} from "infinity-core/src/interfaces/IVault.sol";
import {PoolKey} from "infinity-core/src/types/PoolKey.sol";
import {PoolId} from "infinity-core/src/types/PoolId.sol";
import {Currency} from "infinity-core/src/types/Currency.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";

import {Stack, StackConfig} from "../script/StackTypes.sol";
import {CryptoJunkieLaunchFactory} from "../src/CryptoJunkieLaunchFactory.sol";
import {CryptoJunkieBondingCurve} from "../src/CryptoJunkieBondingCurve.sol";
import {CryptoJunkieLauncherToken} from "../src/CryptoJunkieLauncherToken.sol";
import {GraduationPhase} from "../src/interfaces/ILaunchpadV2.sol";
import {TestSwapRouter} from "./utils/TestSwapRouter.sol";

/// @dev The two PancakeSwap entry points the portal uses once a token has graduated.
interface IUniversalRouter {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

interface ICLQuoter {
    struct QuoteExactSingleParams {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 exactAmount;
        bytes hookData;
    }

    function quoteExactInputSingle(QuoteExactSingleParams memory params)
        external
        returns (uint256 amountOut, uint256 gasEstimate);
}

/// @dev `test/utils/StackFactory.sol`, which is compiled in its own unit and deployed from its
/// build artifact, so the test unit does not carry the whole stack deployment.
interface IStackFactory {
    function deploy(StackConfig memory c) external returns (Stack memory s);
    function addLaunchConfig(Stack memory s, CryptoJunkieLaunchFactory.LaunchConfig memory config)
        external
        returns (uint256 id);
    function setLaunchEnabled(Stack memory s, bool enabled) external;
}

/// @dev `ICLRouterBase.CLSwapExactInputSingleParams`, redeclared so the test needs no extra import.
struct CLSwapExactInputSingleParams {
    PoolKey poolKey;
    bool zeroForOne;
    uint128 amountIn;
    uint128 amountOutMinimum;
    bytes hookData;
}

/// @dev The test base pins the live PancakeSwap Infinity singletons on a BSC mainnet fork,
/// so every test exercises the real pool manager, position manager, Permit2 and Vault.
abstract contract Base is Test {
    address constant VAULT = 0x238a358808379702088667322f80aC48bAd5e6c4;
    address constant POOL_MANAGER = 0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b;
    address constant POSITION_MANAGER = 0x55f4c8abA71A1e923edC303eb4fEfF14608cC226;
    address constant PERMIT2 = 0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768;
    address constant UNIVERSAL_ROUTER = 0xd9C500DfF816a1Da21A48A732d3498Bf09dc9AEB;
    address constant QUOTER = 0xd0737C9762912dD34c3271197E362Aa736Df0926;

    uint256 constant SUPPLY = 1_000_000_000e18;
    uint256 constant PHANTOM = 6 ether;
    uint256 constant THRESHOLD = 15 ether;
    uint256 constant LAUNCH_FEE = 0.002 ether;
    uint256 constant BPS = 10_000;

    address protocolFeeRecipient = _addr("protocol");
    address feeSweepOperator = _addr("sweeper");
    address foundationController = _addr("foundation");
    address alice = _addr("alice"); // creator
    address bob = _addr("bob");
    address carol = _addr("carol");

    Stack internal s;
    IStackFactory internal stackFactory;
    TestSwapRouter internal swapper;
    uint256 internal saltNonce;

    /// @dev forge-std's `makeAddr` derives an address from the publicly known private key
    /// keccak(name). On live chains anyone can attach an EIP-7702 delegation to such an address,
    /// and on BSC the `alice`, `bob` and `owner` addresses are already delegated to a sweeper
    /// that forwards every BNB it receives, which breaks balance assertions. These addresses are
    /// plain hashes with no known key, so they can never be delegated.
    function _addr(string memory name) internal returns (address addr) {
        addr = address(uint160(uint256(keccak256(abi.encodePacked("crypto-junkie:", name)))));
        vm.label(addr, name);
    }

    function _fork() internal {
        // Public BSC nodes are not archive nodes, so the default is the latest block.
        // Set FORK_BLOCK (and an archive RPC) to pin a historical block for reproducible runs.
        string memory url = vm.envOr("BSC_RPC_URL", string("https://bsc-dataseed.binance.org"));
        uint256 forkBlock = vm.envOr("FORK_BLOCK", uint256(0));
        if (forkBlock == 0) {
            vm.createSelectFork(url);
        } else {
            vm.createSelectFork(url, forkBlock);
        }
        swapper = new TestSwapRouter(IVault(VAULT), ICLPoolManager(POOL_MANAGER));
    }

    function _config(bool foundation) internal view returns (StackConfig memory c) {
        c.poolManager = POOL_MANAGER;
        c.positionManager = POSITION_MANAGER;
        c.permit2 = PERMIT2;
        c.protocolFeeRecipient = protocolFeeRecipient;
        c.feeSweepOperator = feeSweepOperator;
        c.foundationController = foundation ? foundationController : address(0);
        c.launchFee = LAUNCH_FEE;
        c.snipeTaxStartBps = 0;
        c.snipeTaxSeconds = 15;
        c.maxCreatorTaxBps = 0;
        // Legacy regime: 0.5% curve/hook fee, 30% of it to the protocol, 20% of the creator slice to buyback-and-lock.
        c.protocolFeeShareBps = 3000;
        c.hookFeeBps = 50;
        c.buybackBurnBps = 2000;
        c.maxInternalPriceImpactBps = 300;
        // Foundation regime: 2% total = 1% destination + 0.5% platform + 0.25% creator + 0.25% buyback-and-burn.
        c.foundationDestinationBps = 100;
        c.foundationPlatformBps = 50;
        c.foundationCreatorBps = 25;
        c.foundationBuybackBps = 25;
    }

    /// @dev The stack is deployed and configured by `StackFactory`, which is the initial owner of
    /// every admin contract. See `test/utils/StackFactory.sol` for why.
    function _deploy(StackConfig memory c) internal {
        stackFactory = IStackFactory(deployCode("StackFactory.sol:StackFactory"));
        c.owner = address(stackFactory);
        vm.deal(address(stackFactory), 1 ether); // 1 wei is forwarded to the Foundation controller
        s = stackFactory.deploy(c);
        stackFactory.addLaunchConfig(
            s,
            CryptoJunkieLaunchFactory.LaunchConfig({
                supply: SUPPLY,
                curveFeeBps: 50,
                phantomQuote: PHANTOM,
                graduationThreshold: THRESHOLD,
                poolFee: 0,
                tickSpacing: 200,
                enabled: true
            })
        );
        stackFactory.setLaunchEnabled(s, true);
    }

    function _params(address creatorFeeRecipient) internal returns (CryptoJunkieLaunchFactory.TokenParams memory p) {
        p.name = "Crypto Junkie";
        p.symbol = "JUNKIE";
        p.logo = "https://example.org/junkie.png";
        p.description = "The Crypto Junkie launchpad test token.";
        p.socials = CryptoJunkieLauncherToken.Socials({
            twitter: "https://x.com/cryptojunkie",
            telegram: "",
            discord: "",
            website: "https://cryptojunkie.example",
            farcaster: ""
        });
        p.creatorFeeRecipient = creatorFeeRecipient;
        p.creatorTaxBps = 0;
        p.buybackEnabled = true;
        p.expectedEconomics = s.factory.previewLaunchEconomics(0, address(0));
        p.salt = keccak256(abi.encode("salt", saltNonce++));
    }

    /// @dev The documented buy quote: fees come off the quote leg, then a constant-product fill.
    function _quoteBuy(uint256 quoteIn, uint256 quoteReserve, uint256 tokenReserve, uint256 feeBps, uint256 snipeBps)
        internal
        pure
        returns (uint256)
    {
        uint256 fee = (quoteIn * feeBps) / BPS;
        uint256 snipe = (quoteIn * snipeBps) / BPS;
        uint256 net = quoteIn - fee - snipe;
        return (net * tokenReserve) / (quoteReserve + net);
    }

    /// @dev The documented sell quote.
    function _quoteSell(uint256 tokensIn, uint256 quoteReserve, uint256 tokenReserve, uint256 feeBps)
        internal
        pure
        returns (uint256)
    {
        uint256 gross = (tokensIn * quoteReserve) / (tokenReserve + tokensIn);
        return gross - (gross * feeBps) / BPS;
    }

    /// @dev The INFI_SWAP input of the Universal Router: a list of one-byte action codes and
    /// one ABI-encoded parameter blob per action.
    function _infiSwap(bytes memory actions, bytes memory p0, bytes memory p1, bytes memory p2)
        internal
        pure
        returns (bytes[] memory inputs)
    {
        bytes[] memory params = new bytes[](3);
        params[0] = p0;
        params[1] = p1;
        params[2] = p2;
        inputs = new bytes[](1);
        inputs[0] = abi.encode(actions, params);
    }

    function _launchAndBuy(address creator, uint256 firstBuy, bool toFoundation)
        internal
        returns (address token, CryptoJunkieBondingCurve curve, uint256 tokensOut)
    {
        CryptoJunkieLaunchFactory.TokenParams memory p = _params(creator);
        uint256 minOut = (_quoteBuy(firstBuy, PHANTOM, SUPPLY, s.hook.hookFeeBps(), 0) * 99) / 100;
        vm.deal(creator, creator.balance + LAUNCH_FEE + firstBuy);
        vm.prank(creator);
        address curveAddr;
        (token, curveAddr, tokensOut) = s.router.launchAndBuy{value: LAUNCH_FEE + firstBuy}(
            p, 0, address(0), firstBuy, minOut, creator, toFoundation, new address[](0)
        );
        curve = CryptoJunkieBondingCurve(payable(curveAddr));
    }

    function _fillAndGraduate(address token, CryptoJunkieBondingCurve curve) internal returns (uint256 positionId) {
        vm.deal(carol, 100 ether);
        vm.prank(carol);
        curve.buy{value: 60 ether}(60 ether, 1, carol);
        // The completing buy clamps to the sellable allocation, refunds the rest and sweeps the curve in the same tx.
        assertEq(curve.sellableTokens(), 0, "curve not filled");
        assertTrue(curve.graduated(), "curve not graduated");
        assertEq(uint8(s.factory.getLaunchedToken(token).phase), uint8(GraduationPhase.Swept), "not swept");
        positionId = s.factory.createGraduatedPool(token);
    }
}

/// @notice The live fee regime: 2% split four ways, buyback leg burned, destination to the Foundation vault.
contract FoundationLifecycleTest is Base {
    function setUp() public {
        _fork();
        _deploy(_config(true));
    }

    function test_LaunchState() public {
        (address token, CryptoJunkieBondingCurve curve, uint256 tokensOut) = _launchAndBuy(alice, 1 ether, true);

        assertEq(CryptoJunkieLauncherToken(token).totalSupply(), SUPPLY, "supply");
        assertEq(CryptoJunkieLauncherToken(token).name(), "Crypto Junkie");
        assertEq(CryptoJunkieLauncherToken(token).symbol(), "JUNKIE");
        assertEq(CryptoJunkieLauncherToken(token).deployer(), alice);
        assertEq(CryptoJunkieLauncherToken(token).curve(), address(curve));

        uint256 reserved = (SUPPLY * PHANTOM) / (PHANTOM + THRESHOLD);
        assertEq(curve.reservedTokens(), reserved, "reserved");
        assertEq(curve.launchSupply(), SUPPLY);
        assertEq(curve.feeBps(), 200, "foundation fee total");
        assertEq(curve.toFoundation(), true);
        assertEq(curve.sellableTokens(), SUPPLY - reserved - tokensOut, "sellable");
        assertEq(IERC20(token).balanceOf(alice), tokensOut, "creator tokens");
        assertEq(IERC20(token).balanceOf(address(curve)), SUPPLY - tokensOut, "curve inventory");

        // The opening price: 6 BNB phantom against 1B tokens.
        (uint256 q, uint256 t) = curve.getReserves();
        assertEq(q, PHANTOM + 1 ether - 0.02 ether, "quote reserve after first buy");
        assertEq(t, SUPPLY - tokensOut, "token reserve");

        CryptoJunkieLaunchFactory.LaunchedToken memory launch = s.factory.getLaunchedToken(token);
        assertEq(launch.curve, address(curve));
        assertEq(launch.deployer, alice);
        assertEq(launch.creatorFeeRecipient, alice);
        assertEq(launch.graduationThreshold, THRESHOLD);
        assertEq(uint8(launch.phase), uint8(GraduationPhase.NotGraduated));
        assertTrue(launch.exists);
        assertEq(s.feeEscrow.balanceOf(protocolFeeRecipient), 0);
        assertEq(protocolFeeRecipient.balance, LAUNCH_FEE, "launch fee paid to the protocol recipient");
    }

    function test_BuySellQuotesMatchTheFormula() public {
        (address token, CryptoJunkieBondingCurve curve,) = _launchAndBuy(alice, 1 ether, true);

        (uint256 q, uint256 t) = curve.getReserves();
        uint256 expected = _quoteBuy(0.5 ether, q, t, 200, 0);
        vm.deal(bob, 10 ether);
        vm.prank(bob);
        uint256 got = curve.buy{value: 0.5 ether}(0.5 ether, (expected * 99) / 100, bob);
        assertEq(got, expected, "buy quote");
        assertEq(IERC20(token).balanceOf(bob), expected);

        (q, t) = curve.getReserves();
        uint256 tokensIn = expected / 2;
        uint256 expectedQuote = _quoteSell(tokensIn, q, t, 200);
        vm.prank(bob);
        IERC20(token).approve(address(curve), tokensIn);
        vm.prank(bob);
        uint256 out = curve.sell(tokensIn, (expectedQuote * 99) / 100, bob);
        assertEq(out, expectedQuote, "sell quote");
        assertEq(bob.balance, 10 ether - 0.5 ether + expectedQuote);

        // Fees are quote-denominated and stay on the curve until swept.
        assertGt(curve.quoteFeeBalance(), 0);
        assertEq(curve.realQuoteReserve(), curve.trackedQuote() - curve.quoteFeeBalance());
    }

    function test_FeeSweepSplitsFourWays() public {
        (address token, CryptoJunkieBondingCurve curve,) = _launchAndBuy(alice, 1 ether, true);
        vm.deal(bob, 10 ether);
        vm.prank(bob);
        curve.buy{value: 2 ether}(2 ether, 1, bob);

        uint256 pending = curve.quoteFeeBalance();
        uint256 destination = curve.destinationQuoteBalance();
        uint256 platform = curve.platformQuoteBalance();
        uint256 buyback = curve.buybackQuoteBalance();
        uint256 creator = pending - destination - platform - buyback;
        assertEq(pending, 0.06 ether, "2% of 3 BNB");

        uint256 sellableBefore = curve.sellableTokens();
        vm.prank(feeSweepOperator);
        curve.sweepFees(1);

        assertEq(curve.quoteFeeBalance(), 0);
        assertEq(s.feeEscrow.balanceOf(protocolFeeRecipient), platform, "platform credited");
        assertEq(s.feeEscrow.balanceOf(alice), creator, "creator credited");
        assertEq(address(s.foundationVault).balance, destination, "foundation vault funded");
        assertLt(CryptoJunkieLauncherToken(token).totalSupply(), SUPPLY, "buyback burned");
        // The burn is funded from the curve's own reserve, so the sellable allocation shrank.
        assertLt(curve.sellableTokens(), sellableBefore);
    }

    function test_GraduateAndTradeOnPancakeSwapInfinity() public {
        (address token, CryptoJunkieBondingCurve curve,) = _launchAndBuy(alice, 1 ether, true);

        uint256 positionId = _fillAndGraduate(token, curve);

        CryptoJunkieLaunchFactory.LaunchedToken memory launch = s.factory.getLaunchedToken(token);
        assertEq(uint8(launch.phase), uint8(GraduationPhase.PoolCreated));
        assertTrue(s.locker.isLocked(token), "position locked");
        assertEq(s.locker.lockedPositions(token), positionId);
        assertEq(IERC721(POSITION_MANAGER).ownerOf(positionId), address(s.locker), "locker owns the NFT");
        assertGt(s.locker.lockedTokenSupply(token), 0, "excess supply locked forever");
        assertEq(launch.sweptQuote, 0);

        PoolKey memory key = s.factory.poolKeyFor(token);
        PoolId poolId = key.toId();
        (uint160 sqrtPriceX96,,,) = ICLPoolManager(POOL_MANAGER).getSlot0(poolId);
        assertGt(sqrtPriceX96, 0, "pool initialised");
        (bool registered,,,,,,,,,,,,) = s.hook.launches(poolId);
        assertTrue(registered, "hook registered");

        // Buy on the graduated pool: native BNB in, launch token out. The hook takes 2% of the output leg.
        uint256 before = IERC20(token).balanceOf(carol);
        vm.prank(carol);
        swapper.swap{value: 0.1 ether}(key, true, -int256(0.1 ether), carol);
        uint256 received = IERC20(token).balanceOf(carol) - before;
        assertGt(received, 0, "bought from the pool");
        assertGt(s.hook.pendingFees(poolId, token), 0, "hook fee accrued in the token leg");

        // Sell back: the hook takes 2% of the BNB leg.
        uint256 bnbBefore = carol.balance;
        vm.prank(carol);
        IERC20(token).approve(address(swapper), received);
        vm.prank(carol);
        swapper.swap(key, false, -int256(received), carol);
        assertGt(carol.balance, bnbBefore, "sold into the pool");
        assertGt(s.hook.pendingFees(poolId, address(0)), 0, "hook fee accrued in the BNB leg");

        // The operator settles pool fees: token fees convert to BNB, the buyback leg burns.
        uint256 supplyBefore = CryptoJunkieLauncherToken(token).totalSupply();
        uint256 creatorBefore = s.feeEscrow.balanceOf(alice);
        uint256 platformBefore = s.feeEscrow.balanceOf(protocolFeeRecipient);
        vm.prank(feeSweepOperator);
        s.hook.sweepPoolFees(poolId, 1, 1);
        assertEq(s.hook.pendingFees(poolId, token), 0);
        assertEq(s.hook.pendingFees(poolId, address(0)), 0);
        assertGt(s.feeEscrow.balanceOf(alice), creatorBefore, "creator earned pool fees");
        assertGt(s.feeEscrow.balanceOf(protocolFeeRecipient), platformBefore, "platform earned pool fees");
        assertLe(CryptoJunkieLauncherToken(token).totalSupply(), supplyBefore);

        // Creators pull their revenue from the shared escrow.
        uint256 owed = s.feeEscrow.balanceOf(alice);
        assertGt(owed, 0);
        vm.prank(alice);
        s.feeEscrow.claim();
        assertEq(alice.balance, owed, "creator claimed");
        assertEq(s.feeEscrow.balanceOf(alice), 0);
    }

    /// @notice Once the pool exists the portal trades through PancakeSwap's Universal Router
    /// (INFI_SWAP: SETTLE, CL_SWAP_EXACT_IN_SINGLE, TAKE_ALL) and quotes with the CL quoter.
    /// This is the exact encoding the web portal sends.
    function test_GraduatedPoolSwapsThroughTheUniversalRouter() public {
        (address token, CryptoJunkieBondingCurve curve,) = _launchAndBuy(alice, 1 ether, true);
        _fillAndGraduate(token, curve);

        PoolKey memory key = s.factory.poolKeyFor(token);
        bool tokenIsCurrency0 = Currency.unwrap(key.currency0) == token;
        bool buyIsZeroForOne = !tokenIsCurrency0; // native BNB in

        // Buy 0.1 BNB of the token.
        (uint256 quoted,) = ICLQuoter(QUOTER).quoteExactInputSingle(
            ICLQuoter.QuoteExactSingleParams({
                poolKey: key, zeroForOne: buyIsZeroForOne, exactAmount: uint128(0.1 ether), hookData: ""
            })
        );
        assertGt(quoted, 0, "quote");

        uint256 tokenBefore = IERC20(token).balanceOf(carol);
        vm.deal(carol, 10 ether);
        vm.prank(carol);
        IUniversalRouter(UNIVERSAL_ROUTER).execute{value: 0.1 ether}(
            abi.encodePacked(uint8(0x10)), // INFI_SWAP
            _infiSwap(
                abi.encodePacked(uint8(0x0b), uint8(0x06), uint8(0x0f)), // SETTLE, CL_SWAP_EXACT_IN_SINGLE, TAKE_ALL
                abi.encode(address(0), uint256(0.1 ether), true),
                abi.encode(
                    CLSwapExactInputSingleParams({
                        poolKey: key,
                        zeroForOne: buyIsZeroForOne,
                        amountIn: uint128(0.1 ether),
                        amountOutMinimum: uint128((quoted * 99) / 100),
                        hookData: ""
                    })
                ),
                abi.encode(token, uint256(1))
            ),
            block.timestamp + 300
        );
        uint256 bought = IERC20(token).balanceOf(carol) - tokenBefore;
        assertEq(bought, quoted, "received the quoted tokens");

        // Sell half of it back. Permit2 pulls the token from the user on the router's behalf.
        uint256 sellAmount = bought / 2;
        (uint256 quotedBack,) = ICLQuoter(QUOTER).quoteExactInputSingle(
            ICLQuoter.QuoteExactSingleParams({
                poolKey: key, zeroForOne: tokenIsCurrency0, exactAmount: uint128(sellAmount), hookData: ""
            })
        );
        vm.startPrank(carol);
        IERC20(token).approve(PERMIT2, sellAmount);
        IAllowanceTransfer(PERMIT2).approve(token, UNIVERSAL_ROUTER, uint160(sellAmount), uint48(block.timestamp + 3600));
        uint256 bnbBefore = carol.balance;
        IUniversalRouter(UNIVERSAL_ROUTER).execute(
            abi.encodePacked(uint8(0x10)),
            _infiSwap(
                abi.encodePacked(uint8(0x0b), uint8(0x06), uint8(0x0f)),
                abi.encode(token, sellAmount, true),
                abi.encode(
                    CLSwapExactInputSingleParams({
                        poolKey: key,
                        zeroForOne: tokenIsCurrency0,
                        amountIn: uint128(sellAmount),
                        amountOutMinimum: uint128((quotedBack * 99) / 100),
                        hookData: ""
                    })
                ),
                abi.encode(address(0), uint256(1))
            ),
            block.timestamp + 300
        );
        vm.stopPrank();
        assertEq(carol.balance - bnbBefore, quotedBack, "received the quoted BNB");
    }

    function test_CreatorDestinationKeepsTheDestinationShare() public {
        (, CryptoJunkieBondingCurve curve,) = _launchAndBuy(alice, 1 ether, false);
        assertEq(curve.toFoundation(), false);

        vm.prank(feeSweepOperator);
        curve.sweepFees(1);

        // Without `toFoundation`, the 1% destination share goes to the creator payout address as well:
        // creator 0.25% + destination 1% = 1.25% of 1 BNB; platform 0.5%; buyback 0.25% burned.
        assertEq(address(s.foundationVault).balance, 0);
        assertEq(s.feeEscrow.balanceOf(alice), 0.0125 ether, "creator + destination");
        assertEq(s.feeEscrow.balanceOf(protocolFeeRecipient), 0.005 ether, "platform");
    }

    function test_EconomicsPinRejectsStaleTerms() public {
        CryptoJunkieLaunchFactory.TokenParams memory p = _params(alice);
        p.expectedEconomics = keccak256("stale");
        vm.deal(alice, LAUNCH_FEE);
        vm.prank(alice);
        vm.expectRevert();
        s.factory.launchToken{value: LAUNCH_FEE}(p, 0, address(0), true, new address[](0));
    }

    function test_LaunchWithoutRouter() public {
        CryptoJunkieLaunchFactory.TokenParams memory p = _params(alice);
        vm.deal(alice, LAUNCH_FEE);
        vm.prank(alice);
        (address token, address curve) = s.factory.launchToken{value: LAUNCH_FEE}(p, 0, address(0), true);
        assertEq(CryptoJunkieBondingCurve(payable(curve)).token(), token);
        assertEq(
            CryptoJunkieBondingCurve(payable(curve)).sellableTokens(),
            SUPPLY - CryptoJunkieBondingCurve(payable(curve)).reservedTokens()
        );
        assertTrue(CryptoJunkieBondingCurve(payable(curve)).snipeTaxExempt(alice), "launcher exempt");
    }
}

/// @notice The legacy regime: 0.5% fee, protocol/creator/buyback-and-lock split, no Foundation vault.
contract LegacyLifecycleTest is Base {
    function setUp() public {
        _fork();
        _deploy(_config(false));
    }

    function test_BuybackLocksIntoTheFiveYearVest() public {
        (address token, CryptoJunkieBondingCurve curve,) = _launchAndBuy(alice, 1 ether, false);
        assertEq(curve.feeBps(), 50);
        assertEq(curve.foundationFeePolicy().foundationVault, address(0));

        vm.deal(bob, 10 ether);
        vm.prank(bob);
        curve.buy{value: 2 ether}(2 ether, 1, bob);

        uint256 pending = curve.quoteFeeBalance();
        assertEq(pending, 0.015 ether, "0.5% of 3 BNB");

        vm.prank(feeSweepOperator);
        curve.sweepFees(1);

        // 30% of the fee to the protocol, 20% of the creator slice bought back and locked, the rest to the creator.
        assertEq(s.feeEscrow.balanceOf(protocolFeeRecipient), 0.0045 ether, "protocol");
        assertEq(s.feeEscrow.balanceOf(alice), 0.0084 ether, "creator");
        uint256 locked = s.buybackVault.totalLocked(token);
        assertGt(locked, 0, "buyback locked");
        assertEq(s.buybackVault.totalReleased(token), 0);
        assertEq(CryptoJunkieLauncherToken(token).totalSupply(), SUPPLY, "legacy regime burns nothing");
    }

    function test_GraduateAndSettlePoolFees() public {
        (address token, CryptoJunkieBondingCurve curve,) = _launchAndBuy(alice, 1 ether, false);
        _fillAndGraduate(token, curve);

        PoolKey memory key = s.factory.poolKeyFor(token);
        PoolId poolId = key.toId();
        vm.prank(carol);
        swapper.swap{value: 0.1 ether}(key, true, -int256(0.1 ether), carol);

        uint256 balance = IERC20(token).balanceOf(carol);
        vm.prank(carol);
        IERC20(token).approve(address(swapper), balance);
        vm.prank(carol);
        swapper.swap(key, false, -int256(balance), carol);

        vm.prank(feeSweepOperator);
        s.hook.sweepPoolFees(poolId, 1, 1);
        assertEq(s.hook.pendingFees(poolId, token), 0);
        assertEq(s.hook.pendingFees(poolId, address(0)), 0);
        assertGt(s.buybackVault.totalLocked(token), 0, "pool buyback locked");
    }
}

/// @notice The launch-window (anti-snipe) tax: starts at 99% of the quote leg and halves fourteen times.
contract SnipeTaxTest is Base {
    function setUp() public {
        _fork();
        StackConfig memory c = _config(true);
        c.snipeTaxStartBps = 9900;
        c.snipeTaxSeconds = 15;
        _deploy(c);
    }

    function test_OpeningBuysPayTheDecayingTax() public {
        CryptoJunkieLaunchFactory.TokenParams memory p = _params(alice);
        vm.deal(alice, LAUNCH_FEE);
        vm.prank(alice);
        (address token, address curveAddr) = s.factory.launchToken{value: LAUNCH_FEE}(p, 0, address(0), true);
        CryptoJunkieBondingCurve curve = CryptoJunkieBondingCurve(payable(curveAddr));

        assertEq(curve.currentSnipeTaxBps(alice), 0, "creator exempt");
        assertEq(curve.currentSnipeTaxBps(bob), 9900, "window opens at 99%");

        // Bob buys in the launch second: 97% of his spend is taxed (99% capped so he keeps at least 1% net of the fee).
        uint256 capped = BPS - 200 - 100;
        uint256 expected = _quoteBuy(1 ether, PHANTOM, SUPPLY, 200, capped);
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        uint256 got = curve.buy{value: 1 ether}(1 ether, 1, bob);
        assertEq(got, expected, "taxed quote");
        assertEq(IERC20(token).balanceOf(bob), expected);
        assertEq(curve.quoteFeeBalance(), 0.99 ether, "snipe tax joins the fee bucket");

        // Three seconds in the tax has already halved twice; after the window it is gone.
        vm.warp(block.timestamp + 3);
        assertLt(curve.currentSnipeTaxBps(bob), 9900);
        vm.warp(block.timestamp + 12);
        assertEq(curve.currentSnipeTaxBps(bob), 0, "window closed");

        (uint256 q, uint256 t) = curve.getReserves();
        uint256 untaxed = _quoteBuy(1 ether, q, t, 200, 0);
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        assertEq(curve.buy{value: 1 ether}(1 ether, 1, bob), untaxed);
    }
}
