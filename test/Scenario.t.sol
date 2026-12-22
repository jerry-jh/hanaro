// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VaultFixture} from "./VaultFixture.sol";
import {SettlementVault} from "../src/SettlementVault.sol";

contract ScenarioTest is VaultFixture {
    function testT04ReferenceScenario() public {
        assertEq(clock.timestamp(), START);
        _referencePolicy();
        assertEq(clock.period(), 202610);
        assertEq(governance.activePolicy(), 1);
        _fund();
        assertEq(tokenA.balanceOf(address(vault)), 93_120);
        uint256 id = _request(80_000);
        _ready(id);
        assertEq(uint256(vault.requestStatus(id)), uint256(SettlementVault.Status.Ready));
        vm.prank(BANK_A);
        vault.executePayment(id);
        assertEq(tokenA.balanceOf(address(vault)), 13_120);
        assertEq(tokenB.balanceOf(VENDOR), 80_000);
        assertEq(tokenA.totalSupply(), 13_120);
        assertEq(tokenB.totalSupply(), 80_000);
        assertEq(wholesale.balanceOf(BANK_A), 420_000);
        assertEq(wholesale.balanceOf(BANK_B), 580_000);
        assertEq(wholesale.totalSupply(), 1_000_000);
        vm.prank(VENDOR);
        tokenB.redeem(80_000);
        assertEq(tokenB.totalSupply(), 0);
        assertEq(tokenB.depositBalance(VENDOR), 80_000);
    }
}
