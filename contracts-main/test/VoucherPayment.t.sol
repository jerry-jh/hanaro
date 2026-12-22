// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VoucherClaims} from "../src/VoucherClaims.sol";
import {VoucherFixture} from "./VoucherFixture.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {IVoucherIssuer} from "../src/IVoucherIssuer.sol";
import "../src/Errors.sol";

contract VoucherPaymentTest is VoucherFixture {
    event VoucherSpent(
        address indexed building,
        address indexed recipient,
        bytes32 indexed purpose,
        bytes32 scope,
        uint256 operatingAmount,
        uint256 incentiveAmount
    );
    event VoucherReturned(
        address indexed building, uint8 indexed program, address indexed returnWallet, uint256 amount
    );

    function setUp() public override {
        super.setUp();
        _setupVouchers();
        _issueVouchers();
    }

    function _executeVoucherFailure(uint256 id, bytes4 error_) internal {
        bytes32 beforeState = keccak256(
            abi.encode(
                _voucherSnapshot(),
                vault.getRequest(id),
                vault.approved(id, R1),
                vault.approved(id, R2),
                vault.paidByPeriod(PAINTING, clock.period()),
                vault.paidByPeriod(RENTAL_PURPOSE, clock.period())
            )
        );
        assertEq(vault.precheckExecution(BANK_A, id), error_);
        vm.prank(BANK_A);
        vm.expectRevert(error_);
        vault.executePayment(id);
        assertEq(
            keccak256(
                abi.encode(
                    _voucherSnapshot(),
                    vault.getRequest(id),
                    vault.approved(id, R1),
                    vault.approved(id, R2),
                    vault.paidByPeriod(PAINTING, clock.period()),
                    vault.paidByPeriod(RENTAL_PURPOSE, clock.period())
                )
            ),
            beforeState
        );
    }

    function testT15_T25OutsideScopeWithResidentApprovalsRefused() public {
        uint256 id = _voucherRequest(20_000, RENTAL_PURPOSE, RENTAL);
        _ready(id);
        _executeVoucherFailure(id, ScopeNotAllowed.selector);
    }

    function testT26AllowedScopeDoesNotReplaceResidentApprovals() public {
        uint256 id = _voucherRequest(120_000, PAINTING, PAINTER);
        vm.prank(R1);
        vault.confirmService(id);
        _executeVoucherFailure(id, ApprovalsMissing.selector);
    }

    function testReferenceVoucherUseAndT27Return() public {
        _registerAtA(BUILDING2);
        _registerAtA(BUILDING3);
        vm.prank(BUILDING2);
        issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.prank(BUILDING3);
        issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.startPrank(DISTRICT);
        issuer.enroll(BUILDING2, 5, MONTH_START, EXPIRY);
        issuer.enroll(BUILDING3, 10, MONTH_START, EXPIRY);
        vm.stopPrank();
        vm.startPrank(PLATFORM);
        issuer.submitRecord(BUILDING2, 0, PERIOD, 5, 3);
        issuer.submitRecord(BUILDING3, 1, PERIOD, 6, 10);
        vm.stopPrank();
        bytes32 snapshot = _voucherSnapshot();
        vm.startPrank(DISTRICT);
        vm.expectRevert(MinimumOpenSpacesNotMet.selector);
        issuer.approveClaim(BUILDING2, 0, PERIOD);
        vm.expectRevert(UsageBelowThreshold.selector);
        issuer.approveClaim(BUILDING3, 1, PERIOD);
        vm.stopPrank();
        assertEq(_voucherSnapshot(), snapshot);
        vm.startPrank(DISTRICT);
        issuer.holdClaim(BUILDING2, 0, PERIOD, "minimum-open-spaces");
        issuer.rejectClaim(BUILDING3, 1, PERIOD, "usage-below-threshold");
        vm.stopPrank();
        assertEq(
            uint256(issuer.getClaim(BUILDING2, 0, PERIOD).status), uint256(VoucherClaims.ClaimStatus.Held)
        );
        assertEq(
            uint256(issuer.getClaim(BUILDING3, 1, PERIOD).status), uint256(VoucherClaims.ClaimStatus.Rejected)
        );
        assertEq(issuer.voucherBalance(BUILDING2, 0), 0);
        assertEq(issuer.voucherBalance(BUILDING3, 1), 0);

        assertEq(tokenA.balanceOf(address(vault)), 13_120);
        assertEq(wholesale.balanceOf(BANK_A), 420_000);
        assertEq(wholesale.balanceOf(BANK_B), 580_000);
        assertEq(tokenA.balanceOf(DISTRICT), 500_000);
        uint256 id = _voucherRequest(120_000, PAINTING, PAINTER);
        _ready(id);
        vm.expectEmit(true, true, true, true, address(issuer));
        emit VoucherSpent(address(vault), PAINTER, PAINTING, MAINTENANCE, 100_000, 20_000);
        vm.prank(BANK_A);
        vault.executePayment(id);
        assertEq(tokenB.balanceOf(PAINTER), 120_000);
        assertEq(issuer.voucherBalance(address(vault), 0), 0);
        assertEq(issuer.voucherBalance(address(vault), 1), 20_000);
        assertEq(issuer.budget(0), 200_000);
        assertEq(issuer.budget(1), 160_000);
        assertEq(wholesale.balanceOf(BANK_A), 300_000);
        assertEq(wholesale.balanceOf(BANK_B), 700_000);
        uint256 denied = _voucherRequest(20_000, RENTAL_PURPOSE, RENTAL);
        _ready(denied);
        _executeVoucherFailure(denied, ScopeNotAllowed.selector);
        uint256 expired = _voucherRequest(20_000, PAINTING, PAINTER);
        _ready(expired);
        vm.prank(OPERATOR);
        clock.advance(1798761600);
        _executeVoucherFailure(expired, VoucherExpired.selector);
        vm.expectEmit(true, true, true, true, address(issuer));
        emit VoucherReturned(address(vault), 1, DISTRICT, 20_000);
        issuer.returnExpired(address(vault), 1);
        assertEq(tokenA.balanceOf(DISTRICT), 520_000);
        assertEq(issuer.voucherBalance(address(vault), 1), 0);
        assertEq(tokenA.balanceOf(address(vault)), 13_120);
        bytes32 beforeState = _voucherSnapshot();
        assertEq(
            vault.precheckRequest(REP, 1, PAINTER, PAINTING, SettlementVault.PaymentSource.Voucher),
            VoucherExpired.selector
        );
        vm.prank(REP);
        vm.expectRevert(VoucherExpired.selector);
        vault.requestPayment(1, PAINTER, PAINTING, SettlementVault.PaymentSource.Voucher);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testPlainWalletCannotSpendVouchers() public {
        _registerAtA(BUILDING2);
        vm.prank(BUILDING2);
        issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.prank(DISTRICT);
        issuer.enroll(BUILDING2, 5, MONTH_START, EXPIRY);
        vm.prank(PLATFORM);
        issuer.submitRecord(BUILDING2, 0, PERIOD, 5, 5);
        vm.prank(DISTRICT);
        issuer.approveClaim(BUILDING2, 0, PERIOD);
        vm.prank(BANK_A);
        issuer.issueClaim(BUILDING2, 0, PERIOD);
        assertEq(issuer.voucherBalance(BUILDING2, 0), 100_000);
        bytes32 beforeState = _voucherSnapshot();
        vm.prank(BUILDING2);
        vm.expectRevert(ForbiddenRole.selector);
        issuer.spend(PAINTER, PAINTING, 1);
        assertEq(issuer.voucherBalance(BUILDING2, 0), 100_000);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testReturnBeforeExpiryAndTwice() public {
        bytes32 beforeState = _voucherSnapshot();
        vm.expectRevert(NotExpired.selector);
        issuer.returnExpired(address(vault), 1);
        assertEq(_voucherSnapshot(), beforeState);
        vm.prank(OPERATOR);
        clock.advance(EXPIRY + 1);
        issuer.returnExpired(address(vault), 1);
        beforeState = _voucherSnapshot();
        vm.expectRevert(EmptyVoucherBalance.selector);
        issuer.returnExpired(address(vault), 1);
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testVoucherWiringOnceAndWrongCaller() public {
        bytes32 beforeState = _voucherSnapshot();
        vm.prank(OTHER);
        vm.expectRevert(ForbiddenRole.selector);
        vault.wireVoucherIssuer(IVoucherIssuer(address(issuer)));
        vm.expectRevert(AlreadyWired.selector);
        vault.wireVoucherIssuer(IVoucherIssuer(address(issuer)));
        vm.prank(OTHER);
        vm.expectRevert(ForbiddenRole.selector);
        issuer.wireVault(address(vault));
        vm.expectRevert(AlreadyWired.selector);
        issuer.wireVault(address(vault));
        assertEq(_voucherSnapshot(), beforeState);
    }

    function testCombinedAllowedBalanceShortAtExecutionRefusedWhole() public {
        uint256 large = _voucherRequest(120_000, PAINTING, PAINTER);
        uint256 first = _voucherRequest(30_000, PAINTING, PAINTER);
        _ready(first);
        _ready(large);
        vm.prank(BANK_A);
        vault.executePayment(first);
        _executeVoucherFailure(large, InsufficientVoucherBalance.selector);
        assertEq(issuer.voucherBalance(address(vault), 0), 70_000);
        assertEq(issuer.voucherBalance(address(vault), 1), 40_000);
    }

    function testVoucherExecutionUsesLatestPolicyScope() public {
        uint256 id = _voucherRequest(120_000, PAINTING, PAINTER);
        _ready(id);
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1);
        address[] memory recipients = new address[](1);
        recipients[0] = PAINTER;
        rules[0] = BuildingGovernance.RuleInput(PAINTING, CONVENIENCE, recipients, 150_000, 2);
        vm.prank(REP);
        uint256 proposal =
            governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "updated-scope");
        for (uint256 i; i < 8; ++i) {
            // All eight fixture voter addresses fit uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(proposal, true);
        }
        governance.close(proposal);
        _executeVoucherFailure(id, ScopeNotAllowed.selector);
    }

    function testVoucherPayeeLegFailureRollsBackVaultAndPrograms() public {
        uint256 id = _voucherRequest(120_000, PAINTING, PAINTER);
        _ready(id);
        vm.mockCallRevert(
            address(tokenB),
            abi.encodeCall(tokenB.settlementMint, (PAINTER, 120_000)),
            abi.encodeWithSelector(NotRegisteredCustomer.selector)
        );
        assertEq(vault.precheckExecution(BANK_A, id), bytes4(0));
        bytes32 snapshot = _voucherSnapshot();
        bytes32 request = keccak256(abi.encode(vault.getRequest(id)));
        vm.prank(BANK_A);
        vm.expectRevert(NotRegisteredCustomer.selector);
        vault.executePayment(id);
        assertEq(_voucherSnapshot(), snapshot);
        assertEq(keccak256(abi.encode(vault.getRequest(id))), request);
        assertEq(vault.paidByPeriod(PAINTING, PERIOD), 0);
    }

    function testFinalRecipientReceivesOrdinaryTokens() public {
        uint256 id = _voucherRequest(120_000, PAINTING, PAINTER);
        _ready(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        bytes32 snapshot = _voucherSnapshot();
        vm.prank(PAINTER);
        assertTrue(tokenB.transfer(RENTAL, 20_000));
        assertEq(tokenB.balanceOf(RENTAL), 20_000);
        assertEq(issuer.voucherBalance(address(vault), 1), 20_000);
        assertNotEq(_voucherSnapshot(), snapshot);
    }
}
