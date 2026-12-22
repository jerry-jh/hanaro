// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {MoneyTest} from "./Money.t.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: application consent is shared across both bank tokens.
contract RegistrationTest is MoneyTest {
    address internal constant NEW_CUSTOMER = address(300);

    function _registrationState() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                _state(),
                wholesale.applicationOf(NEW_CUSTOMER),
                wholesale.customerBank(NEW_CUSTOMER),
                a.registered(NEW_CUSTOMER),
                b.registered(NEW_CUSTOMER)
            )
        );
    }

    function testBankCannotRegisterWithoutOwnApplication() public {
        bytes32 beforeState = _registrationState();
        vm.prank(A);
        vm.expectRevert(ApplicationMissing.selector);
        a.registerCustomer(NEW_CUSTOMER);
        assertEq(_registrationState(), beforeState);
        vm.prank(NEW_CUSTOMER);
        a.applyToBank();
        beforeState = _registrationState();
        vm.prank(B);
        vm.expectRevert(ApplicationMissing.selector);
        b.registerCustomer(NEW_CUSTOMER);
        assertEq(_registrationState(), beforeState);
    }

    function testApplicationCanBeReplacedOnlyBeforeRegistration() public {
        vm.startPrank(NEW_CUSTOMER);
        a.applyToBank();
        b.applyToBank();
        vm.stopPrank();
        assertEq(wholesale.applicationOf(NEW_CUSTOMER), B);
        vm.prank(B);
        b.registerCustomer(NEW_CUSTOMER);
        bytes32 beforeState = _registrationState();
        vm.prank(NEW_CUSTOMER);
        vm.expectRevert(AlreadyRegistered.selector);
        a.applyToBank();
        assertEq(_registrationState(), beforeState);
        vm.prank(A);
        vm.expectRevert(AlreadyRegistered.selector);
        a.registerCustomer(NEW_CUSTOMER);
        assertEq(_registrationState(), beforeState);
    }

    function testRegistryDirectCallsCannotImpersonateCustomer() public {
        bytes32 beforeState = _registrationState();
        vm.prank(NEW_CUSTOMER);
        vm.expectRevert(ForbiddenRole.selector);
        wholesale.applyCustomer(NEW_CUSTOMER);
        vm.prank(A);
        vm.expectRevert(ForbiddenRole.selector);
        wholesale.registerCustomer(NEW_CUSTOMER);
        assertEq(_registrationState(), beforeState);
    }

    function testUnwiredTokenCannotApplyToNonRegisteredBank() public {
        // Only the canonical token of a registered bank can touch the global registry.
        bytes32 beforeState = _registrationState();
        vm.prank(address(0x1234));
        vm.expectRevert(ForbiddenRole.selector);
        wholesale.applyCustomer(NEW_CUSTOMER);
        assertEq(_registrationState(), beforeState);
    }

    function testDuplicateDepositCannotRecordOrConvertTwice() public {
        bytes32 beforeState = _state();
        vm.prank(A);
        vm.expectRevert(DuplicateDeposit.selector);
        a.recordDeposit(ALICE, "deposit", 100_000);
        assertEq(_state(), beforeState);
        assertTrue(a.depositRecorded("deposit"));
    }
}
