// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VoucherFixture} from "./VoucherFixture.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import "../src/Errors.sol";

contract VoucherEnrollmentTest is VoucherFixture {
    function setUp() public override {
        super.setUp();
        _deployVouchers();
    }

    function testVaultCannotApplyWithoutActivePolicy() public {
        bytes32 beforeState = _voucherSnapshot();
        vm.expectRevert(PolicyMissing.selector);
        vault.applyForSupport();
        assertEq(uint256(issuer.application(address(vault))), 0);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testVaultCannotApplyWithoutVotedSupportMode() public {
        _voucherPolicy(BuildingGovernance.SupportMode.None);
        bytes32 beforeState = _voucherSnapshot();
        vm.expectRevert(SupportModeMismatch.selector);
        vault.applyForSupport();
        assertEq(uint256(issuer.application(address(vault))), 0);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testVaultApplicationAlwaysUsesActiveVote() public {
        _voucherPolicy(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.prank(OTHER);
        vault.applyForSupport();
        assertEq(
            uint256(issuer.application(address(vault))),
            uint256(BuildingGovernance.SupportMode.OperatingSubsidy)
        );
        bytes32 beforeState = _voucherSnapshot();
        vm.prank(address(vault));
        vm.expectRevert(SupportModeMismatch.selector);
        issuer.applySupport(BuildingGovernance.SupportMode.FacilityImprovement);
        assertEq(
            uint256(issuer.application(address(vault))),
            uint256(BuildingGovernance.SupportMode.OperatingSubsidy)
        );
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testChangedVoteBeforeEnrollmentRefused() public {
        _voucherPolicy(BuildingGovernance.SupportMode.OperatingSubsidy);
        vault.applyForSupport();
        _voucherPolicy(BuildingGovernance.SupportMode.FacilityImprovement);
        bytes32 beforeState = _voucherSnapshot();
        vm.prank(DISTRICT);
        vm.expectRevert(SupportModeMismatch.selector);
        issuer.enroll(address(vault), 5, MONTH_START, EXPIRY);
        (,,,, bool enrolled) = issuer.enrollment(address(vault));
        assertFalse(enrolled);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testEnrollmentWithoutApplicationRefused() public {
        _registerAtA(BUILDING2);
        bytes32 beforeState = _voucherSnapshot();
        vm.prank(DISTRICT);
        vm.expectRevert(ApplicationMissing.selector);
        issuer.enroll(BUILDING2, 5, MONTH_START, EXPIRY);
        (,,,, bool enrolled) = issuer.enrollment(BUILDING2);
        assertFalse(enrolled);
        assertEq(_voucherSnapshot(), beforeState);
    }
}
