// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {console2} from "forge-std/console2.sol";
import {VoucherFixture} from "./VoucherFixture.sol";
import {VoucherHandler} from "./VoucherHandler.sol";

/// @notice Mock for demonstration: independent program custody, formula, scope and two-layer flows.
contract VoucherInvariantTest is StdInvariant, VoucherFixture {
    VoucherHandler internal handler;

    function setUp() public override {
        super.setUp();
        _setupVouchers();
        handler = new VoucherHandler(issuer, vault);
        handler.seed();
        bytes4[] memory selectors = new bytes4[](15);
        selectors[0] = handler.guided.selector;
        selectors[1] = handler.fund.selector;
        selectors[2] = handler.claim.selector;
        selectors[3] = handler.approve.selector;
        selectors[4] = handler.pay.selector;
        selectors[5] = handler.expire.selector;
        selectors[6] = handler.advanceMonth.selector;
        selectors[7] = handler.returnExpired.selector;
        selectors[8] = handler.forbiddenSpend.selector;
        selectors[9] = handler.invalidApproval.selector;
        selectors[10] = handler.record.selector;
        selectors[11] = handler.review.selector;
        selectors[12] = handler.changePolicy.selector;
        selectors[13] = handler.directDonation.selector;
        selectors[14] = handler.returnBudget.selector;
        targetSelector(FuzzSelector(address(handler), selectors));
        targetContract(address(handler));
    }

    function testGuidedVoucherPaymentsAndExpiredReturnsReachBothLayers() public {
        handler.guided(50_000);
        handler.guided(100_000);
        assertGt(handler.successfulExecutions(), 1);
        handler.expire();
        for (uint256 i; i < 6; ++i) {
            handler.returnExpired(i);
        }
        invariant_programCustodyEqualsIndependentLiabilities();
        invariant_voucherChangesOnlyByIssuePaymentAndExpiryReturn();
        invariant_paidScopeAndIssuanceFormulaHold();
        assertEq(tokenA.balanceOf(address(vault)), 13_120);
    }

    function testRandomExpiryKeepsThePaymentPathReachable() public {
        handler.expire();
        assertLe(clock.timestamp(), issuer.expiry(0));
        handler.guided(1);
        assertEq(handler.successfulExecutions(), 2);
        handler.expire();
        assertGt(clock.timestamp(), issuer.expiry(0));
    }

    function testUnallocatedBudgetReturnsKeepProgramCustodyReconciled() public {
        handler.guided(20_000);
        handler.expire();
        handler.returnBudget(0);
        handler.returnBudget(1);
        assertEq(issuer.budget(0), 0);
        assertEq(issuer.budget(1), 0);
        invariant_programCustodyEqualsIndependentLiabilities();
        invariant_voucherChangesOnlyByIssuePaymentAndExpiryReturn();
        for (uint256 i; i < 6; ++i) {
            handler.returnExpired(i);
        }
        assertEq(tokenA.balanceOf(address(issuer)), 0);
        invariant_programCustodyEqualsIndependentLiabilities();
        invariant_voucherChangesOnlyByIssuePaymentAndExpiryReturn();
    }

    function afterInvariant() public view {
        assertGe(handler.successfulExecutions(), 1);
        if (handler.guidedCalls() != 0) assertGt(handler.successfulExecutions(), 1);
        console2.log("VOUCHER_EXECUTED_PAYMENTS", handler.successfulExecutions());
        console2.log("VOUCHER_GUIDED_CALLS", handler.guidedCalls());
    }

    function invariant_programCustodyEqualsIndependentLiabilities() public view {
        assertEq(tokenA.balanceOf(address(issuer)), handler.totalLiability());
    }

    function invariant_voucherChangesOnlyByIssuePaymentAndExpiryReturn() public view {
        assertTrue(handler.reconciledBalances());
        assertEq(tokenA.balanceOf(address(vault)), handler.ordinaryBalance());
        assertEq(tokenB.balanceOf(PAINTER) + tokenB.balanceOf(RENTAL), handler.totalPaid());
        assertEq(tokenA.balanceOf(address(governance)), 0);
        assertEq(tokenB.balanceOf(address(governance)), 0);
    }

    function invariant_paidScopeAndIssuanceFormulaHold() public view {
        assertFalse(handler.invalidScopePaid());
        assertFalse(handler.invalidExpiryPaid());
        assertFalse(handler.invalidFormulaIssued());
        for (uint256 i; i < handler.receiptCount(); ++i) {
            (address building, uint8 program, uint32 period, uint256 amount, uint256 expected) =
                handler.formulaReceipts(i);
            assertEq(amount, expected);
            assertEq(issuer.getClaim(building, program, period).amount, expected);
        }
    }
}
