// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {LocalKitSignerScript} from "./LocalKitSigners.s.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {DemoClock} from "../src/DemoClock.sol";
import {GrantIssuer} from "../src/GrantIssuer.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import "../src/Errors.sol";

/// @notice Stage the exact deck scenes; tools/deck8.py broadcasts the failed and retried payment.
contract Deck8Scenario is LocalKitSignerScript {
    error InvalidScenario();

    uint256 private constant BILLING_START = 1793458800;
    uint256 private constant GRANT_EXPIRY = 1798729199;
    uint32 private constant PERIOD = 202611;
    uint256 private constant CLEANING_PAYMENT = 80_000;
    uint256 private constant OPERATING_PAYMENT = 100_000;
    uint256 private constant INCENTIVE_PAYMENT = 40_000;
    bytes32 private constant SETTLEMENT_ID = "DECK8-PARKING-202611";

    struct Inputs {
        SettlementVault[3] vaults;
        GrantIssuer issuer;
        DemoClock clock;
        address district;
        address issuerBank;
        address platform;
        address[] vendors;
        address[][3] owners;
        address rejected;
    }

    function prepare() external returns (uint256 lightingRequest) {
        _rememberLocalKitSigners();
        Inputs memory p = _inputs();
        if (p.clock.period() != PERIOD) revert InvalidScenario();
        for (uint256 i; i < p.vaults.length; ++i) {
            _recordAgreement(p.vaults[i], p.vendors, true);
        }
        _parking(p);
        _fundAndEnroll(p);
        _allocate(p, 0);
        _refuseRecipient(
            p.vaults[1], p.rejected, OPERATING_PAYMENT, "painting", SettlementVault.PaymentSource.Grant
        );
        _payPainting(p);

        _allocate(p, 1);
        _refuseRecipient(
            p.vaults[1], p.rejected, INCENTIVE_PAYMENT, "lighting", SettlementVault.PaymentSource.Grant
        );
        lightingRequest = _request(
            p.vaults[2],
            p.owners[2],
            INCENTIVE_PAYMENT,
            p.vendors[2],
            "lighting",
            SettlementVault.PaymentSource.Grant
        );
    }

    function camera() external {
        _rememberLocalKitSigners();
        Inputs memory p = _inputs();
        if (p.clock.period() != PERIOD) revert InvalidScenario();
        for (uint256 i; i < p.vaults.length; ++i) {
            _recordAgreement(p.vaults[i], p.vendors, i != 1);
        }
        // The existing resolution allows support enrollment. The live vote adds the cleaning rule.
        BuildingGovernance governance = p.vaults[1].governance();
        vm.broadcast(p.vaults[1].representative());
        _propose(governance, p.vendors, true);

        _fundAndEnroll(p);
        _recordUnqualified(p, 0);
        address backgroundBuilding = address(p.vaults[2]);
        _recordQualified(p, backgroundBuilding, 0);
        _approveAndIssue(p, backgroundBuilding, 0);
        _payPainting(p);
        _recordUnqualified(p, 1);
        for (uint256 i = 1; i < p.vaults.length; ++i) {
            address building = address(p.vaults[i]);
            _recordQualified(p, building, 1);
            if (p.issuer.precheckApproval(p.district, building, 1, PERIOD) != bytes4(0)) {
                revert InvalidScenario();
            }
        }
    }

    function lighting3() external returns (uint256 request) {
        _rememberLocalKitSigners();
        Inputs memory p = _inputs();
        if (p.issuer.grantBalance(address(p.vaults[2]), 1) < INCENTIVE_PAYMENT) revert InvalidScenario();
        request = _request(
            p.vaults[2],
            p.owners[2],
            INCENTIVE_PAYMENT,
            p.vendors[2],
            "lighting",
            SettlementVault.PaymentSource.Grant
        );
    }

    function finish() external {
        _rememberLocalKitSigners();
        Inputs memory p = _inputs();
        if (
            p.issuer.grantBalance(address(p.vaults[2]), 1) != 0
                || p.issuer.cumulativeSpent(1) != INCENTIVE_PAYMENT
        ) {
            revert InvalidScenario();
        }
        uint256 request = _request(
            p.vaults[1],
            p.owners[1],
            INCENTIVE_PAYMENT,
            p.vendors[2],
            "lighting",
            SettlementVault.PaymentSource.Grant
        );
        vm.broadcast(p.clock.operator());
        p.clock.advance(GRANT_EXPIRY + 1);
        if (p.vaults[1].precheckExecution(p.issuerBank, request) != GrantExpired.selector) {
            revert InvalidScenario();
        }
        vm.broadcast(p.district);
        p.issuer.returnExpired(address(p.vaults[1]), 1);
    }

    function _inputs() private view returns (Inputs memory p) {
        if (vm.envUint("DECK8_CHAIN_ID") != block.chainid) revert InvalidScenario();
        p.vaults[0] = SettlementVault(vm.envAddress("DECK8_VAULT_1"));
        p.vaults[1] = SettlementVault(vm.envAddress("DECK8_VAULT_2"));
        p.vaults[2] = SettlementVault(vm.envAddress("DECK8_VAULT_3"));
        p.issuer = GrantIssuer(address(p.vaults[1].grantIssuer()));
        p.clock = p.issuer.clock();
        p.district = p.issuer.district();
        p.issuerBank = p.issuer.bank();
        p.platform = p.issuer.platform();
        p.vendors = vm.envAddress("DECK8_VENDORS", ",");
        p.owners[0] = vm.envAddress("DECK8_OWNERS_1", ",");
        p.owners[1] = vm.envAddress("DECK8_OWNERS_2", ",");
        p.owners[2] = vm.envAddress("DECK8_OWNERS_3", ",");
        p.rejected = vm.envAddress("DECK8_REJECTED_RECIPIENT");
        if (
            p.vendors.length != 3 || p.rejected == address(0)
                || p.issuer.token().wholesale().customerBank(p.rejected) != address(0)
        ) {
            revert InvalidScenario();
        }
        for (uint256 i; i < p.vaults.length; ++i) {
            if (
                address(p.vaults[i].grantIssuer()) != address(p.issuer)
                    || !p.issuer.registeredVault(address(p.vaults[i])) || p.owners[i].length < 2
                    || !p.vaults[i].governance().owners(p.owners[i][0])
                    || !p.vaults[i].governance().owners(p.owners[i][1])
            ) revert InvalidScenario();
        }
    }

    function _recordAgreement(SettlementVault vault, address[] memory vendors, bool includeCleaning) private {
        BuildingGovernance governance = vault.governance();
        uint256 yes = governance.ownerCount() == 8 ? 6 : governance.ownerCount();
        vm.startBroadcast(vault.representative());
        uint256 proposal = _propose(governance, vendors, includeCleaning);
        governance.recordAgreement(proposal, yes, yes, "management-resolution");
        vm.stopBroadcast();
    }

    function _propose(BuildingGovernance governance, address[] memory vendors, bool includeCleaning)
        private
        returns (uint256)
    {
        uint256 offset = includeCleaning ? 1 : 0;
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](2 + offset);
        if (includeCleaning) rules[0] = _rule("cleaning", "building", vendors[0], CLEANING_PAYMENT);
        rules[offset] = _rule("painting", "parking-maintenance", vendors[1], OPERATING_PAYMENT);
        rules[offset + 1] = _rule("lighting", "parking-lighting", vendors[2], INCENTIVE_PAYMENT);
        return governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "open-parking");
    }

    function _rule(bytes32 purpose, bytes32 scope, address vendor, uint256 limit)
        private
        pure
        returns (BuildingGovernance.RuleInput memory)
    {
        address[] memory recipients = new address[](1);
        recipients[0] = vendor;
        return BuildingGovernance.RuleInput(purpose, scope, recipients, limit, 2);
    }

    function _parking(Inputs memory p) private {
        SettlementVault vault = p.vaults[1];
        MockDepositToken token = vault.token();
        address bank = vault.bank();
        uint256 gross = 160_000;
        uint256 afterFee = gross - gross * 3 / 100;
        uint256 buildingShare = afterFee * 60 / 100;
        vm.broadcast(p.platform);
        vault.submitSettlement(SETTLEMENT_ID, buildingShare);
        vm.broadcast(bank);
        token.convertSettlement(address(vault), SETTLEMENT_ID, buildingShare);
        _refuseRecipient(
            vault, p.rejected, CLEANING_PAYMENT, "cleaning", SettlementVault.PaymentSource.ParkingRevenue
        );
        uint256 request = _request(
            vault,
            p.owners[1],
            CLEANING_PAYMENT,
            p.vendors[0],
            "cleaning",
            SettlementVault.PaymentSource.ParkingRevenue
        );
        vm.broadcast(bank);
        vault.executePayment(request);
    }

    function _fundAndEnroll(Inputs memory p) private {
        MockDepositToken token = p.issuer.token();
        vm.startBroadcast(p.issuerBank);
        token.recordDeposit(p.district, "deck8-grant-deposit", 1_000_000);
        token.issue(p.district, 1_000_000);
        vm.stopBroadcast();

        vm.startBroadcast(p.district);
        token.approve(address(p.issuer), 300_000);
        p.issuer.fundBudget(0, 300_000);
        token.approve(address(p.issuer), 200_000);
        p.issuer.fundBudget(1, 200_000);
        vm.stopBroadcast();

        for (uint256 i; i < p.vaults.length; ++i) {
            SettlementVault vault = p.vaults[i];
            vm.broadcast(vault.representative());
            vault.applyForSupport();
            vm.broadcast(p.district);
            p.issuer.enroll(address(vault), 5, BILLING_START, GRANT_EXPIRY);
        }
    }

    function _recordUnqualified(Inputs memory p, uint8 program) private {
        address first = address(p.vaults[0]);
        vm.broadcast(p.platform);
        if (program == 0) {
            p.issuer.submitRecord(first, program, PERIOD, 5, 0);
        } else {
            p.issuer.submitRecord(first, program, PERIOD, 3, 5);
        }
        bytes4 reason = p.issuer.precheckApproval(p.district, first, program, PERIOD);
        if (program == 0) {
            if (reason != MinimumOpenSpacesNotMet.selector) revert InvalidScenario();
            vm.broadcast(p.district);
            p.issuer.holdClaim(first, program, PERIOD, "opening-unverified");
        } else {
            if (reason != UsageBelowThreshold.selector) revert InvalidScenario();
            vm.broadcast(p.district);
            p.issuer.rejectClaim(first, program, PERIOD, "usage-threshold");
        }
    }

    function _recordQualified(Inputs memory p, address building, uint8 program) private {
        vm.broadcast(p.platform);
        p.issuer.submitRecord(building, program, PERIOD, program == 0 ? 5 : 4, 5);
    }

    function _approveAndIssue(Inputs memory p, address building, uint8 program) private {
        vm.broadcast(p.district);
        p.issuer.approveClaim(building, program, PERIOD);
        vm.broadcast(p.issuerBank);
        p.issuer.issueClaim(building, program, PERIOD);
    }

    function _allocate(Inputs memory p, uint8 program) private {
        _recordUnqualified(p, program);
        for (uint256 i = 1; i < p.vaults.length; ++i) {
            address building = address(p.vaults[i]);
            _recordQualified(p, building, program);
            _approveAndIssue(p, building, program);
        }
    }

    function _payPainting(Inputs memory p) private {
        uint256 request = _request(
            p.vaults[2],
            p.owners[2],
            OPERATING_PAYMENT,
            p.vendors[1],
            "painting",
            SettlementVault.PaymentSource.Grant
        );
        vm.broadcast(p.issuerBank);
        p.vaults[2].executePayment(request);
    }

    function _request(
        SettlementVault vault,
        address[] memory owners,
        uint256 amount,
        address recipient,
        bytes32 purpose,
        SettlementVault.PaymentSource source
    ) private returns (uint256 request) {
        vm.broadcast(vault.representative());
        request = vault.requestPayment(amount, recipient, purpose, source);
        vm.startBroadcast(owners[0]);
        vault.confirmService(request);
        vault.approvePayment(request);
        vm.stopBroadcast();
        vm.broadcast(owners[1]);
        vault.approvePayment(request);
    }

    function _refuseRecipient(
        SettlementVault vault,
        address recipient,
        uint256 amount,
        bytes32 purpose,
        SettlementVault.PaymentSource source
    ) private view {
        if (
            vault.precheckRequest(vault.representative(), amount, recipient, purpose, source)
                != UnregisteredRecipient.selector
        ) {
            revert InvalidScenario();
        }
    }
}
