// SPDX-License-Identifier: GPL-2.0-or-later
// Crypto Junkie edition (2026): post-graduation swap helper for the fork tests.
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ICLPoolManager} from "infinity-core/src/pool-cl/interfaces/ICLPoolManager.sol";
import {IVault} from "infinity-core/src/interfaces/IVault.sol";
import {ILockCallback} from "infinity-core/src/interfaces/ILockCallback.sol";
import {PoolKey} from "infinity-core/src/types/PoolKey.sol";
import {Currency, CurrencyLibrary} from "infinity-core/src/types/Currency.sol";
import {BalanceDelta} from "infinity-core/src/types/BalanceDelta.sol";
import {TickMath} from "infinity-core/src/pool-cl/libraries/TickMath.sol";

/// @notice Minimal PancakeSwap Infinity CL swapper: locks the Vault, swaps on the pool manager,
/// settles what it owes and takes what it is owed to `recipient`. Exact-input only.
contract TestSwapRouter is ILockCallback {
    using CurrencyLibrary for Currency;

    IVault public immutable vault;
    ICLPoolManager public immutable poolManager;

    struct CallbackData {
        PoolKey key;
        bool zeroForOne;
        int256 amountSpecified;
        address recipient;
    }

    constructor(IVault vault_, ICLPoolManager poolManager_) {
        vault = vault_;
        poolManager = poolManager_;
    }

    function swap(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, address recipient)
        external
        payable
        returns (BalanceDelta delta)
    {
        require(amountSpecified < 0, "exact input only");
        Currency input = zeroForOne ? key.currency0 : key.currency1;
        if (!input.isNative()) {
            IERC20(Currency.unwrap(input)).transferFrom(msg.sender, address(this), uint256(-amountSpecified));
        }
        bytes memory result = vault.lock(
            abi.encode(
                CallbackData({key: key, zeroForOne: zeroForOne, amountSpecified: amountSpecified, recipient: recipient})
            )
        );
        delta = abi.decode(result, (BalanceDelta));
    }

    function lockAcquired(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(vault), "not vault");
        CallbackData memory d = abi.decode(data, (CallbackData));

        BalanceDelta delta = poolManager.swap(
            d.key,
            ICLPoolManager.SwapParams({
                zeroForOne: d.zeroForOne,
                amountSpecified: d.amountSpecified,
                sqrtPriceLimitX96: d.zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1
            }),
            ""
        );
        _settle(d.key.currency0, delta.amount0(), d.recipient);
        _settle(d.key.currency1, delta.amount1(), d.recipient);
        return abi.encode(delta);
    }

    function _settle(Currency currency, int128 amount, address recipient) private {
        if (amount < 0) {
            uint256 owed = uint256(uint128(-amount));
            vault.sync(currency);
            if (currency.isNative()) {
                vault.settle{value: owed}();
            } else {
                IERC20(Currency.unwrap(currency)).transfer(address(vault), owed);
                vault.settle();
            }
        } else if (amount > 0) {
            vault.take(currency, recipient, uint256(uint128(amount)));
        }
    }

    receive() external payable {}
}
