// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Test} from "forge-std/Test.sol";
import {VoucherIssuer} from "../src/VoucherIssuer.sol";
import {VoucherClaims} from "../src/VoucherClaims.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {DemoClock} from "../src/DemoClock.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: guided voucher actions keep a separate program and payment ledger.
contract VoucherHandler is Test {
    VoucherIssuer public immutable issuer;
    SettlementVault public immutable vault;
    MockDepositToken public immutable token;
    DemoClock public immutable clock;
    address internal constant DISTRICT = address(0xD2);
    address internal constant PLATFORM = address(0xF0);
    address internal constant BANK = address(0xA);
    address internal constant REP = address(0xD0);
    address internal constant PAINTER = address(0x201);
    address internal constant RENTAL = address(0x202);
    address internal constant R1 = address(0x101);
    address internal constant R2 = address(0x102);
    bytes32 internal constant PURPOSE = "painting";
    bytes32 internal constant RENTAL_PURPOSE = "purifier-rental";
    bytes32 internal constant MAINTENANCE = "parking-maintenance";
    bytes32 internal constant CONDITIONS = "conditions";
    bytes32 internal constant CONVENIENCE = "living-convenience";
    address[3] public buildings;
    uint256[2] public funded;
    uint256[2] public issued;
    uint256[2] public spent;
    uint256[2] public returned;
    uint256[2] public budgetReturned;
    mapping(address => mapping(uint8 => uint256)) public expectedBalance;
    uint256 public successfulExecutions;
    uint256 public guidedCalls;
    uint256 public rejectedCalls;
    uint256 public totalPaid;
    uint256 public immutable ordinaryBalance;
    bool public invalidScopePaid;
    bool public invalidExpiryPaid;
    bool public invalidFormulaIssued;

    struct FormulaReceipt {
        address building;
        uint8 program;
        uint32 period;
        uint256 amount;
        uint256 expected;
    }
    FormulaReceipt[] public formulaReceipts;

    constructor(VoucherIssuer issuer_, SettlementVault vault_) {
        issuer = issuer_;
        vault = vault_;
        token = issuer_.token();
        clock = issuer_.clock();
        buildings = [address(vault_), address(0x302), address(0x303)];
        funded[0] = issuer_.budget(0);
        funded[1] = issuer_.budget(1);
        ordinaryBalance = token.balanceOf(address(vault_));
    }

    function seed() external {
        assertEq(successfulExecutions, 0);
        for (uint256 i = 1; i < buildings.length; ++i) {
            address building = buildings[i];
            vm.prank(building);
            token.applyToBank();
            vm.prank(BANK);
            token.registerCustomer(building);
            vm.prank(building);
            issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
            vm.prank(DISTRICT);
            issuer.enroll(building, i == 2 ? 10 : 5, 1_790_780_400, 1_798_729_199);
        }
        _claim(address(vault), 0, 202610, 5, 5);
        _claim(address(vault), 1, 202610, 4, 5);
        _pay(10_000, false, false);
        assertEq(successfulExecutions, 1);
    }

    function guided(uint256 raw) external {
        if (clock.timestamp() > issuer.expiry(0)) return;
        uint256 balance = expectedBalance[address(vault)][0] + expectedBalance[address(vault)][1];
        (uint256 limit,,) = vault.governance().rule(PURPOSE);
        uint256 paid = vault.paidByPeriod(PURPOSE, clock.period());
        if (balance == 0 || paid >= limit) {
            if (clock.period() >= 202612) return;
            _advanceMonth();
            _claim(address(vault), 0, clock.period(), 5, 5);
            _claim(address(vault), 1, clock.period(), 4, 5);
            balance = expectedBalance[address(vault)][0] + expectedBalance[address(vault)][1];
            paid = vault.paidByPeriod(PURPOSE, clock.period());
        }
        (,, bytes32 scope) = vault.governance().rule(PURPOSE);
        if (scope != MAINTENANCE || paid >= limit || balance == 0) return;
        ++guidedCalls;
        _pay(bound(raw, 1, _min(balance, limit - paid)), false, false);
    }

    function fund(uint256 raw, bool wrong) external {
        uint8 program = _program(raw);
        uint256 amount = bound(raw, 1, 20_000);
        uint256 balance = token.balanceOf(DISTRICT);
        if (balance < amount) amount = balance;
        if (amount == 0) return;
        if (wrong) {
            _call(
                address(issuer),
                REP,
                abi.encodeCall(issuer.fundBudget, (program, amount)),
                ForbiddenRole.selector
            );
        } else {
            vm.prank(DISTRICT);
            token.approve(address(issuer), amount);
            _call(address(issuer), DISTRICT, abi.encodeCall(issuer.fundBudget, (program, amount)), bytes4(0));
            funded[program] += amount;
        }
    }

    function claim(uint256 raw) external {
        if (clock.period() > 202612) return;
        address building = buildings[raw % 3];
        uint8 program = _program(raw / 3);
        uint256 spaces = building == buildings[2] ? 10 : 5;
        uint256 first = program == 0 ? spaces : spaces * 4 / 5;
        _claim(building, program, clock.period(), first, spaces);
    }

    function _claim(address building, uint8 program, uint32 period, uint256 first, uint256 second) private {
        VoucherClaims.Claim memory entry = issuer.getClaim(building, program, period);
        if (uint256(entry.status) == 0) {
            vm.prank(PLATFORM);
            issuer.submitRecord(building, program, period, first, second);
        }
        bytes4 reason = issuer.precheckApproval(DISTRICT, building, program, period);
        if (reason == bytes4(0)) {
            vm.prank(DISTRICT);
            issuer.approveClaim(building, program, period);
        }
        entry = issuer.getClaim(building, program, period);
        if (uint256(entry.status) != 4 || issuer.budget(program) < entry.amount) return;
        uint256 expected = _formula(program, entry.first);
        if (entry.amount != expected) invalidFormulaIssued = true;
        vm.prank(BANK);
        issuer.issueClaim(building, program, period);
        issued[program] += expected;
        expectedBalance[building][program] += expected;
        formulaReceipts.push(FormulaReceipt(building, program, period, entry.amount, expected));
    }

    function approve(uint256 raw, bool wrong) external {
        address building = buildings[raw % 3];
        uint8 program = _program(raw / 3);
        address caller = wrong ? REP : DISTRICT;
        bytes4 reason = issuer.precheckApproval(caller, building, program, clock.period());
        _call(
            address(issuer),
            caller,
            abi.encodeCall(issuer.approveClaim, (building, program, clock.period())),
            reason
        );
    }

    function record(uint256 raw, bool future, bool wrong) external {
        address building = buildings[raw % 3];
        uint8 program = _program(raw / 3);
        uint32 period = clock.period();
        if (future) period = period % 100 == 12 ? period + 89 : period + 1;
        VoucherClaims.Claim memory entry = issuer.getClaim(building, program, period);
        bytes4 reason = wrong
            ? ForbiddenRole.selector
            : uint256(entry.status) != 0
                ? DuplicateRecord.selector
                : future ? FuturePeriod.selector : bytes4(0);
        uint256 spaces = building == buildings[2] ? 10 : 5;
        uint256 first = program == 0 ? spaces : raw % 2 == 0 ? spaces * 4 / 5 : spaces * 3 / 5;
        uint256 second = program == 0 && raw % 2 != 0 ? spaces - 2 : spaces;
        _call(
            address(issuer),
            wrong ? REP : PLATFORM,
            abi.encodeCall(issuer.submitRecord, (building, program, period, first, second)),
            reason
        );
    }

    function review(uint256 raw, bool reject, bool wrong) external {
        address building = buildings[raw % 3];
        uint8 program = _program(raw / 3);
        uint32 period = clock.period();
        VoucherClaims.Claim memory entry = issuer.getClaim(building, program, period);
        bytes4 reason = wrong
            ? ForbiddenRole.selector
            : uint256(entry.status) == 0
                ? ClaimMissing.selector
                : uint256(entry.status) != 1 && uint256(entry.status) != 2
                    ? ClaimFinalized.selector
                    : bytes4(0);
        bytes memory data = reject
            ? abi.encodeCall(issuer.rejectClaim, (building, program, period, CONDITIONS))
            : abi.encodeCall(issuer.holdClaim, (building, program, period, CONDITIONS));
        _call(address(issuer), wrong ? REP : DISTRICT, data, reason);
    }

    function changePolicy(uint256 raw) external {
        BuildingGovernance governance = vault.governance();
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1);
        address[] memory recipients = new address[](1);
        recipients[0] = PAINTER;
        rules[0] = BuildingGovernance.RuleInput(
            PURPOSE, raw % 2 == 0 ? MAINTENANCE : CONVENIENCE, recipients, bound(raw, 1, 150_000), 2
        );
        vm.prank(REP);
        uint256 proposal =
            governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "invariant");
        for (uint256 i; i < 8; ++i) {
            // Eight fixture owners have addresses in the uint160 range [0x101, 0x108].
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(proposal, true);
        }
        governance.close(proposal);
    }

    function pay(uint256 raw, bool rental, bool noApprovals) external {
        _pay(bound(raw, 1, 150_000), rental, noApprovals);
    }

    function _pay(uint256 amount, bool rental, bool noApprovals) private {
        bytes32 purpose = rental ? RENTAL_PURPOSE : PURPOSE;
        address recipient = rental ? RENTAL : PAINTER;
        bytes4 reason =
            vault.precheckRequest(REP, amount, recipient, purpose, SettlementVault.PaymentSource.Voucher);
        bytes memory result = _call(
            address(vault),
            REP,
            abi.encodeCall(
                vault.requestPayment, (amount, recipient, purpose, SettlementVault.PaymentSource.Voucher)
            ),
            reason
        );
        if (reason != bytes4(0)) return;
        uint256 id = abi.decode(result, (uint256));
        vm.prank(R1);
        vault.confirmService(id);
        if (!noApprovals) {
            vm.prank(R1);
            vault.approvePayment(id);
            vm.prank(R2);
            vault.approvePayment(id);
        }
        reason = vault.precheckExecution(BANK, id);
        if (noApprovals) assertEq(reason, ApprovalsMissing.selector);
        (,, bytes32 scope) = vault.governance().rule(purpose);
        uint256 first = issuer.allowedScope(0, scope) && clock.timestamp() <= issuer.expiry(0)
            ? _min(amount, expectedBalance[address(vault)][0])
            : 0;
        uint256 second = amount - first;
        _call(address(vault), BANK, abi.encodeCall(vault.executePayment, (id)), reason);
        if (reason != bytes4(0)) return;
        if ((first != 0 && !issuer.allowedScope(0, scope)) || (second != 0 && !issuer.allowedScope(1, scope)))
        {
            invalidScopePaid = true;
        }
        if (
            (first != 0 && clock.timestamp() > issuer.expiry(0))
                || (second != 0 && clock.timestamp() > issuer.expiry(1))
        ) invalidExpiryPaid = true;
        expectedBalance[address(vault)][0] -= first;
        expectedBalance[address(vault)][1] -= second;
        spent[0] += first;
        spent[1] += second;
        totalPaid += amount;
        ++successfulExecutions;
    }

    function expire() external {
        // Do not let an early random expiry make the entire campaign seed-only.
        if (successfulExecutions == 1) return;
        uint256 next = _max(issuer.expiry(0), issuer.expiry(1)) + 1;
        if (clock.timestamp() < next) {
            vm.prank(clock.operator());
            clock.advance(next);
        }
    }

    function advanceMonth() external {
        if (clock.period() < 202612) _advanceMonth();
    }

    function _advanceMonth() private {
        uint256 next = clock.period() == 202610 ? 1_793_491_200 : 1_796_083_200;
        vm.prank(clock.operator());
        clock.advance(next);
    }

    function returnExpired(uint256 raw) external {
        address building = buildings[raw % 3];
        uint8 program = _program(raw / 3);
        uint256 balance = expectedBalance[building][program];
        bytes4 reason = clock.timestamp() <= issuer.expiry(program)
            ? NotExpired.selector
            : balance == 0 ? EmptyVoucherBalance.selector : bytes4(0);
        _call(
            address(issuer), address(this), abi.encodeCall(issuer.returnExpired, (building, program)), reason
        );
        if (reason == bytes4(0)) {
            returned[program] += balance;
            expectedBalance[building][program] = 0;
        }
    }

    function returnBudget(uint256 raw) external {
        uint8 program = _program(raw);
        uint256 balance = funded[program] - issued[program] - budgetReturned[program];
        bytes4 reason = clock.timestamp() <= issuer.expiry(program)
            ? NotExpired.selector
            : balance == 0 ? EmptyBudget.selector : bytes4(0);
        _call(address(issuer), address(this), abi.encodeCall(issuer.returnBudgetExpired, (program)), reason);
        if (reason == bytes4(0)) budgetReturned[program] += balance;
    }

    function forbiddenSpend(uint256 raw) external {
        address building = buildings[raw % 3];
        _call(
            address(issuer),
            building == address(vault) ? DISTRICT : building,
            abi.encodeCall(issuer.spend, (PAINTER, PURPOSE, bound(raw, 1, 100_000))),
            ForbiddenRole.selector
        );
    }

    function directDonation(uint256 raw) external {
        _call(
            address(token),
            DISTRICT,
            abi.encodeCall(token.transfer, (address(issuer), bound(raw, 1, 20_000))),
            ForbiddenRole.selector
        );
    }

    function invalidApproval(uint256 raw) external {
        uint8 program = _program(raw);
        _call(
            address(issuer),
            REP,
            abi.encodeCall(issuer.issueClaim, (address(vault), program, clock.period())),
            ForbiddenRole.selector
        );
    }

    function totalLiability() external view returns (uint256 total) {
        for (uint8 p; p < 2; ++p) {
            total += funded[p] - issued[p] - budgetReturned[p];
            for (uint256 i; i < buildings.length; ++i) {
                total += expectedBalance[buildings[i]][p];
            }
        }
    }

    function reconciledBalances() external view returns (bool) {
        for (uint8 p; p < 2; ++p) {
            if (
                issuer.budget(p) != funded[p] - issued[p] - budgetReturned[p]
                    || issuer.cumulativeIssued(p) != issued[p] || issuer.cumulativeSpent(p) != spent[p]
                    || issuer.cumulativeReturned(p) != returned[p]
                    || issuer.cumulativeBudgetReturned(p) != budgetReturned[p]
            ) return false;
            uint256 unspent;
            for (uint256 i; i < buildings.length; ++i) {
                if (issuer.voucherBalance(buildings[i], p) != expectedBalance[buildings[i]][p]) return false;
                unspent += expectedBalance[buildings[i]][p];
            }
            if (issuer.outstanding(p) != unspent || unspent + spent[p] + returned[p] != issued[p]) {
                return false;
            }
        }
        return token.balanceOf(address(vault)) == ordinaryBalance;
    }

    function _formula(uint8 program, uint256 first) private view returns (uint256) {
        (, uint256 rate,, uint256 cap,) = issuer.programs(program);
        return program == 0 ? first * rate : _min(first * rate, cap);
    }

    function _snapshot() private view returns (bytes32) {
        return keccak256(
            abi.encode(
                issuer.budget(0),
                issuer.budget(1),
                issuer.outstanding(0),
                issuer.outstanding(1),
                issuer.voucherBalance(address(vault), 0),
                issuer.voucherBalance(address(vault), 1),
                token.balanceOf(address(issuer)),
                token.balanceOf(address(vault)),
                token.balanceOf(DISTRICT),
                vault.nextRequestId(),
                vault.paidByPeriod(PURPOSE, clock.period())
            )
        );
    }

    function _call(address target, address caller, bytes memory data, bytes4 reason)
        private
        returns (bytes memory result)
    {
        bytes32 beforeState = _snapshot();
        vm.prank(caller);
        bool ok;
        (ok, result) = target.call(data);
        assertEq(ok, reason == bytes4(0), "unexpected voucher call result");
        if (!ok) {
            // The first four bytes of the error payload are its selector.
            // forge-lint: disable-next-line(unsafe-typecast)
            assertEq(bytes4(result), reason, "wrong voucher refusal selector");
            assertEq(_snapshot(), beforeState, "voucher refusal changed balances");
            ++rejectedCalls;
        }
    }

    function receiptCount() external view returns (uint256) {
        return formulaReceipts.length;
    }

    function _program(uint256 raw) private pure returns (uint8) {
        return raw % 2 == 0 ? 0 : 1;
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }

    function _max(uint256 a, uint256 b) private pure returns (uint256) {
        return a > b ? a : b;
    }
}
