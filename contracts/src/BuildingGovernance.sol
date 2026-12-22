// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {DemoClock} from "./DemoClock.sol";
import "./Errors.sol";

interface IVaultBinding {
    function governance() external view returns (address);
    function bank() external view returns (address);
    function platform() external view returns (address);
    function clock() external view returns (address);
    function representative() external view returns (address);
}

/// @notice Mock for demonstration: policies use weighted votes or a recorded owner agreement.
contract BuildingGovernance {
    enum SupportMode {
        None,
        OperatingSubsidy,
        FacilityImprovement
    }

    struct RuleInput {
        bytes32 purpose;
        bytes32 scope;
        address[] recipients;
        uint256 limit;
        uint256 approvalsRequired;
    }

    struct Rule {
        uint256 limit;
        uint256 approvalsRequired;
        bytes32 scope;
    }

    struct Proposal {
        uint256 deadline;
        uint256 votes;
        uint256 yesCount;
        uint256 yesWeight;
        SupportMode supportMode;
        bytes32 openingTerms;
        bool closed;
        bool passed;
    }

    address public immutable representative;
    address private immutable deployer;
    DemoClock public immutable clock;
    uint256 public immutable ownerCount;
    uint256 public immutable totalWeight;
    address public vault;
    address public bank;
    address public platform;
    uint256 public activePolicy;
    uint256 public nextProposalId = 1;
    mapping(address => bool) public owners;
    mapping(address => uint256) public weightOf;
    address[] private ownerList;
    mapping(uint256 => Proposal) public proposals;
    mapping(uint256 => mapping(address => bool)) public voted;
    mapping(uint256 => mapping(bytes32 => Rule)) private policyRules;
    mapping(uint256 => mapping(bytes32 => mapping(address => bool))) private policyRecipients;

    event GovernanceConfigured(address indexed representative, address indexed clock);
    event OwnerRegistered(address indexed owner, uint256 weight);
    event VaultBound(address indexed vault, address indexed bank, address indexed platform);
    event ProposalRegistered(
        uint256 indexed proposalId, uint256 deadline, SupportMode supportMode, bytes32 openingTerms
    );
    event RuleRegistered(
        uint256 indexed proposalId,
        bytes32 indexed purpose,
        bytes32 scope,
        uint256 limit,
        uint256 approvalsRequired
    );
    event RecipientRegistered(uint256 indexed proposalId, bytes32 indexed purpose, address indexed recipient);
    event VoteCast(uint256 indexed proposalId, address indexed owner, bool support, uint256 weight);
    event ProposalClosedEvent(uint256 indexed proposalId, bool passed, uint256 yesCount, uint256 yesWeight);
    event PolicyActivated(uint256 indexed proposalId, uint256 indexed previousPolicy);
    event AgreementRecorded(uint256 indexed id, uint256 yesCount, uint256 yesWeight, bytes32 evidence);

    constructor(
        address representative_,
        address[] memory owners_,
        uint256[] memory weights,
        DemoClock clock_
    ) {
        if (
            representative_ == address(0) || address(clock_) == address(0) || owners_.length == 0
                || owners_.length != weights.length || representative_ == clock_.operator()
        ) revert InvalidConfiguration();
        representative = representative_;
        deployer = msg.sender;
        clock = clock_;
        ownerCount = owners_.length;
        uint256 total;
        emit GovernanceConfigured(representative_, address(clock_));
        for (uint256 i; i < owners_.length; ++i) {
            address owner = owners_[i];
            if (
                owner == address(0) || owner == representative_ || owner == clock_.operator() || owners[owner]
                    || weights[i] == 0
            ) revert InvalidConfiguration();
            owners[owner] = true;
            weightOf[owner] = weights[i];
            ownerList.push(owner);
            total += weights[i];
            emit OwnerRegistered(owner, weights[i]);
        }
        totalWeight = total;
    }

    /// @notice The deployment signer binds the wallet and its roles once, before proposals exist.
    function bindVault(address vault_, address bank_, address platform_) external {
        if (msg.sender != deployer) revert ForbiddenRole();
        if (vault != address(0)) revert AlreadyWired();
        if (
            vault_ == address(0) || bank_ == address(0) || platform_ == address(0) || bank_ == platform_
                || representative == bank_ || representative == platform_ || representative == vault_
                || vault_ == bank_ || vault_ == platform_ || clock.operator() == bank_
                || clock.operator() == platform_ || clock.operator() == vault_
        ) revert InvalidConfiguration();
        for (uint256 i; i < ownerList.length; ++i) {
            if (ownerList[i] == bank_ || ownerList[i] == platform_ || ownerList[i] == vault_) {
                revert InvalidConfiguration();
            }
        }
        if (vault_.code.length == 0) revert InvalidConfiguration();
        IVaultBinding wallet = IVaultBinding(vault_);
        if (
            wallet.governance() != address(this) || wallet.bank() != bank_ || wallet.platform() != platform_
                || wallet.clock() != address(clock) || wallet.representative() != representative
        ) revert InvalidConfiguration();
        vault = vault_;
        bank = bank_;
        platform = platform_;
        emit VaultBound(vault_, bank_, platform_);
    }

    function propose(RuleInput[] calldata rules, SupportMode mode, bytes32 openingTerms)
        external
        returns (uint256 id)
    {
        if (msg.sender != representative) revert ForbiddenRole();
        if (vault == address(0)) revert NotWired();
        if (rules.length == 0) revert InvalidConfiguration();
        id = nextProposalId++;
        uint256 deadline = clock.timestamp() + 7 days;
        proposals[id] = Proposal(deadline, 0, 0, 0, mode, openingTerms, false, false);
        emit ProposalRegistered(id, deadline, mode, openingTerms);
        for (uint256 i; i < rules.length; ++i) {
            RuleInput calldata input = rules[i];
            if (
                input.purpose == bytes32(0) || input.limit == 0 || input.approvalsRequired == 0
                    || input.approvalsRequired > ownerCount || input.recipients.length == 0
                    || policyRules[id][input.purpose].limit != 0
            ) revert InvalidConfiguration();
            policyRules[id][input.purpose] = Rule(input.limit, input.approvalsRequired, input.scope);
            emit RuleRegistered(id, input.purpose, input.scope, input.limit, input.approvalsRequired);
            for (uint256 j; j < input.recipients.length; ++j) {
                address recipient = input.recipients[j];
                if (
                    recipient == address(0) || recipient == vault || recipient == bank
                        || recipient == platform || recipient == representative || owners[recipient]
                        || recipient == clock.operator() || recipient == address(this)
                        || policyRecipients[id][input.purpose][recipient]
                ) revert InvalidConfiguration();
                policyRecipients[id][input.purpose][recipient] = true;
                emit RecipientRegistered(id, input.purpose, recipient);
            }
        }
    }

    function vote(uint256 id, bool support) external {
        if (!owners[msg.sender]) revert ForbiddenRole();
        Proposal storage proposal = _proposal(id);
        if (proposal.closed) revert ProposalClosed();
        if (clock.timestamp() >= proposal.deadline) revert VotingClosed();
        if (voted[id][msg.sender]) revert DuplicateVote();
        voted[id][msg.sender] = true;
        ++proposal.votes;
        if (support) {
            ++proposal.yesCount;
            proposal.yesWeight += weightOf[msg.sender];
        }
        emit VoteCast(id, msg.sender, support, weightOf[msg.sender]);
    }

    function close(uint256 id) external {
        Proposal storage proposal = _proposal(id);
        if (proposal.closed) revert ProposalClosed();
        if (clock.timestamp() < proposal.deadline && proposal.votes != ownerCount) revert VotingOpen();
        _finalize(id, proposal);
    }

    /// @notice Record the off-chain tally and evidence for a proposal with no on-chain votes.
    function recordAgreement(uint256 id, uint256 yesCount, uint256 yesWeight, bytes32 evidence) external {
        if (msg.sender != representative) revert ForbiddenRole();
        Proposal storage proposal = _proposal(id);
        if (proposal.closed) revert ProposalClosed();
        if (proposal.votes != 0) revert VotesAlreadyCast();
        if (yesCount > ownerCount || yesWeight > totalWeight || evidence == bytes32(0)) {
            revert InvalidConfiguration();
        }
        proposal.yesCount = yesCount;
        proposal.yesWeight = yesWeight;
        _finalize(id, proposal);
        emit AgreementRecorded(id, yesCount, yesWeight, evidence);
    }

    function _finalize(uint256 id, Proposal storage proposal) private {
        proposal.closed = true;
        proposal.passed = proposal.yesCount > ownerCount / 2 && proposal.yesWeight > totalWeight / 2;
        emit ProposalClosedEvent(id, proposal.passed, proposal.yesCount, proposal.yesWeight);
        if (proposal.passed && id > activePolicy) {
            uint256 previous = activePolicy;
            activePolicy = id;
            emit PolicyActivated(id, previous);
        }
    }

    function rule(bytes32 purpose)
        external
        view
        returns (uint256 limit, uint256 approvalsRequired, bytes32 scope)
    {
        Rule storage current = policyRules[activePolicy][purpose];
        return (current.limit, current.approvalsRequired, current.scope);
    }

    function isRecipient(bytes32 purpose, address recipient) external view returns (bool) {
        return policyRecipients[activePolicy][purpose][recipient];
    }

    function _proposal(uint256 id) private view returns (Proposal storage proposal) {
        proposal = proposals[id];
        if (proposal.deadline == 0) revert ProposalMissing();
    }
}
