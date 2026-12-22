// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Deploy8} from "../script/Deploy8.s.sol";
import {Deck8Scenario} from "../script/Deck8Scenario.s.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {GrantClaims} from "../src/GrantClaims.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import "../src/Errors.sol";

contract Deck8Test is Test {
    uint32 private constant PERIOD = 202611;
    address private constant DISTRICT = address(0x103);
    address private constant CLEANER = address(0x301);
    address private constant PAINTER = address(0x302);
    address private constant LIGHTING = address(0x303);
    address private constant UNREGISTERED = address(0xdEaD);

    function testDeckScenarioWithEightBanksAndThreeBuildingVaults() external {
        _configure();
        Deploy8.Deployment memory d = new Deploy8().run();
        _checkDeployment(d);
        for (uint256 i; i < 3; ++i) {
            vm.setEnv(string.concat("DECK8_VAULT_", vm.toString(i + 1)), vm.toString(address(d.vaults[i])));
        }
        Deck8Scenario scenario = new Deck8Scenario();
        uint256 lightingRequest = scenario.prepare();
        _checkPreparation(d, lightingRequest);

        vm.prank(d.tokens[7].bank());
        d.tokens[7].setIssuanceHold(true);
        assertEq(d.vaults[2].precheckExecution(d.issuer.bank(), lightingRequest), bytes4(0));
        bytes32 before_ = _snapshot(d, lightingRequest);
        vm.prank(d.issuer.bank());
        vm.expectRevert(IssuanceHeld.selector);
        d.vaults[2].executePayment(lightingRequest);
        assertEq(_snapshot(d, lightingRequest), before_);

        vm.prank(d.tokens[7].bank());
        d.tokens[7].setIssuanceHold(false);
        vm.prank(d.issuer.bank());
        d.vaults[2].executePayment(lightingRequest);
        assertTrue(d.vaults[2].getRequest(lightingRequest).paid);
        assertEq(d.tokens[7].balanceOf(LIGHTING), 40_000);
        assertEq(d.wholesale.balanceOf(d.issuer.bank()), 360_000);
        assertEq(d.wholesale.balanceOf(d.tokens[7].bank()), 40_000);
        assertEq(d.issuer.grantBalance(address(d.vaults[2]), 1), 0);
        assertEq(d.issuer.cumulativeSpent(1), 40_000);
        assertEq(d.tokens[0].balanceOf(address(d.issuer)), 360_000);

        scenario.finish();
        assertEq(d.clock.period(), 202701);
        assertEq(d.tokens[0].balanceOf(DISTRICT), 540_000);
        assertEq(d.issuer.grantBalance(address(d.vaults[1]), 1), 0);
        assertEq(d.issuer.cumulativeReturned(1), 40_000);
        assertEq(d.issuer.grantBalance(address(d.vaults[1]), 0), 100_000);
    }

    function testCameraQualifiesBothIncentiveClaimsAndStagesBuildingThreeLighting() external {
        _configure();
        Deploy8.Deployment memory d = new Deploy8().run();
        for (uint256 i; i < 3; ++i) {
            vm.setEnv(string.concat("DECK8_VAULT_", vm.toString(i + 1)), vm.toString(address(d.vaults[i])));
        }
        Deck8Scenario scenario = new Deck8Scenario();
        scenario.camera();

        assertEq(
            d.issuer.precheckApproval(DISTRICT, address(d.vaults[1]), 1, PERIOD), bytes4(0), "building 2"
        );
        assertEq(
            d.issuer.precheckApproval(DISTRICT, address(d.vaults[2]), 1, PERIOD), bytes4(0), "building 3"
        );
        _checkClaim(d, 0, 1, 3, 5, 0, GrantClaims.ClaimStatus.Rejected);
        _checkClaim(d, 2, 0, 5, 5, 100_000, GrantClaims.ClaimStatus.Issued);
        assertEq(d.tokens[6].balanceOf(PAINTER), 100_000);

        SettlementVault house = d.vaults[2];
        uint256 nextRequest = house.nextRequestId();
        vm.expectRevert(Deck8Scenario.InvalidScenario.selector);
        scenario.lighting3();
        assertEq(house.nextRequestId(), nextRequest);

        vm.prank(DISTRICT);
        d.issuer.approveClaim(address(house), 1, PERIOD);
        vm.prank(d.issuer.bank());
        d.issuer.issueClaim(address(house), 1, PERIOD);

        uint256 request = scenario.lighting3();
        assertEq(request, nextRequest);
        SettlementVault.Request memory payment = house.getRequest(request);
        assertEq(payment.amount, 40_000);
        assertEq(payment.recipient, LIGHTING);
        assertEq(payment.purpose, "lighting");
        assertEq(uint256(payment.source), uint256(SettlementVault.PaymentSource.Grant));
        assertEq(payment.approvalCount, 2);
        assertTrue(payment.serviceConfirmed);
        assertEq(house.precheckExecution(d.issuer.bank(), request), bytes4(0));
    }

    function testSingleOpenSpaceQualifiesForOperatingSubsidy() external {
        _configure();
        Deploy8.Deployment memory d = new Deploy8().run();
        SettlementVault vault = d.vaults[0];
        BuildingGovernance governance = d.governances[0];
        address[] memory recipients = new address[](1);
        recipients[0] = PAINTER;
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1);
        rules[0] = BuildingGovernance.RuleInput("painting", "parking-maintenance", recipients, 20_000, 2);
        vm.startPrank(vault.representative());
        uint256 proposal =
            governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "one-space");
        governance.recordAgreement(proposal, 2, 2, "one-space-resolution");
        vault.applyForSupport();
        vm.stopPrank();
        vm.startPrank(d.issuer.bank());
        d.tokens[0].recordDeposit(DISTRICT, "one-space-funding", 20_000);
        d.tokens[0].issue(DISTRICT, 20_000);
        vm.stopPrank();
        vm.startPrank(DISTRICT);
        d.tokens[0].approve(address(d.issuer), 20_000);
        d.issuer.fundBudget(0, 20_000);
        d.issuer.enroll(address(vault), 1, 1793458800, 1798729199);
        vm.stopPrank();
        vm.prank(d.issuer.platform());
        d.issuer.submitRecord(address(vault), 0, PERIOD, 1, 1);
        vm.prank(DISTRICT);
        d.issuer.approveClaim(address(vault), 0, PERIOD);
        vm.prank(d.issuer.bank());
        d.issuer.issueClaim(address(vault), 0, PERIOD);
        _checkClaim(d, 0, 0, 1, 1, 20_000, GrantClaims.ClaimStatus.Issued);
        assertEq(d.issuer.grantBalance(address(vault), 0), 20_000);
    }

    function _configure() private {
        vm.setEnv("DECK8_CHAIN_ID", vm.toString(block.chainid));
        vm.setEnv("DECK8_DEPLOYER", vm.toString(address(0x101)));
        vm.setEnv("DECK8_CENTRAL_BANK", vm.toString(address(0x102)));
        vm.setEnv("DECK8_DISTRICT", vm.toString(DISTRICT));
        vm.setEnv("DECK8_PLATFORM", vm.toString(address(0x104)));
        vm.setEnv("DECK8_OPERATOR", vm.toString(address(0x105)));
        vm.setEnv("DECK8_BANKS", _addresses(0x201, 8));
        vm.setEnv("DECK8_VENDORS", _addresses(uint160(CLEANER), 3));
        vm.setEnv("DECK8_REPRESENTATIVES", _addresses(0x401, 3));
        vm.setEnv("DECK8_OWNERS_1", _addresses(0x501, 2));
        vm.setEnv("DECK8_OWNERS_2", _addresses(0x601, 8));
        vm.setEnv("DECK8_OWNERS_3", _addresses(0x701, 2));
        vm.setEnv("DECK8_DISTRICT_BANK", "0");
        vm.setEnv("DECK8_BUILDING_BANKS", "2,3,4");
        vm.setEnv("DECK8_VENDOR_BANKS", "5,6,7");
        vm.setEnv("DECK8_REJECTED_RECIPIENT", vm.toString(UNREGISTERED));
    }

    function _addresses(uint160 first, uint160 count) private pure returns (string memory list) {
        list = vm.toString(address(first));
        for (uint160 i = 1; i < count; ++i) {
            list = string.concat(list, ",", vm.toString(address(first + i)));
        }
    }

    function _checkDeployment(Deploy8.Deployment memory d) private view {
        assertEq(d.clock.period(), PERIOD);
        assertEq(d.wholesale.settlement(), address(d.settlement));
        for (uint256 i; i < 8; ++i) {
            address bank = d.tokens[i].bank();
            assertTrue(d.wholesale.banks(bank));
            assertEq(d.settlement.tokenOf(bank), address(d.tokens[i]));
            assertEq(d.tokens[i].settlement(), address(d.settlement));
            assertEq(address(d.tokens[i].wholesale()), address(d.wholesale));
        }
        for (uint256 i; i < 3; ++i) {
            SettlementVault vault = d.vaults[i];
            assertEq(address(vault.token()), address(d.tokens[i + 2]));
            assertEq(address(vault.governance()), address(d.governances[i]));
            assertTrue(d.tokens[i + 2].registered(address(vault)));
            assertTrue(d.issuer.registeredVault(address(vault)));
        }
        assertTrue(d.tokens[5].registered(CLEANER));
        assertTrue(d.tokens[6].registered(PAINTER));
        assertTrue(d.tokens[7].registered(LIGHTING));
        assertFalse(d.governances[0].owners(address(0x601)));
        assertTrue(d.governances[1].owners(address(0x601)));
        assertFalse(d.governances[2].owners(address(0x601)));
    }

    function _checkPreparation(Deploy8.Deployment memory d, uint256 lightingRequest) private view {
        SettlementVault villa = d.vaults[1];
        assertEq(villa.getSettlement("DECK8-PARKING-202611").buildingShare, 93_120);
        assertEq(d.tokens[3].balanceOf(address(villa)), 13_120);
        assertEq(d.tokens[5].balanceOf(CLEANER), 80_000);
        assertEq(d.wholesale.balanceOf(d.tokens[3].bank()), 420_000);
        assertEq(d.wholesale.balanceOf(d.tokens[5].bank()), 80_000);
        _checkRejection(villa, 80_000, "cleaning", SettlementVault.PaymentSource.ParkingRevenue);
        _checkRejection(villa, 100_000, "painting", SettlementVault.PaymentSource.Grant);
        _checkRejection(villa, 40_000, "lighting", SettlementVault.PaymentSource.Grant);
        _checkClaim(d, 0, 0, 5, 0, 0, GrantClaims.ClaimStatus.Held);
        _checkClaim(d, 0, 1, 3, 5, 0, GrantClaims.ClaimStatus.Rejected);
        for (uint256 i = 1; i < 3; ++i) {
            _checkClaim(d, i, 0, 5, 5, 100_000, GrantClaims.ClaimStatus.Issued);
            _checkClaim(d, i, 1, 4, 5, 40_000, GrantClaims.ClaimStatus.Issued);
        }
        assertEq(d.tokens[6].balanceOf(PAINTER), 100_000);
        assertEq(d.wholesale.balanceOf(d.tokens[6].bank()), 100_000);
        assertEq(d.issuer.grantBalance(address(d.vaults[0]), 0), 0);
        assertEq(d.issuer.grantBalance(address(villa), 0), 100_000);
        assertEq(d.issuer.grantBalance(address(d.vaults[2]), 0), 0);
        assertEq(d.issuer.grantBalance(address(d.vaults[2]), 1), 40_000);
        assertFalse(d.vaults[2].getRequest(lightingRequest).paid);
    }

    function _checkRejection(
        SettlementVault vault,
        uint256 amount,
        bytes32 purpose,
        SettlementVault.PaymentSource source
    ) private view {
        assertEq(
            vault.precheckRequest(vault.representative(), amount, UNREGISTERED, purpose, source),
            UnregisteredRecipient.selector
        );
    }

    function _checkClaim(
        Deploy8.Deployment memory d,
        uint256 building,
        uint8 program,
        uint256 first,
        uint256 second,
        uint256 amount,
        GrantClaims.ClaimStatus status
    ) private view {
        GrantClaims.Claim memory claim = d.issuer.getClaim(address(d.vaults[building]), program, PERIOD);
        assertEq(claim.first, first);
        assertEq(claim.second, second);
        assertEq(claim.amount, amount);
        assertEq(uint256(claim.status), uint256(status));
    }

    function _snapshot(Deploy8.Deployment memory d, uint256 request) private view returns (bytes32) {
        return keccak256(
            abi.encode(
                d.tokens[0].balanceOf(address(d.issuer)),
                d.tokens[0].totalSupply(),
                d.tokens[0].cumulativeSent(),
                d.tokens[7].balanceOf(LIGHTING),
                d.tokens[7].totalSupply(),
                d.tokens[7].cumulativeReceived(),
                d.wholesale.balanceOf(d.issuer.bank()),
                d.wholesale.balanceOf(d.tokens[7].bank()),
                d.issuer.grantBalance(address(d.vaults[2]), 1),
                d.issuer.outstanding(1),
                d.issuer.cumulativeSpent(1),
                d.vaults[2].getRequest(request),
                d.vaults[2].paidByPeriod("lighting", PERIOD)
            )
        );
    }
}
