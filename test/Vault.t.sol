// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VaultFixture} from "./VaultFixture.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import "../src/Errors.sol";

contract VaultTest is VaultFixture {
    function setUp() public override {
        super.setUp();
        _policy(80_000, 2, VENDOR);
        _fund();
    }

    function _requestFails(uint256 amount, address recipient, bytes4 reason) internal {
        bytes32 beforeState = _snapshot();
        assertEq(
            vault.precheckRequest(
                REP, amount, recipient, CLEANING, SettlementVault.PaymentSource.ParkingRevenue
            ),
            reason
        );
        vm.prank(REP);
        vm.expectRevert(reason);
        vault.requestPayment(amount, recipient, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        assertEq(_snapshot(), beforeState);
    }

    function _executeFails(uint256 id, bytes4 reason) internal {
        bytes32 beforeState = _requestSnapshot(id);
        assertEq(vault.precheckExecution(BANK_A, id), reason);
        vm.prank(BANK_A);
        vm.expectRevert(reason);
        vault.executePayment(id);
        assertEq(_requestSnapshot(id), beforeState);
    }

    function testT05UnregisteredRecipient() public {
        _requestFails(1, OTHER, UnregisteredRecipient.selector);
    }

    function testT06DuplicateSettlement() public {
        bytes32 beforeState = _snapshot();
        vm.prank(PLATFORM);
        vm.expectRevert(DuplicateSettlement.selector);
        vault.submitSettlement(ST, 93_120);
        assertEq(_snapshot(), beforeState);
    }

    function testZeroAmount() public {
        _requestFails(0, VENDOR, InvalidAmount.selector);
    }

    function testOverMonthlyLimit() public {
        _requestFails(80_001, VENDOR, MonthlyLimit.selector);
    }

    function testOverBalance() public {
        _policy(200_000, 2, VENDOR);
        _requestFails(100_000, VENDOR, InsufficientBalance.selector);
    }

    function testMissingRequest() public {
        _executeFails(99, RequestMissing.selector);
    }

    function testServiceRequiredBeforeExecution() public {
        _executeFails(_request(1), ServiceIncomplete.selector);
    }

    function testOneApprovalInsufficient() public {
        uint256 id = _request(1);
        vm.startPrank(R1);
        vault.confirmService(id);
        vault.approvePayment(id);
        vm.stopPrank();
        _executeFails(id, ApprovalsMissing.selector);
    }

    function testApprovalBeforeService() public {
        uint256 id = _request(1);
        bytes32 beforeState = _requestSnapshot(id);
        vm.prank(R1);
        vm.expectRevert(ServiceIncomplete.selector);
        vault.approvePayment(id);
        assertEq(_requestSnapshot(id), beforeState);
    }

    function testDuplicateServiceAndApproval() public {
        uint256 id = _request(1);
        _ready(id);
        bytes32 beforeState = _requestSnapshot(id);
        vm.prank(R1);
        vm.expectRevert(DuplicateServiceConfirmation.selector);
        vault.confirmService(id);
        assertEq(_requestSnapshot(id), beforeState);
        vm.prank(R1);
        vm.expectRevert(DuplicateApproval.selector);
        vault.approvePayment(id);
        assertEq(_requestSnapshot(id), beforeState);
    }

    function testSecondOpenRequestRefusedAtExecution() public {
        uint256 a = _request(50_000);
        uint256 b = _request(40_000);
        _ready(a);
        _ready(b);
        vm.prank(BANK_A);
        vault.executePayment(a);
        _executeFails(b, MonthlyLimit.selector);
    }

    function testNextDemoMonthSucceedsAgain() public {
        uint256 a = _request(40_000);
        uint256 b = _request(40_000);
        _ready(a);
        _ready(b);
        vm.prank(BANK_A);
        vault.executePayment(a);
        vm.prank(OPERATOR);
        clock.advance(START + 31 days);
        vm.prank(BANK_A);
        vault.executePayment(b);
        assertEq(vault.paidByPeriod(CLEANING, 202610), 40_000);
        assertEq(vault.paidByPeriod(CLEANING, 202611), 40_000);
    }

    function testNewPolicyLimitUsedAtExecution() public {
        uint256 id = _request(80_000);
        _ready(id);
        _policy(70_000, 2, VENDOR);
        _executeFails(id, MonthlyLimit.selector);
    }

    function testNewPolicyApprovalsUsedAtExecution() public {
        uint256 id = _request(1);
        _ready(id);
        _policy(80_000, 3, VENDOR);
        _executeFails(id, ApprovalsMissing.selector);
    }

    function testNewPolicyRecipientUsedAtExecution() public {
        uint256 id = _request(1);
        _ready(id);
        _policy(80_000, 2, OTHER);
        _executeFails(id, UnregisteredRecipient.selector);
    }

    function testSecondExecutionRefused() public {
        uint256 id = _request(1);
        _ready(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        _executeFails(id, AlreadyPaid.selector);
    }

    function testInsufficientWholesaleAtomic() public {
        _policy(600_000, 2, VENDOR);
        vm.prank(PLATFORM);
        vault.submitSettlement("large", 600_000);
        vm.prank(BANK_A);
        tokenA.convertSettlement(address(vault), "large", 600_000);
        uint256 id = _request(500_001);
        _ready(id);
        _executeFails(id, InsufficientWholesale.selector);
    }

    function testSettlementConversionChecks() public {
        bytes32 beforeState = _snapshot();
        vm.startPrank(BANK_A);
        vm.expectRevert(AlreadyConverted.selector);
        tokenA.convertSettlement(address(vault), ST, 93_120);
        vm.expectRevert(SettlementMissing.selector);
        tokenA.convertSettlement(address(vault), "missing", 1);
        vm.stopPrank();
        assertEq(_snapshot(), beforeState);
        vm.prank(PLATFORM);
        vault.submitSettlement("new", 1);
        beforeState = _snapshot();
        vm.prank(BANK_A);
        vm.expectRevert(SettlementAmountMismatch.selector);
        tokenA.convertSettlement(address(vault), "new", 2);
        assertEq(_snapshot(), beforeState);
        assertFalse(vault.getSettlement("new").converted);
    }

    function testZeroSettlementRefused() public {
        bytes32 beforeState = _snapshot();
        vm.prank(PLATFORM);
        vm.expectRevert(InvalidAmount.selector);
        vault.submitSettlement("zero", 0);
        assertEq(_snapshot(), beforeState);
        assertFalse(vault.getSettlement("zero").exists);
    }

    function testWrongCallerEveryVaultFunctionAndRepresentativeCannotApprove() public {
        uint256 id = _request(1);
        bytes32 beforeState = _requestSnapshot(id);
        vm.startPrank(REP);
        vm.expectRevert(ForbiddenRole.selector);
        vault.submitSettlement("wrong", 1);
        vm.expectRevert(ForbiddenRole.selector);
        vault.consumeSettlement(ST, 93_120);
        vm.expectRevert(ForbiddenRole.selector);
        vault.confirmService(id);
        vm.expectRevert(ForbiddenRole.selector);
        vault.approvePayment(id);
        vm.expectRevert(ForbiddenRole.selector);
        vault.executePayment(id);
        vm.stopPrank();
        vm.prank(OTHER);
        vm.expectRevert(ForbiddenRole.selector);
        vault.requestPayment(1, VENDOR, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        assertEq(_requestSnapshot(id), beforeState);
    }

    function testBankCannotBypassSettlementLedger() public {
        bytes32 beforeState = _snapshot();
        vm.startPrank(BANK_A);
        vm.expectRevert(ForbiddenRole.selector);
        tokenA.recordDeposit(address(vault), "bypass", 1);
        vm.expectRevert(ForbiddenRole.selector);
        tokenA.issue(address(vault), 1);
        vm.stopPrank();
        assertEq(_snapshot(), beforeState);
    }

    function testAllowlistedButUnregisteredCustomerRefused() public {
        _policy(80_000, 2, OTHER);
        _requestFails(1, OTHER, UnregisteredRecipient.selector);
    }

    function testExecutionRechecksBalance() public {
        _policy(200_000, 2, VENDOR);
        uint256 a = _request(80_000);
        uint256 b = _request(20_000);
        _ready(a);
        _ready(b);
        vm.prank(BANK_A);
        vault.executePayment(a);
        _executeFails(b, InsufficientBalance.selector);
    }

    function testPaidRequestCannotBeConfirmedOrApprovedAgain() public {
        uint256 id = _request(1);
        _ready(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        bytes32 beforeState = _requestSnapshot(id);
        vm.prank(R1);
        vm.expectRevert(AlreadyPaid.selector);
        vault.confirmService(id);
        vm.prank(R2);
        vm.expectRevert(AlreadyPaid.selector);
        vault.approvePayment(id);
        assertEq(_requestSnapshot(id), beforeState);
    }

    function testConfirmationAndApprovalMissingRequest() public {
        bytes32 beforeState = _snapshot();
        vm.prank(R1);
        vm.expectRevert(RequestMissing.selector);
        vault.confirmService(99);
        vm.prank(R2);
        vm.expectRevert(RequestMissing.selector);
        vault.approvePayment(99);
        assertEq(_snapshot(), beforeState);
    }

    function testBankBCannotRegisterVaultBeforeOrAfterBankA() public {
        SettlementVault fresh = new SettlementVault(tokenA, settlement, governance, PLATFORM);
        bytes32 beforeState = _snapshot();
        vm.prank(BANK_B);
        vm.expectRevert(ApplicationMissing.selector);
        tokenB.registerCustomer(address(fresh));
        assertEq(wholesale.applicationOf(address(fresh)), BANK_A);
        assertEq(wholesale.customerBank(address(fresh)), address(0));
        vm.prank(BANK_A);
        tokenA.registerCustomer(address(fresh));
        vm.prank(BANK_B);
        vm.expectRevert(AlreadyRegistered.selector);
        tokenB.registerCustomer(address(fresh));
        assertEq(wholesale.customerBank(address(fresh)), BANK_A);
        assertEq(_snapshot(), beforeState);
    }

    function testExecutionPrecheckCatchesUnwiredPayeeBank() public {
        address bankC = address(0xCC);
        address vendorC = address(0xCCC);
        vm.prank(CB);
        wholesale.registerBank(bankC);
        MockDepositToken c = new MockDepositToken(bankC, wholesale);
        settlement.registerToken(c);
        vm.prank(vendorC);
        c.applyToBank();
        vm.prank(bankC);
        c.registerCustomer(vendorC);
        _policy(80_000, 2, vendorC);
        vm.prank(REP);
        uint256 id = vault.requestPayment(1, vendorC, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        _ready(id);
        _executeFails(id, ForbiddenRole.selector);
        assertEq(c.totalSupply(), 0);
        assertEq(c.cumulativeReceived(), 0);
    }
}
