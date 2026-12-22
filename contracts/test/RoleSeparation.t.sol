// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VaultFixture} from "./VaultFixture.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import "../src/Errors.sol";

contract RoleSeparationTest is VaultFixture {
    function testVaultRejectsPlatformBankOverlap() public {
        vm.expectRevert(InvalidConfiguration.selector);
        new SettlementVault(tokenA, settlement, governance, BANK_A);
    }

    function testVaultRejectsPlatformRepresentativeOverlap() public {
        vm.expectRevert(InvalidConfiguration.selector);
        new SettlementVault(tokenA, settlement, governance, REP);
    }

    function testVaultRejectsPlatformResidentOverlap() public {
        vm.expectRevert(InvalidConfiguration.selector);
        new SettlementVault(tokenA, settlement, governance, R1);
    }

    function testVaultRejectsRepresentativeBankOverlap() public {
        address[] memory owners = new address[](1);
        owners[0] = R1;
        uint256[] memory weights = new uint256[](1);
        weights[0] = 1;
        BuildingGovernance other = new BuildingGovernance(BANK_A, owners, weights, clock);
        vm.expectRevert(InvalidConfiguration.selector);
        new SettlementVault(tokenA, settlement, other, PLATFORM);
    }

    function testVaultRejectsResidentBankOverlap() public {
        address[] memory owners = new address[](1);
        owners[0] = BANK_A;
        uint256[] memory weights = new uint256[](1);
        weights[0] = 1;
        BuildingGovernance other = new BuildingGovernance(REP, owners, weights, clock);
        vm.expectRevert(InvalidConfiguration.selector);
        new SettlementVault(tokenA, settlement, other, PLATFORM);
    }

    function testT03FailedQuorumBlocksPayment() public {
        uint256 id = _proposal(80_000, 2, VENDOR);
        for (uint256 i; i < 8; ++i) {
            // The loop has at most eight owners, so the address value fits uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(id, i < 4);
        }
        governance.close(id);
        assertEq(governance.activePolicy(), 0);
        _fund();
        bytes32 beforeState = _snapshot();
        assertEq(
            vault.precheckRequest(REP, 1, VENDOR, CLEANING, SettlementVault.PaymentSource.ParkingRevenue),
            PolicyMissing.selector
        );
        vm.prank(REP);
        vm.expectRevert(PolicyMissing.selector);
        vault.requestPayment(1, VENDOR, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
        assertEq(_snapshot(), beforeState);
    }

    function testVaultRejectsUnwiredPayerToken() public {
        vm.mockCall(address(tokenA), abi.encodeWithSignature("settlement()"), abi.encode(address(0)));
        vm.expectRevert(InvalidConfiguration.selector);
        new SettlementVault(tokenA, settlement, governance, PLATFORM);
    }

    function testVaultRejectsUnwiredWholesale() public {
        vm.mockCall(address(wholesale), abi.encodeWithSignature("settlement()"), abi.encode(address(0)));
        vm.expectRevert(InvalidConfiguration.selector);
        new SettlementVault(tokenA, settlement, governance, PLATFORM);
    }
}
