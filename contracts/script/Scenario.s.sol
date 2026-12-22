// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {GrantScenario} from "./GrantScenario.s.sol";
import {DemoClock} from "../src/DemoClock.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {SettlementVault} from "../src/SettlementVault.sol";

/// @notice Mock for demonstration: runs the recorded-agreement scenario with separate party signers.
contract Scenario is GrantScenario {
    error ChainNotAllowed();
    error InvalidScenario();

    struct Inputs {
        DemoClock clock;
        BuildingGovernance governance;
        SettlementVault vault;
        MockDepositToken tokenH;
        MockDepositToken tokenB;
        address[] owners;
        address vendor;
        bytes32 purpose;
        bytes32 settlementId;
        uint256 paymentTime;
        uint256 share;
        uint256 arrived;
        uint256 payment;
        uint256 redemption;
    }

    function run() external returns (uint256 requestId) {
        requestId = _runParking(true);
        _runGrants(SettlementVault(vm.envAddress("VAULT_ADDRESS")), false);
    }

    /// @notice Prepares the lighting, rental and expiry requests while the grants are still live.
    /// @dev The evidence tool runs the lighting payment and the clock advance and return separately.
    function runForEvidence() external returns (uint256 requestId) {
        requestId = _runParking(true);
        _runGrants(SettlementVault(vm.envAddress("VAULT_ADDRESS")), true);
    }

    /// @notice Replays the v2a scene independently without claiming or spending public funds.
    function runParkingOnly() external returns (uint256 requestId) {
        return _runParking(false);
    }

    function _runParking(bool withGrants) private returns (uint256 requestId) {
        if (vm.envUint("DEPLOY_CHAIN_ID") != block.chainid) revert ChainNotAllowed();
        _rememberLocalKitSigners();
        Inputs memory p = _inputs();
        if (withGrants) _grantInputs(p.vault);
        _proposeAndRecordAgreement(p, withGrants);
        vm.startBroadcast(p.clock.operator());
        p.clock.advance(p.paymentTime);
        vm.stopBroadcast();
        vm.startBroadcast(p.vault.platform());
        p.vault.submitSettlement(p.settlementId, p.share);
        vm.stopBroadcast();
        vm.startBroadcast(p.vault.bank());
        p.tokenH.convertSettlement(address(p.vault), p.settlementId, p.arrived);
        vm.stopBroadcast();
        vm.startBroadcast(p.governance.representative());
        requestId = p.vault
            .requestPayment(p.payment, p.vendor, p.purpose, SettlementVault.PaymentSource.ParkingRevenue);
        vm.stopBroadcast();
        vm.startBroadcast(p.owners[0]);
        p.vault.confirmService(requestId);
        p.vault.approvePayment(requestId);
        vm.stopBroadcast();
        vm.startBroadcast(p.owners[1]);
        p.vault.approvePayment(requestId);
        vm.stopBroadcast();
        vm.startBroadcast(p.vault.bank());
        p.vault.executePayment(requestId);
        vm.stopBroadcast();
        vm.startBroadcast(p.vendor);
        p.tokenB.redeem(p.redemption);
        vm.stopBroadcast();
    }

    function _proposeAndRecordAgreement(Inputs memory p, bool withGrants) private {
        address[] memory recipients = new address[](1);
        recipients[0] = p.vendor;
        BuildingGovernance.RuleInput[] memory extra = _grantRules(withGrants);
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1 + extra.length);
        rules[0] = BuildingGovernance.RuleInput(
            p.purpose,
            vm.envBytes32("SCOPE"),
            recipients,
            vm.envUint("SPENDING_LIMIT"),
            vm.envUint("REQUIRED_APPROVALS")
        );
        for (uint256 i; i < extra.length; ++i) {
            rules[1 + i] = extra[i];
        }
        uint256 mode = vm.envUint("SUPPORT_MODE");
        if (mode > uint256(BuildingGovernance.SupportMode.FacilityImprovement)) revert InvalidScenario();
        bytes32 terms = vm.envBytes32("OPENING_TERMS");
        bytes32 evidence = vm.envBytes32("AGREEMENT_EVIDENCE");
        vm.startBroadcast(p.governance.representative());
        uint256 id = p.governance.propose(rules, BuildingGovernance.SupportMode(mode), terms);
        p.governance.recordAgreement(id, 6, 6, evidence);
        vm.stopBroadcast();
    }

    function _inputs() private view returns (Inputs memory p) {
        p.clock = DemoClock(vm.envAddress("CLOCK_ADDRESS"));
        p.governance = BuildingGovernance(vm.envAddress("GOVERNANCE_ADDRESS"));
        p.vault = SettlementVault(vm.envAddress("VAULT_ADDRESS"));
        p.tokenH = MockDepositToken(vm.envAddress("TOKEN_H_ADDRESS"));
        p.tokenB = MockDepositToken(vm.envAddress("TOKEN_B_ADDRESS"));
        if (
            address(p.tokenH) == address(0) || address(p.tokenB) == address(0)
                || address(p.vault.token()) != address(p.tokenH)
                || address(p.vault.governance()) != address(p.governance)
                || address(p.governance.clock()) != address(p.clock)
        ) revert InvalidScenario();
        p.owners = vm.envAddress("OWNERS", ",");
        if (p.owners.length != 8) revert InvalidScenario();
        p.vendor = vm.envAddress("VENDOR");
        if (
            address(p.tokenB.wholesale()) != address(p.tokenH.wholesale()) || !p.tokenB.registered(p.vendor)
                || p.vault.settlement().tokenOf(p.tokenB.bank()) != address(p.tokenB)
                || p.tokenB.settlement() != address(p.vault.settlement())
        ) revert InvalidScenario();
        p.purpose = vm.envBytes32("PURPOSE");
        p.settlementId = vm.envBytes32("SETTLEMENT_ID");
        p.paymentTime = vm.envUint("PAYMENT_TIME");
        p.share = vm.envUint("BUILDING_SHARE");
        p.arrived = vm.envUint("ARRIVED_AMOUNT");
        p.payment = vm.envUint("PAYMENT_AMOUNT");
        p.redemption = vm.envUint("REDEEM_AMOUNT");
    }
}
