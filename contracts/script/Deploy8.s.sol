// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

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

/// @notice Deploy the deck topology with the bank and building bindings supplied by tools/deck8.py.
contract Deploy8 is LocalKitSignerScript {
    error ChainNotAllowed();
    error InvalidParties();

    struct Deployment {
        DemoClock clock;
        MockWholesaleCBDC wholesale;
        InterbankSettlement settlement;
        GrantIssuer issuer;
        MockDepositToken[8] tokens;
        BuildingGovernance[3] governances;
        SettlementVault[3] vaults;
    }

    uint256 internal constant CLOCK_START = 1795489200;
    uint256 internal constant GRANT_EXPIRY = 1798729199;
    bytes32 internal constant PARKING_SCOPE = "building";
    bytes32 internal constant OPERATING_SCOPE = "parking-maintenance";
    bytes32 internal constant INCENTIVE_SCOPE = "parking-lighting";

    struct Parties {
        address deployer;
        address centralBank;
        address district;
        address platform;
        address operator;
        address[] banks;
        address[] vendors;
        address[] representatives;
        address[][3] owners;
        uint256 districtBank;
        uint256[] buildingBanks;
        uint256[] vendorBanks;
    }

    function run() external returns (Deployment memory d) {
        if (vm.envUint("DECK8_CHAIN_ID") != block.chainid) revert ChainNotAllowed();
        _rememberLocalKitSigners();
        Parties memory p = _parties();

        vm.startBroadcast(p.deployer);
        d.clock = new DemoClock(p.operator, CLOCK_START);
        d.wholesale = new MockWholesaleCBDC(p.centralBank);
        vm.stopBroadcast();

        vm.startBroadcast(p.centralBank);
        for (uint256 i; i < p.banks.length; ++i) {
            d.wholesale.registerBank(p.banks[i]);
        }
        d.wholesale.issueWholesale(p.banks[p.districtBank], 500_000);
        d.wholesale.issueWholesale(p.banks[p.buildingBanks[1]], 500_000);
        vm.stopBroadcast();

        vm.startBroadcast(p.deployer);
        d.settlement = new InterbankSettlement(d.wholesale);
        d.wholesale.wireSettlement(address(d.settlement));
        for (uint256 i; i < d.tokens.length; ++i) {
            MockDepositToken token = new MockDepositToken(p.banks[i], d.wholesale);
            d.settlement.registerToken(token);
            token.wireSettlement(address(d.settlement));
            d.tokens[i] = token;
        }
        d.issuer = _createIssuer(d, p);
        for (uint256 i; i < d.vaults.length; ++i) {
            _createBuilding(d, p, i);
        }
        vm.stopBroadcast();

        MockDepositToken districtToken = d.tokens[p.districtBank];
        vm.broadcast(districtToken.bank());
        districtToken.registerCustomer(address(d.issuer));
        _register(districtToken, p.district);
        for (uint256 i; i < d.vaults.length; ++i) {
            MockDepositToken token = d.tokens[p.buildingBanks[i]];
            vm.broadcast(token.bank());
            token.registerCustomer(address(d.vaults[i]));
            _register(d.tokens[p.vendorBanks[i]], p.vendors[i]);
        }
    }

    function _createIssuer(Deployment memory d, Parties memory p) private returns (GrantIssuer) {
        bytes32[] memory operating = new bytes32[](1);
        bytes32[] memory incentive = new bytes32[](1);
        operating[0] = OPERATING_SCOPE;
        incentive[0] = INCENTIVE_SCOPE;
        return new GrantIssuer(
            GrantPrograms.Config(
                p.district, p.platform, d.tokens[p.districtBank], d.settlement, d.clock, p.district
            ),
            GrantPrograms.ProgramInput(1, 20_000, 0, 0, operating, GRANT_EXPIRY),
            GrantPrograms.ProgramInput(0, 10_000, 8000, 100_000, incentive, GRANT_EXPIRY)
        );
    }

    function _createBuilding(Deployment memory d, Parties memory p, uint256 i) private {
        uint256[] memory weights = new uint256[](p.owners[i].length);
        for (uint256 j; j < weights.length; ++j) {
            weights[j] = 1;
        }
        d.governances[i] = new BuildingGovernance(p.representatives[i], p.owners[i], weights, d.clock);
        MockDepositToken token = d.tokens[p.buildingBanks[i]];
        SettlementVault vault = new SettlementVault(token, d.settlement, d.governances[i], p.platform);
        d.vaults[i] = vault;
        d.governances[i].bindVault(address(vault), token.bank(), p.platform);
        d.issuer.wireVault(address(vault));
        vault.wireGrantIssuerWithParkingScope(IGrantIssuer(address(d.issuer)), PARKING_SCOPE);
    }

    function _register(MockDepositToken token, address customer) private {
        vm.broadcast(customer);
        token.applyToBank();
        vm.broadcast(token.bank());
        token.registerCustomer(customer);
    }

    function _parties() private view returns (Parties memory p) {
        p.deployer = vm.envAddress("DECK8_DEPLOYER");
        p.centralBank = vm.envAddress("DECK8_CENTRAL_BANK");
        p.district = vm.envAddress("DECK8_DISTRICT");
        p.platform = vm.envAddress("DECK8_PLATFORM");
        p.operator = vm.envAddress("DECK8_OPERATOR");
        p.banks = vm.envAddress("DECK8_BANKS", ",");
        p.vendors = vm.envAddress("DECK8_VENDORS", ",");
        p.representatives = vm.envAddress("DECK8_REPRESENTATIVES", ",");
        p.owners[0] = vm.envAddress("DECK8_OWNERS_1", ",");
        p.owners[1] = vm.envAddress("DECK8_OWNERS_2", ",");
        p.owners[2] = vm.envAddress("DECK8_OWNERS_3", ",");
        p.districtBank = vm.envUint("DECK8_DISTRICT_BANK");
        p.buildingBanks = vm.envUint("DECK8_BUILDING_BANKS", ",");
        p.vendorBanks = vm.envUint("DECK8_VENDOR_BANKS", ",");
        if (
            p.banks.length != 8 || p.vendors.length != 3 || p.representatives.length != 3
                || p.owners[0].length != 2 || p.owners[1].length != 8 || p.owners[2].length != 2
                || p.buildingBanks.length != 3 || p.vendorBanks.length != 3
        ) revert InvalidParties();

        address[31] memory parties;
        parties[0] = p.deployer;
        parties[1] = p.centralBank;
        parties[2] = p.district;
        parties[3] = p.platform;
        parties[4] = p.operator;
        for (uint256 i; i < p.banks.length; ++i) {
            parties[i + 5] = p.banks[i];
        }
        uint256 index = 19;
        for (uint256 i; i < p.vendors.length; ++i) {
            parties[i + 13] = p.vendors[i];
            parties[i + 16] = p.representatives[i];
            for (uint256 j; j < p.owners[i].length; ++j) {
                parties[index++] = p.owners[i][j];
            }
        }
        for (uint256 i; i < parties.length; ++i) {
            if (parties[i] == address(0)) revert InvalidParties();
            for (uint256 j; j < i; ++j) {
                if (parties[i] == parties[j]) revert InvalidParties();
            }
        }

        bool[8] memory bankUsed;
        _checkBank(bankUsed, p.districtBank);
        for (uint256 i; i < p.buildingBanks.length; ++i) {
            _checkBank(bankUsed, p.buildingBanks[i]);
            _checkBank(bankUsed, p.vendorBanks[i]);
        }
    }

    function _checkBank(bool[8] memory used, uint256 bank) private pure {
        if (bank >= used.length || used[bank]) revert InvalidParties();
        used[bank] = true;
    }
}
