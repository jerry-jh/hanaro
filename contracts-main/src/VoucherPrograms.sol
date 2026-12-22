// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {MockDepositToken} from "./MockDepositToken.sol";
import {InterbankSettlement} from "./InterbankSettlement.sol";
import {DemoClock} from "./DemoClock.sol";
import {BuildingGovernance} from "./BuildingGovernance.sol";
import "./Errors.sol";

interface IVoucherBuilding {
    function activeSupportMode() external view returns (BuildingGovernance.SupportMode);
    function voucherIssuer() external view returns (address);
    function token() external view returns (MockDepositToken);
    function settlement() external view returns (InterbankSettlement);
    function clock() external view returns (DemoClock);
    function platform() external view returns (address);
    function bank() external view returns (address);
    function governance() external view returns (BuildingGovernance);
}

/// @notice Mock for demonstration: immutable public programs and consent-based building enrollment.
abstract contract VoucherPrograms {
    struct Config {
        address district;
        address platform;
        MockDepositToken token;
        InterbankSettlement settlement;
        DemoClock clock;
        address returnWallet;
    }

    struct ProgramInput {
        uint256 minSpaces;
        uint256 rate;
        uint256 thresholdBps;
        uint256 cap;
        bytes32[] scopes;
        uint256 expiry;
    }

    struct Program {
        uint256 minSpaces;
        uint256 rate;
        uint256 thresholdBps;
        uint256 cap;
        uint256 expiry;
    }

    struct Enrollment {
        BuildingGovernance.SupportMode mode;
        uint256 spaces;
        uint256 start;
        uint256 end;
        bool enrolled;
    }
    address public immutable district;
    address public immutable platform;
    address public immutable bank;
    address public immutable returnWallet;
    address internal immutable deployer;
    MockDepositToken public immutable token;
    InterbankSettlement public immutable settlement;
    DemoClock public immutable clock;
    mapping(uint8 => Program) public programs;
    mapping(uint8 => mapping(bytes32 => bool)) public allowedScope;
    mapping(uint8 => uint256) public budget;
    mapping(address => mapping(uint8 => uint256)) public voucherBalance;
    mapping(uint8 => uint256) public outstanding;
    mapping(uint8 => uint256) public cumulativeIssued;
    mapping(uint8 => uint256) public cumulativeSpent;
    mapping(uint8 => uint256) public cumulativeReturned;
    mapping(address => BuildingGovernance.SupportMode) public application;
    mapping(address => Enrollment) public enrollment;
    mapping(address => bool) public registeredVault;
    event IssuerConfigured(
        address indexed district,
        address indexed platform,
        address token,
        address settlement,
        address clock,
        address returnWallet
    );
    event ProgramConfigured(
        uint8 indexed program,
        uint256 minSpaces,
        uint256 rate,
        uint256 thresholdBps,
        uint256 cap,
        uint256 expiry
    );
    event ProgramScopeRegistered(uint8 indexed program, bytes32 indexed scope);
    event SupportApplied(address indexed building, BuildingGovernance.SupportMode mode);
    event BuildingEnrolled(
        address indexed building,
        BuildingGovernance.SupportMode mode,
        uint256 spaces,
        uint256 start,
        uint256 end
    );

    constructor(Config memory config, ProgramInput memory operating, ProgramInput memory incentive) {
        if (
            config.district == address(0) || config.platform == address(0)
                || config.returnWallet == address(0) || address(config.token) == address(0)
                || address(config.settlement) == address(0) || address(config.clock) == address(0)
        ) revert InvalidConfiguration();
        if (
            config.returnWallet == address(this)
                || config.token.voucherFunder(config.returnWallet) != address(0)
        ) {
            revert InvalidConfiguration();
        }
        address issuingBank = config.token.bank();
        if (
            config.district == config.platform || config.district == issuingBank
                || config.district == config.clock.operator() || config.platform == issuingBank
                || config.platform == config.clock.operator() || issuingBank == config.clock.operator()
                || address(config.token.wholesale()) != address(config.settlement.wholesale())
                || config.token.settlement() != address(config.settlement)
                || config.token.wholesale().settlement() != address(config.settlement)
                || config.settlement.tokenOf(issuingBank) != address(config.token)
        ) revert InvalidConfiguration();
        district = config.district;
        platform = config.platform;
        bank = issuingBank;
        returnWallet = config.returnWallet;
        token = config.token;
        settlement = config.settlement;
        clock = config.clock;
        deployer = msg.sender;
        _configure(0, operating);
        _configure(1, incentive);
        if (operating.minSpaces == 0 || incentive.thresholdBps == 0 || incentive.cap == 0) {
            revert InvalidConfiguration();
        }
        config.token.applyAsVoucherIssuer(config.district);
        emit IssuerConfigured(
            config.district,
            config.platform,
            address(config.token),
            address(config.settlement),
            address(config.clock),
            config.returnWallet
        );
    }

    function expiry(uint8 program) external view returns (uint256) {
        return programs[program].expiry;
    }

    function applySupport(BuildingGovernance.SupportMode mode) external {
        if (enrollment[msg.sender].enrolled) revert AlreadyEnrolled();
        if (mode == BuildingGovernance.SupportMode.None) revert SupportModeMismatch();
        if (
            registeredVault[msg.sender]
                && (IVoucherBuilding(msg.sender).voucherIssuer() != address(this)
                    || IVoucherBuilding(msg.sender).activeSupportMode() != mode)
        ) revert SupportModeMismatch();
        application[msg.sender] = mode;
        emit SupportApplied(msg.sender, mode);
    }

    function enroll(address building, uint256 spaces, uint256 start, uint256 end) external {
        if (msg.sender != district) revert ForbiddenRole();
        if (enrollment[building].enrolled) revert AlreadyEnrolled();
        BuildingGovernance.SupportMode mode = application[building];
        if (mode == BuildingGovernance.SupportMode.None) revert ApplicationMissing();
        if (token.wholesale().customerBank(building) == address(0)) revert NotRegisteredCustomer();
        if (registeredVault[building] && IVoucherBuilding(building).activeSupportMode() != mode) {
            revert SupportModeMismatch();
        }
        if (spaces == 0 || start > end) revert InvalidConfiguration();
        enrollment[building] = Enrollment(mode, spaces, start, end, true);
        emit BuildingEnrolled(building, mode, spaces, start, end);
    }

    function _configure(uint8 id, ProgramInput memory input) private {
        if (
            input.rate == 0 || input.thresholdBps > 10_000 || input.scopes.length == 0
                || input.expiry <= clock.timestamp()
        ) revert InvalidConfiguration();
        programs[id] = Program(input.minSpaces, input.rate, input.thresholdBps, input.cap, input.expiry);
        emit ProgramConfigured(id, input.minSpaces, input.rate, input.thresholdBps, input.cap, input.expiry);
        for (uint256 i; i < input.scopes.length; ++i) {
            bytes32 scope = input.scopes[i];
            if (scope == bytes32(0) || allowedScope[id][scope]) revert InvalidConfiguration();
            allowedScope[id][scope] = true;
            emit ProgramScopeRegistered(id, scope);
        }
    }

    function _program(uint8 id) internal pure {
        if (id > 1) revert InvalidProgram();
    }

    function _refuse(bytes4 reason) internal pure {
        if (reason != bytes4(0)) {
            assembly ("memory-safe") {
                mstore(0, reason)
                revert(0, 4)
            }
        }
    }

    function _monthBounds(uint32 period) internal pure returns (uint256 start, uint256 end) {
        uint256 year = period / 100;
        uint256 month = period % 100;
        if (year < 1970 || year > 9999 || month == 0 || month > 12 || period == 197001) {
            revert InvalidPeriod();
        }
        start = _monthStart(year, month);
        end = _monthStart(month == 12 ? year + 1 : year, month == 12 ? 1 : month + 1) - 1;
    }

    function _monthStart(uint256 year, uint256 month) private pure returns (uint256) {
        uint256 adjustedYear = month <= 2 ? year - 1 : year;
        uint256 era = adjustedYear / 400;
        uint256 yearOfEra = adjustedYear - era * 400;
        uint256 adjustedMonth = month > 2 ? month - 3 : month + 9;
        uint256 daysSinceEpoch = era * 146_097 + yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100
            + (153 * adjustedMonth + 2) / 5 - 719_468;
        return daysSinceEpoch * 1 days - 9 hours;
    }
}
