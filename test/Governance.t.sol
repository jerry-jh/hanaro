// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {DemoClock} from "../src/DemoClock.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: exposes immutable wallet wiring for governance tests.
contract GovernanceWalletMock {
    address public immutable governance;
    address public immutable bank;
    address public immutable platform;
    address public immutable clock;
    address public immutable representative;

    constructor(
        address governance_,
        address bank_,
        address platform_,
        address clock_,
        address representative_
    ) {
        governance = governance_;
        bank = bank_;
        platform = platform_;
        clock = clock_;
        representative = representative_;
    }
}

/// @notice Mock demonstration tests for calendar time and resident policies.
contract GovernanceTest is Test {
    DemoClock internal clock;
    BuildingGovernance internal governance;
    address internal constant OPERATOR = address(1);
    address internal constant REP = address(2);
    address internal constant VENDOR = address(3);
    bytes32 internal constant SCOPE = "building";
    bytes32 internal constant EVIDENCE = keccak256("resident agreement");
    uint256 internal constant START = 1_790_812_800;

    function setUp() public {
        clock = new DemoClock(OPERATOR, START);
        address[] memory owners = new address[](8);
        uint256[] memory weights = new uint256[](8);
        for (uint256 i; i < 8; ++i) {
            // The loop has at most eight owners, so the address value fits uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            owners[i] = address(uint160(100 + i));
            weights[i] = 1;
        }
        governance = new BuildingGovernance(REP, owners, weights, clock);
        _bind(governance);
    }

    function _propose(uint256 limit) internal returns (uint256) {
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1);
        address[] memory recipients = new address[](1);
        recipients[0] = VENDOR;
        rules[0] = BuildingGovernance.RuleInput("cleaning", "building", recipients, limit, 2);
        vm.prank(REP);
        return governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "terms");
    }

    function _votes(uint256 id, uint256 yes, uint256 total) internal {
        for (uint256 i; i < total; ++i) {
            // The loop has at most eight owners, so the address value fits uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(100 + i)));
            governance.vote(id, i < yes);
        }
    }

    function testT01NonOwnerCannotVote() public {
        uint256 id = _propose(80_000);
        vm.expectRevert(ForbiddenRole.selector);
        governance.vote(id, true);
        assertEq(governance.activePolicy(), 0);
        assertFalse(governance.voted(id, address(this)));
        _assertVoteCounts(id, 0, 0, 0);
    }

    function testT02OwnerCannotVoteTwice() public {
        uint256 id = _propose(80_000);
        vm.prank(address(100));
        governance.vote(id, true);
        vm.prank(address(100));
        vm.expectRevert(DuplicateVote.selector);
        governance.vote(id, true);
        assertEq(governance.activePolicy(), 0);
        assertTrue(governance.voted(id, address(100)));
        _assertVoteCounts(id, 1, 1, 1);
    }

    function testVoteAfterDeadlineRefused() public {
        uint256 id = _propose(80_000);
        vm.prank(OPERATOR);
        clock.advance(START + 7 days);
        vm.prank(address(100));
        vm.expectRevert(VotingClosed.selector);
        governance.vote(id, true);
        assertFalse(governance.voted(id, address(100)));
        _assertVoteCounts(id, 0, 0, 0);
        assertEq(governance.activePolicy(), 0);
    }

    function testT03HalfHeadcountFails() public {
        uint256 id = _propose(80_000);
        _votes(id, 4, 8);
        governance.close(id);
        assertEq(governance.activePolicy(), 0);
        (uint256 limit,,) = governance.rule("cleaning");
        assertEq(limit, 0);
    }

    function testReferenceVoteAndPolicyReplacement() public {
        uint256 id = _propose(80_000);
        _votes(id, 6, 7);
        vm.expectRevert(VotingOpen.selector);
        governance.close(id);
        vm.prank(OPERATOR);
        clock.advance(START + 7 days + 1);
        governance.close(id);
        assertEq(governance.activePolicy(), id);
        (uint256 limit, uint256 approvals, bytes32 scope) = governance.rule("cleaning");
        assertEq(limit, 80_000);
        assertEq(approvals, 2);
        assertEq(scope, SCOPE);
        assertTrue(governance.isRecipient("cleaning", VENDOR));
        uint256 second = _propose(40_000);
        _votes(second, 8, 8);
        governance.close(second);
        (limit,,) = governance.rule("cleaning");
        assertEq(limit, 40_000);
        assertEq(governance.activePolicy(), second);
        vm.expectRevert(ProposalClosed.selector);
        governance.close(second);
    }

    function testOnlyRepresentativeCanRecordAgreement() public {
        uint256 id = _propose(80_000);
        vm.prank(address(100));
        vm.expectRevert(ForbiddenRole.selector);
        governance.recordAgreement(id, 6, 6, EVIDENCE);
        _assertVoteCounts(id, 0, 0, 0);
    }

    function testRejectAgreementAfterAnyOnchainVote() public {
        uint256 id = _propose(80_000);
        vm.prank(address(100));
        governance.vote(id, false);
        vm.prank(REP);
        vm.expectRevert(VotesAlreadyCast.selector);
        governance.recordAgreement(id, 6, 6, EVIDENCE);
        _assertVoteCounts(id, 1, 0, 0);
        (,,,,,, bool closed, bool passed) = governance.proposals(id);
        assertFalse(closed);
        assertFalse(passed);
    }

    function testRejectAgreementOutsideBoundsOrWithoutEvidence() public {
        uint256 id = _propose(80_000);
        uint256 tooManyOwners = governance.ownerCount() + 1;
        uint256 tooMuchWeight = governance.totalWeight() + 1;
        vm.startPrank(REP);
        vm.expectRevert(InvalidConfiguration.selector);
        governance.recordAgreement(id, tooManyOwners, 6, EVIDENCE);
        vm.expectRevert(InvalidConfiguration.selector);
        governance.recordAgreement(id, 6, tooMuchWeight, EVIDENCE);
        vm.expectRevert(InvalidConfiguration.selector);
        governance.recordAgreement(id, 6, 6, bytes32(0));
        vm.stopPrank();
        _assertVoteCounts(id, 0, 0, 0);
        (,,,,,, bool closed, bool passed) = governance.proposals(id);
        assertFalse(closed);
        assertFalse(passed);
    }

    function testAgreementBeforeDeadlineClosesAndActivatesPolicy() public {
        uint256 id = _propose(80_000);
        vm.expectEmit(address(governance));
        emit BuildingGovernance.ProposalClosedEvent(id, true, 6, 6);
        vm.expectEmit(address(governance));
        emit BuildingGovernance.PolicyActivated(id, 0);
        vm.expectEmit(address(governance));
        emit BuildingGovernance.AgreementRecorded(id, 6, 6, EVIDENCE);
        vm.prank(REP);
        governance.recordAgreement(id, 6, 6, EVIDENCE);

        _assertVoteCounts(id, 0, 6, 6);
        (,,,,,, bool closed, bool passed) = governance.proposals(id);
        assertTrue(closed);
        assertTrue(passed);
        assertEq(governance.activePolicy(), id);
        (uint256 limit, uint256 approvals, bytes32 scope) = governance.rule("cleaning");
        assertEq(limit, 80_000);
        assertEq(approvals, 2);
        assertEq(scope, SCOPE);
        assertTrue(governance.isRecipient("cleaning", VENDOR));
    }

    function testAgreementAfterDeadlineAcceptsMaximumsAndKeepsNewestPolicy() public {
        uint256 older = _propose(80_000);
        uint256 newer = _propose(90_000);
        vm.prank(OPERATOR);
        clock.advance(START + 7 days + 1);
        vm.startPrank(REP);
        governance.recordAgreement(newer, governance.ownerCount(), governance.totalWeight(), EVIDENCE);
        governance.recordAgreement(older, 6, 6, EVIDENCE);
        vm.stopPrank();

        (,,,,,, bool closed, bool passed) = governance.proposals(older);
        assertTrue(closed);
        assertTrue(passed);
        _assertVoteCounts(newer, 0, 8, 8);
        assertEq(governance.activePolicy(), newer);
    }

    function testAgreementFailsWithoutBothMajorities() public {
        uint256 insufficientCount = _propose(80_000);
        uint256 insufficientWeight = _propose(80_000);
        vm.expectEmit(address(governance));
        emit BuildingGovernance.ProposalClosedEvent(insufficientCount, false, 4, 6);
        vm.expectEmit(address(governance));
        emit BuildingGovernance.AgreementRecorded(insufficientCount, 4, 6, EVIDENCE);
        vm.prank(REP);
        governance.recordAgreement(insufficientCount, 4, 6, EVIDENCE);
        vm.prank(REP);
        governance.recordAgreement(insufficientWeight, 6, 4, EVIDENCE);

        _assertVoteCounts(insufficientCount, 0, 4, 6);
        _assertVoteCounts(insufficientWeight, 0, 6, 4);
        (,,,,,, bool countClosed, bool countPassed) = governance.proposals(insufficientCount);
        (,,,,,, bool weightClosed, bool weightPassed) = governance.proposals(insufficientWeight);
        assertTrue(countClosed && weightClosed);
        assertFalse(countPassed || weightPassed);
        assertEq(governance.activePolicy(), 0);
    }

    function testAgreementRejectsMissingAndClosedProposal() public {
        vm.prank(REP);
        vm.expectRevert(ProposalMissing.selector);
        governance.recordAgreement(1, 6, 6, EVIDENCE);

        uint256 id = _propose(80_000);
        vm.startPrank(REP);
        governance.recordAgreement(id, 6, 6, EVIDENCE);
        vm.expectRevert(ProposalClosed.selector);
        governance.recordAgreement(id, 8, 8, EVIDENCE);
        vm.stopPrank();
        vm.prank(address(100));
        vm.expectRevert(ProposalClosed.selector);
        governance.vote(id, true);
        vm.expectRevert(ProposalClosed.selector);
        governance.close(id);
        _assertVoteCounts(id, 0, 6, 6);
    }

    function testWeightedMajorityAlsoRequired() public {
        address[] memory owners = new address[](3);
        uint256[] memory weights = new uint256[](3);
        for (uint256 i; i < 3; ++i) {
            // The loop has at most eight owners, so the address value fits uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            owners[i] = address(uint160(100 + i));
            weights[i] = i == 2 ? 8 : 1;
        }
        governance = new BuildingGovernance(REP, owners, weights, clock);
        _bind(governance);
        uint256 id = _propose(80_000);
        _votes(id, 2, 3);
        governance.close(id);
        assertEq(governance.activePolicy(), 0);
    }

    function testClockWrongCallerAndBackwardsUnchanged() public {
        vm.expectRevert(ForbiddenRole.selector);
        clock.advance(START + 1);
        assertEq(clock.timestamp(), START);
        vm.prank(OPERATOR);
        vm.expectRevert(InvalidTime.selector);
        clock.advance(START - 1);
        assertEq(clock.timestamp(), START);
    }

    function testCalendarUTC9AndLeapYear() public {
        assertEq(clock.period(), 202610);
        vm.prank(OPERATOR);
        clock.advance(1_793_458_799); // Last second of October in UTC+9.
        assertEq(clock.period(), 202610);
        vm.prank(OPERATOR);
        clock.advance(1_793_458_800);
        assertEq(clock.period(), 202611);
        DemoClock leap = new DemoClock(OPERATOR, 1_709_218_800); // 2024-03-01 00:00 UTC+9.
        assertEq(leap.period(), 202403);
    }

    function testRestrictedProposalAndWiringCalls() public {
        vm.expectRevert(AlreadyWired.selector);
        governance.bindVault(address(20), address(21), address(22));
        assertTrue(governance.vault().code.length > 0);
        vm.prank(address(90));
        vm.expectRevert(ForbiddenRole.selector);
        governance.bindVault(address(20), address(21), address(22));
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](0);
        vm.expectRevert(ForbiddenRole.selector);
        governance.propose(rules, BuildingGovernance.SupportMode.None, "terms");
        assertEq(governance.nextProposalId(), 1);
    }

    function testMissingProposalAndCloseTooSoon() public {
        vm.expectRevert(ProposalMissing.selector);
        governance.close(1);
        vm.prank(address(100));
        vm.expectRevert(ProposalMissing.selector);
        governance.vote(1, true);
        uint256 id = _propose(80_000);
        vm.expectRevert(VotingOpen.selector);
        governance.close(id);
        assertEq(governance.activePolicy(), 0);
    }

    function testOwnerCannotBeRepresentative() public {
        address[] memory owners = new address[](1);
        uint256[] memory weights = new uint256[](1);
        owners[0] = REP;
        weights[0] = 1;
        vm.expectRevert(InvalidConfiguration.selector);
        new BuildingGovernance(REP, owners, weights, clock);
    }

    function _unbound(address representative_, address owner) internal returns (BuildingGovernance fresh) {
        address[] memory owners = new address[](1);
        uint256[] memory weights = new uint256[](1);
        owners[0] = owner;
        weights[0] = 1;
        return new BuildingGovernance(representative_, owners, weights, clock);
    }

    function testOwnerCannotBeBank() public {
        BuildingGovernance fresh = _unbound(REP, address(11));
        vm.expectRevert(InvalidConfiguration.selector);
        fresh.bindVault(address(10), address(11), address(12));
        assertEq(fresh.vault(), address(0));
    }

    function testOwnerCannotBePlatform() public {
        BuildingGovernance fresh = _unbound(REP, address(12));
        vm.expectRevert(InvalidConfiguration.selector);
        fresh.bindVault(address(10), address(11), address(12));
        assertEq(fresh.vault(), address(0));
    }

    function testRepresentativeCannotBeBank() public {
        BuildingGovernance fresh = _unbound(address(11), address(100));
        vm.expectRevert(InvalidConfiguration.selector);
        fresh.bindVault(address(10), address(11), address(12));
        assertEq(fresh.vault(), address(0));
    }

    function testRepresentativeCannotBePlatform() public {
        BuildingGovernance fresh = _unbound(address(12), address(100));
        vm.expectRevert(InvalidConfiguration.selector);
        fresh.bindVault(address(10), address(11), address(12));
        assertEq(fresh.vault(), address(0));
    }

    function _rejectRecipient(address recipient) internal {
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1);
        address[] memory recipients = new address[](1);
        recipients[0] = recipient;
        rules[0] = BuildingGovernance.RuleInput("cleaning", "building", recipients, 80_000, 2);
        vm.prank(REP);
        vm.expectRevert(InvalidConfiguration.selector);
        governance.propose(rules, BuildingGovernance.SupportMode.None, "terms");
        assertEq(governance.nextProposalId(), 1);
        assertEq(governance.activePolicy(), 0);
    }

    function testOwnerCannotBeRecipient() public {
        _rejectRecipient(address(100));
    }

    function testRepresentativeCannotBeRecipient() public {
        _rejectRecipient(REP);
    }

    function testRecipientCannotBeBank() public {
        _rejectRecipient(address(11));
    }

    function testRecipientCannotBePlatform() public {
        _rejectRecipient(address(12));
    }

    function testRecipientCannotBeVault() public {
        _rejectRecipient(governance.vault());
    }

    function testOperatorCannotBeRecipient() public {
        _rejectRecipient(OPERATOR);
    }

    function testProposalBeforeWiringRefused() public {
        governance = _unbound(REP, address(100));
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](0);
        vm.prank(REP);
        vm.expectRevert(NotWired.selector);
        governance.propose(rules, BuildingGovernance.SupportMode.None, "terms");
        assertEq(governance.nextProposalId(), 1);
    }

    function _assertVoteCounts(uint256 id, uint256 count, uint256 yes, uint256 weight) internal view {
        (, uint256 actualCount, uint256 actualYes, uint256 actualWeight,,,,) = governance.proposals(id);
        assertEq(actualCount, count);
        assertEq(actualYes, yes);
        assertEq(actualWeight, weight);
    }

    function testClockUpperBoundAndEqualTimeRefused() public {
        vm.startPrank(OPERATOR);
        vm.expectRevert(InvalidTime.selector);
        clock.advance(START);
        vm.expectRevert(InvalidTime.selector);
        clock.advance(253_402_268_400);
        vm.stopPrank();
        assertEq(clock.timestamp(), START);
        vm.prank(OPERATOR);
        clock.advance(253_402_268_399);
        assertEq(clock.period(), 999912);
    }

    function testVoteAfterEarlyCloseRefused() public {
        uint256 id = _propose(80_000);
        _votes(id, 8, 8);
        governance.close(id);
        vm.prank(address(100));
        vm.expectRevert(ProposalClosed.selector);
        governance.vote(id, false);
        _assertVoteCounts(id, 8, 8, 8);
        assertEq(governance.activePolicy(), id);
    }

    function testBindingRejectsWalletWithoutCode() public {
        BuildingGovernance fresh = _unbound(REP, address(100));
        vm.expectRevert(InvalidConfiguration.selector);
        fresh.bindVault(address(10), address(11), address(12));
        assertEq(fresh.vault(), address(0));
    }

    function _bind(BuildingGovernance target) internal {
        GovernanceWalletMock wallet = new GovernanceWalletMock(
            address(target), address(11), address(12), address(clock), target.representative()
        );
        target.bindVault(address(wallet), address(11), address(12));
    }

    function testBindingRejectsWrongGovernance() public {
        _rejectBinding(address(governance), address(11), address(12), address(clock), REP);
    }

    function testBindingRejectsWrongBank() public {
        _rejectBinding(address(0), address(99), address(12), address(clock), REP);
    }

    function testBindingRejectsWrongPlatform() public {
        _rejectBinding(address(0), address(11), address(99), address(clock), REP);
    }

    function testBindingRejectsWrongClock() public {
        _rejectBinding(address(0), address(11), address(12), address(99), REP);
    }

    function testBindingRejectsWrongRepresentative() public {
        _rejectBinding(address(0), address(11), address(12), address(clock), address(99));
    }

    function _rejectBinding(
        address governance_,
        address bank_,
        address platform_,
        address clock_,
        address rep
    ) internal {
        BuildingGovernance fresh = _unbound(REP, address(100));
        if (governance_ == address(0)) governance_ = address(fresh);
        GovernanceWalletMock wallet = new GovernanceWalletMock(governance_, bank_, platform_, clock_, rep);
        vm.expectRevert(InvalidConfiguration.selector);
        fresh.bindVault(address(wallet), address(11), address(12));
        assertEq(fresh.vault(), address(0));
    }
}
