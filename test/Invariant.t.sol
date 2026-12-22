// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {console2} from "forge-std/console2.sol";
import {VaultFixture} from "./VaultFixture.sol";
import {VaultHandler} from "./VaultHandler.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";

/// @notice Mock for demonstration: guided dynamic payments and independently reconciled ledgers.
contract VaultInvariantTest is StdInvariant, VaultFixture {
    VaultHandler internal handler;

    function setUp() public override {
        super.setUp();
        _policy(80_000, 2, VENDOR);
        handler = new VaultHandler(vault, tokenB);
        handler.seed();
        assertEq(handler.successfulExecutions(), 1);
        bytes4[] memory selectors = new bytes4[](13);
        selectors[0] = handler.guided.selector;
        selectors[1] = handler.fund.selector;
        selectors[2] = handler.request.selector;
        selectors[3] = handler.confirm.selector;
        selectors[4] = handler.approve.selector;
        selectors[5] = handler.execute.selector;
        selectors[6] = handler.redeem.selector;
        selectors[7] = handler.invalidTransfer.selector;
        selectors[8] = handler.steal.selector;
        selectors[9] = handler.invalidMint.selector;
        selectors[10] = handler.replacePolicy.selector;
        selectors[11] = handler.advanceMonth.selector;
        selectors[12] = handler.guided.selector;
        targetSelector(FuzzSelector(address(handler), selectors));
        targetContract(address(handler));
    }

    function testGuidedActionMakesProgressAfterPolicyReplacement() public {
        handler.replacePolicy(1);
        for (uint256 i; i < 6; ++i) {
            handler.guided(type(uint256).max);
        }
        assertEq(handler.successfulExecutions(), 7);
        invariant_paidTotalsRespectLimitAtExecution();
        invariant_vaultOnlyDecreasesThroughExecutedRequests();
    }

    /// @notice Records every run separately because Forge retains only the last invariant-run log.
    function testMeasuredPaymentsAcross64Runs() public {
        uint256 snapshot = vm.snapshotState();
        uint256[] memory counts = new uint256[](64);
        for (uint256 run; run < 64; ++run) {
            assertTrue(vm.revertToState(snapshot));
            for (uint256 step; step < 32; ++step) {
                uint256 random = uint256(keccak256(abi.encode("v2a-guided", run, step)));
                uint256 action = random % 13;
                bool wrong = random % 2 == 0;
                if (action == 0 || action == 12) handler.guided(random);
                else if (action == 1) handler.fund(random);
                else if (action == 2) handler.request(random, wrong);
                else if (action == 3) handler.confirm(random, wrong);
                else if (action == 4) handler.approve(random, random % 3 == 0, wrong);
                else if (action == 5) handler.execute(random, wrong);
                else if (action == 6) handler.redeem(random);
                else if (action == 7) handler.invalidTransfer(random);
                else if (action == 8) handler.steal(random);
                else if (action == 9) handler.invalidMint(random, wrong);
                else if (action == 10) handler.replacePolicy(random);
                else handler.advanceMonth();
            }
            counts[run] = handler.successfulExecutions();
            if (handler.guidedCalls() != 0) assertGt(counts[run], 1);
            invariant_wholesaleEqualsCentralBankIssuance();
            invariant_eachBankSupplyReconciles();
            invariant_noUnregisteredHolderAndGovernanceHasNoTokens();
            invariant_vaultOnlyDecreasesThroughExecutedRequests();
            invariant_paidTotalsRespectLimitAtExecution();
            console2.log("MEASURED_RUN_EXECUTED_PAYMENTS", run, counts[run]);
        }
        for (uint256 i = 1; i < counts.length; ++i) {
            uint256 value = counts[i];
            uint256 j = i;
            while (j > 0 && counts[j - 1] > value) {
                counts[j] = counts[j - 1];
                --j;
            }
            counts[j] = value;
        }
        console2.log("MEASURED_EXECUTED_MIN_MEDIAN_MAX", counts[0], (counts[31] + counts[32]) / 2, counts[63]);
    }

    function afterInvariant() public view {
        if (handler.guidedCalls() != 0) assertGt(handler.successfulExecutions(), 1);
        console2.log("INVARIANT_EXECUTED_PAYMENTS", handler.successfulExecutions());
        console2.log("INVARIANT_GUIDED_CALLS", handler.guidedCalls());
    }

    function invariant_wholesaleEqualsCentralBankIssuance() public view {
        assertEq(wholesale.totalSupply(), handler.issuedWholesale());
        assertEq(wholesale.balanceOf(BANK_A) + wholesale.balanceOf(BANK_B), handler.issuedWholesale());
    }

    function invariant_eachBankSupplyReconciles() public view {
        _reconcile(tokenA);
        _reconcile(tokenB);
    }

    function _reconcile(MockDepositToken token) private view {
        assertEq(
            token.totalSupply() + token.cumulativeRedeemed() + token.cumulativeSent(),
            token.cumulativeConverted() + token.cumulativeReceived()
        );
    }

    function invariant_noUnregisteredHolderAndGovernanceHasNoTokens() public view {
        // These are the complete registered customer sets; exact supply sums cover all other addresses.
        assertEq(tokenA.balanceOf(address(vault)), tokenA.totalSupply());
        assertEq(tokenB.balanceOf(VENDOR), tokenB.totalSupply());
        assertTrue(tokenA.registered(address(vault)));
        assertTrue(tokenB.registered(VENDOR));
        assertEq(tokenA.balanceOf(address(governance)), 0);
        assertEq(tokenB.balanceOf(address(governance)), 0);
        assertEq(tokenA.balanceOf(OTHER) + tokenB.balanceOf(OTHER), 0);
    }

    function invariant_vaultOnlyDecreasesThroughExecutedRequests() public view {
        assertFalse(handler.unauthorizedDecrease());
        assertEq(tokenA.balanceOf(address(vault)) + handler.executedAmount(), handler.funded());
        assertGe(handler.successfulExecutions(), 1);
    }

    function invariant_paidTotalsRespectLimitAtExecution() public view {
        for (uint256 i; i < handler.periodCount(); ++i) {
            uint32 period = handler.periods(i);
            assertEq(vault.paidByPeriod(CLEANING, period), handler.trackedPaid(period));
        }
        for (uint256 i; i < handler.receiptCount(); ++i) {
            (, uint256 total, uint256 limit, uint256 policy) = handler.receipts(i);
            assertLe(total, limit);
            assertGt(policy, 0);
        }
    }
}
