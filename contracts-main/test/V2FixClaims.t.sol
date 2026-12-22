// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VoucherFixture} from "./VoucherFixture.sol";
import {VoucherPrograms} from "../src/VoucherPrograms.sol";
import {VoucherIssuer} from "../src/VoucherIssuer.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: return eligibility, claim sanity and unallocated budget returns.
contract V2FixClaimsTest is VoucherFixture {
    function setUp() public override {
        super.setUp();
        _setupVouchers();
    }

    function _issuerWithReturnWallet(address wallet) internal returns (VoucherIssuer fresh) {
        fresh = new VoucherIssuer(
            VoucherPrograms.Config(DISTRICT, PLATFORM, tokenA, settlement, clock, wallet),
            VoucherPrograms.ProgramInput(5, 20_000, 0, 0, _programScopes(0), EXPIRY),
            VoucherPrograms.ProgramInput(0, 10_000, 8000, 100_000, _programScopes(1), EXPIRY)
        );
        vm.prank(BANK_A);
        tokenA.registerCustomer(address(fresh));
    }

    function _fundingRefusedForReturnWallet(address wallet) internal {
        VoucherIssuer fresh = _issuerWithReturnWallet(wallet);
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
        _voucherPolicy(BuildingGovernance.SupportMode.FacilityImprovement);
        bytes32 beforeState = _voucherSnapshot();
        vm.prank(BANK_A);
        vm.expectRevert(SupportModeMismatch.selector);
        issuer.issueClaim(address(vault), 0, PERIOD);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testOperatingMinimumAboveRegisteredSpacesIsInvalidRecord() public {
        bytes32 beforeState = _voucherSnapshot();
        vm.prank(PLATFORM);
        vm.expectRevert(InvalidAmount.selector);
        issuer.submitRecord(address(vault), 0, PERIOD, 5, 6);
        assertEq(_voucherSnapshot(), beforeState);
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
        bytes32 beforeState = _voucherSnapshot();
        _returnBudget(OTHER, 0, NotExpired.selector);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testAnyoneReturnsOnlyUnallocatedBudgetToFixedWalletAfterExpiry() public {
        _issueVouchers();
        uint256 beforeDistrict = tokenA.balanceOf(DISTRICT);
        vm.prank(OPERATOR);
        clock.advance(EXPIRY + 1);
        _returnBudget(OTHER, 0, bytes4(0));
        assertEq(tokenA.balanceOf(DISTRICT), beforeDistrict + 200_000);
        assertEq(tokenA.balanceOf(OTHER), 0);
        assertEq(issuer.budget(0), 0);
        assertEq(issuer.cumulativeBudgetReturned(0), 200_000);
        assertEq(issuer.budget(1), 160_000);
        assertEq(issuer.voucherBalance(address(vault), 0), 100_000);
        assertEq(issuer.voucherBalance(address(vault), 1), 40_000);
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
        bytes32 beforeState = _voucherSnapshot();
        _returnBudget(OTHER, 0, EmptyBudget.selector);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testUnallocatedBudgetReturnRejectsInvalidProgram() public {
        bytes32 beforeState = _voucherSnapshot();
        _returnBudget(OTHER, 2, InvalidProgram.selector);
        assertEq(_voucherSnapshot(), beforeState);
    }
}
