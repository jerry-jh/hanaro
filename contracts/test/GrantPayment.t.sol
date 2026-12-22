// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {GrantClaims} from "../src/GrantClaims.sol";
import {GrantFixture} from "./GrantFixture.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {IGrantIssuer} from "../src/IGrantIssuer.sol";
import "../src/Errors.sol";

contract GrantPaymentTest is GrantFixture {
    event GrantSpent(
        address indexed building,
        address indexed recipient,
        bytes32 indexed purpose,
        bytes32 scope,
        uint256 operatingAmount,
        uint256 incentiveAmount
    );
    event GrantReturned(
        address indexed building, uint8 indexed program, address indexed returnWallet, uint256 amount
    );

    function setUp() public override {
        super.setUp();
        _setupGrants();
        _issueGrants();
    }

    function _executeGrantFailure(uint256 id, bytes4 error_) internal {
        bytes32 beforeState = keccak256(
            abi.encode(
                _grantSnapshot(),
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
                    _grantSnapshot(),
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
        uint256 id = _grantRequest(20_000, RENTAL_PURPOSE, RENTAL);
        _ready(id);
        _executeGrantFailure(id, ScopeNotAllowed.selector);
    }

    function testT26AllowedScopeDoesNotReplaceResidentApprovals() public {
        uint256 id = _grantRequest(120_000, PAINTING, PAINTER);
        vm.prank(R1);
        vault.confirmService(id);
        _executeGrantFailure(id, ApprovalsMissing.selector);
    }

    function testReferenceGrantUseAndT27Return() public {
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
        bytes32 snapshot = _grantSnapshot();
        vm.startPrank(DISTRICT);
        vm.expectRevert(MinimumOpenSpacesNotMet.selector);
        issuer.approveClaim(BUILDING2, 0, PERIOD);
        vm.expectRevert(UsageBelowThreshold.selector);
        issuer.approveClaim(BUILDING3, 1, PERIOD);
        vm.stopPrank();
        assertEq(_grantSnapshot(), snapshot);
        vm.startPrank(DISTRICT);
        issuer.holdClaim(BUILDING2, 0, PERIOD, "minimum-open-spaces");
        issuer.rejectClaim(BUILDING3, 1, PERIOD, "usage-below-threshold");
        vm.stopPrank();
        assertEq(uint256(issuer.getClaim(BUILDING2, 0, PERIOD).status), uint256(GrantClaims.ClaimStatus.Held));
        assertEq(
            uint256(issuer.getClaim(BUILDING3, 1, PERIOD).status), uint256(GrantClaims.ClaimStatus.Rejected)
        );
        assertEq(issuer.grantBalance(BUILDING2, 0), 0);
        assertEq(issuer.grantBalance(BUILDING3, 1), 0);

        assertEq(tokenA.balanceOf(address(vault)), 13_120);
        assertEq(wholesale.balanceOf(BANK_A), 420_000);
        assertEq(wholesale.balanceOf(BANK_B), 580_000);
        assertEq(tokenA.balanceOf(DISTRICT), 500_000);
        uint256 id = _grantRequest(120_000, PAINTING, PAINTER);
        _ready(id);
        vm.expectEmit(true, true, true, true, address(issuer));
        emit GrantSpent(address(vault), PAINTER, PAINTING, MAINTENANCE, 100_000, 20_000);
        vm.prank(BANK_A);
        vault.executePayment(id);
        assertEq(tokenB.balanceOf(PAINTER), 120_000);
        assertEq(issuer.grantBalance(address(vault), 0), 0);
        assertEq(issuer.grantBalance(address(vault), 1), 20_000);
        assertEq(issuer.budget(0), 200_000);
        assertEq(issuer.budget(1), 160_000);
        assertEq(wholesale.balanceOf(BANK_A), 300_000);
        assertEq(wholesale.balanceOf(BANK_B), 700_000);
        uint256 denied = _grantRequest(20_000, RENTAL_PURPOSE, RENTAL);
        _ready(denied);
        _executeGrantFailure(denied, ScopeNotAllowed.selector);
        uint256 expired = _grantRequest(20_000, PAINTING, PAINTER);
        _ready(expired);
        vm.prank(OPERATOR);
        clock.advance(1798761600);
        _executeGrantFailure(expired, GrantExpired.selector);
        vm.expectEmit(true, true, true, true, address(issuer));
        emit GrantReturned(address(vault), 1, DISTRICT, 20_000);
        issuer.returnExpired(address(vault), 1);
        assertEq(tokenA.balanceOf(DISTRICT), 520_000);
        assertEq(issuer.grantBalance(address(vault), 1), 0);
        assertEq(tokenA.balanceOf(address(vault)), 13_120);
        bytes32 beforeState = _grantSnapshot();
        assertEq(
            vault.precheckRequest(REP, 1, PAINTER, PAINTING, SettlementVault.PaymentSource.Grant),
            GrantExpired.selector
        );
        vm.prank(REP);
        vm.expectRevert(GrantExpired.selector);
        vault.requestPayment(1, PAINTER, PAINTING, SettlementVault.PaymentSource.Grant);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testPlainWalletCannotSpendGrants() public {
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
        assertEq(issuer.grantBalance(BUILDING2, 0), 100_000);
        bytes32 beforeState = _grantSnapshot();
        vm.prank(BUILDING2);
        vm.expectRevert(ForbiddenRole.selector);
        issuer.spend(PAINTER, PAINTING, 1);
        assertEq(issuer.grantBalance(BUILDING2, 0), 100_000);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testReturnBeforeExpiryAndTwice() public {
        bytes32 beforeState = _grantSnapshot();
        vm.expectRevert(NotExpired.selector);
        issuer.returnExpired(address(vault), 1);
        assertEq(_grantSnapshot(), beforeState);
        vm.prank(OPERATOR);
        clock.advance(EXPIRY + 1);
        issuer.returnExpired(address(vault), 1);
        beforeState = _grantSnapshot();
        vm.expectRevert(EmptyGrantBalance.selector);
        issuer.returnExpired(address(vault), 1);
        assertEq(_grantSnapshot(), beforeState);
    }

    function testGrantWiringOnceAndWrongCaller() public {
        bytes32 beforeState = _grantSnapshot();
        vm.prank(OTHER);
        vm.expectRevert(ForbiddenRole.selector);
        vault.wireGrantIssuer(IGrantIssuer(address(issuer)));
        vm.expectRevert(AlreadyWired.selector);
        vault.wireGrantIssuer(IGrantIssuer(address(issuer)));
        vm.prank(OTHER);
        vm.expectRevert(ForbiddenRole.selector);
        issuer.wireVault(address(vault));
        vm.expectRevert(AlreadyWired.selector);
        issuer.wireVault(address(vault));
        assertEq(_grantSnapshot(), beforeState);
    }

    function testCombinedAllowedBalanceShortAtExecutionRefusedWhole() public {
        uint256 large = _grantRequest(120_000, PAINTING, PAINTER);
        uint256 first = _grantRequest(30_000, PAINTING, PAINTER);
        _ready(first);
        _ready(large);
        vm.prank(BANK_A);
        vault.executePayment(first);
        _executeGrantFailure(large, InsufficientGrantBalance.selector);
        assertEq(issuer.grantBalance(address(vault), 0), 70_000);
        assertEq(issuer.grantBalance(address(vault), 1), 40_000);
    }

    function testGrantExecutionUsesLatestPolicyScope() public {
        uint256 id = _grantRequest(120_000, PAINTING, PAINTER);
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
        _executeGrantFailure(id, ScopeNotAllowed.selector);
    }

    function testGrantPayeeLegFailureRollsBackVaultAndPrograms() public {
        uint256 id = _grantRequest(120_000, PAINTING, PAINTER);
        _ready(id);
        vm.mockCallRevert(
            address(tokenB),
            abi.encodeCall(tokenB.settlementMint, (PAINTER, 120_000)),
            abi.encodeWithSelector(NotRegisteredCustomer.selector)
        );
        assertEq(vault.precheckExecution(BANK_A, id), bytes4(0));
        bytes32 snapshot = _grantSnapshot();
        bytes32 request = keccak256(abi.encode(vault.getRequest(id)));
        vm.prank(BANK_A);
        vm.expectRevert(NotRegisteredCustomer.selector);
        vault.executePayment(id);
        assertEq(_grantSnapshot(), snapshot);
        assertEq(keccak256(abi.encode(vault.getRequest(id))), request);
        assertEq(vault.paidByPeriod(PAINTING, PERIOD), 0);
    }

    function testFinalRecipientReceivesOrdinaryTokens() public {
        uint256 id = _grantRequest(120_000, PAINTING, PAINTER);
        _ready(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        bytes32 snapshot = _grantSnapshot();
        vm.prank(PAINTER);
        assertTrue(tokenB.transfer(RENTAL, 20_000));
        assertEq(tokenB.balanceOf(RENTAL), 20_000);
        assertEq(issuer.grantBalance(address(vault), 1), 20_000);
        assertNotEq(_grantSnapshot(), snapshot);
    }
}
