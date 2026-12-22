// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {GrantFixture} from "./GrantFixture.sol";
import {IGrantIssuer} from "../src/IGrantIssuer.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: every other role is refused at each restricted grant entry point.
contract V2FixGrantRolesTest is GrantFixture {
    uint256 internal requestId;

    function setUp() public override {
        super.setUp();
        _setupGrants();
        _issueGrants();
        requestId = _grantRequest(120_000, PAINTING, PAINTER);
    }

    function _state() private view returns (bytes32) {
        return keccak256(
            abi.encode(
                _grantSnapshot(),
                vault.getRequest(requestId),
                vault.approved(requestId, R1),
                vault.approved(requestId, R2),
                vault.paidByPeriod(PAINTING, clock.period()),
                issuer.application(BUILDING2),
                issuer.registeredVault(address(vault)),
                address(vault.grantIssuer())
            )
        );
    }

    function _otherRolesRefused(address target, bytes memory data, address permitted) private {
        address[8] memory roles = [DISTRICT, BANK_A, PLATFORM, OPERATOR, REP, R1, BANK_B, OTHER];
        for (uint256 i; i < roles.length; ++i) {
            address caller = roles[i];
            if (caller == permitted) continue;
            bytes32 beforeState = _state();
            vm.prank(caller);
            (bool success, bytes memory reason) = target.call(data);
            assertFalse(success, "another role unexpectedly succeeded");
            assertEq(reason, abi.encodeWithSelector(ForbiddenRole.selector), "wrong role error");
            assertEq(_state(), beforeState, "role refusal changed state");
        }
    }

    function testEveryOtherRoleCannotFundGrantBudget() public {
        _otherRolesRefused(address(issuer), abi.encodeCall(issuer.fundBudget, (0, 1)), DISTRICT);
    }

    function testEveryOtherRoleCannotEnrollBuilding() public {
        _otherRolesRefused(
            address(issuer), abi.encodeCall(issuer.enroll, (BUILDING2, 5, MONTH_START, EXPIRY)), DISTRICT
        );
    }

    function testEveryOtherRoleCannotSubmitGrantMonthRecord() public {
        _otherRolesRefused(
            address(issuer), abi.encodeCall(issuer.submitRecord, (address(vault), 0, PERIOD, 5, 5)), PLATFORM
        );
    }

    function testEveryOtherRoleCannotApproveGrantClaim() public {
        _otherRolesRefused(
            address(issuer), abi.encodeCall(issuer.approveClaim, (address(vault), 0, PERIOD)), DISTRICT
        );
    }

    function testEveryOtherRoleCannotHoldGrantClaim() public {
        _otherRolesRefused(
            address(issuer), abi.encodeCall(issuer.holdClaim, (address(vault), 0, PERIOD, "reason")), DISTRICT
        );
    }

    function testEveryOtherRoleCannotRejectGrantClaim() public {
        _otherRolesRefused(
            address(issuer),
            abi.encodeCall(issuer.rejectClaim, (address(vault), 0, PERIOD, "reason")),
            DISTRICT
        );
    }

    function testEveryOtherRoleCannotIssueGrantClaim() public {
        _otherRolesRefused(
            address(issuer), abi.encodeCall(issuer.issueClaim, (address(vault), 0, PERIOD)), BANK_A
        );
    }

    function testEveryListedRoleCannotSpendDirectlyFromIssuer() public {
        _otherRolesRefused(
            address(issuer), abi.encodeCall(issuer.spend, (PAINTER, PAINTING, 1)), address(vault)
        );
    }

    function testEveryListedRoleCannotWireGrantIssuerVault() public {
        _otherRolesRefused(address(issuer), abi.encodeCall(issuer.wireVault, (address(vault))), address(this));
    }

    function testEveryListedRoleCannotWireVaultGrantIssuer() public {
        _otherRolesRefused(
            address(vault),
            abi.encodeCall(vault.wireGrantIssuer, (IGrantIssuer(address(issuer)))),
            address(this)
        );
    }

    function testEveryOtherRoleCannotRequestGrantPayment() public {
        _otherRolesRefused(
            address(vault),
            abi.encodeCall(vault.requestPayment, (1, PAINTER, PAINTING, SettlementVault.PaymentSource.Grant)),
            REP
        );
    }

    function testEveryOtherRoleCannotConfirmGrantService() public {
        _otherRolesRefused(address(vault), abi.encodeCall(vault.confirmService, (requestId)), R1);
    }

    function testEveryOtherRoleCannotApproveGrantPayment() public {
        vm.prank(R1);
        vault.confirmService(requestId);
        _otherRolesRefused(address(vault), abi.encodeCall(vault.approvePayment, (requestId)), R1);
    }

    function testEveryOtherRoleCannotExecuteGrantPayment() public {
        _ready(requestId);
        _otherRolesRefused(address(vault), abi.encodeCall(vault.executePayment, (requestId)), BANK_A);
    }

    function testGrantPaymentWithoutServiceConfirmationRefusedUnchanged() public {
        bytes32 beforeState = _state();
        assertEq(vault.precheckExecution(BANK_A, requestId), ServiceIncomplete.selector);
        vm.prank(BANK_A);
        vm.expectRevert(ServiceIncomplete.selector);
        vault.executePayment(requestId);
        assertEq(_state(), beforeState);
    }

    // applySupport applies only for msg.sender; applyForSupport merely relays the active vote.
    // Those entries and expiry returns are deliberately permissionless, not restricted by role.
}
