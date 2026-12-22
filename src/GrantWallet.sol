// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {IGrantIssuer} from "./IGrantIssuer.sol";
import {BuildingGovernance} from "./BuildingGovernance.sol";
import {MockDepositToken} from "./MockDepositToken.sol";
import {InterbankSettlement} from "./InterbankSettlement.sol";
import {DemoClock} from "./DemoClock.sol";
import "./Errors.sol";

/// @notice Mock demonstration view of a building wallet's immutable dependencies.
interface IGrantBuilding {
    function token() external view returns (MockDepositToken);
    function settlement() external view returns (InterbankSettlement);
    function governance() external view returns (BuildingGovernance);
    function clock() external view returns (DemoClock);
    function platform() external view returns (address);
    function bank() external view returns (address);
}

/// @notice Mock for demonstration: one-time grant wiring and applications derived only from a vote.
abstract contract GrantWallet {
    address private immutable grantDeployer = msg.sender;
    IGrantIssuer public grantIssuer;
    bytes32 public parkingScope;
    event GrantIssuerWired(address indexed issuer);
    event SupportApplicationSent(uint256 indexed policy, BuildingGovernance.SupportMode mode);

    function wireGrantIssuer(IGrantIssuer issuer) external {
        _wireGrantIssuer(issuer);
    }

    /// @notice Wires the issuer and fixes the scope eligible for parking revenue.
    function wireGrantIssuerWithParkingScope(IGrantIssuer issuer, bytes32 scope) external {
        if (scope == bytes32(0)) revert InvalidConfiguration();
        _wireGrantIssuer(issuer);
        parkingScope = scope;
    }

    function _wireGrantIssuer(IGrantIssuer issuer) private {
        if (msg.sender != grantDeployer) revert ForbiddenRole();
        if (address(grantIssuer) != address(0)) revert AlreadyWired();
        if (address(issuer).code.length == 0 || !issuer.registeredVault(address(this))) {
            revert InvalidConfiguration();
        }
        IGrantBuilding wallet = IGrantBuilding(address(this));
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
        grantIssuer = issuer;
        emit GrantIssuerWired(address(issuer));
    }

    function activeSupportMode() public view returns (BuildingGovernance.SupportMode) {
        BuildingGovernance governance = IGrantBuilding(address(this)).governance();
        uint256 policy = governance.activePolicy();
        if (policy == 0) return BuildingGovernance.SupportMode.None;
        (,,,, BuildingGovernance.SupportMode mode,,,) = governance.proposals(policy);
        return mode;
    }

    /// @notice Anyone may relay the active vote; no caller supplies a support mode.
    function applyForSupport() external {
        if (address(grantIssuer) == address(0)) revert NotWired();
        BuildingGovernance governance = IGrantBuilding(address(this)).governance();
        if (governance.activePolicy() == 0) revert PolicyMissing();
        BuildingGovernance.SupportMode mode = activeSupportMode();
        if (mode == BuildingGovernance.SupportMode.None) revert SupportModeMismatch();
        grantIssuer.applySupport(mode);
        emit SupportApplicationSent(governance.activePolicy(), mode);
    }

    /// @dev Creation checks available unexpired balances; scope restrictions are checked at execution.
    function _grantRequestReason(uint256 amount) internal view returns (bytes4) {
        if (address(grantIssuer) == address(0)) return NotWired.selector;
        uint256 now_ = IGrantBuilding(address(this)).clock().timestamp();
        uint256 available;
        bool live;
        for (uint8 program; program < 2; ++program) {
            if (now_ <= grantIssuer.expiry(program)) {
                live = true;
                available += grantIssuer.grantBalance(address(this), program);
            }
        }
        if (!live) return GrantExpired.selector;
        if (amount > available) return InsufficientGrantBalance.selector;
        return bytes4(0);
    }

    function _grantExecutionReason(bytes32 scope, uint256 amount, address recipient)
        internal
        view
        returns (bytes4)
    {
        if (address(grantIssuer) == address(0)) return NotWired.selector;
        return grantIssuer.precheckSpend(address(this), scope, amount, recipient);
    }
}
