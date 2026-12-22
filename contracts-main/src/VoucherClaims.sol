// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {VoucherPrograms, IVoucherBuilding} from "./VoucherPrograms.sol";
import {BuildingGovernance} from "./BuildingGovernance.sol";
import "./Errors.sol";

/// @notice Mock for demonstration: immutable monthly records require district approval before bank issuance.
abstract contract VoucherClaims is VoucherPrograms {
    enum ClaimStatus {
        Missing,
        Recorded,
        Held,
        Rejected,
        Approved,
        Issued
    }

    struct Claim {
        uint256 first;
        uint256 second;
        uint256 amount;
        ClaimStatus status;
        bytes32 reason;
    }
    mapping(address => mapping(uint8 => mapping(uint32 => Claim))) private claims;
    event MonthRecorded(
        address indexed building, uint8 indexed program, uint32 indexed period, uint256 first, uint256 second
    );
    event ClaimApproved(
        address indexed building, uint8 indexed program, uint32 indexed period, uint256 amount
    );
    event ClaimHeld(address indexed building, uint8 indexed program, uint32 indexed period, bytes32 reason);
    event ClaimRejected(
        address indexed building, uint8 indexed program, uint32 indexed period, bytes32 reason
    );
    event VoucherIssued(
        address indexed building, uint8 indexed program, uint32 indexed period, uint256 amount
    );

    constructor(Config memory config, ProgramInput memory operating, ProgramInput memory incentive)
        VoucherPrograms(config, operating, incentive)
    {}

    function getClaim(address building, uint8 program, uint32 period) external view returns (Claim memory) {
        return claims[building][program][period];
    }

    function submitRecord(address building, uint8 program, uint32 period, uint256 first, uint256 second)
        external
    {
        if (msg.sender != platform) revert ForbiddenRole();
        _program(program);
        if (!enrollment[building].enrolled) revert EnrollmentMissing();
        if (claims[building][program][period].status != ClaimStatus.Missing) revert DuplicateRecord();
        _monthBounds(period);
        if (period > clock.period()) revert FuturePeriod();
        if (program == 0 && second > first) revert InvalidAmount();
        claims[building][program][period] = Claim(first, second, 0, ClaimStatus.Recorded, bytes32(0));
        emit MonthRecorded(building, program, period, first, second);
    }

    function precheckApproval(address caller, address building, uint8 program, uint32 period)
        public
        view
        returns (bytes4)
    {
        if (caller != district) return ForbiddenRole.selector;
        if (program > 1) return InvalidProgram.selector;
        Claim storage claim = claims[building][program][period];
        if (claim.status == ClaimStatus.Missing) return ClaimMissing.selector;
        if (claim.status != ClaimStatus.Recorded && claim.status != ClaimStatus.Held) {
            return ClaimFinalized.selector;
        }
        Enrollment storage entry = enrollment[building];
        if (!entry.enrolled) return EnrollmentMissing.selector;
        if (registeredVault[building] && IVoucherBuilding(building).activeSupportMode() != entry.mode) {
            return SupportModeMismatch.selector;
        }
        if (program == 0 && entry.mode != BuildingGovernance.SupportMode.OperatingSubsidy) {
            return SupportModeMismatch.selector;
        }
        (uint256 start, uint256 end) = _monthBounds(period);
        if (entry.start > start || entry.end < end) return CommitmentMissing.selector;
        Program storage settings = programs[program];
        if (program == 0) {
            if (claim.first != entry.spaces || claim.first < settings.minSpaces || claim.second < claim.first)
            {
                return MinimumOpenSpacesNotMet.selector;
            }
        } else if (
            claim.second == 0 || claim.second != entry.spaces || claim.first > claim.second
                || Math.mulDiv(claim.first, 10_000, claim.second) < settings.thresholdBps
        ) {
            return UsageBelowThreshold.selector;
        }
        if (program == 0 && claim.first > type(uint256).max / settings.rate) return InvalidAmount.selector;
        if (clock.timestamp() > settings.expiry) return VoucherExpired.selector;
        return bytes4(0);
    }

    function approveClaim(address building, uint8 program, uint32 period) external {
        _refuse(precheckApproval(msg.sender, building, program, period));
        Claim storage claim = claims[building][program][period];
        Program storage settings = programs[program];
        uint256 amount = program == 1 && claim.first > settings.cap / settings.rate
            ? settings.cap
            : claim.first * settings.rate;
        claim.amount = amount;
        claim.status = ClaimStatus.Approved;
        emit ClaimApproved(building, program, period, amount);
    }

    function holdClaim(address building, uint8 program, uint32 period, bytes32 reason) external {
        Claim storage claim = _reviewable(building, program, period);
        claim.status = ClaimStatus.Held;
        claim.reason = reason;
        emit ClaimHeld(building, program, period, reason);
    }

    function rejectClaim(address building, uint8 program, uint32 period, bytes32 reason) external {
        Claim storage claim = _reviewable(building, program, period);
        claim.status = ClaimStatus.Rejected;
        claim.reason = reason;
        emit ClaimRejected(building, program, period, reason);
    }

    function issueClaim(address building, uint8 program, uint32 period) external {
        if (msg.sender != bank) revert ForbiddenRole();
        _program(program);
        Claim storage claim = claims[building][program][period];
        if (claim.status == ClaimStatus.Issued) revert AlreadyIssued();
        if (claim.status != ClaimStatus.Approved) revert ClaimNotApproved();
        if (
            program == 0
                && (enrollment[building].mode != BuildingGovernance.SupportMode.OperatingSubsidy
                    || (registeredVault[building]
                        && IVoucherBuilding(building).activeSupportMode()
                            != BuildingGovernance.SupportMode.OperatingSubsidy))
        ) revert SupportModeMismatch();
        if (clock.timestamp() > programs[program].expiry) revert VoucherExpired();
        if (claim.amount > budget[program]) revert BudgetExceeded();
        budget[program] -= claim.amount;
        voucherBalance[building][program] += claim.amount;
        outstanding[program] += claim.amount;
        cumulativeIssued[program] += claim.amount;
        claim.status = ClaimStatus.Issued;
        emit VoucherIssued(building, program, period, claim.amount);
    }

    function _reviewable(address building, uint8 program, uint32 period)
        private
        view
        returns (Claim storage claim)
    {
        if (msg.sender != district) revert ForbiddenRole();
        _program(program);
        claim = claims[building][program][period];
        if (claim.status == ClaimStatus.Missing) revert ClaimMissing();
        if (claim.status != ClaimStatus.Recorded && claim.status != ClaimStatus.Held) {
            revert ClaimFinalized();
        }
    }
}
