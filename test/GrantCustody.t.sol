// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {SettlementVault} from "../src/SettlementVault.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {GrantFixture} from "./GrantFixture.sol";
import "../src/Errors.sol";

contract GrantCustodyTest is GrantFixture {
    function setUp() public override {
        super.setUp();
        _setupGrants();
    }

    function testIssuerRejectsUnaccountedDirectDeposit() public {
        bytes32 beforeState = _grantSnapshot();
        vm.prank(DISTRICT);
        (bool success, bytes memory reason) =
            address(tokenA).call(abi.encodeCall(tokenA.transfer, (address(issuer), 1)));
        assertFalse(success);
        assertEq(reason, abi.encodeWithSelector(ForbiddenRole.selector));
        assertEq(_grantSnapshot(), beforeState);
    }

    function testIssuerRejectsUnaccountedMint() public {
        vm.startPrank(BANK_A);
        tokenA.recordDeposit(address(issuer), "unaccounted", 1);
        bytes32 beforeState = _grantSnapshot();
        vm.expectRevert(ForbiddenRole.selector);
        tokenA.issue(address(issuer), 1);
        vm.stopPrank();
        assertEq(_grantSnapshot(), beforeState);
        assertEq(tokenA.depositBalance(address(issuer)), 1);
    }

    function testCustodyRecipientPrechecksMatchBothPaymentSources() public {
        _issueGrants();
        address[] memory recipients = new address[](1);
        recipients[0] = address(issuer);
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1);
        rules[0] = BuildingGovernance.RuleInput(PAINTING, MAINTENANCE, recipients, 150_000, 2);
        vm.prank(REP);
        uint256 proposal =
            governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "custody-recipient");
        for (uint256 i; i < 8; ++i) {
            // All eight fixture voter addresses fit uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(proposal, true);
        }
        governance.close(proposal);
        for (uint256 i; i < 2; ++i) {
            SettlementVault.PaymentSource source =
                i == 0 ? SettlementVault.PaymentSource.ParkingRevenue : SettlementVault.PaymentSource.Grant;
            vm.prank(REP);
            uint256 id = vault.requestPayment(1, address(issuer), PAINTING, source);
            _ready(id);
            bytes32 beforeState = keccak256(abi.encode(_grantSnapshot(), vault.getRequest(id)));
            assertEq(vault.precheckExecution(BANK_A, id), ForbiddenRole.selector);
            vm.prank(BANK_A);
            vm.expectRevert(ForbiddenRole.selector);
            vault.executePayment(id);
            assertEq(keccak256(abi.encode(_grantSnapshot(), vault.getRequest(id))), beforeState);
        }
    }
}
