// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Test} from "forge-std/Test.sol";
import {DemoClock} from "../src/DemoClock.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {MockWholesaleCBDC} from "../src/MockWholesaleCBDC.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {InterbankSettlement} from "../src/InterbankSettlement.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import "../src/Errors.sol";

abstract contract VaultFixture is Test {
    DemoClock internal clock;
    BuildingGovernance internal governance;
    MockWholesaleCBDC internal wholesale;
    MockDepositToken internal tokenA;
    MockDepositToken internal tokenB;
    InterbankSettlement internal settlement;
    SettlementVault internal vault;
    address internal constant CB = address(0xC0);
    address internal constant BANK_A = address(0xA);
    address internal constant BANK_B = address(0xB);
    address internal constant PLATFORM = address(0xF0);
    address internal constant REP = address(0xD0);
    address internal constant OPERATOR = address(0xC1);
    address internal constant R1 = address(0x101);
    address internal constant R2 = address(0x102);
    address internal constant VENDOR = address(0x200);
    address internal constant OTHER = address(0x300);
    bytes32 internal constant CLEANING = "cleaning";
    bytes32 internal constant ST = "ST-2026-10-001";
    uint256 internal constant START = 1790812800;
    uint32 internal constant PERIOD = 202610;

    function setUp() public virtual {
        wholesale = new MockWholesaleCBDC(CB);
        vm.startPrank(CB);
        wholesale.registerBank(BANK_A);
        wholesale.registerBank(BANK_B);
        wholesale.issueWholesale(BANK_A, 500_000);
        wholesale.issueWholesale(BANK_B, 500_000);
        vm.stopPrank();
        tokenA = new MockDepositToken(BANK_A, wholesale);
        tokenB = new MockDepositToken(BANK_B, wholesale);
        settlement = new InterbankSettlement(wholesale);
        settlement.registerToken(tokenA);
        settlement.registerToken(tokenB);
        wholesale.wireSettlement(address(settlement));
        tokenA.wireSettlement(address(settlement));
        tokenB.wireSettlement(address(settlement));
        clock = new DemoClock(OPERATOR, START);
        address[] memory owners = new address[](8);
        uint256[] memory weights = new uint256[](8);
        for (uint256 i; i < 8; ++i) {
            // The loop has at most eight owners, so the address value fits uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            owners[i] = address(uint160(0x101 + i));
            weights[i] = 1;
        }
        governance = new BuildingGovernance(REP, owners, weights, clock);
        vault = new SettlementVault(tokenA, settlement, governance, PLATFORM);
        governance.bindVault(address(vault), BANK_A, PLATFORM);
        vm.prank(BANK_A);
        tokenA.registerCustomer(address(vault));
        vm.prank(VENDOR);
        tokenB.applyToBank();
        vm.prank(BANK_B);
        tokenB.registerCustomer(VENDOR);
    }

    function _proposal(uint256 limit, uint256 approvals, address recipient) internal returns (uint256 id) {
        address[] memory recipients = new address[](1);
        recipients[0] = recipient;
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](1);
        rules[0] = BuildingGovernance.RuleInput(CLEANING, "building", recipients, limit, approvals);
        vm.prank(REP);
        id = governance.propose(rules, BuildingGovernance.SupportMode.OperatingSubsidy, "opening");
    }

    function _policy(uint256 limit, uint256 approvals, address recipient) internal {
        uint256 id = _proposal(limit, approvals, recipient);
        for (uint256 i; i < 8; ++i) {
            // The loop has at most eight owners, so the address value fits uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(id, true);
        }
        governance.close(id);
    }

    function _referencePolicy() internal {
        uint256 id = _proposal(80_000, 2, VENDOR);
        for (uint256 i; i < 7; ++i) {
            // The loop has at most eight owners, so the address value fits uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(id, i < 6);
        }
        vm.prank(OPERATOR);
        clock.advance(START + 7 days + 1);
        governance.close(id);
        vm.prank(OPERATOR);
        clock.advance(START + 30 days);
    }

    function _fund() internal {
        vm.prank(PLATFORM);
        vault.submitSettlement(ST, 93_120);
        vm.prank(BANK_A);
        tokenA.convertSettlement(address(vault), ST, 93_120);
    }

    function _request(uint256 amount) internal returns (uint256 id) {
        vm.prank(REP);
        return vault.requestPayment(amount, VENDOR, CLEANING, SettlementVault.PaymentSource.ParkingRevenue);
    }

    function _ready(uint256 id) internal {
        vm.prank(R1);
        vault.confirmService(id);
        vm.prank(R1);
        vault.approvePayment(id);
        vm.prank(R2);
        vault.approvePayment(id);
    }

    function _snapshot() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                tokenA.balanceOf(address(vault)),
                tokenB.balanceOf(VENDOR),
                tokenA.totalSupply(),
                tokenB.totalSupply(),
                wholesale.balanceOf(BANK_A),
                wholesale.balanceOf(BANK_B),
                vault.nextRequestId(),
                vault.paidByPeriod(CLEANING, clock.period()),
                vault.getSettlement(ST),
                tokenA.cumulativeConverted(),
                tokenB.cumulativeRedeemed()
            )
        );
    }

    function _requestSnapshot(uint256 id) internal view returns (bytes32) {
        return keccak256(
            abi.encode(_snapshot(), vault.getRequest(id), vault.approved(id, R1), vault.approved(id, R2))
        );
    }
}
