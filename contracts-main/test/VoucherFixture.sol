// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {VaultFixture} from "./VaultFixture.sol";
import {VoucherPrograms} from "../src/VoucherPrograms.sol";
import {VoucherIssuer} from "../src/VoucherIssuer.sol";
import {IVoucherIssuer} from "../src/IVoucherIssuer.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {SettlementVault} from "../src/SettlementVault.sol";

abstract contract VoucherFixture is VaultFixture {
    event VoucherIssued(
        address indexed building, uint8 indexed program, uint32 indexed period, uint256 amount
    );
    VoucherIssuer internal issuer;
    address internal constant DISTRICT = address(0xD2);
    address internal constant PAINTER = address(0x201);
    address internal constant RENTAL = address(0x202);
    address internal constant BUILDING2 = address(0x302);
    address internal constant BUILDING3 = address(0x303);
    bytes32 internal constant PAINTING = "painting";
    bytes32 internal constant RENTAL_PURPOSE = "purifier-rental";
    bytes32 internal constant MAINTENANCE = "parking-maintenance";
    bytes32 internal constant CONVENIENCE = "living-convenience";
    uint256 internal constant EXPIRY = 1798729199;
    uint256 internal constant MONTH_START = 1790780400;

    function _deployVouchers() internal {
        _registerAtA(DISTRICT);
        vm.prank(PAINTER);
        tokenB.applyToBank();
        vm.prank(BANK_B);
        tokenB.registerCustomer(PAINTER);
        vm.prank(RENTAL);
        tokenB.applyToBank();
        vm.prank(BANK_B);
        tokenB.registerCustomer(RENTAL);

        issuer = new VoucherIssuer(
            VoucherPrograms.Config(DISTRICT, PLATFORM, tokenA, settlement, clock, DISTRICT),
            VoucherPrograms.ProgramInput(5, 20_000, 0, 0, _programScopes(0), _programExpiry(0)),
            VoucherPrograms.ProgramInput(0, 10_000, 8000, 100_000, _programScopes(1), _programExpiry(1))
        );
        vm.prank(BANK_A);
        tokenA.registerCustomer(address(issuer));
        issuer.wireVault(address(vault));
        vault.wireVoucherIssuer(IVoucherIssuer(address(issuer)));
    }

    function _programScopes(uint8) internal pure virtual returns (bytes32[] memory scopes) {
        scopes = new bytes32[](1);
        scopes[0] = MAINTENANCE;
    }

    function _programExpiry(uint8) internal pure virtual returns (uint256) {
        return EXPIRY;
    }

    function _setupVouchers() internal {
        _deployVouchers();
        _voucherPolicy(BuildingGovernance.SupportMode.OperatingSubsidy);
        vm.prank(OPERATOR);
        clock.advance(START + 30 days);
        _fund();
        uint256 id = _request(80_000);
        _ready(id);
        vm.prank(BANK_A);
        vault.executePayment(id);
        vm.startPrank(BANK_A);
        tokenA.recordDeposit(DISTRICT, "district-deposit", 1_000_000);
        tokenA.issue(DISTRICT, 1_000_000);
        vm.stopPrank();
        assertEq(tokenA.balanceOf(DISTRICT), 1_000_000);
        vm.startPrank(DISTRICT);
        tokenA.approve(address(issuer), 300_000);
        issuer.fundBudget(0, 300_000);
        assertEq(issuer.budget(0), 300_000);
        tokenA.approve(address(issuer), 200_000);
        issuer.fundBudget(1, 200_000);
        assertEq(issuer.budget(0), 300_000);
        assertEq(issuer.budget(1), 200_000);
        vm.stopPrank();
        vault.applyForSupport();
        vm.prank(DISTRICT);
        issuer.enroll(address(vault), 5, MONTH_START, EXPIRY);
    }

    function _registerAtA(address customer) internal {
        vm.prank(customer);
        tokenA.applyToBank();
        vm.prank(BANK_A);
        tokenA.registerCustomer(customer);
    }

    function _voucherPolicy(BuildingGovernance.SupportMode mode) internal {
        BuildingGovernance.RuleInput[] memory rules = new BuildingGovernance.RuleInput[](3);
        address[] memory recipients = new address[](1);
        recipients[0] = VENDOR;
        rules[0] = BuildingGovernance.RuleInput(CLEANING, "building", recipients, 80_000, 2);
        address[] memory painters = new address[](1);
        painters[0] = PAINTER;
        rules[1] = BuildingGovernance.RuleInput(PAINTING, MAINTENANCE, painters, 150_000, 2);
        address[] memory rentals = new address[](1);
        rentals[0] = RENTAL;
        rules[2] = BuildingGovernance.RuleInput(RENTAL_PURPOSE, CONVENIENCE, rentals, 50_000, 2);
        vm.prank(REP);
        uint256 proposal = governance.propose(rules, mode, "opening-v2b");
        for (uint256 i; i < 7; ++i) {
            // The fixture's seven voters fit in uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            vm.prank(address(uint160(0x101 + i)));
            governance.vote(proposal, i < 6);
        }
        uint256 next = clock.timestamp() + 7 days + 1;
        vm.prank(OPERATOR);
        clock.advance(next);
        governance.close(proposal);
    }

    function _issueVouchers() internal {
        _issueProgram(0, 5, 5);
        assertEq(issuer.budget(0), 200_000);
        assertEq(issuer.voucherBalance(address(vault), 0), 100_000);
        _issueProgram(1, 4, 5);
        assertEq(issuer.budget(1), 160_000);
        assertEq(issuer.voucherBalance(address(vault), 0), 100_000);
        assertEq(issuer.voucherBalance(address(vault), 1), 40_000);
    }

    function _issueProgram(uint8 program, uint256 first, uint256 second) internal {
        vm.prank(PLATFORM);
        issuer.submitRecord(address(vault), program, PERIOD, first, second);
        vm.prank(DISTRICT);
        issuer.approveClaim(address(vault), program, PERIOD);
        uint256 amount = program == 0 ? 100_000 : 40_000;
        assertEq(issuer.getClaim(address(vault), program, PERIOD).amount, amount);
        vm.expectEmit(true, true, true, true, address(issuer));
        emit VoucherIssued(address(vault), program, PERIOD, amount);
        vm.prank(BANK_A);
        issuer.issueClaim(address(vault), program, PERIOD);
    }

    function _voucherRequest(uint256 amount, bytes32 purpose, address recipient) internal returns (uint256) {
        vm.prank(REP);
        return vault.requestPayment(amount, recipient, purpose, SettlementVault.PaymentSource.Voucher);
    }

    function _voucherSnapshot() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                _snapshot(),
                tokenA.balanceOf(DISTRICT),
                tokenA.balanceOf(address(issuer)),
                tokenB.balanceOf(PAINTER),
                tokenB.balanceOf(RENTAL),
                issuer.budget(0),
                issuer.budget(1),
                issuer.voucherBalance(address(vault), 0),
                issuer.voucherBalance(address(vault), 1),
                issuer.getClaim(address(vault), 0, PERIOD),
                issuer.getClaim(address(vault), 1, PERIOD)
            )
        );
    }
}
