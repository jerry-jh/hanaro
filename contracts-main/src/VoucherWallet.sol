// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {IVoucherIssuer} from "./IVoucherIssuer.sol";
import {BuildingGovernance} from "./BuildingGovernance.sol";
import {MockDepositToken} from "./MockDepositToken.sol";
import {InterbankSettlement} from "./InterbankSettlement.sol";
import {DemoClock} from "./DemoClock.sol";
import "./Errors.sol";

/// @notice Mock demonstration view of a building wallet's immutable dependencies.
interface IVoucherBuilding {
    function token() external view returns (MockDepositToken);
    function settlement() external view returns (InterbankSettlement);
    function governance() external view returns (BuildingGovernance);
    function clock() external view returns (DemoClock);
    function platform() external view returns (address);
    function bank() external view returns (address);
}

/// @notice Mock for demonstration: one-time voucher wiring and applications derived only from a vote.
abstract contract VoucherWallet {
    address private immutable voucherDeployer = msg.sender;
    IVoucherIssuer public voucherIssuer;
    bytes32 public parkingScope;
    event VoucherIssuerWired(address indexed issuer);
    event SupportApplicationSent(uint256 indexed policy, BuildingGovernance.SupportMode mode);

    function wireVoucherIssuer(IVoucherIssuer issuer) external {
        _wireVoucherIssuer(issuer);
    }

    /// @notice Wires the issuer and fixes the scope eligible for parking revenue.
    function wireVoucherIssuerWithParkingScope(IVoucherIssuer issuer, bytes32 scope) external {
        if (scope == bytes32(0)) revert InvalidConfiguration();
        _wireVoucherIssuer(issuer);
        parkingScope = scope;
    }

    function _wireVoucherIssuer(IVoucherIssuer issuer) private {
        if (msg.sender != voucherDeployer) revert ForbiddenRole();
        if (address(voucherIssuer) != address(0)) revert AlreadyWired();
        if (address(issuer).code.length == 0 || !issuer.registeredVault(address(this))) {
            revert InvalidConfiguration();
        }
        IVoucherBuilding wallet = IVoucherBuilding(address(this));
        MockDepositToken issuerToken = issuer.token();
        if (
            address(issuerToken).code.length == 0
                || address(issuerToken.wholesale()) != address(wallet.token().wholesale())
                || address(issuer.settlement()) != address(wallet.settlement())
                || address(issuer.clock()) != address(wallet.clock())
                || issuer.platform() != wallet.platform()
        ) revert InvalidConfiguration();
        BuildingGovernance governance = wallet.governance();
        address representative = governance.representative();
        address district = issuer.district();
        if (district == representative || governance.owners(district)) revert InvalidConfiguration();
        address issuingBank = issuer.bank();
        if (issuingBank == representative || governance.owners(issuingBank) || district == wallet.bank()) {
            revert InvalidConfiguration();
        }
        voucherIssuer = issuer;
        emit VoucherIssuerWired(address(issuer));
    }

    function activeSupportMode() public view returns (BuildingGovernance.SupportMode) {
        BuildingGovernance governance = IVoucherBuilding(address(this)).governance();
        uint256 policy = governance.activePolicy();
        if (policy == 0) return BuildingGovernance.SupportMode.None;
        (,,,, BuildingGovernance.SupportMode mode,,,) = governance.proposals(policy);
        return mode;
    }

    /// @notice Anyone may relay the active vote; no caller supplies a support mode.
    function applyForSupport() external {
        if (address(voucherIssuer) == address(0)) revert NotWired();
        BuildingGovernance governance = IVoucherBuilding(address(this)).governance();
        if (governance.activePolicy() == 0) revert PolicyMissing();
        BuildingGovernance.SupportMode mode = activeSupportMode();
        if (mode == BuildingGovernance.SupportMode.None) revert SupportModeMismatch();
        voucherIssuer.applySupport(mode);
        emit SupportApplicationSent(governance.activePolicy(), mode);
    }

    /// @dev Creation checks available unexpired balances; scope restrictions are checked at execution.
    function _voucherRequestReason(uint256 amount) internal view returns (bytes4) {
        if (address(voucherIssuer) == address(0)) return NotWired.selector;
        uint256 now_ = IVoucherBuilding(address(this)).clock().timestamp();
        uint256 available;
        bool live;
        for (uint8 program; program < 2; ++program) {
            if (now_ <= voucherIssuer.expiry(program)) {
                live = true;
                available += voucherIssuer.voucherBalance(address(this), program);
            }
        }
        if (!live) return VoucherExpired.selector;
        if (amount > available) return InsufficientVoucherBalance.selector;
        return bytes4(0);
    }

    function _voucherExecutionReason(bytes32 scope, uint256 amount, address recipient)
        internal
        view
        returns (bytes4)
    {
        if (address(voucherIssuer) == address(0)) return NotWired.selector;
        return voucherIssuer.precheckSpend(address(this), scope, amount, recipient);
    }
}
