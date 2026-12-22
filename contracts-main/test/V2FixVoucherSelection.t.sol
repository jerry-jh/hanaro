// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VoucherFixture} from "./VoucherFixture.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: scope exclusion cannot borrow another program's voucher backing.
contract V2FixVoucherScopeSelectionTest is VoucherFixture {
    function _programScopes(uint8 program) internal pure override returns (bytes32[] memory scopes) {
        scopes = new bytes32[](1);
        scopes[0] = program == 0 ? CONVENIENCE : MAINTENANCE;
    }

    function testVoucherPaymentShortOnlyBecauseFirstProgramScopeExcludedIsAtomic() public {
        _setupVouchers();
        _issueVouchers();
        uint256 id = _voucherRequest(50_000, PAINTING, PAINTER);
        _ready(id);
        assertEq(issuer.voucherBalance(address(vault), 0), 100_000);
        assertEq(issuer.voucherBalance(address(vault), 1), 40_000);
        bytes32 beforeState = keccak256(
            abi.encode(_voucherSnapshot(), vault.getRequest(id), vault.paidByPeriod(PAINTING, PERIOD))
        );
        assertEq(vault.precheckExecution(BANK_A, id), InsufficientVoucherBalance.selector);
        vm.prank(BANK_A);
        vm.expectRevert(InsufficientVoucherBalance.selector);
        vault.executePayment(id);
        assertEq(
            keccak256(
                abi.encode(_voucherSnapshot(), vault.getRequest(id), vault.paidByPeriod(PAINTING, PERIOD))
            ),
            beforeState
        );
    }
}

/// @notice Mock for demonstration: one expired program is skipped without disabling the live program.
contract V2FixVoucherExpirySelectionTest is VoucherFixture {
    uint256 internal constant OPERATING_EXPIRY = 1_793_491_200;

    function _programExpiry(uint8 program) internal pure override returns (uint256) {
        return program == 0 ? OPERATING_EXPIRY : EXPIRY;
    }

    function setUp() public override {
        super.setUp();
        _setupVouchers();
        _issueVouchers();
    }

    function testVoucherPaymentShortOnlyBecauseFirstProgramExpiredIsAtomic() public {
        uint256 id = _voucherRequest(50_000, PAINTING, PAINTER);
        _ready(id);
        vm.prank(OPERATOR);
        clock.advance(OPERATING_EXPIRY + 1);
        assertEq(issuer.voucherBalance(address(vault), 0), 100_000);
        assertEq(issuer.voucherBalance(address(vault), 1), 40_000);
        assertGt(issuer.expiry(1), clock.timestamp());
        bytes32 beforeState = keccak256(
            abi.encode(_voucherSnapshot(), vault.getRequest(id), vault.paidByPeriod(PAINTING, clock.period()))
        );
        assertEq(vault.precheckExecution(BANK_A, id), InsufficientVoucherBalance.selector);
        vm.prank(BANK_A);
        vm.expectRevert(InsufficientVoucherBalance.selector);
        vault.executePayment(id);
        assertEq(
            keccak256(
                abi.encode(
                    _voucherSnapshot(), vault.getRequest(id), vault.paidByPeriod(PAINTING, clock.period())
                )
            ),
            beforeState
        );
    }

    function testDrawingOrderSkipsExpiredFirstProgramAndPaysFromSecond() public {
        vm.prank(OPERATOR);
        clock.advance(OPERATING_EXPIRY + 1);
        uint256 id = _voucherRequest(20_000, PAINTING, PAINTER);
        _ready(id);
        uint256 ordinaryBalance = tokenA.balanceOf(address(vault));
        vm.prank(BANK_A);
        vault.executePayment(id);
        assertTrue(vault.getRequest(id).paid);
        assertEq(issuer.voucherBalance(address(vault), 0), 100_000);
        assertEq(issuer.voucherBalance(address(vault), 1), 20_000);
        assertEq(issuer.cumulativeSpent(0), 0);
        assertEq(issuer.cumulativeSpent(1), 20_000);
        assertEq(tokenB.balanceOf(PAINTER), 20_000);
        assertEq(tokenA.balanceOf(address(vault)), ordinaryBalance);
        assertEq(vault.paidByPeriod(PAINTING, clock.period()), 20_000);
    }
}
