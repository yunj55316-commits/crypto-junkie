// SPDX-License-Identifier: GPL-2.0-or-later
// Crypto Junkie edition (2026): test helper that owns the stack while it is being wired.
pragma solidity ^0.8.26;

import {Stack, StackConfig} from "../../script/StackTypes.sol";
import {StackDeployer} from "../../script/CryptoJunkieStack.sol";
import {CryptoJunkieLaunchFactory} from "../../src/CryptoJunkieLaunchFactory.sol";

/// @dev The stack deployment is by far the largest piece of code in the test suite, so it lives
/// in its own compilation unit (see `compilation_restrictions` in foundry.toml) and the tests
/// deploy this helper from its build artifact with `deployCode`. That keeps the test unit small
/// enough to compile on a 2 GB machine. `msg.sender` inside `deploy` is this contract, so it is
/// the initial owner of every admin contract.
contract StackFactory {
    function deploy(StackConfig memory c) external returns (Stack memory s) {
        s = StackDeployer.deploy(c);
    }

    function addLaunchConfig(Stack memory s, CryptoJunkieLaunchFactory.LaunchConfig memory config)
        external
        returns (uint256 id)
    {
        return s.factory.addLaunchConfig(config);
    }

    function setLaunchEnabled(Stack memory s, bool enabled) external {
        s.factory.setLaunchEnabled(enabled);
    }
}
