// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Vm} from "forge-std/Vm.sol";
import {VaultFixture} from "./VaultFixture.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: proposal recency, failed votes and raised payment limits.
contract V2FixGovernanceTest is VaultFixture {
    function _votes(uint256 id, uint256 yes) internal {
        for (uint256 i; i < 8; ++i) {
            // The eight fixture residents fit in uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(id, i < yes);
        }
    }

    function _twoPassedProposals() internal returns (uint256 older, uint256 newer) {
        older = _proposal(80_000, 2, VENDOR);
        newer = _proposal(120_000, 2, VENDOR);
        _votes(older, 8);
        _votes(newer, 8);
    }

    function testClosingOlderThenNewerActivatesNewerPolicy() public {
        (uint256 older, uint256 newer) = _twoPassedProposals();
        governance.close(older);
        assertEq(governance.activePolicy(), older);
        governance.close(newer);
        assertEq(governance.activePolicy(), newer);
        (uint256 limit,,) = governance.rule(CLEANING);
        assertEq(limit, 120_000);
    }

    function testClosingNewerThenOlderCannotRollBackActivePolicy() public {
        (uint256 older, uint256 newer) = _twoPassedProposals();
        governance.close(newer);
        bytes32 beforeState = _snapshot();
        vm.recordLogs();
        governance.close(older);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            assertNotEq(logs[i].topics[0], keccak256("PolicyActivated(uint256,uint256)"));
        }
        assertEq(governance.activePolicy(), newer);
        (,,,,,, bool closed, bool passed) = governance.proposals(older);
        assertTrue(closed);
        assertTrue(passed);
        (uint256 limit,,) = governance.rule(CLEANING);
        assertEq(limit, 120_000);
        assertEq(_snapshot(), beforeState);
    }

    function testRejectedProposalLeavesExistingPolicyActive() public {
        _policy(80_000, 2, VENDOR);
        uint256 failed = _proposal(120_000, 2, VENDOR);
        _votes(failed, 4);
        bytes32 beforeState = _snapshot();
        governance.close(failed);
        assertEq(governance.activePolicy(), 1);
        (,,,,,, bool closed, bool passed) = governance.proposals(failed);
        assertTrue(closed);
        assertFalse(passed);
        assertEq(_snapshot(), beforeState);
    }

    function testRaisedPolicyLimitAllowsNextExecutionAboveOldLimit() public {
        _policy(50_000, 2, VENDOR);
        _fund();
        _policy(80_000, 2, VENDOR);
        uint256 id = _request(60_000);
        _ready(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        assertEq(vault.paidByPeriod(CLEANING, PERIOD), 60_000);
        assertEq(tokenA.balanceOf(address(vault)), 33_120);
        assertEq(tokenB.balanceOf(VENDOR), 60_000);
    }

    function testVoteOneSecondAfterDeadlineIsRefusedWithoutStateChange() public {
        uint256 id = _proposal(80_000, 2, VENDOR);
        vm.prank(OPERATOR);
        clock.advance(START + 7 days + 1);
        (uint256 deadline, uint256 votes, uint256 yesCount, uint256 yesWeight,,,,) = governance.proposals(id);
        bytes32 beforeState = _snapshot();
        vm.prank(R1);
        vm.expectRevert(VotingClosed.selector);
        governance.vote(id, true);
        (uint256 afterDeadline, uint256 afterVotes, uint256 afterCount, uint256 afterWeight,,,,) =
            governance.proposals(id);
        assertEq(
            abi.encode(afterDeadline, afterVotes, afterCount, afterWeight),
            abi.encode(deadline, votes, yesCount, yesWeight)
        );
        assertFalse(governance.voted(id, R1));
        assertEq(governance.activePolicy(), 0);
        assertEq(_snapshot(), beforeState);
    }
}
