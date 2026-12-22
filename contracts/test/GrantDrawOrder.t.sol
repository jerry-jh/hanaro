// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {GrantFixture} from "./GrantFixture.sol";

contract GrantDrawOrderTest is GrantFixture {
    function _programScopes(uint8 program) internal pure override returns (bytes32[] memory scopes) {
        scopes = new bytes32[](1);
        scopes[0] = program == 0 ? MAINTENANCE : CONVENIENCE;
    }

    function testDrawsOnlySecondProgramWhenFirstDisallowsScope() public {
        _setupGrants();
        _issueGrants();
        uint256 id = _grantRequest(20_000, RENTAL_PURPOSE, RENTAL);
        _ready(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        assertEq(issuer.grantBalance(address(vault), 0), 100_000);
        assertEq(issuer.grantBalance(address(vault), 1), 20_000);
        assertEq(issuer.cumulativeSpent(0), 0);
        assertEq(issuer.cumulativeSpent(1), 20_000);
        assertEq(tokenB.balanceOf(RENTAL), 20_000);
        assertEq(tokenA.balanceOf(address(vault)), 13_120);
    }
}
