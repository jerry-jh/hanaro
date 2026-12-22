// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Test} from "forge-std/Test.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {MockWholesaleCBDC} from "../src/MockWholesaleCBDC.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {DemoClock} from "../src/DemoClock.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: independently accounts successful and refused payment sequences.
contract VaultHandler is Test {
    SettlementVault public immutable vault;
    MockDepositToken public immutable tokenA;
    MockDepositToken public immutable tokenB;
    MockWholesaleCBDC public immutable wholesale;
    BuildingGovernance public immutable governance;
    DemoClock public immutable clock;
    address internal constant CB = address(0xC0);
    address internal constant BANK_A = address(0xA);
    address internal constant BANK_B = address(0xB);
    address internal constant PLATFORM = address(0xF0);
    address internal constant REP = address(0xD0);
    address internal constant R1 = address(0x101);
    address internal constant R2 = address(0x102);
    address internal constant VENDOR = address(0x200);
    address internal constant OTHER = address(0x300);
    bytes32 internal constant PURPOSE = "cleaning";

    struct ExpectedPayment {
        uint256 amount;
    }

    struct PaymentReceipt {
        uint32 period;
        uint256 total;
        uint256 limit;
        uint256 policy;
    }
    mapping(uint256 => ExpectedPayment) public expectedPayments;
    mapping(uint32 => uint256) public trackedPaid;
    uint32[] public periods;
    mapping(uint32 => bool) private seenPeriod;
    PaymentReceipt[] public receipts;
    uint256 public issuedWholesale;
    uint256 public funded;
    uint256 public executedAmount;
    uint256 public successfulExecutions;
    uint256 public guidedCalls;
    uint256 public rejectedCalls;
    uint256 private nonce;
    bool public unauthorizedDecrease;

    constructor(SettlementVault vault_, MockDepositToken tokenB_) {
        vault = vault_;
        tokenA = vault_.token();
        tokenB = tokenB_;
        wholesale = tokenA.wholesale();
        governance = vault_.governance();
        clock = vault_.clock();
        issuedWholesale = wholesale.totalSupply();
    }
    modifier watchVault() {
        uint256 beforeBalance = tokenA.balanceOf(address(vault));
        uint256 beforeExecuted = executedAmount;
        _;
        if (tokenA.balanceOf(address(vault)) + executedAmount - beforeExecuted < beforeBalance) {
            unauthorizedDecrease = true;
        }
    }

    function seed() external {
        assertEq(successfulExecutions, 0);
        _guided(1);
    }

    function guided(uint256 raw) external watchVault {
        ++guidedCalls;
        _guided(raw);
    }

    function _guided(uint256 raw) private {
        // Advancing by 32 days crosses a UTC+9 calendar-month boundary, including February.
        uint256 next = clock.timestamp() + 32 days;
        vm.prank(clock.operator());
        clock.advance(next);
        (uint256 limit,,) = governance.rule(PURPOSE);
        uint256 amount = bound(raw, 1, limit);
        uint256 balance = tokenA.balanceOf(address(vault));
        if (balance < amount) _fund(amount - balance);
        uint256 liquid = wholesale.balanceOf(BANK_A);
        if (liquid < amount) {
            vm.prank(CB);
            wholesale.issueWholesale(BANK_A, amount - liquid);
            issuedWholesale += amount - liquid;
        }
        vm.prank(REP);
        uint256 id =
            vault.requestPayment(amount, VENDOR, PURPOSE, SettlementVault.PaymentSource.ParkingRevenue);
        expectedPayments[id] = ExpectedPayment(amount);
        vm.prank(R1);
        vault.confirmService(id);
        vm.prank(R1);
        vault.approvePayment(id);
        vm.prank(R2);
        vault.approvePayment(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        _executed(id);
    }

    function fund(uint256 raw) external watchVault {
        _fund(bound(raw, 1, 200_000));
    }

    function _fund(uint256 amount) private {
        bytes32 id = keccak256(abi.encode("invariant", ++nonce));
        vm.prank(PLATFORM);
        vault.submitSettlement(id, amount);
        vm.prank(BANK_A);
        tokenA.convertSettlement(address(vault), id, amount);
        funded += amount;
    }

    function request(uint256 raw, bool wrong) external watchVault {
        uint256 amount = bound(raw, 0, 100_000);
        address caller = wrong ? OTHER : REP;
        bytes4 expected = vault.precheckRequest(
            caller, amount, VENDOR, PURPOSE, SettlementVault.PaymentSource.ParkingRevenue
        );
        bytes memory result = _call(
            address(vault),
            caller,
            abi.encodeCall(
                vault.requestPayment, (amount, VENDOR, PURPOSE, SettlementVault.PaymentSource.ParkingRevenue)
            ),
            expected
        );
        if (expected == bytes4(0)) expectedPayments[abi.decode(result, (uint256))] = ExpectedPayment(amount);
    }

    function confirm(uint256 raw, bool wrong) external watchVault {
        uint256 id = bound(raw, 0, vault.nextRequestId());
        SettlementVault.Request memory payment = vault.getRequest(id);
        bytes4 expected = wrong
            ? ForbiddenRole.selector
            : payment.amount == 0
                ? RequestMissing.selector
                : payment.paid
                    ? AlreadyPaid.selector
                    : payment.serviceConfirmed ? DuplicateServiceConfirmation.selector : bytes4(0);
        _call(address(vault), wrong ? REP : R1, abi.encodeCall(vault.confirmService, (id)), expected);
    }

    function approve(uint256 raw, bool second, bool wrong) external watchVault {
        uint256 id = bound(raw, 0, vault.nextRequestId());
        address caller = wrong ? REP : second ? R2 : R1;
        SettlementVault.Request memory payment = vault.getRequest(id);
        bytes4 expected = wrong
            ? ForbiddenRole.selector
            : payment.amount == 0
                ? RequestMissing.selector
                : payment.paid
                    ? AlreadyPaid.selector
                    : !payment.serviceConfirmed
                        ? ServiceIncomplete.selector
                        : vault.approved(id, caller) ? DuplicateApproval.selector : bytes4(0);
        _call(address(vault), caller, abi.encodeCall(vault.approvePayment, (id)), expected);
    }

    function execute(uint256 raw, bool wrong) external watchVault {
        uint256 id = bound(raw, 0, vault.nextRequestId());
        address caller = wrong ? OTHER : BANK_A;
        bytes4 expected = vault.precheckExecution(caller, id);
        if (expected == bytes4(0) && wholesale.balanceOf(BANK_A) < expectedPayments[id].amount) {
            expected = InsufficientWholesale.selector;
        }
        _call(address(vault), caller, abi.encodeCall(vault.executePayment, (id)), expected);
        if (expected == bytes4(0)) _executed(id);
    }

    function redeem(uint256 raw) external watchVault {
        uint256 amount = bound(raw, 0, 100_000);
        bytes4 expected = amount == 0
            ? InvalidAmount.selector
            : amount > tokenB.balanceOf(VENDOR) ? InsufficientBalance.selector : bytes4(0);
        _call(address(tokenB), VENDOR, abi.encodeCall(tokenB.redeem, (amount)), expected);
    }

    function invalidTransfer(uint256 raw) external watchVault {
        uint256 amount = bound(raw, 1, 100_000);
        bytes4 expected =
            amount > tokenB.balanceOf(VENDOR) ? InsufficientBalance.selector : NotRegisteredCustomer.selector;
        _call(address(tokenB), VENDOR, abi.encodeCall(tokenB.transfer, (OTHER, amount)), expected);
    }

    function steal(uint256 raw) external watchVault {
        _call(
            address(tokenA),
            OTHER,
            abi.encodeCall(tokenA.transferFrom, (address(vault), VENDOR, bound(raw, 1, 100_000))),
            IERC20Errors.ERC20InsufficientAllowance.selector
        );
    }

    function invalidMint(uint256 raw, bool wrong) external watchVault {
        _call(
            address(tokenA),
            wrong ? OTHER : BANK_A,
            abi.encodeCall(tokenA.issue, (address(vault), bound(raw, 1, 100_000))),
            ForbiddenRole.selector
        );
    }

    function replacePolicy(uint256 raw) external watchVault {
        uint256 limit = bound(raw, 1, 150_000);
        address[] memory recipients = new address[](1);
        recipients[0] = VENDOR;
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1);
        rules[0] = BuildingGovernance.RuleInput(PURPOSE, "building", recipients, limit, 2);
        vm.prank(REP);
        uint256 proposal =
            governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "invariant");
        for (uint256 i; i < 8; ++i) {
            // The eight fixture owner addresses are in [0x101, 0x108].
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(proposal, true);
        }
        governance.close(proposal);
    }

    function advanceMonth() external watchVault {
        uint256 next = clock.timestamp() + 32 days;
        vm.prank(clock.operator());
        clock.advance(next);
    }

    function _executed(uint256 id) private {
        uint256 amount = expectedPayments[id].amount;
        assertGt(amount, 0);
        uint32 period = clock.period();
        (uint256 limit,,) = governance.rule(PURPOSE);
        trackedPaid[period] += amount;
        assertLe(trackedPaid[period], limit);
        receipts.push(PaymentReceipt(period, trackedPaid[period], limit, governance.activePolicy()));
        if (!seenPeriod[period]) {
            seenPeriod[period] = true;
            periods.push(period);
        }
        executedAmount += amount;
        ++successfulExecutions;
    }

    function _snapshot() private view returns (bytes32) {
        return keccak256(
            abi.encode(
                tokenA.totalSupply(),
                tokenB.totalSupply(),
                tokenA.balanceOf(address(vault)),
                tokenB.balanceOf(VENDOR),
                wholesale.balanceOf(BANK_A),
                wholesale.balanceOf(BANK_B),
                vault.nextRequestId(),
                vault.paidByPeriod(PURPOSE, clock.period()),
                tokenB.depositBalance(VENDOR)
            )
        );
    }

    function _call(address target, address caller, bytes memory data, bytes4 expected)
        private
        returns (bytes memory result)
    {
        bytes32 beforeState = _snapshot();
        vm.prank(caller);
        bool success;
        (success, result) = target.call(data);
        if (expected == bytes4(0)) {
            assertTrue(success, "unexpected handler refusal");
        } else {
            assertFalse(success, "unexpected handler success");
            // Only the first four bytes are the custom-error selector.
            // forge-lint: disable-next-line(unsafe-typecast)
            assertEq(bytes4(result), expected, "wrong refusal selector");
            assertEq(_snapshot(), beforeState, "refusal mutated money state");
            ++rejectedCalls;
        }
    }

    function periodCount() external view returns (uint256) {
        return periods.length;
    }

    function receiptCount() external view returns (uint256) {
        return receipts.length;
    }
}
