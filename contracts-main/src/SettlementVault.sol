// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {MockDepositToken} from "./MockDepositToken.sol";
import {InterbankSettlement} from "./InterbankSettlement.sol";
import {BuildingGovernance} from "./BuildingGovernance.sol";
import {DemoClock} from "./DemoClock.sol";
import {VoucherWallet} from "./VoucherWallet.sol";
import "./Errors.sol";

/// @notice Mock for demonstration: parking revenue and vouchers pay only under the active residents' policy.
contract SettlementVault is VoucherWallet {
    enum PaymentSource {
        ParkingRevenue,
        Voucher
    }
    enum Status {
        AwaitingApproval,
        Ready,
        Paid
    }

    struct Settlement {
        uint256 buildingShare;
        bool converted;
        bool exists;
    }

    struct Request {
        uint256 amount;
        address recipient;
        bytes32 purpose;
        PaymentSource source;
        uint32 createdPeriod;
        uint256 approvalCount;
        bool serviceConfirmed;
        bool paid;
    }

    MockDepositToken public immutable token;
    InterbankSettlement public immutable settlement;
    BuildingGovernance public immutable governance;
    DemoClock public immutable clock;
    address public immutable bank;
    address public immutable platform;
    address public immutable representative;
    uint256 public nextRequestId = 1;
    mapping(bytes32 => Settlement) private settlements;
    mapping(uint256 => Request) private requests;
    mapping(uint256 => mapping(address => bool)) public approved;
    mapping(bytes32 => mapping(uint32 => uint256)) public paidByPeriod;

    event VaultConfigured(
        address indexed token, address indexed governance, address settlement, address platform
    );
    event SettlementSubmitted(bytes32 indexed settlementId, uint256 buildingShare);
    event SettlementConverted(
        bytes32 indexed settlementId, address indexed bank, address indexed vault, uint256 amount
    );
    event PaymentRequested(
        uint256 indexed requestId,
        address indexed representative,
        address indexed recipient,
        uint256 amount,
        bytes32 purpose,
        PaymentSource source,
        uint32 period
    );
    event ServiceConfirmed(uint256 indexed requestId, address indexed resident);
    event PaymentApproved(uint256 indexed requestId, address indexed resident, uint256 approvalCount);
    event PaymentExecuted(
        uint256 indexed requestId,
        address indexed recipient,
        uint256 amount,
        address payerBank,
        address payeeBank,
        bytes32 purpose,
        uint32 period,
        uint256 policyId
    );

    constructor(
        MockDepositToken token_,
        InterbankSettlement settlement_,
        BuildingGovernance governance_,
        address platform_
    ) {
        if (
            address(token_) == address(0) || address(settlement_) == address(0)
                || address(governance_) == address(0) || platform_ == address(0)
        ) revert InvalidConfiguration();
        address bank_ = token_.bank();
        address rep = governance_.representative();
        DemoClock clock_ = governance_.clock();
        if (
            platform_ == bank_ || rep == bank_ || rep == platform_ || clock_.operator() == bank_
                || clock_.operator() == platform_ || governance_.owners(bank_)
                || governance_.owners(platform_)
                || address(token_.wholesale()) != address(settlement_.wholesale())
                || token_.settlement() != address(settlement_)
                || token_.wholesale().settlement() != address(settlement_)
                || address(settlement_.tokenOf(bank_)) != address(token_)
        ) revert InvalidConfiguration();
        token = token_;
        settlement = settlement_;
        governance = governance_;
        clock = clock_;
        bank = bank_;
        platform = platform_;
        representative = rep;
        token_.applyAsVault();
        emit VaultConfigured(address(token_), address(governance_), address(settlement_), platform_);
    }

    /// @notice The platform submits only the off-chain computed building share.
    function submitSettlement(bytes32 id, uint256 buildingShare) external {
        if (msg.sender != platform) revert ForbiddenRole();
        if (settlements[id].exists) revert DuplicateSettlement();
        if (buildingShare == 0) revert InvalidAmount();
        settlements[id] = Settlement(buildingShare, false, true);
        emit SettlementSubmitted(id, buildingShare);
    }

    /// @notice The bank's token consumes the submission in the atomic deposit conversion.
    function consumeSettlement(bytes32 id, uint256 amount) external returns (uint256) {
        if (msg.sender != address(token)) revert ForbiddenRole();
        Settlement storage entry = settlements[id];
        if (!entry.exists) revert SettlementMissing();
        if (entry.converted) revert AlreadyConverted();
        if (entry.buildingShare != amount) revert SettlementAmountMismatch();
        entry.converted = true;
        emit SettlementConverted(id, bank, address(this), amount);
        return amount;
    }

    /// @notice Creates immutable payment terms without reserving balance or a monthly allowance.
    function requestPayment(uint256 amount, address recipient, bytes32 purpose, PaymentSource source)
        external
        returns (uint256 id)
    {
        _refuse(precheckRequest(msg.sender, amount, recipient, purpose, source));
        id = nextRequestId++;
        requests[id] = Request(amount, recipient, purpose, source, clock.period(), 0, false, false);
        emit PaymentRequested(id, msg.sender, recipient, amount, purpose, source, clock.period());
    }

    function confirmService(uint256 id) external {
        if (!governance.owners(msg.sender)) revert ForbiddenRole();
        Request storage entry = _request(id);
        if (entry.paid) revert AlreadyPaid();
        if (entry.serviceConfirmed) revert DuplicateServiceConfirmation();
        entry.serviceConfirmed = true;
        emit ServiceConfirmed(id, msg.sender);
    }

    function approvePayment(uint256 id) external {
        if (!governance.owners(msg.sender)) revert ForbiddenRole();
        Request storage entry = _request(id);
        if (entry.paid) revert AlreadyPaid();
        if (!entry.serviceConfirmed) revert ServiceIncomplete();
        if (approved[id][msg.sender]) revert DuplicateApproval();
        approved[id][msg.sender] = true;
        ++entry.approvalCount;
        emit PaymentApproved(id, msg.sender, entry.approvalCount);
    }

    /// @notice Only the bank for the payment source executes; all checks and settlement legs are atomic.
    function executePayment(uint256 id) external {
        _refuse(precheckExecution(msg.sender, id));
        Request storage entry = requests[id];
        uint32 period = clock.period();
        entry.paid = true;
        paidByPeriod[entry.purpose][period] += entry.amount;
        address payeeBank = token.wholesale().customerBank(entry.recipient);
        if (entry.source == PaymentSource.Voucher) {
            voucherIssuer.spend(entry.recipient, entry.purpose, entry.amount);
        } else {
            settlement.pay(
                token, MockDepositToken(settlement.tokenOf(payeeBank)), entry.recipient, entry.amount
            );
        }
        emit PaymentExecuted(
            id,
            entry.recipient,
            entry.amount,
            msg.sender,
            payeeBank,
            entry.purpose,
            period,
            governance.activePolicy()
        );
    }

    /// @notice Returns the exact custom-error selector, or zero. It never sends a transaction.
    function precheckRequest(
        address caller,
        uint256 amount,
        address recipient,
        bytes32 purpose,
        PaymentSource source
    ) public view returns (bytes4) {
        if (caller != representative) return ForbiddenRole.selector;
        if (governance.activePolicy() == 0) return PolicyMissing.selector;
        if (amount == 0) return InvalidAmount.selector;
        if (!_recipient(purpose, recipient)) return UnregisteredRecipient.selector;
        (uint256 limit,, bytes32 scope) = governance.rule(purpose);
        uint256 paid = paidByPeriod[purpose][clock.period()];
        if (paid > limit || amount > limit - paid) return MonthlyLimit.selector;
        if (source == PaymentSource.Voucher) return _voucherRequestReason(amount);
        if (parkingScope != bytes32(0) && scope != parkingScope) return ScopeNotAllowed.selector;
        if (amount > token.balanceOf(address(this))) return InsufficientBalance.selector;
        return bytes4(0);
    }

    /// @notice Rechecks in request, paid, service, approvals, recipient, month, balance order after caller.
    function precheckExecution(address caller, uint256 id) public view returns (bytes4) {
        Request storage entry = requests[id];
        address payerBank = entry.source == PaymentSource.Voucher ? voucherIssuer.bank() : bank;
        if (caller != payerBank) return ForbiddenRole.selector;
        if (entry.amount == 0) return RequestMissing.selector;
        if (entry.paid) return AlreadyPaid.selector;
        if (!entry.serviceConfirmed) return ServiceIncomplete.selector;
        (uint256 limit, uint256 required, bytes32 scope) = governance.rule(entry.purpose);
        if (entry.approvalCount < required) return ApprovalsMissing.selector;
        if (!_recipient(entry.purpose, entry.recipient)) return UnregisteredRecipient.selector;
        uint256 paid = paidByPeriod[entry.purpose][clock.period()];
        if (paid > limit || entry.amount > limit - paid) return MonthlyLimit.selector;
        if (entry.source == PaymentSource.Voucher) {
            return _voucherExecutionReason(scope, entry.amount, entry.recipient);
        }
        if (parkingScope != bytes32(0) && scope != parkingScope) return ScopeNotAllowed.selector;
        if (entry.amount > token.balanceOf(address(this))) return InsufficientBalance.selector;
        address payeeBank = token.wholesale().customerBank(entry.recipient);
        if (payeeBank != bank && entry.amount > token.wholesale().balanceOf(bank)) {
            return InsufficientWholesale.selector;
        }
        if (MockDepositToken(settlement.tokenOf(payeeBank)).settlement() != address(settlement)) {
            return ForbiddenRole.selector;
        }
        if (MockDepositToken(settlement.tokenOf(payeeBank)).voucherFunder(entry.recipient) != address(0)) {
            return ForbiddenRole.selector;
        }
        return bytes4(0);
    }

    function getSettlement(bytes32 id) external view returns (Settlement memory) {
        return settlements[id];
    }

    function getRequest(uint256 id) external view returns (Request memory) {
        return requests[id];
    }

    function requestStatus(uint256 id) external view returns (Status) {
        Request storage entry = _request(id);
        if (entry.paid) return Status.Paid;
        (, uint256 required,) = governance.rule(entry.purpose);
        if (
            entry.serviceConfirmed && entry.approvalCount >= required
                && governance.isRecipient(entry.purpose, entry.recipient)
        ) return Status.Ready;
        return Status.AwaitingApproval;
    }

    function _recipient(bytes32 purpose, address recipient) private view returns (bool) {
        return governance.isRecipient(purpose, recipient)
            && token.wholesale().customerBank(recipient) != address(0)
            && (address(voucherIssuer) == address(0) || recipient != voucherIssuer.bank());
    }

    function _request(uint256 id) private view returns (Request storage entry) {
        entry = requests[id];
        if (entry.amount == 0) revert RequestMissing();
    }

    function _refuse(bytes4 reason) private pure {
        if (reason != bytes4(0)) {
            assembly ("memory-safe") {
                mstore(0, reason)
                revert(0, 4)
            }
        }
    }
}
