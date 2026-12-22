// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";
import {LocalKitSignerScript} from "./LocalKitSigners.s.sol";
import "../src/Errors.sol";
import {GrantIssuer} from "../src/GrantIssuer.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {SettlementVault} from "../src/SettlementVault.sol";

/// @notice Mock for demonstration: broadcasts the public-fund scenes without sending refused calls.
abstract contract GrantScenario is LocalKitSignerScript {
    error InvalidGrantScenario();

    struct GrantInputs {
        GrantIssuer issuer;
        address district;
        address building2;
        address building3;
        uint256 spaces1;
        uint256 spaces2;
        uint256 spaces3;
        uint256 start;
        uint256 end;
        uint32 period;
    }

    function _grantRules(bool withGrants)
        internal
        view
        returns (BuildingGovernance.RuleInput[] memory rules)
    {
        rules = new BuildingGovernance.RuleInput[](withGrants ? 3 : 0);
        if (!withGrants) return rules;
        address[] memory painting = new address[](1);
        painting[0] = vm.envAddress("PAINTING_VENDOR");
        address[] memory lighting = new address[](1);
        lighting[0] = vm.envAddress("LIGHTING_VENDOR");
        address[] memory rental = new address[](1);
        rental[0] = vm.envAddress("RENTAL_VENDOR");
        uint256 approvals = vm.envUint("GRANT_REQUIRED_APPROVALS");
        rules[0] = BuildingGovernance.RuleInput(
            vm.envBytes32("PAINTING_PURPOSE"),
            vm.envBytes32("PAINTING_SCOPE"),
            painting,
            vm.envUint("PAINTING_LIMIT"),
            approvals
        );
        rules[1] = BuildingGovernance.RuleInput(
            vm.envBytes32("LIGHTING_PURPOSE"),
            vm.envBytes32("LIGHTING_SCOPE"),
            lighting,
            vm.envUint("LIGHTING_LIMIT"),
            approvals
        );
        rules[2] = BuildingGovernance.RuleInput(
            vm.envBytes32("RENTAL_PURPOSE"),
            vm.envBytes32("RENTAL_SCOPE"),
            rental,
            vm.envUint("RENTAL_LIMIT"),
            approvals
        );
    }

    function _grantInputs(SettlementVault vault) internal view returns (GrantInputs memory p) {
        p.issuer = GrantIssuer(vm.envAddress("ISSUER_ADDRESS"));
        if (
            address(p.issuer) == address(0) || address(vault.grantIssuer()) != address(p.issuer)
                || address(p.issuer.token().wholesale()) != address(vault.token().wholesale())
                || address(p.issuer.clock()) != address(vault.clock())
                || address(p.issuer.settlement()) != address(vault.settlement())
        ) revert InvalidGrantScenario();
        p.district = p.issuer.district();
        p.building2 = vm.envAddress("BUILDING_2");
        p.building3 = vm.envAddress("BUILDING_3");
        p.spaces1 = vm.envUint("BUILDING_1_SPACES");
        p.spaces2 = vm.envUint("BUILDING_2_SPACES");
        p.spaces3 = vm.envUint("BUILDING_3_SPACES");
        p.start = vm.envUint("COMMITMENT_START");
        p.end = vm.envUint("COMMITMENT_END");
        p.period = vault.clock().period();
    }

    function _runGrants(SettlementVault vault, bool prepareEvidence) internal {
        GrantInputs memory p = _grantInputs(vault);
        MockDepositToken token = p.issuer.token();
        address bank = p.issuer.bank();
        uint256 deposit = vm.envUint("DISTRICT_DEPOSIT");
        bytes32 referenceId = vm.envBytes32("DISTRICT_DEPOSIT_REF");
        vm.startBroadcast(bank);
        token.recordDeposit(p.district, referenceId, deposit);
        token.issue(p.district, deposit);
        vm.stopBroadcast();
        _fund(p, token, 0, vm.envUint("OPERATING_FUNDING"));
        _fund(p, token, 1, vm.envUint("INCENTIVE_FUNDING"));
        _enroll(vault, p);
        _operating(vault, p);
        uint256 lightingAmount = vm.envUint("LIGHTING_PAYMENT");
        address lightingVendor = vm.envAddress("LIGHTING_VENDOR");
        bytes32 lightingPurpose = vm.envBytes32("LIGHTING_PURPOSE");
        _showRefusal(
            p.issuer
                .precheckSpend(
                    address(vault), vm.envBytes32("LIGHTING_SCOPE"), lightingAmount, lightingVendor
                ),
            ScopeNotAllowed.selector
        );
        address paintingVendor = vm.envAddress("PAINTING_VENDOR");
        _payGrant(
            vault, bank, vm.envUint("PAINTING_PAYMENT"), paintingVendor, vm.envBytes32("PAINTING_PURPOSE")
        );
        _incentive(vault, p);
        _showRefusal(
            p.issuer
                .precheckSpend(
                    address(vault), vm.envBytes32("PAINTING_SCOPE"), lightingAmount, paintingVendor
                ),
            ScopeNotAllowed.selector
        );
        if (prepareEvidence) {
            // G5 and G6 use different requests but share the original lighting allocation.
            uint256 normalAmount = lightingAmount / 2;
            _grantRequest(vault, normalAmount, lightingVendor, lightingPurpose);
            _grantRequest(vault, lightingAmount - normalAmount, lightingVendor, lightingPurpose);
        } else {
            _payGrant(vault, bank, lightingAmount, lightingVendor, lightingPurpose);
        }
        uint256 rental = _grantRequest(
            vault,
            vm.envUint("RENTAL_PAYMENT"),
            vm.envAddress("RENTAL_VENDOR"),
            vm.envBytes32("RENTAL_PURPOSE")
        );
        _showRefusal(vault.precheckExecution(bank, rental), ScopeNotAllowed.selector);
        uint256 expired = _grantRequest(vault, vm.envUint("EXPIRED_PAYMENT"), lightingVendor, lightingPurpose);
        if (!prepareEvidence) _expireGrants(vault, p, expired);
    }

    function _expireGrants(SettlementVault vault, GrantInputs memory p, uint256 requestId) private {
        uint256 afterExpiry = vm.envUint("AFTER_EXPIRY_TIME");
        vm.startBroadcast(vault.clock().operator());
        vault.clock().advance(afterExpiry);
        vm.stopBroadcast();
        _showRefusal(vault.precheckExecution(p.issuer.bank(), requestId), GrantExpired.selector);
        vm.startBroadcast(p.district);
        p.issuer.returnExpired(address(vault), 1);
        vm.stopBroadcast();
    }

    function _payGrant(
        SettlementVault vault,
        address bank,
        uint256 amount,
        address recipient,
        bytes32 purpose
    ) private {
        _executeGrant(vault, bank, _grantRequest(vault, amount, recipient, purpose));
    }

    function _executeGrant(SettlementVault vault, address bank, uint256 id) private {
        vm.startBroadcast(bank);
        vault.executePayment(id);
        vm.stopBroadcast();
    }

    function _fund(GrantInputs memory p, MockDepositToken token, uint8 program, uint256 amount) private {
        vm.startBroadcast(p.district);
        token.approve(address(p.issuer), amount);
        p.issuer.fundBudget(program, amount);
        vm.stopBroadcast();
    }

    function _enroll(SettlementVault vault, GrantInputs memory p) private {
        vm.startBroadcast(vault.representative());
        vault.applyForSupport();
        vm.stopBroadcast();
        vm.startBroadcast(p.building2);
        p.issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.stopBroadcast();
        vm.startBroadcast(p.building3);
        p.issuer.applySupport(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.stopBroadcast();
        vm.startBroadcast(p.district);
        p.issuer.enroll(address(vault), p.spaces1, p.start, p.end);
        p.issuer.enroll(p.building2, p.spaces2, p.start, p.end);
        p.issuer.enroll(p.building3, p.spaces3, p.start, p.end);
        vm.stopBroadcast();
    }

    function _operating(SettlementVault vault, GrantInputs memory p) private {
        uint256 minimum = vm.envUint("BUILDING_2_MIN_OPEN");
        vm.startBroadcast(vault.platform());
        p.issuer.submitRecord(address(vault), 0, p.period, p.spaces1, p.spaces1);
        p.issuer.submitRecord(p.building2, 0, p.period, p.spaces2, minimum);
        vm.stopBroadcast();
        _showRefusal(
            p.issuer.precheckApproval(p.district, p.building2, 0, p.period), MinimumOpenSpacesNotMet.selector
        );
        bytes32 reason = vm.envBytes32("HOLD_REASON");
        vm.startBroadcast(p.district);
        p.issuer.approveClaim(address(vault), 0, p.period);
        p.issuer.holdClaim(p.building2, 0, p.period, reason);
        vm.stopBroadcast();
        vm.startBroadcast(p.issuer.bank());
        p.issuer.issueClaim(address(vault), 0, p.period);
        vm.stopBroadcast();
    }

    function _incentive(SettlementVault vault, GrantInputs memory p) private {
        uint256 sold1 = vm.envUint("BUILDING_1_SOLD");
        uint256 sold3 = vm.envUint("BUILDING_3_SOLD");
        vm.startBroadcast(vault.platform());
        p.issuer.submitRecord(address(vault), 1, p.period, sold1, p.spaces1);
        p.issuer.submitRecord(p.building3, 1, p.period, sold3, p.spaces3);
        vm.stopBroadcast();
        _showRefusal(
            p.issuer.precheckApproval(p.district, p.building3, 1, p.period), UsageBelowThreshold.selector
        );
        bytes32 reason = vm.envBytes32("REJECTION_REASON");
        vm.startBroadcast(p.district);
        p.issuer.approveClaim(address(vault), 1, p.period);
        p.issuer.rejectClaim(p.building3, 1, p.period, reason);
        vm.stopBroadcast();
        vm.startBroadcast(p.issuer.bank());
        p.issuer.issueClaim(address(vault), 1, p.period);
        vm.stopBroadcast();
    }

    function _grantRequest(SettlementVault vault, uint256 amount, address recipient, bytes32 purpose)
        private
        returns (uint256 id)
    {
        address[] memory owners = vm.envAddress("OWNERS", ",");
        vm.startBroadcast(vault.representative());
        id = vault.requestPayment(amount, recipient, purpose, SettlementVault.PaymentSource.Grant);
        vm.stopBroadcast();
        vm.startBroadcast(owners[0]);
        vault.confirmService(id);
        vault.approvePayment(id);
        vm.stopBroadcast();
        vm.startBroadcast(owners[1]);
        vault.approvePayment(id);
        vm.stopBroadcast();
    }

    function _showRefusal(bytes4 reason, bytes4 expected) private pure {
        if (reason != expected) revert InvalidGrantScenario();
        console2.log("Read-only refusal selector:");
        console2.logBytes4(reason);
    }
}
