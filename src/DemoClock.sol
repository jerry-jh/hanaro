// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "./Errors.sol";

/// @notice Mock for demonstration: an operator-controlled, forward-only UTC+9 calendar clock.
contract DemoClock {
    address public immutable operator;
    uint256 public timestamp;
    uint256 private constant MAX_TIME = 253_402_268_399;

    event ClockConfigured(address indexed operator, uint256 timestamp);
    event ClockAdvanced(uint256 previousTimestamp, uint256 timestamp);

    constructor(address operator_, uint256 start) {
        if (operator_ == address(0)) revert InvalidConfiguration();
        if (start > MAX_TIME) revert InvalidTime();
        operator = operator_;
        timestamp = start;
        emit ClockConfigured(operator_, start);
    }

    function advance(uint256 next) external {
        if (msg.sender != operator) revert ForbiddenRole();
        if (next <= timestamp || next > MAX_TIME) revert InvalidTime();
        uint256 previous = timestamp;
        timestamp = next;
        emit ClockAdvanced(previous, next);
    }

    /// @notice Returns YYYYMM for the clock's Gregorian calendar month in UTC+9.
    function period() external view returns (uint32) {
        // Civil-from-days arithmetic, shifted from the Unix epoch to a March-based year.
        uint256 daysSinceMarch = (timestamp + 9 hours) / 1 days + 719_468;
        uint256 era = daysSinceMarch / 146_097;
        uint256 dayOfEra = daysSinceMarch - era * 146_097;
        uint256 yearOfEra = (dayOfEra - dayOfEra / 1460 + dayOfEra / 36_524 - dayOfEra / 146_096) / 365;
        uint256 year = yearOfEra + era * 400;
        uint256 dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100);
        uint256 monthFromMarch = (5 * dayOfYear + 2) / 153;
        uint256 month = monthFromMarch < 10 ? monthFromMarch + 3 : monthFromMarch - 9;
        if (month <= 2) ++year;
        // The constructor and advance cap the year at 9999, so YYYYMM fits uint32.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(year * 100 + month);
    }
}
