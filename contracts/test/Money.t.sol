// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {MockWholesaleCBDC} from "../src/MockWholesaleCBDC.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {InterbankSettlement} from "../src/InterbankSettlement.sol";
import "../src/Errors.sol";

/// @notice Mock for demonstration: money layer regression tests.
contract MoneyTest is Test {
    event InterbankSettled(
        address indexed payerBank, address indexed payeeBank, address payer, address payee, uint256 amount
    );
    MockWholesaleCBDC internal wholesale;
    MockDepositToken internal a;
    MockDepositToken internal b;
    InterbankSettlement internal settlement;
    address internal constant A = address(10);
    address internal constant B = address(11);
    address internal constant ALICE = address(20);
    address internal constant BOB = address(21);
    address internal constant CAROL = address(22);
    address internal constant OTHER = address(99);

    function setUp() public {
        wholesale = new MockWholesaleCBDC(address(this));
        wholesale.registerBank(A);
        wholesale.registerBank(B);
        a = new MockDepositToken(A, wholesale);
        b = new MockDepositToken(B, wholesale);
        settlement = new InterbankSettlement(wholesale);
        settlement.registerToken(a);
        settlement.registerToken(b);
        wholesale.wireSettlement(address(settlement));
        a.wireSettlement(address(settlement));
        b.wireSettlement(address(settlement));
        _register(a, ALICE, A);
        _register(a, CAROL, A);
        _register(b, BOB, B);
        wholesale.issueWholesale(A, 500_000);
        wholesale.issueWholesale(B, 500_000);
        vm.startPrank(A);
        a.recordDeposit(ALICE, "deposit", 100_000);
        a.issue(ALICE, 100_000);
        vm.stopPrank();
    }

    function _register(MockDepositToken token, address customer, address bank) internal {
        vm.prank(customer);
        token.applyToBank();
        vm.prank(bank);
        token.registerCustomer(customer);
    }

    function _state() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                a.totalSupply(),
                b.totalSupply(),
                a.balanceOf(ALICE),
                a.balanceOf(CAROL),
                b.balanceOf(BOB),
                wholesale.balanceOf(A),
                wholesale.balanceOf(B),
                a.depositBalance(ALICE),
                a.cumulativeConverted(),
                a.cumulativeSent(),
                b.cumulativeReceived()
            )
        );
    }

    function _refuse(address target, address caller, bytes memory data, bytes4 reason) internal {
        bytes32 beforeState = _state();
        vm.prank(caller);
        (bool ok, bytes memory result) = target.call(data);
        assertFalse(ok);
        assertEq(result, abi.encodeWithSelector(reason));
        assertEq(_state(), beforeState);
    }

    function testT17NonBankCannotMint() public {
        _refuse(address(a), OTHER, abi.encodeCall(a.issue, (ALICE, 1)), ForbiddenRole.selector);
    }

    function testT18MintNeedsRecordedDepositAndCannotExceedIt() public {
        _refuse(address(a), A, abi.encodeCall(a.issue, (ALICE, 1)), DepositMissing.selector);
        vm.prank(A);
        a.recordDeposit(ALICE, "second", 5);
        _refuse(address(a), A, abi.encodeCall(a.issue, (ALICE, 6)), DepositMissing.selector);
    }

    function testT22CrossBankThreeLegEventsAndRedemption() public {
        vm.expectEmit(true, true, false, true, address(settlement));
        emit InterbankSettled(A, B, ALICE, BOB, 80_000);
        vm.recordLogs();
        vm.prank(ALICE);
        settlement.pay(a, b, BOB, 80_000);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 transfer = keccak256("Transfer(address,address,uint256)");
        uint256 legs;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == transfer) {
                if (legs == 0) {
                    assertEq(logs[i].emitter, address(a));
                    assertEq(logs[i].topics[1], bytes32(uint256(uint160(ALICE))));
                    assertEq(logs[i].topics[2], bytes32(0));
                } else if (legs == 1) {
                    assertEq(logs[i].emitter, address(wholesale));
                    assertEq(logs[i].topics[1], bytes32(uint256(uint160(A))));
                    assertEq(logs[i].topics[2], bytes32(uint256(uint160(B))));
                } else {
                    assertEq(logs[i].emitter, address(b));
                    assertEq(logs[i].topics[1], bytes32(0));
                    assertEq(logs[i].topics[2], bytes32(uint256(uint160(BOB))));
                }
                assertEq(abi.decode(logs[i].data, (uint256)), 80_000);
                ++legs;
            }
        }
        assertEq(legs, 3);
        assertEq(a.totalSupply(), 20_000);
        assertEq(b.totalSupply(), 80_000);
        assertEq(wholesale.balanceOf(A), 420_000);
        assertEq(wholesale.balanceOf(B), 580_000);
        vm.prank(BOB);
        b.redeem(80_000);
        assertEq(b.totalSupply(), 0);
        assertEq(b.depositBalance(BOB), 80_000);
    }

    function testT23FailingPayeeLegRollsBackAllThree() public {
        assertFalse(b.registered(OTHER));
        _refuse(
            address(settlement),
            ALICE,
            abi.encodeCall(settlement.pay, (a, b, OTHER, 80_000)),
            NotRegisteredCustomer.selector
        );
        assertFalse(b.registered(OTHER));
        assertEq(b.balanceOf(OTHER), 0);
    }

    function testT24UnregisteredTransfer() public {
        _refuse(address(a), ALICE, abi.encodeCall(a.transfer, (OTHER, 1)), NotRegisteredCustomer.selector);
    }

    function testT29NonCentralBankWholesaleMint() public {
        _refuse(
            address(wholesale), A, abi.encodeCall(wholesale.issueWholesale, (A, 1)), ForbiddenRole.selector
        );
    }

    function testSameBankPlainTransfer() public {
        vm.prank(ALICE);
        settlement.pay(a, a, CAROL, 1);
        assertEq(a.balanceOf(CAROL), 1);
        assertEq(a.cumulativeSent(), 0);
        assertEq(wholesale.balanceOf(A), 500_000);
    }

    function testRestrictedFunctions() public {
        _refuse(
            address(wholesale), OTHER, abi.encodeCall(wholesale.registerBank, (OTHER)), ForbiddenRole.selector
        );
        _refuse(
            address(wholesale), OTHER, abi.encodeCall(wholesale.settle, (A, B, 1)), ForbiddenRole.selector
        );
        _refuse(
            address(wholesale),
            OTHER,
            abi.encodeCall(wholesale.wireSettlement, (OTHER)),
            ForbiddenRole.selector
        );
        _refuse(address(a), OTHER, abi.encodeCall(a.registerCustomer, (OTHER)), ForbiddenRole.selector);
        _refuse(address(a), OTHER, abi.encodeCall(a.recordDeposit, (ALICE, "x", 1)), ForbiddenRole.selector);
        _refuse(
            address(a), OTHER, abi.encodeCall(a.convertSettlement, (ALICE, "x", 1)), ForbiddenRole.selector
        );
        _refuse(address(a), OTHER, abi.encodeCall(a.wireSettlement, (OTHER)), ForbiddenRole.selector);
        _refuse(address(a), OTHER, abi.encodeCall(a.settlementBurn, (ALICE, 1)), ForbiddenRole.selector);
        _refuse(address(a), OTHER, abi.encodeCall(a.settlementMint, (ALICE, 1)), ForbiddenRole.selector);
        _refuse(
            address(a), OTHER, abi.encodeCall(a.settlementTransfer, (ALICE, CAROL, 1)), ForbiddenRole.selector
        );
        _refuse(
            address(settlement), OTHER, abi.encodeCall(settlement.registerToken, (a)), ForbiddenRole.selector
        );
    }

    function testWiringCannotChange() public {
        _refuse(
            address(wholesale),
            address(this),
            abi.encodeCall(wholesale.wireSettlement, (address(settlement))),
            AlreadyWired.selector
        );
        _refuse(
            address(a),
            address(this),
            abi.encodeCall(a.wireSettlement, (address(settlement))),
            AlreadyWired.selector
        );
        _refuse(
            address(settlement),
            address(this),
            abi.encodeCall(settlement.registerToken, (a)),
            AlreadyWired.selector
        );
    }

    function testInsufficientWholesaleRollsBack() public {
        vm.startPrank(A);
        a.recordDeposit(ALICE, "large", 500_000);
        a.issue(ALICE, 500_000);
        vm.stopPrank();
        _refuse(
            address(settlement),
            ALICE,
            abi.encodeCall(settlement.pay, (a, b, BOB, 500_001)),
            InsufficientWholesale.selector
        );
    }

    function testFuzzRecordedDepositConversionAndRedemption(uint96 rawAmount) public {
        uint256 amount = bound(uint256(rawAmount), 1, type(uint96).max);
        vm.startPrank(A);
        a.recordDeposit(CAROL, "fuzz", amount);
        a.issue(CAROL, amount);
        vm.stopPrank();
        assertEq(a.depositBalance(CAROL), 0);
        assertEq(a.balanceOf(CAROL), amount);
        vm.prank(CAROL);
        a.redeem(amount);
        assertEq(a.depositBalance(CAROL), amount);
        assertEq(
            a.totalSupply() + a.cumulativeRedeemed() + a.cumulativeSent(),
            a.cumulativeConverted() + a.cumulativeReceived()
        );
    }

    function testAllowanceTransferStaysWithinSameBank() public {
        vm.prank(ALICE);
        a.approve(CAROL, 30);
        vm.prank(CAROL);
        assertTrue(a.transferFrom(ALICE, CAROL, 30));
        assertEq(a.allowance(ALICE, CAROL), 0);
        assertEq(a.balanceOf(CAROL), 30);
        assertEq(wholesale.balanceOf(A), 500_000);
        assertEq(a.totalSupply(), 100_000);
    }

    function testBankCannotBypassWholesaleSettlement() public {
        _refuse(address(wholesale), A, abi.encodeCall(wholesale.transfer, (B, 1)), ForbiddenRole.selector);
        _refuse(address(wholesale), A, abi.encodeCall(wholesale.approve, (OTHER, 1)), ForbiddenRole.selector);
        _refuse(
            address(wholesale),
            OTHER,
            abi.encodeCall(wholesale.transferFrom, (A, B, 1)),
            ForbiddenRole.selector
        );
    }
}
