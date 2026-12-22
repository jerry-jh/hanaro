// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {GrantFixture} from "./GrantFixture.sol";
import {GrantPrograms} from "../src/GrantPrograms.sol";
import {GrantIssuer} from "../src/GrantIssuer.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: return eligibility, claim sanity and unallocated budget returns.
contract V2FixClaimsTest is GrantFixture {
    function setUp() public override {
        super.setUp();
        _setupGrants();
    }

    function _issuerWithReturnWallet(address wallet) internal returns (GrantIssuer fresh) {
        fresh = new GrantIssuer(
            GrantPrograms.Config(DISTRICT, PLATFORM, tokenA, settlement, clock, wallet),
            GrantPrograms.ProgramInput(5, 20_000, 0, 0, _programScopes(0), EXPIRY),
            GrantPrograms.ProgramInput(0, 10_000, 8000, 100_000, _programScopes(1), EXPIRY)
        );
        vm.prank(BANK_A);
        tokenA.registerCustomer(address(fresh));
    }

    function _fundingRefusedForReturnWallet(address wallet) internal {
        GrantIssuer fresh = _issuerWithReturnWallet(wallet);
        vm.prank(DISTRICT);
        tokenA.approve(address(fresh), 1);
        uint256 beforeDistrict = tokenA.balanceOf(DISTRICT);
        vm.prank(DISTRICT);
        vm.expectRevert(NotRegisteredCustomer.selector);
        fresh.fundBudget(0, 1);
        assertEq(fresh.budget(0), 0);
        assertEq(tokenA.balanceOf(address(fresh)), 0);
        assertEq(tokenA.balanceOf(DISTRICT), beforeDistrict);
        assertEq(tokenA.allowance(DISTRICT, address(fresh)), 1);
    }

    function testFundingRefusesUnregisteredReturnWalletWithoutMovingTokens() public {
        _fundingRefusedForReturnWallet(OTHER);
    }

    function testFundingRefusesOtherBankReturnWalletWithoutMovingTokens() public {
        _fundingRefusedForReturnWallet(VENDOR);
    }

    function testIssuanceRechecksOperatingSupportModeAfterApproval() public {
        vm.prank(PLATFORM);
        issuer.submitRecord(address(vault), 0, PERIOD, 5, 5);
        vm.prank(DISTRICT);
        issuer.approveClaim(address(vault), 0, PERIOD);
        _grantPolicy(BuildingGovernance.SupportMode.FacilityImprovement);
        bytes32 beforeState = _grantSnapshot();
        vm.prank(BANK_A);
        vm.expectRevert(SupportModeMismatch.selector);
        issuer.issueClaim(address(vault), 0, PERIOD);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testOperatingMinimumAboveRegisteredSpacesIsInvalidRecord() public {
        bytes32 beforeState = _grantSnapshot();
        vm.prank(PLATFORM);
        vm.expectRevert(InvalidAmount.selector);
        issuer.submitRecord(address(vault), 0, PERIOD, 5, 6);
        assertEq(_grantSnapshot(), beforeState);
    }

    function _returnBudget(address caller, uint8 program, bytes4 reason) internal {
        vm.prank(caller);
        (bool ok, bytes memory result) =
            address(issuer).call(abi.encodeWithSignature("returnBudgetExpired(uint8)", program));
        if (reason == bytes4(0)) {
            assertTrue(ok);
        } else {
            assertFalse(ok);
            assertEq(result, abi.encodeWithSelector(reason));
        }
    }

    function testUnallocatedBudgetCannotReturnBeforeExpiry() public {
        bytes32 beforeState = _grantSnapshot();
        _returnBudget(OTHER, 0, NotExpired.selector);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testAnyoneReturnsOnlyUnallocatedBudgetToFixedWalletAfterExpiry() public {
        _issueGrants();
        uint256 beforeDistrict = tokenA.balanceOf(DISTRICT);
        vm.prank(OPERATOR);
        clock.advance(EXPIRY + 1);
        _returnBudget(OTHER, 0, bytes4(0));
        assertEq(tokenA.balanceOf(DISTRICT), beforeDistrict + 200_000);
        assertEq(tokenA.balanceOf(OTHER), 0);
        assertEq(issuer.budget(0), 0);
        assertEq(issuer.cumulativeBudgetReturned(0), 200_000);
        assertEq(issuer.budget(1), 160_000);
        assertEq(issuer.grantBalance(address(vault), 0), 100_000);
        assertEq(issuer.grantBalance(address(vault), 1), 40_000);
        assertEq(
            tokenA.balanceOf(address(issuer)),
            issuer.budget(0) + issuer.budget(1) + issuer.outstanding(0) + issuer.outstanding(1)
        );
        _returnBudget(R1, 1, bytes4(0));
        assertEq(tokenA.balanceOf(DISTRICT), beforeDistrict + 360_000);
        assertEq(tokenA.balanceOf(address(issuer)), 140_000);
        assertEq(issuer.budget(1), 0);
        assertEq(issuer.cumulativeBudgetReturned(1), 160_000);
        assertEq(tokenA.balanceOf(address(issuer)), issuer.outstanding(0) + issuer.outstanding(1));
    }

    function testSecondUnallocatedBudgetReturnRefusedUnchanged() public {
        vm.prank(OPERATOR);
        clock.advance(EXPIRY + 1);
        _returnBudget(OTHER, 0, bytes4(0));
        bytes32 beforeState = _grantSnapshot();
        _returnBudget(OTHER, 0, EmptyBudget.selector);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testUnallocatedBudgetReturnRejectsInvalidProgram() public {
        bytes32 beforeState = _grantSnapshot();
        _returnBudget(OTHER, 2, InvalidProgram.selector);
        assertEq(_grantSnapshot(), beforeState);
    }
}
