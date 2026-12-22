// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {BuildingGovernance} from "./BuildingGovernance.sol";
import {MockDepositToken} from "./MockDepositToken.sol";
import {InterbankSettlement} from "./InterbankSettlement.sol";
import {DemoClock} from "./DemoClock.sol";

/// @notice Mock demonstration interface for voted support applications and restricted voucher payments.
interface IVoucherIssuer {
    function token() external view returns (MockDepositToken);
    function settlement() external view returns (InterbankSettlement);
    function clock() external view returns (DemoClock);
    function platform() external view returns (address);
    function bank() external view returns (address);
    function district() external view returns (address);
    function registeredVault(address vault) external view returns (bool);
    function voucherBalance(address building, uint8 program) external view returns (uint256);
    function expiry(uint8 program) external view returns (uint256);
    function applySupport(BuildingGovernance.SupportMode mode) external;
    function precheckSpend(address building, bytes32 scope, uint256 amount, address recipient)
        external
        view
        returns (bytes4);
    function spend(address recipient, bytes32 purpose, uint256 amount) external;
}
