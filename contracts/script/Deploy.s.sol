// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";
import {LocalKitSignerScript} from "./LocalKitSigners.s.sol";
import {DemoClock} from "../src/DemoClock.sol";
import {BuildingGovernance} from "../src/BuildingGovernance.sol";
import {MockWholesaleCBDC} from "../src/MockWholesaleCBDC.sol";
import {MockDepositToken} from "../src/MockDepositToken.sol";
import {InterbankSettlement} from "../src/InterbankSettlement.sol";
import {GrantPrograms} from "../src/GrantPrograms.sol";
import {IGrantIssuer} from "../src/IGrantIssuer.sol";
import {GrantIssuer} from "../src/GrantIssuer.sol";
import {SettlementVault} from "../src/SettlementVault.sol";

/// @notice Mock for demonstration: deploys with separately supplied party signers.
contract Deploy is LocalKitSignerScript {
    error ChainNotAllowed();
    error MissingParty();

    struct Deployment {
        DemoClock clock;
        MockWholesaleCBDC wholesale;
        MockDepositToken tokenH;
        MockDepositToken tokenA;
        MockDepositToken tokenB;
        MockDepositToken tokenC;
        MockDepositToken tokenD;
        InterbankSettlement settlement;
        BuildingGovernance governance;
        SettlementVault vault;
        GrantIssuer issuer;
    }

    struct Parties {
        address deployer;
        address centralBank;
        address bankH;
        address bankA;
        address bankB;
        address bankC;
        address bankD;
        address platform;
        address representative;
        address operator;
        address vendor;
        address district;
        address returnWallet;
        address paintingVendor;
        address lightingVendor;
        address rentalVendor;
        address building2;
        address building3;
        address[] owners;
    }

    function run() external returns (Deployment memory d) {
        if (vm.envUint("DEPLOY_CHAIN_ID") != block.chainid) revert ChainNotAllowed();
        _rememberLocalKitSigners();
        Parties memory p = _parties();
        uint256[] memory weights = vm.envUint("OWNER_WEIGHTS", ",");
        uint256 start = vm.envUint("CLOCK_START");
        uint256 wholesaleH = vm.envUint("WHOLESALE_H");
        uint256 wholesaleA = vm.envUint("WHOLESALE_A");
        vm.startBroadcast(p.deployer);
        d.clock = new DemoClock(p.operator, start);
        d.wholesale = new MockWholesaleCBDC(p.centralBank);
        vm.stopBroadcast();
        vm.startBroadcast(p.centralBank);
        d.wholesale.registerBank(p.bankH);
        d.wholesale.registerBank(p.bankA);
        d.wholesale.registerBank(p.bankB);
        d.wholesale.registerBank(p.bankC);
        d.wholesale.registerBank(p.bankD);
        d.wholesale.issueWholesale(p.bankH, wholesaleH);
        d.wholesale.issueWholesale(p.bankA, wholesaleA);
        vm.stopBroadcast();
        vm.startBroadcast(p.deployer);
        d.tokenH = new MockDepositToken(p.bankH, d.wholesale);
        d.tokenA = new MockDepositToken(p.bankA, d.wholesale);
        d.tokenB = new MockDepositToken(p.bankB, d.wholesale);
        d.tokenC = new MockDepositToken(p.bankC, d.wholesale);
        d.tokenD = new MockDepositToken(p.bankD, d.wholesale);
        d.settlement = new InterbankSettlement(d.wholesale);
        MockDepositToken[5] memory tokens = [d.tokenH, d.tokenA, d.tokenB, d.tokenC, d.tokenD];
        for (uint256 i; i < tokens.length; ++i) {
            d.settlement.registerToken(tokens[i]);
        }
        d.wholesale.wireSettlement(address(d.settlement));
        for (uint256 i; i < tokens.length; ++i) {
            tokens[i].wireSettlement(address(d.settlement));
        }
        d.governance = new BuildingGovernance(p.representative, p.owners, weights, d.clock);
        d.vault = new SettlementVault(d.tokenH, d.settlement, d.governance, p.platform);
        d.governance.bindVault(address(d.vault), p.bankH, p.platform);
        vm.stopBroadcast();
        vm.startBroadcast(p.bankH);
        d.tokenH.registerCustomer(address(d.vault));
        vm.stopBroadcast();
        _register(d.tokenB, p.vendor, p.bankB);
        _deployGrants(d, p);
        console2.log("GrantIssuer", address(d.issuer));
        console2.log("DemoClock", address(d.clock));
        console2.log("MockWholesaleCBDC", address(d.wholesale));
        console2.log("MockDepositToken H", address(d.tokenH));
        console2.log("MockDepositToken A", address(d.tokenA));
        console2.log("MockDepositToken B", address(d.tokenB));
        console2.log("MockDepositToken C", address(d.tokenC));
        console2.log("MockDepositToken D", address(d.tokenD));
        console2.log("InterbankSettlement", address(d.settlement));
        console2.log("BuildingGovernance", address(d.governance));
        console2.log("SettlementVault", address(d.vault));
    }

    function _parties() private view returns (Parties memory p) {
        p.deployer = vm.envAddress("DEPLOYER");
        p.centralBank = vm.envAddress("CENTRAL_BANK");
        p.bankH = vm.envAddress("BANK_H");
        p.bankA = vm.envAddress("BANK_A");
        p.bankB = vm.envAddress("BANK_B");
        p.bankC = vm.envAddress("BANK_C");
        p.bankD = vm.envAddress("BANK_D");
        p.platform = vm.envAddress("PLATFORM");
        p.representative = vm.envAddress("REPRESENTATIVE");
        p.operator = vm.envAddress("OPERATOR");
        p.vendor = vm.envAddress("VENDOR");
        p.district = vm.envAddress("DISTRICT");
        p.returnWallet = vm.envAddress("RETURN_WALLET");
        p.paintingVendor = vm.envAddress("PAINTING_VENDOR");
        p.lightingVendor = vm.envAddress("LIGHTING_VENDOR");
        p.rentalVendor = vm.envAddress("RENTAL_VENDOR");
        p.building2 = vm.envAddress("BUILDING_2");
        p.building3 = vm.envAddress("BUILDING_3");
        p.owners = vm.envAddress("OWNERS", ",");
        address[17] memory roles = [
            p.deployer,
            p.centralBank,
            p.bankH,
            p.bankA,
            p.bankB,
            p.bankC,
            p.bankD,
            p.platform,
            p.representative,
            p.operator,
            p.vendor,
            p.district,
            p.paintingVendor,
            p.lightingVendor,
            p.rentalVendor,
            p.building2,
            p.building3
        ];
        address[] memory parties = new address[](roles.length + p.owners.length);
        for (uint256 i; i < roles.length; ++i) {
            parties[i] = roles[i];
        }
        for (uint256 i; i < p.owners.length; ++i) {
            parties[roles.length + i] = p.owners[i];
        }
        if (p.returnWallet == address(0)) revert MissingParty();
        for (uint256 i; i < parties.length; ++i) {
            if (p.returnWallet != p.district && p.returnWallet == parties[i]) revert MissingParty();
            if (parties[i] == address(0)) revert MissingParty();
            for (uint256 j; j < i; ++j) {
                if (parties[i] == parties[j]) revert MissingParty();
            }
        }
    }

    function _deployGrants(Deployment memory d, Parties memory p) private {
        GrantPrograms.ProgramInput memory operating = _program("OPERATING_");
        GrantPrograms.ProgramInput memory incentive = _program("INCENTIVE_");
        vm.startBroadcast(p.deployer);
        d.issuer = new GrantIssuer(
            GrantPrograms.Config(p.district, p.platform, d.tokenA, d.settlement, d.clock, p.returnWallet),
            operating,
            incentive
        );
        d.issuer.wireVault(address(d.vault));
        d.vault.wireGrantIssuerWithParkingScope(IGrantIssuer(address(d.issuer)), vm.envBytes32("SCOPE"));
        vm.stopBroadcast();
        vm.startBroadcast(p.bankA);
        d.tokenA.registerCustomer(address(d.issuer));
        vm.stopBroadcast();
        _register(d.tokenA, p.district, p.bankA);
        if (p.returnWallet != p.district) _register(d.tokenA, p.returnWallet, p.bankA);
        _register(d.tokenA, p.building2, p.bankA);
        _register(d.tokenA, p.building3, p.bankA);
        _register(d.tokenC, p.paintingVendor, p.bankC);
        _register(d.tokenD, p.lightingVendor, p.bankD);
        _register(d.tokenB, p.rentalVendor, p.bankB);
    }

    function _program(string memory prefix) private view returns (GrantPrograms.ProgramInput memory) {
        return GrantPrograms.ProgramInput(
            vm.envUint(string.concat(prefix, "MIN_SPACES")),
            vm.envUint(string.concat(prefix, "RATE")),
            vm.envUint(string.concat(prefix, "THRESHOLD_BPS")),
            vm.envUint(string.concat(prefix, "CAP")),
            vm.envBytes32(string.concat(prefix, "SCOPES"), ","),
            vm.envUint(string.concat(prefix, "EXPIRY"))
        );
    }

    function _register(MockDepositToken token, address customer, address bank) private {
        vm.startBroadcast(customer);
        token.applyToBank();
        vm.stopBroadcast();
        vm.startBroadcast(bank);
        token.registerCustomer(customer);
        vm.stopBroadcast();
    }
}
