// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {SettlementVault} from "../src/SettlementVault.sol";
import {VoucherClaims} from "../src/VoucherClaims.sol";
import "../src/Errors.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Scenario} from "../script/Scenario.s.sol";

/// @notice Mock for demonstration: validates separate-signer scripts in the local EVM.
contract ScriptsTest is Test {
    address private constant BANK_H = address(0xB1);
    address private constant BANK_A = address(0xB2);
    address private constant BANK_B = address(0xB5);
    address private constant BANK_C = address(0xB3);
    address private constant BANK_D = address(0xB4);

    function setUp() public {
        vm.setEnv("DEPLOY_CHAIN_ID", vm.toString(block.chainid));
        _addr("DEPLOYER", address(0xD1));
        _addr("CENTRAL_BANK", address(0xC0));
        _addr("BANK_H", BANK_H);
        _addr("BANK_A", BANK_A);
        _addr("BANK_B", BANK_B);
        _addr("BANK_C", BANK_C);
        _addr("BANK_D", BANK_D);
        _addr("PLATFORM", address(0xF0));
        _addr("REPRESENTATIVE", address(0xD0));
        _addr("OPERATOR", address(0xE0));
        _addr("VENDOR", address(0x200));
        _addr("DISTRICT", address(0xD2));
        _addr("RETURN_WALLET", address(0xD2));
        _addr("PAINTING_VENDOR", address(0x201));
        _addr("RENTAL_VENDOR", address(0x202));
        _addr("LIGHTING_VENDOR", address(0x203));
        _addr("BUILDING_2", address(0x302));
        _addr("BUILDING_3", address(0x303));
        vm.setEnv(
            "OWNERS",
            "0x0000000000000000000000000000000000000101,0x0000000000000000000000000000000000000102,0x0000000000000000000000000000000000000103,0x0000000000000000000000000000000000000104,0x0000000000000000000000000000000000000105,0x0000000000000000000000000000000000000106,0x0000000000000000000000000000000000000107,0x0000000000000000000000000000000000000108"
        );
        string memory config = vm.readFile("config/local-kit.json");
        string[] memory keys = vm.parseJsonKeys(config, ".");
        for (uint256 i; i < keys.length; ++i) {
            vm.setEnv(keys[i], vm.parseJsonString(config, string.concat(".", keys[i])));
        }
    }

    function _bytesEnv(string memory key, bytes32 value) internal {
        vm.setEnv(key, vm.toString(value));
    }

    function _addr(string memory key, address value) internal {
        vm.setEnv(key, vm.toString(value));
    }

    function _deploy() internal returns (Deploy.Deployment memory d) {
        d = new Deploy().run();
        _addr("CLOCK_ADDRESS", address(d.clock));
        _addr("GOVERNANCE_ADDRESS", address(d.governance));
        _addr("VAULT_ADDRESS", address(d.vault));
        _addr("TOKEN_H_ADDRESS", address(d.tokenH));
        _addr("TOKEN_B_ADDRESS", address(d.tokenB));
        _addr("ISSUER_ADDRESS", address(d.issuer));
    }

    // Env cheatcodes are process-wide; all mutating cases run sequentially in one test.
    function testScriptsInLocalEVM() public {
        uint64 originalNonce = vm.getNonce(address(0xD1));
        Deploy.Deployment memory d = _deploy();
        assertEq(address(d.clock), vm.computeCreateAddress(address(0xD1), originalNonce));
        assertEq(address(d.wholesale), vm.computeCreateAddress(address(0xD1), originalNonce + 1));
        assertEq(address(d.tokenH), vm.computeCreateAddress(address(0xD1), originalNonce + 2));
        assertEq(address(d.tokenA), vm.computeCreateAddress(address(0xD1), originalNonce + 3));
        assertEq(address(d.tokenB), vm.computeCreateAddress(address(0xD1), originalNonce + 4));
        assertEq(address(d.tokenC), vm.computeCreateAddress(address(0xD1), originalNonce + 5));
        assertEq(address(d.tokenD), vm.computeCreateAddress(address(0xD1), originalNonce + 6));
        assertEq(address(d.settlement), vm.computeCreateAddress(address(0xD1), originalNonce + 7));
        assertEq(address(d.governance), vm.computeCreateAddress(address(0xD1), originalNonce + 19));
        assertEq(address(d.vault), vm.computeCreateAddress(address(0xD1), originalNonce + 20));
        assertEq(address(d.issuer), vm.computeCreateAddress(address(0xD1), originalNonce + 22));
        _assertBankConnections(d);
        assertEq(d.wholesale.totalSupply(), 1_000_000);
        assertEq(d.wholesale.balanceOf(BANK_H), 500_000);
        assertEq(d.wholesale.balanceOf(BANK_A), 500_000);
        assertEq(d.wholesale.balanceOf(BANK_B), 0);
        assertEq(d.wholesale.balanceOf(BANK_C), 0);
        assertEq(d.wholesale.balanceOf(BANK_D), 0);
        assertEq(d.tokenH.balanceOf(address(d.vault)), 0);
        assertEq(d.governance.activePolicy(), 0);
        assertEq(d.clock.period(), 202610);
        Scenario scenario = new Scenario();
        vm.expectEmit(true, false, false, true, address(d.governance));
        emit BuildingGovernance.AgreementRecorded(1, 6, 6, vm.envBytes32("AGREEMENT_EVIDENCE"));
        uint256 id = scenario.runParkingOnly();
        assertEq(id, 1);
        assertEq(d.tokenH.balanceOf(address(d.vault)), 13_120);
        assertEq(d.tokenH.totalSupply(), 13_120);
        assertEq(d.tokenB.totalSupply(), 0);
        assertEq(d.tokenB.depositBalance(address(0x200)), 80_000);
        assertEq(d.wholesale.balanceOf(BANK_H), 420_000);
        assertEq(d.wholesale.balanceOf(BANK_A), 500_000);
        assertEq(d.wholesale.balanceOf(BANK_B), 80_000);
        assertEq(d.wholesale.balanceOf(BANK_C), 0);
        assertEq(d.wholesale.balanceOf(BANK_D), 0);
        assertEq(d.wholesale.totalSupply(), 1_000_000);
        assertEq(d.vault.paidByPeriod("cleaning", 202610), 80_000);
        assertEq(d.governance.activePolicy(), 1);
        assertEq(d.clock.timestamp(), 1793404800);

        _bytesEnv("SETTLEMENT_ID", "ST-2026-11-001");
        vm.setEnv("PAYMENT_TIME", "1795996800");
        assertEq(new Scenario().runParkingOnly(), 2);
        assertEq(d.tokenH.balanceOf(address(d.vault)), 26_240);
        assertEq(d.tokenB.depositBalance(address(0x200)), 160_000);
        assertEq(d.vault.paidByPeriod("cleaning", 202611), 80_000);
        assertEq(d.wholesale.balanceOf(BANK_H), 340_000);
        assertEq(d.wholesale.balanceOf(BANK_A), 500_000);
        assertEq(d.wholesale.balanceOf(BANK_B), 160_000);
        assertEq(d.wholesale.balanceOf(BANK_C), 0);
        assertEq(d.wholesale.balanceOf(BANK_D), 0);
        assertEq(d.governance.activePolicy(), 2);

        setUp();
        vm.setEnv("DEPLOY_CHAIN_ID", vm.toString(block.chainid + 1));
        Deploy deploy = new Deploy();
        uint64 nonce = vm.getNonce(address(0xD1));
        vm.expectRevert(Deploy.ChainNotAllowed.selector);
        deploy.run();
        assertEq(vm.getNonce(address(0xD1)), nonce);
        vm.expectRevert(Scenario.ChainNotAllowed.selector);
        scenario.runParkingOnly();
        vm.expectRevert(Scenario.ChainNotAllowed.selector);
        scenario.run();
        assertEq(d.tokenH.balanceOf(address(d.vault)), 26_240);

        setUp();
        _addr("DEPLOYER", address(0xC0));
        vm.expectRevert(Deploy.MissingParty.selector);
        deploy.run();
        assertEq(vm.getNonce(address(0xD1)), nonce);
        _addr("DEPLOYER", address(0xD1));
        _addr("BANK_B", BANK_C);
        vm.expectRevert(Deploy.MissingParty.selector);
        deploy.run();
        assertEq(vm.getNonce(address(0xD1)), nonce);
        _addr("BANK_B", BANK_B);
        _addr("LIGHTING_VENDOR", address(0x201));
        vm.expectRevert(Deploy.MissingParty.selector);
        deploy.run();
        assertEq(vm.getNonce(address(0xD1)), nonce);
        setUp();
        d = _deploy();
        _addr("TOKEN_H_ADDRESS", address(0));
        vm.expectRevert(Scenario.InvalidScenario.selector);
        scenario.runParkingOnly();
        assertEq(d.tokenH.totalSupply(), 0);
        assertEq(d.governance.activePolicy(), 0);
        _addr("TOKEN_H_ADDRESS", address(d.tokenH));
        _addr("TOKEN_B_ADDRESS", address(d.tokenH));
        vm.expectRevert(Scenario.InvalidScenario.selector);
        scenario.runParkingOnly();
        assertEq(d.tokenH.totalSupply(), 0);
        assertEq(d.governance.activePolicy(), 0);

        setUp();
        vm.setEnv("WHOLESALE_H", "700000");
        vm.setEnv("WHOLESALE_A", "600000");
        vm.setEnv("SPENDING_LIMIT", "120000");
        vm.setEnv("REQUIRED_APPROVALS", "1");
        vm.setEnv("OPERATING_RATE", "30000");
        vm.setEnv("INCENTIVE_CAP", "123456");
        _bytesEnv("PURPOSE", "maintenance");
        d = _deploy();
        assertEq(d.wholesale.balanceOf(BANK_H), 700_000);
        assertEq(d.wholesale.balanceOf(BANK_A), 600_000);
        (, uint256 rate,,,) = d.issuer.programs(0);
        (,,, uint256 cap,) = d.issuer.programs(1);
        assertEq(rate, 30_000);
        assertEq(cap, 123_456);
        scenario.runParkingOnly();
        (uint256 limit, uint256 required,) = d.governance.rule("maintenance");
        assertEq(limit, 120_000);
        assertEq(required, 1);
        assertEq(d.vault.paidByPeriod("maintenance", 202610), 80_000);
        setUp();
        _testFullVoucherScenarioInLocalEVM();
        _testSeparateReturnWalletInLocalEVM();
    }

    function _testSeparateReturnWalletInLocalEVM() internal {
        Deploy deploy = new Deploy();
        address returnWallet = address(0xD3);
        uint64 returnNonce = vm.getNonce(returnWallet);
        uint64[25] memory beforeNonces = _signerNonces();
        deploy.run();
        uint64[25] memory sharedNonces = _signerNonces();
        assertEq(vm.getNonce(returnWallet), returnNonce);

        _addr("RETURN_WALLET", address(0));
        vm.expectRevert(Deploy.MissingParty.selector);
        deploy.run();
        _addr("RETURN_WALLET", BANK_D);
        vm.expectRevert(Deploy.MissingParty.selector);
        deploy.run();
        _addr("RETURN_WALLET", address(0x108));
        vm.expectRevert(Deploy.MissingParty.selector);
        deploy.run();
        uint256[25] memory expected;
        _assertTransactionCounts(sharedNonces, expected);

        _addr("RETURN_WALLET", returnWallet);
        Deploy.Deployment memory d = deploy.run();
        assertTrue(d.tokenA.registered(returnWallet));
        assertEq(d.issuer.returnWallet(), returnWallet);
        assertEq(vm.getNonce(returnWallet) - returnNonce, 1);
        for (uint256 i; i < expected.length; ++i) {
            expected[i] = sharedNonces[i] - beforeNonces[i];
        }
        ++expected[3]; // Bank A registers the separate wallet.
        _assertTransactionCounts(sharedNonces, expected);
        _addr("RETURN_WALLET", address(0xD2));
    }

    function _testFullVoucherScenarioInLocalEVM() internal {
        uint64[25] memory beforeNonces = _signerNonces();
        Deploy.Deployment memory d = _deploy();
        _assertTransactionCounts(
            beforeNonces,
            [uint256(25), 7, 1, 4, 2, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]
        );
        beforeNonces = _signerNonces();
        assertEq(d.tokenH.balanceOf(address(d.vault)), 0);
        uint256 id = new Scenario().run();
        _assertTransactionCounts(
            beforeNonces,
            [uint256(0), 0, 2, 6, 0, 0, 0, 5, 8, 2, 1, 12, 0, 0, 0, 1, 1, 10, 5, 0, 0, 0, 0, 0, 0]
        );
        assertEq(id, 1);
        assertEq(d.tokenH.balanceOf(address(d.vault)), 13_120);
        assertEq(d.tokenA.balanceOf(address(0xD2)), 520_000);
        assertEq(d.tokenC.balanceOf(address(0x201)), 100_000);
        assertEq(d.tokenD.balanceOf(address(0x203)), 20_000);
        assertEq(d.tokenB.balanceOf(address(0x202)), 0);
        assertEq(d.tokenB.depositBalance(address(0x200)), 80_000);
        assertEq(d.tokenB.balanceOf(address(0x200)), 0);
        assertEq(d.wholesale.balanceOf(BANK_H), 420_000);
        assertEq(d.wholesale.balanceOf(BANK_A), 380_000);
        assertEq(d.wholesale.balanceOf(BANK_B), 80_000);
        assertEq(d.wholesale.balanceOf(BANK_C), 100_000);
        assertEq(d.wholesale.balanceOf(BANK_D), 20_000);
        assertEq(d.issuer.voucherBalance(address(d.vault), 0), 0);
        assertEq(d.issuer.voucherBalance(address(d.vault), 1), 0);
        assertEq(d.issuer.budget(0), 200_000);
        assertEq(d.issuer.budget(1), 160_000);
        assertEq(d.issuer.cumulativeSpent(0), 100_000);
        assertEq(d.issuer.cumulativeSpent(1), 20_000);
        assertEq(d.issuer.cumulativeReturned(1), 20_000);
        assertEq(d.vault.paidByPeriod("cleaning", 202610), 80_000);
        assertEq(d.vault.paidByPeriod("painting", 202610), 100_000);
        assertEq(d.vault.paidByPeriod("lighting", 202610), 20_000);
        (uint256 lightingLimit, uint256 lightingApprovals, bytes32 lightingScope) =
            d.governance.rule("lighting");
        assertEq(lightingLimit, 40_000);
        assertEq(lightingApprovals, 2);
        assertEq(lightingScope, "parking-lighting");
        assertEq(d.tokenA.balanceOf(address(d.issuer)), 360_000);
        assertEq(d.clock.timestamp(), 1798761600);
        assertEq(d.tokenA.allowance(address(0xD2), address(d.issuer)), 0);
        VoucherClaims.Claim memory held = d.issuer.getClaim(address(0x302), 0, 202610);
        VoucherClaims.Claim memory rejected = d.issuer.getClaim(address(0x303), 1, 202610);
        assertEq(uint256(held.status), uint256(VoucherClaims.ClaimStatus.Held));
        assertEq(held.amount, 0);
        assertEq(uint256(rejected.status), uint256(VoucherClaims.ClaimStatus.Rejected));
        assertEq(rejected.amount, 0);
        assertTrue(d.vault.getRequest(2).paid);
        assertTrue(d.vault.getRequest(3).paid);
        assertFalse(d.vault.getRequest(4).paid);
        assertFalse(d.vault.getRequest(5).paid);
        assertEq(d.vault.precheckExecution(BANK_A, 4), ScopeNotAllowed.selector);
        assertEq(d.vault.precheckExecution(BANK_A, 5), VoucherExpired.selector);
        assertEq(
            d.vault
                .precheckRequest(
                    address(0xD0), 1, address(0x203), "lighting", SettlementVault.PaymentSource.Voucher
                ),
            VoucherExpired.selector
        );
    }

    function _assertBankConnections(Deploy.Deployment memory d) private view {
        assertEq(d.wholesale.settlement(), address(d.settlement));
        assertEq(address(d.settlement.wholesale()), address(d.wholesale));
        MockDepositToken[5] memory tokens = [d.tokenH, d.tokenA, d.tokenB, d.tokenC, d.tokenD];
        address[5] memory banks = [BANK_H, BANK_A, BANK_B, BANK_C, BANK_D];
        for (uint256 i; i < tokens.length; ++i) {
            assertTrue(d.wholesale.banks(banks[i]));
            assertEq(tokens[i].bank(), banks[i]);
            assertEq(address(tokens[i].wholesale()), address(d.wholesale));
            assertEq(d.settlement.tokenOf(banks[i]), address(tokens[i]));
            assertEq(tokens[i].settlement(), address(d.settlement));
        }
        assertEq(address(d.vault.token()), address(d.tokenH));
        assertEq(address(d.issuer.token()), address(d.tokenA));
        assertEq(address(d.vault.voucherIssuer()), address(d.issuer));
        assertEq(d.vault.parkingScope(), "building");
        assertTrue(d.issuer.registeredVault(address(d.vault)));
        assertEq(d.issuer.returnWallet(), address(0xD2));
        assertTrue(d.tokenH.registered(address(d.vault)));
        assertTrue(d.tokenA.registered(address(d.issuer)));
        assertTrue(d.tokenA.registered(address(0xD2)));
        assertTrue(d.tokenA.registered(address(0x302)));
        assertTrue(d.tokenA.registered(address(0x303)));
        assertTrue(d.tokenB.registered(address(0x200)));
        assertTrue(d.tokenB.registered(address(0x202)));
        assertTrue(d.tokenC.registered(address(0x201)));
        assertTrue(d.tokenD.registered(address(0x203)));
        assertTrue(d.issuer.allowedScope(0, "parking-maintenance"));
        assertFalse(d.issuer.allowedScope(0, "parking-lighting"));
        assertFalse(d.issuer.allowedScope(0, "building"));
        assertTrue(d.issuer.allowedScope(1, "parking-lighting"));
        assertFalse(d.issuer.allowedScope(1, "parking-maintenance"));
        assertFalse(d.issuer.allowedScope(1, "building"));
    }

    function _signerNonces() private view returns (uint64[25] memory nonces) {
        address[17] memory roles = [
            address(0xD1),
            address(0xC0),
            BANK_H,
            BANK_A,
            BANK_B,
            BANK_C,
            BANK_D,
            address(0xF0),
            address(0xD0),
            address(0xE0),
            address(0x200),
            address(0xD2),
            address(0x201),
            address(0x203),
            address(0x202),
            address(0x302),
            address(0x303)
        ];
        for (uint256 i; i < roles.length; ++i) {
            nonces[i] = vm.getNonce(roles[i]);
        }
        for (uint256 i; i < 8; ++i) {
            // Eight fixture resident addresses fit uint160.
            // forge-lint: disable-next-line(unsafe-typecast)
            nonces[roles.length + i] = vm.getNonce(address(uint160(0x101 + i)));
        }
    }

    function _assertTransactionCounts(uint64[25] memory beforeNonces, uint256[25] memory expected)
        private
        view
    {
        uint64[25] memory afterNonces = _signerNonces();
        for (uint256 i; i < expected.length; ++i) {
            assertEq(
                afterNonces[i] - beforeNonces[i], expected[i], string.concat("signer index ", vm.toString(i))
            );
        }
    }
}
