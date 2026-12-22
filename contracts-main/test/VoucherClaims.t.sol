// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VaultFixture} from "./VaultFixture.sol";
import {VoucherPrograms} from "../src/VoucherPrograms.sol";
import {VoucherClaims} from "../src/VoucherClaims.sol";
import {VoucherIssuer} from "../src/VoucherIssuer.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: public claim and budget refusal regressions.
contract VoucherClaimsTest is VaultFixture {
    VoucherIssuer internal issuer;
    address internal constant DISTRICT = address(0xD15);
    address internal constant BUILDING = address(0xB11);
    address internal constant RETURN_WALLET = address(0xD16);
    uint256 internal constant EXPIRY = 1_798_816_399;

    function setUp() public override {
        super.setUp();
        bytes32[] memory scopes = new bytes32[](1);
        scopes[0] = "parking-maintenance";
        issuer = new VoucherIssuer(
            VoucherPrograms.Config(DISTRICT, PLATFORM, tokenA, settlement, clock, RETURN_WALLET),
            VoucherPrograms.ProgramInput(5, 20_000, 0, 0, scopes, EXPIRY),
            VoucherPrograms.ProgramInput(0, 10_000, 8000, 100_000, scopes, EXPIRY)
        );
        vm.prank(BANK_A);
        tokenA.registerCustomer(address(issuer));
        _customer(DISTRICT);
        _customer(RETURN_WALLET);
        _customer(BUILDING);
        vm.startPrank(BANK_A);
        tokenA.recordDeposit(DISTRICT, "district", 1_000_000);
        tokenA.issue(DISTRICT, 1_000_000);
        vm.stopPrank();
        vm.startPrank(DISTRICT);
        tokenA.approve(address(issuer), 300_000);
        issuer.fundBudget(0, 300_000);
        tokenA.approve(address(issuer), 200_000);
        issuer.fundBudget(1, 200_000);
        vm.stopPrank();
        _enroll(BuildingGovernance.SupportMode.OperatingSubsidy, 5);
    }

    function _customer(address wallet) internal {
        vm.prank(wallet);
        tokenA.applyToBank();
        vm.prank(BANK_A);
        tokenA.registerCustomer(wallet);
    }

    function _enroll(BuildingGovernance.SupportMode mode, uint256 spaces) internal {
        vm.prank(BUILDING);
        issuer.applySupport(mode);
        vm.prank(DISTRICT);
        issuer.enroll(BUILDING, spaces, START - 9 hours, EXPIRY);
    }

    function _record(uint8 program, uint256 first, uint256 second) internal {
        vm.prank(PLATFORM);
        issuer.submitRecord(BUILDING, program, PERIOD, first, second);
    }

    function _approve(uint8 program) internal {
        vm.prank(DISTRICT);
        issuer.approveClaim(BUILDING, program, PERIOD);
    }

    function _issue(uint8 program) internal {
        vm.prank(BANK_A);
        issuer.issueClaim(BUILDING, program, PERIOD);
    }

    function _state(uint8 program) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                issuer.getClaim(BUILDING, program, PERIOD),
                issuer.budget(program),
                issuer.voucherBalance(BUILDING, program),
                tokenA.balanceOf(address(issuer)),
                tokenA.balanceOf(DISTRICT)
            )
        );
    }

    function testT11FiveSpacesKeptAllMonthIssues100000() public {
        _record(0, 5, 5);
        _approve(0);
        _issue(0);
        assertEq(issuer.voucherBalance(BUILDING, 0), 100_000);
        assertEq(issuer.budget(0), 200_000);
    }

    function testT12MinimumSpacesFailureIsHeldNotPartial() public {
        _record(0, 5, 3);
        bytes32 beforeState = _state(0);
        assertEq(issuer.precheckApproval(DISTRICT, BUILDING, 0, PERIOD), MinimumOpenSpacesNotMet.selector);
        vm.prank(DISTRICT);
        vm.expectRevert(MinimumOpenSpacesNotMet.selector);
        issuer.approveClaim(BUILDING, 0, PERIOD);
        assertEq(_state(0), beforeState);
        vm.prank(DISTRICT);
        issuer.holdClaim(BUILDING, 0, PERIOD, "minimum");
        assertEq(
            uint256(issuer.getClaim(BUILDING, 0, PERIOD).status), uint256(VoucherClaims.ClaimStatus.Held)
        );
        assertEq(issuer.voucherBalance(BUILDING, 0), 0);
        assertEq(issuer.budget(0), 300_000);
    }

    function testT13UsageBelowThresholdRejected() public {
        _record(1, 3, 5);
        bytes32 beforeState = _state(1);
        vm.prank(DISTRICT);
        vm.expectRevert(UsageBelowThreshold.selector);
        issuer.approveClaim(BUILDING, 1, PERIOD);
        assertEq(_state(1), beforeState);
        vm.prank(DISTRICT);
        issuer.rejectClaim(BUILDING, 1, PERIOD, "usage");
        assertEq(
            uint256(issuer.getClaim(BUILDING, 1, PERIOD).status), uint256(VoucherClaims.ClaimStatus.Rejected)
        );
        assertEq(issuer.budget(1), 200_000);
        assertEq(issuer.voucherBalance(BUILDING, 1), 0);
    }

    function testT13NoDistrictApprovalCannotIssue() public {
        _record(1, 4, 5);
        bytes32 beforeState = _state(1);
        vm.prank(BANK_A);
        vm.expectRevert(ClaimNotApproved.selector);
        issuer.issueClaim(BUILDING, 1, PERIOD);
        assertEq(_state(1), beforeState);
    }

    function testT14T28EightyPercentApprovedIssues40000() public {
        _record(1, 4, 5);
        _approve(1);
        _issue(1);
        assertEq(issuer.voucherBalance(BUILDING, 1), 40_000);
        assertEq(issuer.budget(1), 160_000);
    }

    function _newBuilding(address building, BuildingGovernance.SupportMode mode, uint256 spaces) internal {
        _customer(building);
        vm.prank(building);
        issuer.applySupport(mode);
        vm.prank(DISTRICT);
        issuer.enroll(building, spaces, START - 9 hours, EXPIRY);
    }

    function testT16FacilityModeCannotClaimOperatingSubsidy() public {
        address facility = address(0xF11);
        _newBuilding(facility, BuildingGovernance.SupportMode.FacilityImprovement, 5);
        vm.prank(PLATFORM);
        issuer.submitRecord(facility, 0, PERIOD, 5, 5);
        bytes32 beforeState = keccak256(
            abi.encode(
                issuer.getClaim(facility, 0, PERIOD), issuer.budget(0), issuer.voucherBalance(facility, 0)
            )
        );
        assertEq(issuer.precheckApproval(DISTRICT, facility, 0, PERIOD), SupportModeMismatch.selector);
        vm.prank(DISTRICT);
        vm.expectRevert(SupportModeMismatch.selector);
        issuer.approveClaim(facility, 0, PERIOD);
        assertEq(
            keccak256(
                abi.encode(
                    issuer.getClaim(facility, 0, PERIOD), issuer.budget(0), issuer.voucherBalance(facility, 0)
                )
            ),
            beforeState
        );
    }

    function testDuplicateRecordAndFutureMonthRefused() public {
        _record(0, 5, 5);
        bytes32 beforeState = _state(0);
        vm.prank(PLATFORM);
        vm.expectRevert(DuplicateRecord.selector);
        issuer.submitRecord(BUILDING, 0, PERIOD, 5, 3);
        assertEq(_state(0), beforeState);
        vm.prank(PLATFORM);
        vm.expectRevert(FuturePeriod.selector);
        issuer.submitRecord(BUILDING, 0, 202611, 5, 5);
        assertEq(
            uint256(issuer.getClaim(BUILDING, 0, 202611).status), uint256(VoucherClaims.ClaimStatus.Missing)
        );
        assertEq(_state(0), beforeState);
    }

    function testSecondIssuanceRefusedWithoutStateChange() public {
        _record(0, 5, 5);
        _approve(0);
        _issue(0);
        bytes32 beforeState = _state(0);
        vm.prank(BANK_A);
        vm.expectRevert(AlreadyIssued.selector);
        issuer.issueClaim(BUILDING, 0, PERIOD);
        assertEq(_state(0), beforeState);
    }

    function testIssuanceBeyondBudgetRefused() public {
        address large = address(0xB20);
        _newBuilding(large, BuildingGovernance.SupportMode.OperatingSubsidy, 20);
        vm.prank(PLATFORM);
        issuer.submitRecord(large, 0, PERIOD, 20, 20);
        vm.prank(DISTRICT);
        issuer.approveClaim(large, 0, PERIOD);
        uint256 beforeBudget = issuer.budget(0);
        uint256 beforeBalance = tokenA.balanceOf(address(issuer));
        vm.prank(BANK_A);
        vm.expectRevert(BudgetExceeded.selector);
        issuer.issueClaim(large, 0, PERIOD);
        assertEq(issuer.budget(0), beforeBudget);
        assertEq(tokenA.balanceOf(address(issuer)), beforeBalance);
        assertEq(issuer.voucherBalance(large, 0), 0);
        assertEq(
            uint256(issuer.getClaim(large, 0, PERIOD).status), uint256(VoucherClaims.ClaimStatus.Approved)
        );
    }

    function testIncentiveAmountIsCapped() public {
        address large = address(0xB30);
        _newBuilding(large, BuildingGovernance.SupportMode.OperatingSubsidy, 30);
        vm.prank(PLATFORM);
        issuer.submitRecord(large, 1, PERIOD, 30, 30);
        vm.prank(DISTRICT);
        issuer.approveClaim(large, 1, PERIOD);
        assertEq(issuer.getClaim(large, 1, PERIOD).amount, 100_000);
        vm.prank(BANK_A);
        issuer.issueClaim(large, 1, PERIOD);
        assertEq(issuer.voucherBalance(large, 1), 100_000);
        assertEq(issuer.budget(1), 100_000);
    }

    function _refuse(address caller, bytes memory data, bytes4 reason) internal {
        bytes32 beforeState = _state(0);
        vm.prank(caller);
        (bool ok, bytes memory result) = address(issuer).call(data);
        assertFalse(ok);
        assertEq(result, abi.encodeWithSelector(reason));
        assertEq(_state(0), beforeState);
    }

    function testWrongCallerEveryIssuerRestrictedFunction() public {
        _record(0, 5, 5);
        _refuse(OTHER, abi.encodeCall(issuer.wireVault, (address(vault))), ForbiddenRole.selector);
        _refuse(OTHER, abi.encodeCall(issuer.fundBudget, (0, 1)), ForbiddenRole.selector);
        _refuse(OTHER, abi.encodeCall(issuer.enroll, (OTHER, 5, START, EXPIRY)), ForbiddenRole.selector);
        _refuse(
            OTHER, abi.encodeCall(issuer.submitRecord, (BUILDING, 0, PERIOD, 5, 5)), ForbiddenRole.selector
        );
        _refuse(OTHER, abi.encodeCall(issuer.approveClaim, (BUILDING, 0, PERIOD)), ForbiddenRole.selector);
        _refuse(
            OTHER, abi.encodeCall(issuer.holdClaim, (BUILDING, 0, PERIOD, bytes32(0))), ForbiddenRole.selector
        );
        _refuse(
            OTHER,
            abi.encodeCall(issuer.rejectClaim, (BUILDING, 0, PERIOD, bytes32(0))),
            ForbiddenRole.selector
        );
        _refuse(OTHER, abi.encodeCall(issuer.issueClaim, (BUILDING, 0, PERIOD)), ForbiddenRole.selector);
        _refuse(BUILDING, abi.encodeCall(issuer.spend, (VENDOR, CLEANING, 1)), ForbiddenRole.selector);
    }

    function testExactAllowanceAndDistrictFunding() public {
        assertEq(tokenA.allowance(DISTRICT, address(issuer)), 0);
        assertEq(tokenA.balanceOf(DISTRICT), 500_000);
        vm.prank(DISTRICT);
        tokenA.approve(address(issuer), type(uint256).max);
        _refuse(DISTRICT, abi.encodeCall(issuer.fundBudget, (0, 1)), ExactAllowanceRequired.selector);
        _refuse(
            DISTRICT,
            abi.encodeCall(issuer.fundBudget, (0, type(uint256).max)),
            ExactAllowanceRequired.selector
        );
        vm.prank(DISTRICT);
        tokenA.approve(address(issuer), 1);
        vm.prank(DISTRICT);
        issuer.fundBudget(0, 1);
        assertEq(tokenA.allowance(DISTRICT, address(issuer)), 0);
        assertEq(issuer.budget(0), 300_001);
    }

    function testEnrollmentWithoutApplicationAndCannotChangeAfterEnrollment() public {
        _refuse(
            DISTRICT, abi.encodeCall(issuer.enroll, (OTHER, 5, START, EXPIRY)), ApplicationMissing.selector
        );
        _refuse(
            BUILDING,
            abi.encodeCall(issuer.applySupport, (BuildingGovernance.SupportMode.FacilityImprovement)),
            AlreadyEnrolled.selector
        );
        (BuildingGovernance.SupportMode mode, uint256 spaces,,, bool enrolled) = issuer.enrollment(BUILDING);
        assertEq(uint256(mode), uint256(BuildingGovernance.SupportMode.OperatingSubsidy));
        assertEq(spaces, 5);
        assertTrue(enrolled);
    }

    function testCommitmentMustCoverWholeCalendarMonth() public {
        address lateBuilding = address(0xB40);
        _customer(lateBuilding);
        vm.prank(lateBuilding);
        issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.prank(DISTRICT);
        issuer.enroll(lateBuilding, 5, START, EXPIRY);
        vm.prank(PLATFORM);
        issuer.submitRecord(lateBuilding, 0, PERIOD, 5, 5);
        vm.prank(DISTRICT);
        vm.expectRevert(CommitmentMissing.selector);
        issuer.approveClaim(lateBuilding, 0, PERIOD);
        assertEq(issuer.getClaim(lateBuilding, 0, PERIOD).amount, 0);
        assertEq(issuer.budget(0), 300_000);
    }

    function testLargeFormulaInputCappedOrCustomRefusalWithoutOverflow() public {
        address huge = address(0xB50);
        _newBuilding(huge, BuildingGovernance.SupportMode.OperatingSubsidy, type(uint256).max);
        vm.startPrank(PLATFORM);
        issuer.submitRecord(huge, 0, PERIOD, type(uint256).max, type(uint256).max);
        issuer.submitRecord(huge, 1, PERIOD, type(uint256).max, type(uint256).max);
        vm.stopPrank();
        assertEq(issuer.precheckApproval(DISTRICT, huge, 0, PERIOD), InvalidAmount.selector);
        bytes32 beforeState = keccak256(
            abi.encode(issuer.getClaim(huge, 0, PERIOD), issuer.budget(0), issuer.voucherBalance(huge, 0))
        );
        vm.prank(DISTRICT);
        vm.expectRevert(InvalidAmount.selector);
        issuer.approveClaim(huge, 0, PERIOD);
        assertEq(
            keccak256(
                abi.encode(issuer.getClaim(huge, 0, PERIOD), issuer.budget(0), issuer.voucherBalance(huge, 0))
            ),
            beforeState
        );
        vm.prank(DISTRICT);
        issuer.approveClaim(huge, 1, PERIOD);
        assertEq(issuer.getClaim(huge, 1, PERIOD).amount, 100_000);
    }

    function testHeldCanBeReviewedButRejectedAndApprovedAreFinal() public {
        _record(0, 5, 5);
        vm.prank(DISTRICT);
        issuer.holdClaim(BUILDING, 0, PERIOD, "review");
        _approve(0);
        bytes32 beforeState = _state(0);
        _refuse(
            DISTRICT,
            abi.encodeCall(issuer.holdClaim, (BUILDING, 0, PERIOD, bytes32(0))),
            ClaimFinalized.selector
        );
        assertEq(_state(0), beforeState);
        _issue(0);
        _record(1, 3, 5);
        vm.prank(DISTRICT);
        issuer.rejectClaim(BUILDING, 1, PERIOD, "usage");
        bytes32 beforeReject = _state(1);
        assertEq(issuer.precheckApproval(DISTRICT, BUILDING, 1, PERIOD), ClaimFinalized.selector);
        vm.prank(DISTRICT);
        vm.expectRevert(ClaimFinalized.selector);
        issuer.approveClaim(BUILDING, 1, PERIOD);
        assertEq(_state(1), beforeReject);
    }
}
