from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from web3 import Web3

from app.actions import ACTION_SPECS

ABI_FILES = {
    "BuildingGovernance": "BuildingGovernance.json",
    "SettlementVault": "SettlementVault.json",
    "VoucherIssuer": "VoucherIssuer.json",
    "MockDepositToken": "MockDepositToken.json",
    "MockWholesaleCBDC": "MockWholesaleCBDC.json",
    "InterbankSettlement": "InterbankSettlement.json",
    "DemoClock": "DemoClock.json",
}

DEPLOYMENT_CONTRACTS = {
    "BuildingGovernance": "BuildingGovernance",
    "SettlementVault": "SettlementVault",
    "VoucherIssuer": "VoucherIssuer",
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
        "voucherIssuer",
        "clock",
        "platform",
        "bank",
        "representative",
        "requestPayment",
        "executePayment",
        "precheckRequest",
        "precheckExecution",
    },
    "VoucherIssuer": {
        "token",
        "settlement",
        "clock",
        "platform",
        "district",
        "bank",
        "registeredVault",
        "voucherBalance",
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
REQUIRED_EVENTS = {"SettlementVault": {"PaymentRequested"}}

# Errors.sol declarations used by selector-returning prechecks and assembly revert.
# Solidity's generated ABI omits these errors when no typed revert references them.
PRECHECK_ERROR_NAMES = (
    "ApprovalsMissing", "CommitmentMissing", "InsufficientVoucherBalance",
    "MinimumOpenSpacesNotMet", "MonthlyLimit", "ScopeNotAllowed",
    "UnregisteredRecipient", "UsageBelowThreshold",
)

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
    "InsufficientVoucherBalance": "INSUFFICIENT_VOUCHER_BALANCE",
    "MinimumOpenSpacesNotMet": "MINIMUM_OPEN_SPACES_NOT_MET",
    "ScopeNotAllowed": "SCOPE_NOT_ALLOWED",
    "UsageBelowThreshold": "USAGE_BELOW_THRESHOLD",
    "VoucherExpired": "VOUCHER_EXPIRED",
    "PolicyMissing": "POLICY_MISSING",
    "BudgetExceeded": "BUDGET_EXCEEDED",
    "AlreadyIssued": "ALREADY_ISSUED",
    "DuplicateRecord": "DUPLICATE_RECORD",
    "NotExpired": "NOT_EXPIRED",
    "EmptyVoucherBalance": "EMPTY_VOUCHER_BALANCE",
    "EmptyBudget": "EMPTY_BUDGET",
}


class RegistryError(ValueError):
    pass


def _checksum_address(value: object, label: str) -> str:
    if not isinstance(value, str) or not Web3.is_address(value):
        raise RegistryError(f"deployment {label} is not a valid address")
    address = Web3.to_checksum_address(value)
    if int(address, 16) == 0:
        raise RegistryError(f"deployment {label} cannot be the zero address")
    return address


@dataclass(frozen=True)
class ContractRegistry:
    network: str
    chain_id: int
    addresses: dict[str, str]
    roles: dict[str, str]
    abis: dict[str, list[dict[str, Any]]]
    write_enabled: bool

    @property
    def parking_token(self) -> str:
        return "MockDepositTokenH" if "MockDepositTokenH" in self.addresses else "MockDepositToken"

    @property
    def parking_bank_role(self) -> str:
        return "bankH" if "MockDepositTokenH" in self.addresses else "bankA"

    def token_for_bank(self, bank: str) -> str:
        for suffix in ("A", "B", "C", "D", "H"):
            name = "MockDepositToken" if suffix == "A" else "MockDepositToken" + suffix
            if name in self.addresses and self.roles.get("bank" + suffix, "").lower() == bank.lower():
                return name
        raise RegistryError("payment bank has no configured token")

    @classmethod
    def load(
        cls,
        deployment_file: Path,
        *,
        expected_chain_id: int,
        abi_root: Path | None = None,
    ) -> ContractRegistry:
        try:
            manifest = json.loads(deployment_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise RegistryError("deployment manifest is unavailable or invalid") from exc
        if not isinstance(manifest, dict):
            raise RegistryError("deployment manifest must be a JSON object")
        if manifest.get("chainId") != expected_chain_id or expected_chain_id != 91342:
            raise RegistryError("deployment manifest chain ID must be 91342")

        raw_contracts = manifest.get("contracts")
        if not isinstance(raw_contracts, dict):
            raise RegistryError("deployment manifest has no contracts map")
        addresses = {
            key: _checksum_address(raw_contracts.get(manifest_key), manifest_key)
            for key, manifest_key in DEPLOYMENT_CONTRACTS.items()
        }
        multibank = "MockDepositToken (은행 H)" in raw_contracts
        if multibank:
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
        if multibank:
            required_five = set("deployer centralBank bankH bankA bankB bankC bankD platform representative operator vendor district paintingVendor lightingVendor rentalVendor building2 building3".split()) | {f"owner{i}" for i in range(1, 9)}
            missing_roles |= required_five.difference(roles)
            if set(roles) != required_five or len(set(roles.values())) != 25:
                raise RegistryError("five-bank deployment requires 25 distinct role addresses")
        if missing_roles:
            raise RegistryError("deployment manifest is missing required role addresses")

        root = abi_root or Path(__file__).resolve().parents[1] / "contracts-main" / "abi"
        abis: dict[str, list[dict[str, Any]]] = {}
        for contract_name, file_name in ABI_FILES.items():
            try:
                abi = json.loads((root / file_name).read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as exc:
                raise RegistryError(f"ABI for {contract_name} is unavailable or invalid") from exc
            if not isinstance(abi, list) or not all(isinstance(item, dict) for item in abi):
                raise RegistryError(f"ABI for {contract_name} must be a JSON array")
            abis[contract_name] = abi

        for action, spec in ACTION_SPECS.items():
            if action == "record_agreement" and not multibank:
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
            write_enabled=manifest.get("writeEnabled") is True,
        )

    def address_for(self, contract_name: str) -> str:
        try:
            return self.addresses[contract_name]
        except KeyError as exc:
            raise RegistryError(f"unknown contract {contract_name}") from exc

    def abi_for(self, contract_name: str) -> list[dict[str, Any]]:
        if contract_name.startswith("MockDepositToken"):
            contract_name = "MockDepositToken"
        try:
            return self.abis[contract_name]
        except KeyError as exc:
            raise RegistryError(f"unknown contract ABI {contract_name}") from exc

    def error_by_selector(self) -> dict[bytes, tuple[str, str | None]]:
        results: dict[bytes, tuple[str, str | None]] = {
            bytes(Web3.keccak(text=f"{name}()")[:4]): (name, REASON_CODES[name])
            for name in PRECHECK_ERROR_NAMES
        }
        for abi in self.abis.values():
            for item in abi:
                if item.get("type") != "error":
                    continue
                inputs = item.get("inputs", [])
                signature = f"{item['name']}({','.join(value['type'] for value in inputs)})"
                selector = bytes(Web3.keccak(text=signature)[:4])
                results[selector] = (item["name"], REASON_CODES.get(item["name"]))
        return results
