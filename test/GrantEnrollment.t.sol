// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {GrantFixture} from "./GrantFixture.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import "../src/Errors.sol";

contract GrantEnrollmentTest is GrantFixture {
    function setUp() public override {
        super.setUp();
        _deployGrants();
    }

    function testVaultCannotApplyWithoutActivePolicy() public {
        bytes32 beforeState = _grantSnapshot();
        vm.expectRevert(PolicyMissing.selector);
        vault.applyForSupport();
        assertEq(uint256(issuer.application(address(vault))), 0);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testVaultCannotApplyWithoutVotedSupportMode() public {
        _grantPolicy(BuildingGovernance.SupportMode.None);
        bytes32 beforeState = _grantSnapshot();
        vm.expectRevert(SupportModeMismatch.selector);
        vault.applyForSupport();
        assertEq(uint256(issuer.application(address(vault))), 0);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testVaultApplicationAlwaysUsesActiveVote() public {
        _grantPolicy(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.prank(OTHER);
        vault.applyForSupport();
        assertEq(
            uint256(issuer.application(address(vault))),
            uint256(BuildingGovernance.SupportMode.OperatingSubsidy)
        );
        bytes32 beforeState = _grantSnapshot();
        vm.prank(address(vault));
        vm.expectRevert(SupportModeMismatch.selector);
        issuer.applySupport(BuildingGovernance.SupportMode.FacilityImprovement);
        assertEq(
            uint256(issuer.application(address(vault))),
            uint256(BuildingGovernance.SupportMode.OperatingSubsidy)
        );
        assertEq(_grantSnapshot(), beforeState);
    }

    function testChangedVoteBeforeEnrollmentRefused() public {
        _grantPolicy(BuildingGovernance.SupportMode.OperatingSubsidy);
        vault.applyForSupport();
        _grantPolicy(BuildingGovernance.SupportMode.FacilityImprovement);
        bytes32 beforeState = _grantSnapshot();
        vm.prank(DISTRICT);
        vm.expectRevert(SupportModeMismatch.selector);
        issuer.enroll(address(vault), 5, MONTH_START, EXPIRY);
        (,,,, bool enrolled) = issuer.enrollment(address(vault));
        assertFalse(enrolled);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testEnrollmentWithoutApplicationRefused() public {
        _registerAtA(BUILDING2);
        bytes32 beforeState = _grantSnapshot();
        vm.prank(DISTRICT);
        vm.expectRevert(ApplicationMissing.selector);
        issuer.enroll(BUILDING2, 5, MONTH_START, EXPIRY);
        (,,,, bool enrolled) = issuer.enrollment(BUILDING2);
        assertFalse(enrolled);
        assertEq(_grantSnapshot(), beforeState);
    }
}
