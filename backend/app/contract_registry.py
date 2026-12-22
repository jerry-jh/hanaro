from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from web3 import Web3

from app.actions import ACTION_SPECS
from app.config import DEFAULT_CONTRACT_ROOT

ABI_FILES = {
    "BuildingGovernance": "BuildingGovernance.json",
    "SettlementVault": "SettlementVault.json",
    "GrantIssuer": "GrantIssuer.json",
    "MockDepositToken": "MockDepositToken.json",
    "MockWholesaleCBDC": "MockWholesaleCBDC.json",
    "InterbankSettlement": "InterbankSettlement.json",
    "DemoClock": "DemoClock.json",
}

DEPLOYMENT_CONTRACTS = {
    "BuildingGovernance": "BuildingGovernance",
    "SettlementVault": "SettlementVault",
    "GrantIssuer": "GrantIssuer",
    "MockDepositToken": "MockDepositToken (은행 A)",
    "MockDepositTokenB": "MockDepositToken (은행 B)",
    "MockWholesaleCBDC": "MockWholesaleCBDC",
    "InterbankSettlement": "InterbankSettlement",
    "DemoClock": "DemoClock",
}

PRECHECKS = {
    "request_payment": "precheckRequest",
    "execute_payment": "precheckExecution",
    "approve_claim": "precheckApproval",
}

REQUIRED_FUNCTIONS = {
    "BuildingGovernance": {
        "representative",
        "clock",
        "ownerCount",
        "owners",
        "vault",
        "bank",
        "platform",
    },
    "SettlementVault": {
        "token",
        "settlement",
        "governance",
        "grantIssuer",
        "clock",
        "platform",
        "bank",
        "representative",
        "requestPayment",
        "executePayment",
        "precheckRequest",
        "precheckExecution",
    },
    "GrantIssuer": {
        "token",
        "settlement",
        "clock",
        "platform",
        "district",
        "bank",
        "registeredVault",
        "grantBalance",
        "precheckApproval",
    },
    "MockDepositToken": {
        "bank",
        "wholesale",
        "settlement",
        "balanceOf",
        "approve",
        "convertSettlement",
    },
    "MockWholesaleCBDC": {"centralBank", "settlement", "banks"},
    "InterbankSettlement": {"wholesale", "tokenOf"},
    "DemoClock": {"operator", "timestamp", "period"},
}
REQUIRED_EVENTS = {
    "SettlementVault": {"PaymentRequested"},
    "GrantIssuer": {"GrantIssued", "GrantSpent", "GrantReturned"},
}

REASON_CODES = {
    "VotesAlreadyCast": "VOTES_ALREADY_CAST",
    "ForbiddenRole": "FORBIDDEN_ROLE",
    "DuplicateSettlement": "DUPLICATE_SETTLEMENT",
    "SettlementMissing": "SETTLEMENT_MISSING",
    "AlreadyConverted": "ALREADY_CONVERTED",
    "SettlementAmountMismatch": "SETTLEMENT_FAILED",
    "InsufficientWholesale": "SETTLEMENT_FAILED",
    "InvalidAmount": "INVALID_AMOUNT",
    "UnregisteredRecipient": "UNREGISTERED_RECIPIENT",
    "MonthlyLimit": "MONTHLY_LIMIT",
    "InsufficientBalance": "INSUFFICIENT_BALANCE",
    "RequestMissing": "REQUEST_MISSING",
    "AlreadyPaid": "ALREADY_PAID",
    "ServiceIncomplete": "SERVICE_INCOMPLETE",
    "ApprovalsMissing": "APPROVALS_MISSING",
    "DuplicateApproval": "DUPLICATE_APPROVAL",
    "CommitmentMissing": "COMMITMENT_MISSING",
    "InsufficientGrantBalance": "INSUFFICIENT_VOUCHER_BALANCE",
    "MinimumOpenSpacesNotMet": "MINIMUM_OPEN_SPACES_NOT_MET",
    "ScopeNotAllowed": "SCOPE_NOT_ALLOWED",
    "UsageBelowThreshold": "USAGE_BELOW_THRESHOLD",
    "GrantExpired": "VOUCHER_EXPIRED",
    "PolicyMissing": "POLICY_MISSING",
    "BudgetExceeded": "BUDGET_EXCEEDED",
    "IssuanceHeld": "ISSUANCE_HELD",
    "AlreadyIssued": "ALREADY_ISSUED",
    "DuplicateRecord": "DUPLICATE_RECORD",
    "NotExpired": "NOT_EXPIRED",
    "EmptyGrantBalance": "EMPTY_VOUCHER_BALANCE",
    "EmptyBudget": "EMPTY_BUDGET",
}


class RegistryError(ValueError):
    pass


@dataclass(frozen=True)
class Bank:
    letter: str
    name: str
    role: str
    token: str


@dataclass(frozen=True)
class Building:
    name: str
    kind: str
    bank: str
    wallet: str
    governance: str


def _checksum_address(value: object, label: str) -> str:
    if not isinstance(value, str) or not Web3.is_address(value):
        raise RegistryError(f"deployment {label} is not a valid address")
    address = Web3.to_checksum_address(value)
    if int(address, 16) == 0:
        raise RegistryError(f"deployment {label} cannot be the zero address")
    return address


def _label(value: object, label: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise RegistryError(f"deployment {label} must be a non-empty string")
    return value


def _token_name(letter: str) -> str:
    return "MockDepositToken" if letter == "A" else "MockDepositToken" + letter


LEGACY_BANKS = {
    "H": "주차수익 은행",
    "A": "지원 재원 은행",
    "B": "청소·임대업체 은행",
    "C": "도색업체 은행",
    "D": "조명업체 은행",
}
LEGACY_VENDORS = {"vendor": "bankB", "paintingVendor": "bankC", "lightingVendor": "bankD", "rentalVendor": "bankB"}


@dataclass(frozen=True)
class ContractRegistry:
    network: str
    chain_id: int
    addresses: dict[str, str]
    roles: dict[str, str]
    abis: dict[str, list[dict[str, Any]]]
    error_abi: list[dict[str, Any]]
    write_enabled: bool
    deployment_hash: str
    deployment_block: int | None = None
    banks: dict[str, Bank] = field(default_factory=dict)
    buildings: dict[str, Building] = field(default_factory=dict)
    default_building_id: str | None = None
    vendor_banks: dict[str, str] = field(default_factory=dict)
    scenario_period: int | None = None
    rejected_recipient: str | None = None

    @property
    def supports_agreement(self) -> bool:
        return bool(self.buildings or "MockDepositTokenH" in self.addresses)

    @property
    def parking_token(self) -> str:
        return _token_name(self.parking_bank_role[-1])

    @property
    def parking_bank_role(self) -> str:
        if self.default_building_id is not None:
            return self.buildings[self.default_building_id].bank
        return "bankH" if "MockDepositTokenH" in self.addresses else "bankA"

    def token_for_bank(self, bank: str) -> str:
        for role, metadata in self.banks.items():
            if self.roles[role].lower() == bank.lower():
                return _token_name(metadata.letter)
        raise RegistryError("payment bank has no configured token")

    def parking_bank_for(self, building_id: str) -> str:
        if self.buildings:
            return self.buildings[building_id].bank
        return self.parking_bank_role

    def parking_token_for(self, building_id: str) -> str:
        return _token_name(self.parking_bank_for(building_id)[-1])

    def building_contract(self, building_id: str, contract: str) -> str:
        if contract not in ("SettlementVault", "BuildingGovernance") or not self.buildings:
            return contract
        building = self.buildings[building_id]
        address = building.wallet if contract == "SettlementVault" else building.governance
        return next(name for name, configured in self.addresses.items() if address == configured)

    def wallet_for_building(self, building_id: str) -> str:
        return self.address_for(self.building_contract(building_id, "SettlementVault"))

    def owner_addresses(self, building_id: str) -> tuple[str, ...]:
        if not self.buildings or building_id == self.default_building_id:
            return tuple(self.roles[f"owner{index}"] for index in range(1, 9))
        prefix = building_id.replace("-", "") + "Owner"
        return tuple(address for role, address in sorted(self.roles.items()) if role.startswith(prefix))

    @classmethod
    def load(
        cls,
        deployment_file: Path,
        *,
        expected_chain_id: int,
        abi_root: Path | None = None,
    ) -> ContractRegistry:
        try:
            manifest_bytes = deployment_file.read_bytes()
            manifest = json.loads(manifest_bytes.decode("utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise RegistryError("deployment manifest is unavailable or invalid") from exc
        if not isinstance(manifest, dict):
            raise RegistryError("deployment manifest must be a JSON object")
        if manifest.get("chainId") != expected_chain_id or expected_chain_id != 91342:
            raise RegistryError("deployment manifest chain ID must be 91342")
        deployment_block = manifest.get("deploymentBlock")
        if "deploymentBlock" in manifest and (type(deployment_block) is not int or deployment_block < 0):
            raise RegistryError("deploymentBlock must be a non-negative integer")

        raw_contracts = manifest.get("contracts")
        if not isinstance(raw_contracts, dict):
            raise RegistryError("deployment manifest has no contracts map")
        if "GrantIssuer" not in raw_contracts and "VoucherIssuer" in raw_contracts:
            raise RegistryError(
                "legacy VoucherIssuer deployment is unsupported. Set CHAIN_DEPLOYMENT_FILE to "
                "../contracts/deployments/giwa-sepolia-grant.json for evidence or "
                "../contracts/deployments/giwa-sepolia-grant-integration.json for integration."
            )
        addresses = {
            key: _checksum_address(raw_contracts.get(manifest_key), manifest_key)
            for key, manifest_key in DEPLOYMENT_CONTRACTS.items()
        }
        deck = "banks" in manifest or "buildings" in manifest
        multibank = "MockDepositToken (은행 H)" in raw_contracts
        if multibank and not deck:
            for suffix in ("H", "C", "D"):
                addresses["MockDepositToken" + suffix] = _checksum_address(
                    raw_contracts.get(f"MockDepositToken (은행 {suffix})"), f"token {suffix}")
            if len(raw_contracts) != 11 or len(set(addresses.values())) != 11:
                raise RegistryError("five-bank deployment requires 11 distinct contract addresses")

        raw_roles = manifest.get("roles")
        if not isinstance(raw_roles, dict):
            raise RegistryError("deployment manifest has no roles map")
        roles = {
            role: _checksum_address(address, f"role {role}")
            for role, address in raw_roles.items()
        }
        required_roles = {
            "centralBank",
            "bankA",
            "bankB",
            "platform",
            "representative",
            "operator",
            "district",
            *(f"owner{index}" for index in range(1, 9)),
        }
        missing_roles = required_roles.difference(roles)
        if multibank and not deck:
            required_five = set("deployer centralBank bankH bankA bankB bankC bankD platform representative operator vendor district paintingVendor lightingVendor rentalVendor building2 building3".split()) | {f"owner{i}" for i in range(1, 9)}
            missing_roles |= required_five.difference(roles)
            if set(roles) != required_five or len(set(roles.values())) != 25:
                raise RegistryError("five-bank deployment requires 25 distinct role addresses")
        if missing_roles:
            raise RegistryError("deployment manifest is missing required role addresses")

        banks = {
            "bank" + letter: Bank(letter, letter + "은행", role, addresses[_token_name(letter)])
            for letter, role in LEGACY_BANKS.items() if _token_name(letter) in addresses
        }
        buildings = {}
        default_building = None
        vendor_banks = {vendor: bank for vendor, bank in LEGACY_VENDORS.items() if vendor in roles and bank in banks}
        scenario_period = None
        rejected_recipient = None
        if deck:
            banks, buildings, default_building, vendor_banks = _load_topology(manifest, raw_contracts, addresses, roles)
            scenario_period = manifest.get("scenarioPeriod")
            if scenario_period is not None and (type(scenario_period) is not int
                    or not 2000 <= scenario_period // 100 <= 9999 or not 1 <= scenario_period % 100 <= 12):
                raise RegistryError("scenarioPeriod must use YYYYMM with a valid calendar month")
            if "rejectedRecipient" in manifest:
                rejected_recipient = _checksum_address(manifest["rejectedRecipient"], "rejectedRecipient")

        root = abi_root or DEFAULT_CONTRACT_ROOT / "abi"
        abis: dict[str, list[dict[str, Any]]] = {}
        for contract_name, file_name in {**ABI_FILES, "Errors": "Errors.json"}.items():
            try:
                abi = json.loads((root / file_name).read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as exc:
                raise RegistryError(f"ABI for {contract_name} is unavailable or invalid") from exc
            if not isinstance(abi, list) or not all(isinstance(item, dict) for item in abi):
                raise RegistryError(f"ABI for {contract_name} must be a JSON array")
            abis[contract_name] = abi
        error_abi = abis.pop("Errors")

        for action, spec in ACTION_SPECS.items():
            if action == "record_agreement" and not (multibank or deck):
                continue
            contract_name = "MockDepositToken" if spec.contract == "MockDepositToken" else spec.contract
            if contract_name not in abis:
                raise RegistryError(f"action {action} references an unknown ABI")
            matches = [
                item
                for item in abis[contract_name]
                if item.get("type") == "function" and item.get("name") == spec.function
            ]
            if len(matches) != 1:
                raise RegistryError(
                    f"action {action} does not resolve to exactly one ABI function"
                )

        for action, function_name in PRECHECKS.items():
            spec = ACTION_SPECS[action]
            if not any(
                item.get("type") == "function" and item.get("name") == function_name
                for item in abis[spec.contract]
            ):
                raise RegistryError(f"ABI does not contain required precheck {function_name}")
        for contract_name, function_names in REQUIRED_FUNCTIONS.items():
            available = {
                item.get("name")
                for item in abis[contract_name]
                if item.get("type") == "function"
            }
            if not function_names.issubset(available):
                raise RegistryError(f"ABI for {contract_name} is missing required functions")
        for contract_name, event_names in REQUIRED_EVENTS.items():
            available_events = {
                item.get("name")
                for item in abis[contract_name]
                if item.get("type") == "event"
            }
            if not event_names.issubset(available_events):
                raise RegistryError(f"ABI for {contract_name} is missing required events")

        return cls(
            network=str(manifest.get("network", "")),
            chain_id=expected_chain_id,
            addresses=addresses,
            roles=roles,
            abis=abis,
            error_abi=error_abi,
            write_enabled=manifest.get("writeEnabled") is True,
            deployment_hash=hashlib.sha256(manifest_bytes).hexdigest(),
            deployment_block=deployment_block,
            banks=banks,
            buildings=buildings,
            default_building_id=default_building,
            vendor_banks=vendor_banks,
            scenario_period=scenario_period,
            rejected_recipient=rejected_recipient,
        )

    def address_for(self, contract_name: str) -> str:
        try:
            return self.addresses[contract_name]
        except KeyError as exc:
            raise RegistryError(f"unknown contract {contract_name}") from exc

    def abi_for(self, contract_name: str) -> list[dict[str, Any]]:
        if contract_name.startswith("MockDepositToken"):
            contract_name = "MockDepositToken"
        if contract_name.startswith(("SettlementVault", "BuildingGovernance")):
            contract_name = contract_name.split(" (", 1)[0]
        try:
            return self.abis[contract_name]
        except KeyError as exc:
            raise RegistryError(f"unknown contract ABI {contract_name}") from exc

    def error_by_selector(self) -> dict[bytes, tuple[str, str | None]]:
        # Errors.json includes selectors returned by prechecks which generated
        # contract ABIs can omit when there is no typed revert.
        results: dict[bytes, tuple[str, str | None]] = {}
        for abi in (self.error_abi, *self.abis.values()):
            for item in abi:
                if item.get("type") != "error":
                    continue
                inputs = item.get("inputs", [])
                signature = f"{item['name']}({','.join(value['type'] for value in inputs)})"
                selector = bytes(Web3.keccak(text=signature)[:4])
                results[selector] = (item["name"], REASON_CODES.get(item["name"]))
        return results


def _load_topology(manifest, raw_contracts, addresses, roles):
    raw_banks = manifest.get("banks")
    required_banks = {f"bank{letter}" for letter in "ABCDEFGH"}
    if not isinstance(raw_banks, dict) or raw_banks.keys() != required_banks:
        raise RegistryError("eight-bank deployment requires metadata for bankA through bankH")
    bank_addresses = {roles.get(role) for role in required_banks}
    if None in bank_addresses or len(bank_addresses) != 8:
        raise RegistryError("eight-bank deployment requires eight distinct bank role addresses")
    banks = {}
    for role, item in sorted(raw_banks.items()):
        letter = role[-1]
        if not isinstance(item, dict) or item.get("letter") != letter:
            raise RegistryError(f"invalid bank metadata for {role}")
        token = _checksum_address(item.get("token"), f"{role} token")
        manifest_key = f"MockDepositToken (은행 {letter})"
        if token != _checksum_address(raw_contracts.get(manifest_key), manifest_key):
            raise RegistryError(f"{role} token does not match contracts map")
        addresses[_token_name(letter)] = token
        banks[role] = Bank(letter, _label(item.get("name"), f"{role} name"),
                           _label(item.get("role"), f"{role} role"), token)

    raw_buildings = manifest.get("buildings")
    default = manifest.get("defaultBuilding")
    if (not isinstance(raw_buildings, dict) or raw_buildings.keys() != {"building-1", "building-2", "building-3"}
            or not isinstance(default, str) or default not in raw_buildings):
        raise RegistryError("eight-bank deployment requires three buildings and a default building")
    buildings = {}
    for index, (id_, item) in enumerate(sorted(raw_buildings.items()), 1):
        if not isinstance(item, dict) or not isinstance(item.get("bank"), str) or item["bank"] not in banks:
            raise RegistryError(f"invalid bank for {id_}")
        name = _label(item.get("name"), f"{id_} name")
        wallet = _checksum_address(item.get("wallet"), f"{id_} wallet")
        governance = _checksum_address(item.get("governance"), f"{id_} governance")
        suffix = "" if id_ == default else f" (건물 {index})"
        for prefix, address in (("SettlementVault", wallet), ("BuildingGovernance", governance)):
            key = prefix + suffix
            if _checksum_address(raw_contracts.get(key), key) != address:
                raise RegistryError(f"deployment {id_} {prefix} does not match contracts map")
            addresses[key] = address
        role = f"building{index}"
        if roles.get(role) != wallet:
            raise RegistryError(f"deployment role {role} does not match its vault")
        if id_ != default and not {role + "Representative", role + "Owner1", role + "Owner2"}.issubset(roles):
            raise RegistryError(f"deployment {id_} roles are incomplete")
        buildings[id_] = Building(name, _label(item.get("type"), f"{id_} type"), item["bank"], wallet, governance)
    if len({item.bank for item in buildings.values()}) != 3:
        raise RegistryError("each building requires its own bank")
    if len(raw_contracts) != 18 or len(set(addresses.values())) != 18:
        raise RegistryError("eight-bank deployment requires 18 distinct contract addresses")
    actor_addresses = [address for role, address in roles.items() if role not in {"building1", "building2", "building3"}]
    if len(set(actor_addresses)) != len(actor_addresses) or set(actor_addresses).intersection(addresses.values()):
        raise RegistryError("eight-bank deployment requires distinct role addresses separate from contracts")
    vendor_banks = manifest.get("vendorBanks")
    if (not isinstance(vendor_banks, dict) or vendor_banks.keys() != {"vendor", "paintingVendor", "lightingVendor"}
            or any(vendor not in roles or not isinstance(bank, str) or bank not in banks
                   for vendor, bank in vendor_banks.items())):
        raise RegistryError("eight-bank deployment requires valid vendor bank assignments")
    return banks, buildings, default, vendor_banks
