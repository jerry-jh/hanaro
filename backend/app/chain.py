from __future__ import annotations

import json
from dataclasses import dataclass, field, replace
from functools import cached_property, partial
from threading import Lock
from typing import Any, Protocol

from eth_account import Account
from cryptography.fernet import Fernet
from requests.exceptions import RequestException
from sqlalchemy.exc import SQLAlchemyError
from web3 import Web3
from web3.exceptions import (
    ContractLogicError,
    MismatchedABI,
    TransactionNotFound,
    Web3Exception,
)
from web3.types import BlockData

from app.actions import ACTION_SPECS
from app.config import Settings
from app.contract_registry import ContractRegistry, RegistryError
from app.database import normalize_database_url
from app.models import ChainJob, Settlement
from app.rpc import ReadRetryHTTPProvider, batch_reads, rpc_lock
from app.schemas import LedgerBalance
from app.settlements import encode_settlement_id


GRANT_PROGRAM_STREAMS = {"GrantIssuer": ("ProgramConfigured", "ProgramScopeRegistered")}
PAYMENT_REFUSAL_GAS_LIMIT = 500_000
UNREGISTERED_RECIPIENT_SELECTOR = bytes(Web3.keccak(text="UnregisteredRecipient()")[:4])
PAYMENT_REFUSALS = {
    ("execute_payment", bytes(Web3.keccak(text="ApprovalsMissing()")[:4])):
        ("allow_approval_revert", "APPROVAL_REFUSAL_SUBMISSION"),
    ("execute_payment", bytes(Web3.keccak(text="ScopeNotAllowed()")[:4])):
        ("allow_scope_revert", "SCOPE_REFUSAL_SUBMISSION"),
    ("request_payment", UNREGISTERED_RECIPIENT_SELECTOR):
        ("allow_recipient_revert", "RECIPIENT_REFUSAL_SUBMISSION"),
}


class ChainUnavailable(Exception):
    pass


class ChainLogCacheUnavailable(ChainUnavailable):
    pass


class ChainMisconfigured(Exception):
    pass


class BuildingNotConfigured(Exception):
    pass


class ReadNotFound(Exception):
    pass


class ReadUnsupported(Exception):
    pass


class ReadWindowError(Exception):
    pass


class ReadEvidenceMissing(Exception):
    pass


class LedgerReader(Protocol):
    def health_status(self) -> str: ...

    def read_balances(self, building_id: str) -> LedgerSnapshot: ...


class SignerMisconfigured(Exception):
    pass


class ChainWriteDisabled(Exception):
    pass


class PrecheckFailed(Exception):
    def __init__(
        self,
        *,
        code: str,
        selector: bytes | None = None,
        error_name: str | None = None,
    ) -> None:
        super().__init__(code)
        self.code = code
        self.selector = selector
        self.error_name = error_name


@dataclass(frozen=True)
class LedgerSnapshot:
    block_number: int
    balances: list[LedgerBalance]


@dataclass(frozen=True)
class PrecheckResult:
    selector: bytes | None
    source: str
    gas_limit_override: int | None = None
    reason_code: str = "PRECHECK_PASSED"


@dataclass(frozen=True)
class SignedTransaction:
    raw_transaction: bytes = field(repr=False)
    tx_hash: bytes
    nonce: int


@dataclass(frozen=True)
class ReceiptSnapshot:
    status: int
    block_number: int
    block_hash: bytes
    confirmations: int
    receipt: dict[str, Any]
    events: list[dict[str, Any]]
    request_id: int | None
    revert_selector: bytes | None = None
    revert_name: str | None = None
    block_timestamp: int | None = None


@dataclass(frozen=True)
class ReadPoint:
    building_id: str
    block_number: int
    block_hash: bytes
    confirmations: int
    timestamp: int
    period: int


class Web3ChainGateway:
    def __init__(self, settings: Settings, web3: Web3 | None = None) -> None:
        if not settings.chain_rpc_url or not settings.chain_deployment_file:
            raise ChainMisconfigured("CHAIN_RPC_URL and CHAIN_DEPLOYMENT_FILE are required")
        if settings.chain_id != 91342:
            raise ChainMisconfigured("GIWA Sepolia requires CHAIN_ID=91342")
        self.settings = settings
        try:
            self.registry = ContractRegistry.load(
                settings.chain_deployment_file,
                expected_chain_id=settings.chain_id,
                abi_root=settings.chain_abi_root or settings.contract_root / "abi",
            )
        except RegistryError as exc:
            raise ChainMisconfigured(str(exc)) from exc
        self.web3 = web3 or Web3(
            ReadRetryHTTPProvider(
                settings.chain_rpc_url, timeout=settings.chain_rpc_timeout,
                retries=settings.chain_rpc_read_retries, backoff=settings.chain_rpc_backoff,
                max_backoff=settings.chain_rpc_max_backoff, min_interval=settings.chain_rpc_min_interval,
                expected_chain_id=settings.chain_id,
            )
        )
        self.contracts = self._contract_bindings(self.web3)
        self._deployment_checked = False
        self._deployment_lock = Lock()
        self.deployment_log_cache = None
        self.grant_program_log_cache = None
        self._read_deployment_checked = False
        self._read_deployment_lock = Lock()
        self._live_context_lock = Lock()
        self._live_context: tuple[ReadPoint, dict[str, Any]] | None = None

    @property
    def default_building_id(self) -> str:
        return self.registry.default_building_id or self.settings.ledger_building_id

    def supports_building(self, building_id: str) -> bool:
        if self.registry.buildings:
            return building_id in self.registry.buildings
        return building_id == self.default_building_id

    def _contract_bindings(self, web3: Web3):
        return {
            name: web3.eth.contract(address=address, abi=self.registry.abi_for(name))
            for name, address in self.registry.addresses.items()
        }

    @cached_property
    def _batch_bindings(self):
        # These reads use manifest addresses and the gateway validates chain identity.
        # Default Web3 middleware is retained on the main client used to sign.
        web3 = Web3(self.web3.provider, middleware=[])
        return web3, self._contract_bindings(web3)

    def health_status(self) -> str:
        try:
            if not self.web3.is_connected():
                return "unavailable"
            self._validate_deployment()
            return "ok"
        except ChainMisconfigured:
            return "misconfigured"
        except ChainUnavailable:
            return "unavailable"
        except (OSError, RequestException, Web3Exception, ValueError):
            return "unavailable"

    @property
    def writes_enabled(self) -> bool:
        base_gates = (
            self.settings.chain_writes_enabled
            and self.settings.chain_write_confirmation == "I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES"
            and self.registry.write_enabled
            and self.settings.transaction_encryption_key is not None
            and normalize_database_url(self.settings.database_url).startswith(("postgresql://", "postgresql+"))
        )
        if not base_gates:
            return False
        try:
            signer_keys = json.loads(self.settings.role_signer_private_keys_json)
            if not isinstance(signer_keys, dict) or not signer_keys:
                return False
            Fernet(self.settings.transaction_encryption_key.encode("ascii"))
        except (json.JSONDecodeError, ValueError, UnicodeEncodeError):
            return False
        return all(isinstance(role, str) and isinstance(key, str) for role, key in signer_keys.items())

    def assert_writes_enabled(self) -> None:
        if not self.writes_enabled:
            raise ChainWriteDisabled(
                "writes require explicit acknowledgement, a write-enabled deployment, "
                "PostgreSQL and transaction encryption"
            )
        self.assert_ready()

    def assert_ready(self) -> None:
        self._validate_deployment()

    def assert_read_ready(self) -> None:
        if self.deployment_log_cache is None or not isinstance(self.web3.provider, ReadRetryHTTPProvider):
            self.assert_ready()
            return
        with self._read_deployment_lock:
            if self._read_deployment_checked or self._deployment_checked:
                return
            observed_hash = None

            def block_hash():
                return bytes(self.web3.eth.get_block(self.registry.deployment_block)["hash"])

            def validate():
                nonlocal observed_hash
                self.assert_ready()
                observed_hash = block_hash()
                return observed_hash

            try:
                expected_hash = self.deployment_log_cache.verified_deployment_hash(validate)
                if self.web3.eth.chain_id != self.settings.chain_id:
                    raise ChainMisconfigured("RPC chain ID must be 91342")
                if (observed_hash or block_hash()) != expected_hash:
                    raise ChainUnavailable("RPC deployment block is no longer canonical")
                self._read_deployment_checked = True
            except (OSError, RequestException, SQLAlchemyError, Web3Exception, ValueError) as exc:
                raise ChainUnavailable("read deployment validation failed") from exc

    def _validate_deployment(self) -> None:
        with rpc_lock(self._deployment_lock):
            if self._deployment_checked:
                return
            try:
                if self.web3.eth.chain_id != self.settings.chain_id:
                    raise ChainMisconfigured("RPC chain ID must be 91342")
                if isinstance(self.web3.provider, ReadRetryHTTPProvider):
                    web3, contracts = self._batch_bindings
                    run = partial(batch_reads, web3)
                else:
                    web3, contracts = self.web3, self.contracts
                    run = lambda calls: [call() for call in calls]
                codes = run([partial(web3.eth.get_code, address) for address in self.registry.addresses.values()])
                for name, code in zip(self.registry.addresses, codes, strict=True):
                    if not code:
                        raise ChainMisconfigured(f"deployment address for {name} has no contract code")
                self._validate_links(contracts, run)
                self._deployment_checked = True
            except ChainMisconfigured:
                raise
            except ContractLogicError as exc:
                raise ChainMisconfigured("deployed contract link validation call reverted") from exc
            except (OSError, RequestException, Web3Exception, ValueError) as exc:
                raise ChainUnavailable("contract deployment validation failed") from exc

    def _validate_links(self, contracts, run) -> None:
        vault = contracts["SettlementVault"]
        issuer = contracts["GrantIssuer"]
        governance = contracts["BuildingGovernance"]
        token_a = contracts["MockDepositToken"]
        token_b = contracts["MockDepositTokenB"]
        wholesale = contracts["MockWholesaleCBDC"]
        interbank = contracts["InterbankSettlement"]
        clock = contracts["DemoClock"]
        expected = (
            (vault.functions.token(), self.registry.address_for(self.registry.parking_token)),
            (vault.functions.settlement(), self.registry.address_for("InterbankSettlement")),
            (vault.functions.governance(), self.registry.address_for("BuildingGovernance")),
            (vault.functions.grantIssuer(), self.registry.address_for("GrantIssuer")),
            (vault.functions.clock(), self.registry.address_for("DemoClock")),
            (vault.functions.platform(), self.registry.roles["platform"]),
            (vault.functions.bank(), self.registry.roles[self.registry.parking_bank_role]),
            (vault.functions.representative(), self.registry.roles["representative"]),
            (issuer.functions.token(), self.registry.address_for("MockDepositToken")),
            (issuer.functions.settlement(), self.registry.address_for("InterbankSettlement")),
            (issuer.functions.clock(), self.registry.address_for("DemoClock")),
            (issuer.functions.platform(), self.registry.roles["platform"]),
            (issuer.functions.district(), self.registry.roles["district"]),
            (issuer.functions.bank(), self.registry.roles["bankA"]),
            (governance.functions.representative(), self.registry.roles["representative"]),
            (governance.functions.clock(), self.registry.address_for("DemoClock")),
            (governance.functions.vault(), self.registry.address_for("SettlementVault")),
            (governance.functions.bank(), self.registry.roles[self.registry.parking_bank_role]),
            (governance.functions.platform(), self.registry.roles["platform"]),
            (token_a.functions.bank(), self.registry.roles["bankA"]),
            (token_b.functions.bank(), self.registry.roles["bankB"]),
            (token_a.functions.wholesale(), self.registry.address_for("MockWholesaleCBDC")),
            (token_b.functions.wholesale(), self.registry.address_for("MockWholesaleCBDC")),
            (token_a.functions.settlement(), self.registry.address_for("InterbankSettlement")),
            (token_b.functions.settlement(), self.registry.address_for("InterbankSettlement")),
            (wholesale.functions.settlement(), self.registry.address_for("InterbankSettlement")),
            (wholesale.functions.centralBank(), self.registry.roles["centralBank"]),
            (interbank.functions.wholesale(), self.registry.address_for("MockWholesaleCBDC")),
            (interbank.functions.tokenOf(self.registry.roles["bankA"]), self.registry.address_for("MockDepositToken")),
            (interbank.functions.tokenOf(self.registry.roles["bankB"]), self.registry.address_for("MockDepositTokenB")),
            (clock.functions.operator(), self.registry.roles["operator"]),
        )
        expected = list(expected)
        flags = []
        for name in self.registry.addresses:
            if not name.startswith("MockDepositToken"):
                continue
            suffix = "A" if name == "MockDepositToken" else name[-1]
            token = contracts[name]
            bank = self.registry.roles["bank" + suffix]
            expected.extend(((token.functions.bank(), bank),
                (token.functions.wholesale(), self.registry.address_for("MockWholesaleCBDC")),
                (token.functions.settlement(), self.registry.address_for("InterbankSettlement")),
                (interbank.functions.tokenOf(bank), token.address)))
            flags.append((wholesale.functions.banks(bank), True, "manifest bank is not registered with wholesale"))
        flags.extend((
            (issuer.functions.registeredVault(self.registry.address_for("SettlementVault")), True,
                "GrantIssuer is not wired to the manifest SettlementVault"),
            (wholesale.functions.banks(self.registry.roles["bankA"]), True,
                "MockWholesaleCBDC bank roles do not match the manifest"),
            (wholesale.functions.banks(self.registry.roles["bankB"]), True,
                "MockWholesaleCBDC bank roles do not match the manifest"),
            (governance.functions.ownerCount(), 8, "BuildingGovernance owner count does not match the manifest"),
        ))
        for owner in range(1, 9):
            owner_address = self.registry.roles.get(f"owner{owner}")
            if owner_address is None:
                raise ChainMisconfigured("manifest owner roles do not match BuildingGovernance")
            flags.append((governance.functions.owners(owner_address), True,
                          "manifest owner roles do not match BuildingGovernance"))
        for building_id, building in self.registry.buildings.items():
            if building_id == self.default_building_id:
                continue
            building_vault = contracts[self.registry.building_contract(building_id, "SettlementVault")]
            building_governance = contracts[self.registry.building_contract(building_id, "BuildingGovernance")]
            bank = self.registry.roles[building.bank]
            representative = self.registry.roles[building_id.replace("-", "") + "Representative"]
            expected.extend((
                (building_vault.functions.token(), self.registry.banks[building.bank].token),
                (building_vault.functions.settlement(), interbank.address),
                (building_vault.functions.governance(), building.governance),
                (building_vault.functions.grantIssuer(), issuer.address),
                (building_vault.functions.clock(), clock.address),
                (building_vault.functions.platform(), self.registry.roles["platform"]),
                (building_vault.functions.bank(), bank),
                (building_vault.functions.representative(), representative),
                (building_governance.functions.clock(), clock.address),
                (building_governance.functions.vault(), building.wallet),
                (building_governance.functions.bank(), bank),
                (building_governance.functions.platform(), self.registry.roles["platform"]),
                (building_governance.functions.representative(), representative),
            ))
            flags.append((issuer.functions.registeredVault(building.wallet), True,
                          "GrantIssuer is not wired to a manifest building vault"))
            owners = self.registry.owner_addresses(building_id)
            flags.append((building_governance.functions.ownerCount(), len(owners),
                          "building owner count does not match the manifest"))
            flags.extend((building_governance.functions.owners(owner), True,
                          "building owner is not registered in governance") for owner in owners)
        if not self.registry.roles.get("centralBank"):
            raise ChainMisconfigured("deployment is missing the centralBank role")

        def key(function):
            return function.address, function.abi["name"], function.args

        functions = {key(function): function for function, *_ in [*expected, *flags]}
        results = dict(zip(functions, run([function.call for function in functions.values()]), strict=True))
        for function, expected_address in expected:
            if Web3.to_checksum_address(results[key(function)]) != expected_address:
                raise ChainMisconfigured("deployed contract links do not match the manifest")
        for function, expected_value, message in flags:
            if results[key(function)] != expected_value:
                raise ChainMisconfigured(message)

    def read_balances(self, building_id: str) -> LedgerSnapshot:
        if not self.supports_building(building_id):
            raise BuildingNotConfigured("building is not configured for this deployment")
        self.assert_ready()
        try:
            vault_address = self.registry.wallet_for_building(building_id)
            issuer = self.contracts["GrantIssuer"]
            token = self.contracts[self.registry.parking_token_for(building_id)]
            block_number = self.web3.eth.block_number
            balances = [
                LedgerBalance(
                    fund="parking_revenue",
                    amount=token.functions.balanceOf(vault_address).call(block_identifier=block_number),
                    unit="KRW",
                    custody=f"{self.registry.banks[self.registry.parking_bank_for(building_id)].name} 예금토큰 / SettlementVault",
                    source="chain",
                ),
                LedgerBalance(
                    fund="operating_voucher",
                    amount=issuer.functions.grantBalance(vault_address, 0).call(block_identifier=block_number),
                    unit="KRW",
                    custody="GrantIssuer / program 0",
                    source="chain",
                ),
                LedgerBalance(
                    fund="incentive_voucher",
                    amount=issuer.functions.grantBalance(vault_address, 1).call(block_identifier=block_number),
                    unit="KRW",
                    custody="GrantIssuer / program 1",
                    source="chain",
                ),
            ]
            return LedgerSnapshot(block_number=block_number, balances=balances)
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("contract balance read failed") from exc

    @staticmethod
    def _view_function(contracts, contract, function, args):
        abi = contracts[contract].abi
        if not any(i.get("type") == "function" and i.get("name") == function
                   and i.get("stateMutability") in {"view", "pure"} for i in abi):
            raise ReadUnsupported(f"{contract}.{function} is not an available view getter")
        return getattr(contracts[contract].functions, function)(*args)

    def _read_call(self, point: ReadPoint, contract: str, function: str, *args: Any) -> Any:
        contract = self.registry.building_contract(point.building_id, contract)
        try:
            return self._view_function(self.contracts, contract, function, args).call(
                block_identifier=point.block_number
            )
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("on-chain business read failed") from exc

    def _read_many(self, point: ReadPoint, calls: tuple) -> list[Any]:
        if not isinstance(self.web3.provider, ReadRetryHTTPProvider):
            return [self._read_call(point, *call) for call in calls]
        web3, contracts = self._batch_bindings
        try:
            return batch_reads(web3, [
                partial(self._view_function(contracts, self.registry.building_contract(point.building_id, contract), function, args).call,
                        block_identifier=point.block_number, ccip_read_enabled=False)
                for contract, function, *args in calls
            ])
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("on-chain business read failed") from exc

    def _read_point(self, building_id: str, *, public_read: bool = False) -> ReadPoint:
        if not self.supports_building(building_id):
            raise BuildingNotConfigured("building is not configured for this deployment")
        (self.assert_read_ready if public_read else self.assert_ready)()
        try:
            header = self.web3.eth.get_block("latest")
            head = int(header["number"])
            block = head - self.settings.chain_confirmations + 1
            if block < 0:
                raise ChainUnavailable("not enough blocks for configured confirmations")
            if block != head:
                header = self.web3.eth.get_block(block)
            point = ReadPoint(building_id, block, bytes(header["hash"]), head - block + 1, 0, 0)
            timestamp, period = self._read_many(point, (("DemoClock", "timestamp"), ("DemoClock", "period")))
            return replace(point, timestamp=int(timestamp), period=int(period))
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("business read snapshot is unavailable") from exc

    def _read_result(self, point: ReadPoint, **data: Any) -> dict[str, Any]:
        try:
            if bytes(self.web3.eth.get_block(point.block_number)["hash"]) != point.block_hash:
                raise ChainUnavailable("snapshot block changed during business read")
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("snapshot validation failed") from exc
        return self._format_read_result(point, **data)

    def _format_read_result(self, point: ReadPoint, **data: Any) -> dict[str, Any]:
        return dict(source="chain", chain_id=self.settings.chain_id, building_id=point.building_id,
                    block_number=point.block_number, block_hash=Web3.to_hex(point.block_hash),
                    confirmations=point.confirmations, demo_timestamp=point.timestamp,
                    demo_period=point.period, unit="KRW", **data)

    def _read_events(self, point: ReadPoint, contract: str, names: tuple[str, ...],
                     from_block: int | None, to_block: int | None) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        filters, window = self._event_filter(point, contract, names, from_block, to_block)
        hashes: dict[int, bytes] = {}

        def block_hash(number):
            if number not in hashes:
                hashes[number] = bytes(self.web3.eth.get_block(number)["hash"])
            return hashes[number]

        try:
            logs = self.web3.eth.get_logs(filters)
            return self._decode_event_stream(logs, filters, names, block_hash), window
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("bounded event read failed") from exc

    def _event_filter(self, point, contract, names, from_block, to_block):
        end = point.block_number if to_block is None else to_block
        start = max(0, end - 1999) if from_block is None else from_block
        if start < 0 or end > point.block_number or start > end or end - start >= 2000:
            raise ReadWindowError("event window must contain 1..2000 confirmed blocks")
        target = self.contracts[self.registry.building_contract(point.building_id, contract)]
        definitions = [i for i in target.abi if i.get("type") == "event" and i.get("name") in names]
        if len(definitions) != len(names):
            raise ReadUnsupported("required event definition is missing from ABI")
        topics = [Web3.to_hex(Web3.keccak(text=f"{i['name']}({','.join(x['type'] for x in i['inputs'])})")) for i in definitions]
        return (dict(address=target.address, fromBlock=start, toBlock=end, topics=[topics]),
                dict(from_block=start, to_block=end, full_history=False))

    def _event_block_numbers(self, logs, filters, *, bounded=True):
        if bounded and len(logs) > 200:
            raise ReadWindowError("more than 200 events; narrow the event window")
        numbers = set()
        for log in logs:
            number = int(log["blockNumber"])
            if not filters["fromBlock"] <= number <= filters["toBlock"] or log.get("removed", False):
                raise ChainUnavailable("RPC returned an invalid event window")
            numbers.add(number)
        return numbers

    def _decode_event_stream(self, logs, filters, names, block_hash, *, bounded=True):
        self._event_block_numbers(logs, filters, bounded=bounded)
        events = []
        for log in sorted(logs, key=lambda x: (int(x["blockNumber"]), int(x["logIndex"]))):
            number = int(log["blockNumber"])
            if bytes(log["blockHash"]) != block_hash(number):
                raise ChainUnavailable("event is not in the canonical chain")
            if log["address"].lower() != filters["address"].lower():
                raise ChainMisconfigured("event address does not match the configured contract")
            decoded = self._decode_events([log])[0]
            if decoded["event"] not in names:
                raise ChainMisconfigured("unexpected event returned by RPC")
            events.append({**decoded, "source": "chain_log", "tx_hash": Web3.to_hex(log["transactionHash"]),
                           "block_number": number, "block_hash": Web3.to_hex(log["blockHash"])})
        return events

    @staticmethod
    def _mode(code: int) -> str:
        if code not in range(3):
            raise ChainMisconfigured("unknown support mode returned by contract")
        return ("None", "OperatingSubsidy", "FacilityImprovement")[code]

    def read_clock(self, building_id: str, *, reveal_operator: bool) -> dict[str, Any]:
        point = self._read_point(building_id, public_read=True)
        operator = self._read_call(point, "DemoClock", "operator") if reveal_operator else None
        return self._read_result(point, timestamp=point.timestamp, period=point.period,
                                 operator=operator, operator_visible=reveal_operator)

    def read_live_writes(self, building_id: str) -> dict[str, Any]:
        if not self.registry.supports_agreement:
            raise ReadUnsupported("the live parking demonstration requires agreement support")
        if building_id != self.default_building_id:
            raise BuildingNotConfigured("building is not configured for this deployment")
        self.assert_ready()
        with self._live_context_lock:
            # Read a fresh confirmed block on every request. A mined write or reorg
            # changes the key even when another gateway instance handled the write.
            try:
                header = self.web3.eth.get_block("latest")
                head = int(header["number"])
                block = head - self.settings.chain_confirmations + 1
                if block < 0:
                    raise ChainUnavailable("not enough blocks for configured confirmations")
                if block != head:
                    header = self.web3.eth.get_block(block)
                anchor = ReadPoint(building_id, block, bytes(header["hash"]), head - block + 1, 0, 0)
            except (OSError, RequestException, Web3Exception, ValueError) as exc:
                raise ChainUnavailable("business read snapshot is unavailable") from exc
            if self._live_context is None or self._live_context[0] != anchor:
                self._live_context = anchor, self._live_writes_at(anchor)
            return self._live_context[1].copy()

    def _live_writes_at(self, anchor: ReadPoint) -> dict[str, Any]:
        vault = self.registry.address_for("SettlementVault")
        recipient = self.registry.roles["vendor"]
        recipient_role = self.registry.vendor_banks["vendor"]
        expected_bank = self.registry.roles[recipient_role]
        recipient_token = self.registry.token_for_bank(expected_bank)
        timestamp, period, recipient_bank, scope, vault_balance, recipient_balance = self._read_many(anchor, (
            ("DemoClock", "timestamp"),
            ("DemoClock", "period"),
            ("MockWholesaleCBDC", "customerBank", recipient),
            ("SettlementVault", "parkingScope"),
            (self.registry.parking_token, "balanceOf", vault),
            (recipient_token, "balanceOf", recipient),
        ))
        if recipient_bank.lower() != expected_bank.lower():
            raise ChainMisconfigured("the demonstration recipient bank does not match the manifest")
        point = replace(anchor, timestamp=int(timestamp), period=int(period))
        purpose = b"cleaning".ljust(32, b"\0")
        paid, = self._read_many(point, (("SettlementVault", "paidByPeriod", purpose, point.period),))
        return self._read_result(
            point,
            vault_address=vault,
            recipient=recipient,
            payer_bank_role=self.registry.parking_bank_role,
            recipient_bank_role=recipient_role,
            parking_scope=Web3.to_hex(scope),
            paid_this_period=int(paid),
            vault_balance=int(vault_balance),
            recipient_balance=int(recipient_balance),
        )

    def _proposal_at(self, point: ReadPoint, proposal_id: int, events: list[dict[str, Any]], owner_count: int,
                     *, read_call=None, include_voters: bool = True) -> dict[str, Any]:
        call = read_call or self._read_call
        deadline, votes, yes_count, yes_weight, mode, terms, closed, passed = call(point, "BuildingGovernance", "proposals", proposal_id)
        if int(deadline) == 0:
            raise ReadNotFound("proposal does not exist")
        own_events = [e for e in events if e["args"].get("proposalId") == proposal_id]
        complete = any(e["event"] == "ProposalRegistered" for e in own_events)
        rules = None
        if complete:
            rules = [dict(purpose=e["args"]["purpose"], scope=e["args"]["scope"], monthly_limit=e["args"]["limit"],
                          approvals_required=e["args"]["approvalsRequired"],
                          recipients=[r["args"]["recipient"] for r in own_events if r["event"] == "RecipientRegistered"
                                      and r["args"]["purpose"] == e["args"]["purpose"]])
                     for e in own_events if e["event"] == "RuleRegistered"]
        voters = []
        for address in self.registry.owner_addresses(point.building_id) if include_voters else ():
            choice = next((e["args"]["support"] for e in own_events if e["event"] == "VoteCast"
                           and e["args"]["owner"].lower() == address.lower()), None)
            voters.append(dict(address=address, eligible=bool(call(point, "BuildingGovernance", "owners", address)),
                               weight=int(call(point, "BuildingGovernance", "weightOf", address)),
                               voted=bool(call(point, "BuildingGovernance", "voted", proposal_id, address)), support=choice))
        agreement = any(e["event"] == "AgreementRecorded" and e["args"].get("id") == proposal_id for e in events)
        return dict(agreement_recorded=agreement,
                    decision_method="representative_reported_agreement" if agreement else "onchain_votes" if int(votes) else "unknown",
                    proposal_id=str(proposal_id), deadline=int(deadline), votes=int(votes), yes_count=int(yes_count),
                    yes_weight=int(yes_weight), support_mode=self._mode(int(mode)), opening_terms=Web3.to_hex(terms),
                    closed=closed, passed=passed, deadline_passed=point.timestamp >= deadline,
                    voting_open=not closed and point.timestamp < deadline,
                    can_close=not closed and (point.timestamp >= deadline or votes == owner_count),
                    voters=voters, rules=rules, rules_complete=complete)

    def read_governance(self, building_id: str, *, proposal_id: int | None = None,
                        caller_roles: frozenset = frozenset(), from_block: int | None = None,
                        to_block: int | None = None) -> dict[str, Any]:
        point = self._read_point(building_id)
        active = int(self._read_call(point, "BuildingGovernance", "activePolicy"))
        latest = int(self._read_call(point, "BuildingGovernance", "nextProposalId")) - 1
        count = int(self._read_call(point, "BuildingGovernance", "ownerCount"))
        weight = int(self._read_call(point, "BuildingGovernance", "totalWeight"))
        events, window = self._read_events(point, "BuildingGovernance", ("ProposalRegistered", "RuleRegistered", "RecipientRegistered", "VoteCast", "AgreementRecorded") if self.registry.supports_agreement else ("ProposalRegistered", "RuleRegistered", "RecipientRegistered", "VoteCast"), from_block, to_block)
        eligible = any(bool(self._read_call(point, "BuildingGovernance", "owners", self.registry.roles[role.value]))
                       for role in caller_roles if role.value.startswith("owner") and role.value in self.registry.roles)
        data: dict[str, Any] = dict(owner_count=count, total_weight=weight, active_policy_id=str(active) if active else None,
                                    caller_voting_eligible=eligible, event_window=window)
        if proposal_id is not None:
            proposals = [self._proposal_at(point, proposal_id, events, count)]
            data["proposal"] = proposals[0]
        else:
            current = self._proposal_at(point, latest, events, count) if latest else None
            policy = current if active == latest else self._proposal_at(point, active, events, count) if active else None
            data.update(current_proposal_id=str(latest) if latest else None, current_proposal=current, active_policy=policy)
            proposals = [p for p in (current, policy) if p is not None]
        unsupported = []
        if any(not p["rules_complete"] for p in proposals):
            unsupported.append("rule_enumeration_requires_proposal_creation_events")
        if any(v["voted"] and v["support"] is None for p in proposals for v in p["voters"]):
            unsupported.append("individual_vote_choices_outside_event_window")
        return self._read_result(point, unsupported=unsupported, **data)

    def read_rule(self, building_id: str, purpose: str, *, recipient: str | None = None,
                  from_block: int | None = None, to_block: int | None = None) -> dict[str, Any]:
        point = self._read_point(building_id)
        word = bytes.fromhex(purpose[2:])
        limit, required, scope = self._read_call(point, "BuildingGovernance", "rule", word)
        active = int(self._read_call(point, "BuildingGovernance", "activePolicy"))
        events, window = self._read_events(point, "BuildingGovernance", ("ProposalRegistered", "RecipientRegistered"), from_block, to_block)
        complete = active == 0 or any(e["event"] == "ProposalRegistered" and e["args"]["proposalId"] == active for e in events)
        recipients = [e["args"]["recipient"] for e in events if e["event"] == "RecipientRegistered"
                      and e["args"]["proposalId"] == active and e["args"]["purpose"].lower() == purpose.lower()] if complete else None
        allowed = bool(self._read_call(point, "BuildingGovernance", "isRecipient", word, Web3.to_checksum_address(recipient))) if recipient else None
        return self._read_result(point, active_policy_id=str(active) if active else None, purpose=purpose.lower(),
                                 scope=Web3.to_hex(scope), registered=limit > 0, monthly_limit=int(limit), approvals_required=int(required),
                                 paid_this_period=int(self._read_call(point, "SettlementVault", "paidByPeriod", word, point.period)),
                                 recipient=recipient, recipient_allowed=allowed, recipients=recipients, recipients_complete=complete,
                                 event_window=window, unsupported=[] if complete else ["recipient_enumeration_requires_creation_events"])

    def _cached_request_event(self, point: ReadPoint, request_id: int, candidates: list[dict[str, Any]]) -> dict[str, Any] | None:
        vault_contract = self.registry.building_contract(point.building_id, "SettlementVault")
        for event in candidates:
            if (event.get("event") != "PaymentRequested" or event.get("contract") != vault_contract
                    or event.get("args", {}).get("requestId") != request_id or event["block_number"] > point.block_number):
                continue
            try:
                block = self.web3.eth.get_block(event["block_number"])
                if Web3.to_hex(block["hash"]).lower() != event["block_hash"].lower():
                    continue
                receipt = self.web3.eth.get_transaction_receipt(event["tx_hash"])
                if (int(receipt["status"]) != 1 or int(receipt["blockNumber"]) != event["block_number"]
                        or Web3.to_hex(receipt["blockHash"]).lower() != event["block_hash"].lower()
                        or Web3.to_hex(receipt["transactionHash"]).lower() != event["tx_hash"].lower()):
                    continue
                actual = next((e for e in self._decode_events(receipt.get("logs", []))
                               if e["contract"] == vault_contract and e["event"] == "PaymentRequested"
                               and e["args"].get("requestId") == request_id and e["log_index"] == event["log_index"]), None)
                if actual:
                    return {**event, "args": actual["args"]}
            except TransactionNotFound:
                continue
            except (OSError, RequestException, Web3Exception, ValueError) as exc:
                raise ChainUnavailable("cached receipt block validation failed") from exc
        return None

    def read_payment(self, building_id: str, request_id: int, *, cached_events: list[dict[str, Any]] | None = None,
                     from_block: int | None = None, to_block: int | None = None) -> dict[str, Any]:
        point = self._read_point(building_id)
        amount, recipient, purpose, source, period, approvals, service, paid = self._read_call(point, "SettlementVault", "getRequest", request_id)
        if amount == 0:
            raise ReadNotFound("payment request does not exist")
        events, window = self._read_events(point, "SettlementVault", ("PaymentRequested", "PaymentExecuted"), from_block, to_block)
        related = [e for e in events if e["args"]["requestId"] == request_id]
        proof = next((e for e in related if e["event"] == "PaymentRequested"), None)
        proof = proof or self._cached_request_event(point, request_id, cached_events or [])
        if proof is None:
            raise ReadEvidenceMissing("confirmed PaymentRequested not found; select its event window")
        args = proof["args"]
        if (args["amount"] != amount or args["recipient"].lower() != recipient.lower()
                or args["purpose"].lower() != Web3.to_hex(purpose).lower() or args["source"] != source or args["period"] != period):
            raise ChainMisconfigured("request getter does not match PaymentRequested evidence")
        state = int(self._read_call(point, "SettlementVault", "requestStatus", request_id))
        if state not in range(3) or source not in range(2):
            raise ChainMisconfigured("unknown payment enum value")
        _, required, _ = self._read_call(point, "BuildingGovernance", "rule", purpose)
        execution = next((e for e in related if e["event"] == "PaymentExecuted"), None)
        owners = self.registry.owner_addresses(building_id)
        return self._read_result(point, request_id=str(args["requestId"]), amount=int(amount), recipient=recipient,
                                 purpose=Web3.to_hex(purpose), payment_source=("ParkingRevenue", "Voucher")[source], created_period=int(period),
                                 approval_count=int(approvals), approvals_required=int(required), service_confirmed=service, paid=paid,
                                 chain_status=("AwaitingApproval", "Ready", "Paid")[state], chain_status_code=state,
                                 approvals=[dict(address=a, approved=bool(self._read_call(point, "SettlementVault", "approved", request_id, a))) for a in owners],
                                 request_event=proof, execution_event=execution, event_window=window,
                                 unsupported=["execution_tx_not_found_in_event_window"] if paid and execution is None else [])

    def read_payment_attempt(self, building_id: str, request_id: int, block_number: int,
                             block_hash: bytes | None, *,
                             include_funded_programs: bool = False) -> tuple[int | None, int | None, int | None, list[int] | None]:
        if block_hash is None:
            return None, None, None, None
        point = ReadPoint(building_id, block_number, block_hash, 0, 0, 0)
        approvals = required = None
        funded_programs = None
        try:
            amount, _, purpose, source, _, count, _, _ = self._read_call(point, "SettlementVault", "getRequest", request_id)
            if amount:
                _, threshold, _ = self._read_call(point, "BuildingGovernance", "rule", purpose)
                approvals, required = int(count), int(threshold)
                if include_funded_programs and source == 1:
                    vault = self.registry.wallet_for_building(building_id)
                    timestamp, operating_balance, incentive_balance, operating_expiry, incentive_expiry = self._read_many(
                        point, (
                            ("DemoClock", "timestamp"),
                            ("GrantIssuer", "grantBalance", vault, 0),
                            ("GrantIssuer", "grantBalance", vault, 1),
                            ("GrantIssuer", "expiry", 0),
                            ("GrantIssuer", "expiry", 1),
                        ),
                    )
                    funded_programs = [
                        program for program, (balance, expiry) in enumerate(
                            ((operating_balance, operating_expiry), (incentive_balance, incentive_expiry))
                        ) if balance > 0 and timestamp <= expiry
                    ]
        except (ChainUnavailable, ReadUnsupported):
            # Older blocks can have an accessible header even when their contract state is pruned.
            pass
        header = self.read_block_header(block_number, block_hash)
        if header is None:
            return None, None, None, None
        return header.get("timestamp"), approvals, required, funded_programs

    def read_block_header(self, block_number: int, block_hash: bytes) -> BlockData | None:
        try:
            header = self.web3.eth.get_block(block_number)
            if bytes(header["hash"]) == block_hash:
                return header
        except (OSError, RequestException, Web3Exception, ValueError):
            pass
        return None

    def _read_grant_program_events(self, point: ReadPoint, start: int, end: int) -> list[dict[str, Any]]:
        from app.ledger_chain import read_deployment_events

        web3 = self.web3
        if isinstance(web3.provider, ReadRetryHTTPProvider):
            web3, _ = self._batch_bindings
            run = partial(batch_reads, web3)
        else:
            run = lambda calls: [call() for call in calls]

        def fetch(queries):
            responses = run([partial(web3.eth.get_logs, query) for query in queries])
            observed = {(event["event"], event["args"].get("program"))
                        for logs in responses for event in self._decode_events(logs)}
            required = {(name, program) for name in GRANT_PROGRAM_STREAMS["GrantIssuer"] for program in (0, 1)}
            if not required.issubset(observed):
                raise ChainUnavailable("deployment log response lacks grant program configuration")
            return responses

        def load_blocks(numbers):
            numbers = sorted(numbers)
            headers = run([partial(web3.eth.get_block, number) for number in numbers])
            return dict(zip(numbers, (bytes(header["hash"]) for header in headers), strict=True)).__getitem__

        events, = read_deployment_events(self, point, GRANT_PROGRAM_STREAMS, start, fetch, load_blocks,
                                         end=end, cache=self.grant_program_log_cache)
        return events

    def read_support(self, building_id: str, *, from_block: int | None = None, to_block: int | None = None) -> dict[str, Any]:
        point = self._read_point(building_id, public_read=True)
        vault = self.registry.wallet_for_building(building_id)
        funds = ((0, "operating_voucher"), (1, "incentive_voucher"))
        parking_token = self.registry.parking_token_for(building_id)
        base_calls = (
            ("GrantIssuer", "enrollment", vault),
            ("SettlementVault", "activeSupportMode"),
            ("GrantIssuer", "application", vault),
            ("GrantIssuer", "registeredVault", vault),
            (parking_token, "balanceOf", vault),
        )
        program_calls = tuple(call for program, _ in funds for call in (
            ("GrantIssuer", "programs", program),
            ("GrantIssuer", "grantBalance", vault, program),
            ("GrantIssuer", "budget", program),
        ))
        names = GRANT_PROGRAM_STREAMS["GrantIssuer"]
        _, window = self._event_filter(point, "GrantIssuer", names, from_block, to_block)
        start = self.registry.deployment_block
        scope_error = "scope_enumeration_requires_program_creation_events"
        try:
            if start is None or start > point.block_number:
                events, _ = self._read_events(point, "GrantIssuer", names, from_block, to_block)
            else:
                # Both programs emit their definitions in the issuer's constructor.
                end = min(start + 1999, point.block_number)
                window = dict(from_block=start, to_block=end, full_history=False)
                events = self._read_grant_program_events(point, start, end)
        except ChainLogCacheUnavailable:
            raise
        except ChainUnavailable:
            events = []
        configured = {event["args"]["program"] for event in events if event["event"] == "ProgramConfigured"}
        candidates = tuple(dict.fromkeys(
            (event["args"]["program"], event["args"]["scope"]) for event in events
            if event["event"] == "ProgramScopeRegistered" and event["args"]["program"] in configured
        ))
        scope_calls = tuple(("GrantIssuer", "allowedScope", program, Web3.to_bytes(hexstr=scope))
                            for program, scope in candidates)
        getters = base_calls + program_calls
        try:
            values = self._read_many(point, getters + scope_calls)
        except ChainUnavailable:
            if not scope_calls:
                raise
            values = self._read_many(point, getters)
            candidates = ()
            scope_error = "scope_verification_unavailable"
        allowed = {program: [] for program, _ in candidates}
        for (program, scope), confirmed in zip(candidates, values[len(getters):], strict=True):
            if confirmed:
                allowed[program].append(scope)
        enrollment, active, application, registered, parking_balance, *values = values[:len(getters)]
        mode, spaces, start, end, enrolled = enrollment
        programs, balances = [], []
        for program, fund in funds:
            (minimum, rate, threshold, cap, expiry), balance, budget = values[program * 3:program * 3 + 3]
            programs.append(dict(program=program, fund=fund, min_spaces=int(minimum), rate=int(rate), threshold_bps=int(threshold), cap=int(cap),
                                 expiry=int(expiry), expired=point.timestamp > expiry, voucher_balance=balance,
                                 unallocated_budget=int(budget), allowed_scopes=allowed.get(program), scopes_complete=program in allowed))
            balances.append(dict(fund=fund, amount=int(balance), unit="KRW", custody=f"GrantIssuer / program {program}", source="chain"))
        balances.insert(0, dict(fund="parking_revenue", amount=int(parking_balance),
                                unit="KRW", custody=f"{self.registry.banks[self.registry.parking_bank_for(building_id)].name} 예금토큰 / SettlementVault", source="chain"))
        return self._read_result(point, building_wallet=vault,
                                 active_support_mode=self._mode(int(active)),
                                 application_mode=self._mode(int(application)),
                                 registered_vault=bool(registered),
                                 enrollment=dict(mode=self._mode(int(mode)), spaces=int(spaces), start=int(start), end=int(end), enrolled=enrolled),
                                 programs=programs, balances=balances, event_window=window,
                                 unsupported=[scope_error] if len(allowed) < len(funds) else [])

    def read_claim(self, building_id: str, program: int, period: int) -> dict[str, Any]:
        point = self._read_point(building_id)
        vault = self.registry.wallet_for_building(building_id)
        first, second, amount, state, reason = self._read_call(point, "GrantIssuer", "getClaim", vault, program, period)
        if state not in range(6):
            raise ChainMisconfigured("unknown claim status")
        expiry = int(self._read_call(point, "GrantIssuer", "expiry", program))
        return self._read_result(point, building_wallet=vault, program=program, period=period, exists=state != 0,
                                 first=int(first), second=int(second), first_meaning="registered_spaces" if program == 0 else "sold_spaces",
                                 second_meaning="minimum_open_spaces" if program == 0 else "open_spaces", amount=int(amount),
                                 status=("Missing", "Recorded", "Held", "Rejected", "Approved", "Issued")[state], status_code=state,
                                 reason=Web3.to_hex(reason), reason_code=next((code for code in
                                     ("CAPACITY_REDUCED", "USAGE_BELOW_THRESHOLD", "MANUAL_REVIEW")
                                     if reason == code.encode().ljust(32, b"\x00")), None),
                                 issued_amount=int(amount) if state == 5 else 0,
                                 voucher_balance=int(self._read_call(point, "GrantIssuer", "grantBalance", vault, program)),
                                 unallocated_budget=int(self._read_call(point, "GrantIssuer", "budget", program)), expiry=expiry, expired=point.timestamp > expiry)

    def read_settlement(self, building_id: str, settlement_id: str) -> dict[str, Any]:
        point = self._read_point(building_id)
        encoded = encode_settlement_id(settlement_id)
        share, converted, exists = self._read_call(point, "SettlementVault", "getSettlement", encoded)
        balance = self._read_call(point, self.registry.parking_token_for(building_id), "balanceOf", self.registry.wallet_for_building(building_id))
        return self._read_result(point, settlement_id=settlement_id, settlement_id_hex=Web3.to_hex(encoded),
                                 exists=exists, converted=converted, building_share=int(share), vault_balance=int(balance))

    def _settlement_log(self, snapshot: ReceiptSnapshot, name: str, contract: str, expected: dict) -> dict:
        found = [e for e in snapshot.events if e.get("contract") == contract and e.get("event") == name]
        if len(found) != 1 or any(
            str(found[0].get("args", {}).get(key)).lower() != str(value).lower() for key, value in expected.items()
        ):
            raise ChainMisconfigured("settlement receipt evidence does not match the persisted terms")
        return found[0]

    def validate_settlement_submission(self, job: ChainJob, settlement: Settlement, submission: ChainJob | None,
                                       required_confirmations: int) -> None:
        if job.action == "convert_settlement":
            if (submission is None or submission.status != "CONFIRMED" or submission.receipt_status != 1
                    or submission.tx_hash is None or submission.chain_id != job.chain_id
                    or submission.contract_address != self.registry.address_for("SettlementVault")):
                raise PrecheckFailed(code="SETTLEMENT_SUBMISSION_NOT_CONFIRMED")
            receipt = self.get_receipt(submission.tx_hash)
            if receipt is None or receipt.status != 1 or receipt.confirmations < required_confirmations:
                raise PrecheckFailed(code="SETTLEMENT_SUBMISSION_NOT_CONFIRMED")
            self._settlement_log(receipt, "SettlementSubmitted", "SettlementVault",
                                 {"settlementId": Web3.to_hex(settlement.settlement_id_bytes32), "buildingShare": int(settlement.building_share)})
        chain = self.read_settlement(job.building_id, settlement.settlement_id_text)
        if job.action == "convert_settlement":
            if not chain["exists"]:
                raise PrecheckFailed(code="SETTLEMENT_NOT_SUBMITTED")
            if chain["building_share"] != int(settlement.building_share):
                raise PrecheckFailed(code="SETTLEMENT_AMOUNT_MISMATCH")
            if chain["converted"]:
                raise PrecheckFailed(code="SETTLEMENT_ALREADY_CONVERTED")

    def verify_settlement_receipt(self, job: ChainJob, settlement: Settlement, snapshot: ReceiptSnapshot) -> dict:
        encoded = Web3.to_hex(settlement.settlement_id_bytes32)
        amount = int(settlement.building_share)
        vault_contract = self.registry.building_contract(job.building_id, "SettlementVault")
        vault = self.registry.address_for(vault_contract)
        token = self.registry.parking_token_for(job.building_id)
        bank = self.registry.roles[self.registry.parking_bank_for(job.building_id)]
        if job.action == "submit_settlement":
            self._settlement_log(snapshot, "SettlementSubmitted", vault_contract, {"settlementId": encoded, "buildingShare": amount})
        else:
            self._settlement_log(snapshot, "SettlementConverted", vault_contract, {"settlementId": encoded, "bank": bank, "vault": vault, "amount": amount})
            self._settlement_log(snapshot, "DepositRecorded", token, {"customer": vault, "referenceId": encoded, "amount": amount})
            self._settlement_log(snapshot, "DepositIssued", token, {"bank": bank, "customer": vault, "amount": amount})
            self._settlement_log(snapshot, "Transfer", token, {"from": "0x" + "0"*40, "to": vault, "value": amount})
        point = ReadPoint(job.building_id, snapshot.block_number, snapshot.block_hash, snapshot.confirmations, 0, 0)
        share, converted, exists = self._read_call(point, "SettlementVault", "getSettlement", settlement.settlement_id_bytes32)
        balance = int(self._read_call(point, token, "balanceOf", vault))
        if not exists or int(share) != amount or (job.action == "convert_settlement" and not converted):
            raise ChainMisconfigured("receipt and settlement getter disagree")
        try:
            if bytes(self.web3.eth.get_block(point.block_number)["hash"]) != point.block_hash:
                raise ChainUnavailable("settlement verification block changed")
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("settlement verification block unavailable") from exc
        return dict(source="chain", block_number=point.block_number, block_hash=Web3.to_hex(point.block_hash),
                    exists=exists, converted=converted, building_share=amount, vault_balance=balance,
                    minted_amount=amount if job.action == "convert_settlement" else 0)

    def business_snapshot(self, building_id: str, *, block_number: int | None = None,
                          proposal_id: int | None = None, request_id: int | None = None,
                          settlement_id: str | None = None, include_support: bool = False,
                          program: int | None = None, period: int | None = None) -> dict[str, Any]:
        """Observed audit evidence. Block boundaries are not TX-isolated state."""
        if not self.supports_building(building_id):
            raise ChainMisconfigured("snapshot building is not configured")
        self.assert_ready()
        try:
            number = int(self.web3.eth.block_number) if block_number is None else block_number
            block_hash = bytes(self.web3.eth.get_block(number)["hash"])
            point = ReadPoint(building_id, number, block_hash, 0, 0, 0)
            point = ReadPoint(building_id, number, block_hash, 0,
                              int(self._read_call(point, "DemoClock", "timestamp")),
                              int(self._read_call(point, "DemoClock", "period")))
            vault = self.registry.wallet_for_building(building_id)
            balances = {
                "parking_revenue": int(self._read_call(point, self.registry.parking_token_for(building_id), "balanceOf", vault)),
                "operating_voucher": int(self._read_call(point, "GrantIssuer", "grantBalance", vault, 0)),
                "incentive_voucher": int(self._read_call(point, "GrantIssuer", "grantBalance", vault, 1)),
            }
            state: dict[str, Any] = {"active_policy_id": str(self._read_call(point, "BuildingGovernance", "activePolicy"))}
            if include_support:
                state.update(application_mode=int(self._read_call(point, "GrantIssuer", "application", vault)),
                    enrollment=list(self._read_call(point, "GrantIssuer", "enrollment", vault)),
                    unallocated_budgets={str(i): int(self._read_call(point, "GrantIssuer", "budget", i)) for i in (0, 1)},
                    budget_scope="program_global_unallocated")
                if program is not None and period is not None:
                    first, second, amount, status, reason = self._read_call(point, "GrantIssuer", "getClaim", vault, program, period)
                    state.update(program=program, period=period, claim_status=("Missing", "Recorded", "Held", "Rejected", "Approved", "Issued")[status],
                                 claim_amount=int(amount), first=int(first), second=int(second), reason=Web3.to_hex(reason))
            if proposal_id is not None:
                deadline, votes, yes, weight, mode, terms, closed, passed = self._read_call(point, "BuildingGovernance", "proposals", proposal_id)
                state.update(proposal_id=str(proposal_id), exists=deadline != 0, closed=closed, passed=passed,
                             deadline=int(deadline), votes=int(votes), yes_count=int(yes), yes_weight=int(weight))
            if request_id is not None:
                entry = self._read_call(point, "SettlementVault", "getRequest", request_id)
                state.update(request_id=str(request_id), exists=entry[0] != 0)
                if entry[0] != 0:
                    code = int(self._read_call(point, "SettlementVault", "requestStatus", request_id))
                    state.update(chain_status=("AwaitingApproval", "Ready", "Paid")[code], paid=bool(entry[7]))
            if settlement_id is not None:
                share, converted, exists = self._read_call(point, "SettlementVault", "getSettlement", encode_settlement_id(settlement_id))
                state.update(settlement_id="0x" + encode_settlement_id(settlement_id).hex(), exists=exists,
                             converted=converted, building_share=int(share))
            return self._read_result(point, available=True, balances=balances, business_state=state,
                                     observation="block_state_not_transaction_isolated")
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("business snapshot is unavailable") from exc

    def resolve_signer(self, role: str) -> tuple[str, str]:
        try:
            configured_keys = json.loads(self.settings.role_signer_private_keys_json)
        except json.JSONDecodeError as exc:
            raise SignerMisconfigured("ROLE_SIGNER_PRIVATE_KEYS_JSON is invalid") from exc
        if not isinstance(configured_keys, dict) or not isinstance(configured_keys.get(role), str):
            raise SignerMisconfigured(f"no private key is configured for signer role {role}")
        expected_address = self.registry.roles.get(role)
        if expected_address is None:
            raise SignerMisconfigured(f"deployment has no address for signer role {role}")
        try:
            account = Account.from_key(configured_keys[role])
        except (ValueError, TypeError) as exc:
            raise SignerMisconfigured(f"private key for {role} is invalid") from exc
        address = Web3.to_checksum_address(account.address)
        if address != expected_address:
            raise SignerMisconfigured(f"private key does not match deployment role {role}")
        try:
            authorized = self._role_is_authorized(role, address)
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("on-chain signer role verification failed") from exc
        if not authorized:
            raise SignerMisconfigured(f"on-chain role authorization failed for {role}")
        return address, configured_keys[role]

    def _role_is_authorized(self, role: str, address: str) -> bool:
        if role.startswith("owner") and role[5:].isdigit():
            return bool(self.contracts["BuildingGovernance"].functions.owners(address).call())
        role_getters = {
            "representative": (
                ("SettlementVault", "representative"),
                ("BuildingGovernance", "representative"),
            ),
            "platform": (("SettlementVault", "platform"), ("GrantIssuer", "platform")),
            "district": (("GrantIssuer", "district"),),
            "operator": (("DemoClock", "operator"),),
            "centralBank": (("MockWholesaleCBDC", "centralBank"),),
        }
        if role in self.registry.banks:
            role_getters[role] = ((self.registry.token_for_bank(address), "bank"),)
        if role == "bankA":
            role_getters[role] += (("GrantIssuer", "bank"),)
        if role == self.registry.parking_bank_role:
            role_getters[role] += (("SettlementVault", "bank"),)
        getters = role_getters.get(role)
        if getters is None:
            return False
        for contract_name, function_name in getters:
            actual = getattr(self.contracts[contract_name].functions, function_name)().call()
            if Web3.to_checksum_address(actual) != address:
                return False
        return True

    def check_action(self, job: ChainJob, signer: str, settlement: Settlement | None) -> PrecheckResult:
        self.assert_ready()
        function = self.action_function(job, settlement)
        payload = job.request_payload
        try:
            if job.action == "request_payment":
                selector = self.contracts["SettlementVault"].functions.precheckRequest(
                    signer,
                    payload["amount"],
                    Web3.to_checksum_address(payload["recipient"]),
                    bytes.fromhex(payload["purpose"][2:]),
                    payload["source"],
                ).call()
                source = "SettlementVault.precheckRequest"
            elif job.action == "execute_payment":
                selector = self.contracts[job.contract_name].functions.precheckExecution(
                    signer, payload["request_id"]
                ).call()
                source = "SettlementVault.precheckExecution"
            elif job.action == "approve_claim":
                selector = self.contracts["GrantIssuer"].functions.precheckApproval(
                    signer,
                    Web3.to_checksum_address(payload["building_wallet"]),
                    payload["program"],
                    payload["period"],
                ).call()
                source = "GrantIssuer.precheckApproval"
            else:
                function.call({"from": signer})
                return PrecheckResult(selector=None, source="eth_call")
        except ContractLogicError as exc:
            selector, error_name, code = self.decode_revert(exc)
            raise PrecheckFailed(
                code=code or "SIMULATION_REVERTED",
                selector=selector,
                error_name=error_name,
            ) from exc
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("contract precheck or simulation failed") from exc

        selector_bytes = bytes(selector)
        if len(selector_bytes) != 4:
            raise ChainMisconfigured("contract precheck returned a value other than bytes4")
        refusal = PAYMENT_REFUSALS.get((job.action, selector_bytes))
        if refusal is not None:
            flag, reason_code = refusal
            if payload.get(flag) is True:
                return PrecheckResult(selector_bytes, source, gas_limit_override=PAYMENT_REFUSAL_GAS_LIMIT,
                                      reason_code=reason_code)
        if selector_bytes != b"\x00\x00\x00\x00":
            error_name, code = self.registry.error_by_selector().get(
                selector_bytes, (None, "PRECHECK_REJECTED")
            )
            raise PrecheckFailed(code=code or "PRECHECK_REJECTED", selector=selector_bytes, error_name=error_name)
        try:
            function.call({"from": signer})
        except ContractLogicError as exc:
            selector, error_name, code = self.decode_revert(exc)
            raise PrecheckFailed(
                code=code or "SIMULATION_REVERTED",
                selector=selector,
                error_name=error_name,
            ) from exc
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("contract simulation failed") from exc
        return PrecheckResult(selector=selector_bytes, source=source)

    def payment_proof(self, point: ReadPoint, request_id: int, events: list[dict], *, read_call=None) -> dict:
        """Bind payment and its atomic token legs to the immutable request."""
        read_call = read_call or self._read_call
        amount, recipient, purpose, source, *_rest = read_call(point, "SettlementVault", "getRequest", request_id)
        if not amount or int(source) not in (0, 1) or not _rest[-1]:
            raise ChainMisconfigured("payment receipt is not backed by a paid request")
        payer_role = self.registry.parking_bank_for(point.building_id) if source == 0 else "bankA"
        payer_bank = self.registry.roles[payer_role]
        payee_bank = read_call(point, "MockWholesaleCBDC", "customerBank", recipient)
        payer_token = self.registry.token_for_bank(payer_bank)
        payee_token = self.registry.token_for_bank(payee_bank)
        for bank, token in ((payer_bank, payer_token), (payee_bank, payee_token)):
            if read_call(point, "InterbankSettlement", "tokenOf", bank).lower() != self.registry.address_for(token).lower():
                raise ChainMisconfigured("payment tokenOf disagrees with registry")
        payer = self.registry.wallet_for_building(point.building_id) if source == 0 else self.registry.address_for("GrantIssuer")
        vault_contract = self.registry.building_contract(point.building_id, "SettlementVault")
        snapshot = ReceiptSnapshot(1, point.block_number, point.block_hash, point.confirmations, {}, events, None)
        execution = self._settlement_log(snapshot, "PaymentExecuted", vault_contract, {
            "requestId": request_id, "recipient": recipient, "amount": int(amount),
            "payerBank": payer_bank, "payeeBank": payee_bank, "purpose": Web3.to_hex(purpose)})
        if source == 1:
            spent = self._settlement_log(snapshot, "GrantSpent", "GrantIssuer", {
                "building": self.registry.wallet_for_building(point.building_id), "recipient": recipient,
                "purpose": Web3.to_hex(purpose)})
            if int(spent["args"]["operatingAmount"]) + int(spent["args"]["incentiveAmount"]) != int(amount):
                raise ChainMisconfigured("voucher draw does not match atomic payment")
        zero = "0x" + "0" * 40
        same = payer_bank.lower() == payee_bank.lower()
        terms = {"payer": payer, "payee": recipient, "amount": int(amount)}
        terms.update({"bank": payer_bank} if same else {"payerBank": payer_bank, "payeeBank": payee_bank})
        self._settlement_log(snapshot, "SameBankSettled" if same else "InterbankSettled", "InterbankSettlement", terms)
        legs = [(payer_token, {"from": payer, "to": recipient, "value": int(amount)})] if same else [
            (payer_token, {"from": payer, "to": zero, "value": int(amount)}),
            ("MockWholesaleCBDC", {"from": payer_bank, "to": payee_bank, "value": int(amount)}),
            (payee_token, {"from": zero, "to": recipient, "value": int(amount)})]
        matched = [self._settlement_log(snapshot, "Transfer", token, terms) for token, terms in legs]
        if len({e["log_index"] for e in matched}) != len(legs):
            raise ChainMisconfigured("atomic settlement legs are not distinct")
        if not same and [e["log_index"] for e in matched] != sorted(e["log_index"] for e in matched):
            raise ChainMisconfigured("atomic settlement leg order disagrees")
        return {"verified": True, "payment": execution, "payer_token": payer_token,
                "payee_token": payee_token, "atomic_legs": matched}

    def action_binding(self, action: str, payload: dict, actor: str, building_id: str) -> tuple[str, str]:
        """Resolve once before Job creation. Signed Jobs are never rebound."""
        spec = ACTION_SPECS[action]
        if action == "record_agreement" and not self.registry.supports_agreement:
            raise ReadUnsupported("recordAgreement is unavailable in the legacy two-bank profile")
        if action == "convert_settlement":
            return self.registry.parking_token, self.registry.parking_bank_role
        if action == "execute_payment":
            point = self._read_point(building_id)
            entry = self._read_call(point, "SettlementVault", "getRequest", payload["request_id"])
            if not entry[0]:
                raise ReadNotFound("payment request does not exist")
            if int(entry[3]) not in (0, 1):
                raise ChainMisconfigured("unknown payment source")
            contract = self.registry.building_contract(building_id, spec.contract)
            signer = self.registry.parking_bank_for(building_id) if int(entry[3]) == 0 else "bankA"
            return contract, signer
        return spec.contract, spec.signer_role.value if spec.signer_role else actor

    def action_function(self, job: ChainJob, settlement: Settlement | None = None) -> Any:
        spec = ACTION_SPECS.get(job.action)
        if spec is None or spec.function != job.function_name:
            raise ChainMisconfigured("job function is not present in the action allowlist")
        expected_contract = spec.contract
        if job.action == "convert_settlement":
            expected_contract = self.registry.parking_token
        elif job.action == "execute_payment":
            if not self.supports_building(job.building_id):
                raise ChainMisconfigured("payment building is not configured")
            expected_contract = self.registry.building_contract(job.building_id, spec.contract)
        if expected_contract != job.contract_name:
            raise ChainMisconfigured("job function is not present in the action allowlist")
        payload = job.request_payload
        args: tuple[Any, ...]
        if job.action == "propose_policy":
            rules = [
                (
                    bytes.fromhex(rule["purpose"][2:]),
                    bytes.fromhex(rule["scope"][2:]),
                    [Web3.to_checksum_address(value) for value in rule["recipients"]],
                    rule["limit"],
                    rule["approvalsRequired"],
                )
                for rule in payload["rules"]
            ]
            args = (rules, payload["mode"], bytes.fromhex(payload["opening_terms"][2:]))
        elif job.action == "record_agreement":
            args = (payload["proposal_id"], payload["yes_count"], payload["yes_weight"], bytes.fromhex(payload["evidence"][2:]))
        elif job.action == "vote":
            args = (payload["proposal_id"], payload["support"])
        elif job.action in {"close_proposal", "confirm_service", "approve_payment", "execute_payment"}:
            key = "proposal_id" if job.action == "close_proposal" else "request_id"
            args = (payload[key],)
        elif job.action == "submit_settlement":
            if settlement is None:
                raise ChainMisconfigured("settlement record is required for submitSettlement")
            args = (settlement.settlement_id_bytes32, int(settlement.building_share))
        elif job.action == "convert_settlement":
            args = (
                self.registry.address_for("SettlementVault"),
                encode_settlement_id(str(payload["settlement_id"])),
                payload["amount"],
            )
        elif job.action == "request_payment":
            args = (
                payload["amount"],
                Web3.to_checksum_address(payload["recipient"]),
                bytes.fromhex(payload["purpose"][2:]),
                payload["source"],
            )
        elif job.action == "fund_budget_approve":
            args = (
                self.registry.address_for("GrantIssuer"),
                payload["amount"],
            )
        elif job.action == "fund_budget":
            args = (payload["program"], payload["amount"])
        elif job.action == "apply_for_support":
            args = ()
        elif job.action == "enroll":
            args = (
                Web3.to_checksum_address(payload["building_wallet"]),
                payload["spaces"],
                payload["start"],
                payload["end"],
            )
        elif job.action == "submit_record":
            args = (
                Web3.to_checksum_address(payload["building_wallet"]),
                payload["program"],
                payload["period"],
                payload["first"],
                payload["second"],
            )
        elif job.action in {"approve_claim", "issue_claim", "return_expired"}:
            args = (
                Web3.to_checksum_address(payload["building_wallet"]),
                payload["program"],
                *(() if job.action == "return_expired" else (payload["period"],)),
            )
        elif job.action in {"hold_claim", "reject_claim"}:
            args = (
                Web3.to_checksum_address(payload["building_wallet"]),
                payload["program"],
                payload["period"],
                bytes.fromhex(payload["reason"][2:]),
            )
        elif job.action == "return_budget_expired":
            args = (payload["program"],)
        elif job.action == "advance_clock":
            args = (payload["next_timestamp"],)
        else:
            raise ChainMisconfigured("action argument builder is missing")

        contract_name = job.contract_name
        return getattr(self.contracts[contract_name].functions, spec.function)(*args)

    def sign_action(
        self,
        job: ChainJob,
        *,
        signer_address: str,
        private_key: str,
        nonce: int,
        settlement: Settlement | None,
        gas_limit_override: int | None = None,
    ) -> SignedTransaction:
        function = self.action_function(job, settlement)
        try:
            requested_gas = gas_limit_override
            if requested_gas is None:
                requested_gas = int(function.estimate_gas({"from": signer_address}))
            block = self.web3.eth.get_block("latest")
            block_gas_limit = int(block["gasLimit"])
            if requested_gas > block_gas_limit:
                raise PrecheckFailed(code="GAS_LIMIT_EXCEEDED")
            gas_limit = gas_limit_override or min((requested_gas * 6 + 4) // 5, block_gas_limit)
            transaction = function.build_transaction(
                {
                    "from": signer_address,
                    "chainId": 91342,
                    "nonce": nonce,
                    "gas": gas_limit,
                    "gasPrice": int(self.web3.eth.gas_price),
                }
            )
            signed = self.web3.eth.account.sign_transaction(transaction, private_key)
            raw = bytes(signed.raw_transaction)
            return SignedTransaction(raw_transaction=raw, tx_hash=bytes(signed.hash), nonce=nonce)
        except ContractLogicError as exc:
            selector, error_name, code = self.decode_revert(exc)
            raise PrecheckFailed(
                code=code or "SIMULATION_REVERTED",
                selector=selector,
                error_name=error_name,
            ) from exc
        except PrecheckFailed:
            raise
        except (OSError, RequestException, Web3Exception, ValueError, TypeError) as exc:
            raise ChainUnavailable("transaction could not be estimated or signed") from exc

    def pending_nonce(self, signer_address: str) -> int:
        return self._transaction_count(signer_address, "pending")

    def latest_nonce(self, signer_address: str) -> int:
        return self._transaction_count(signer_address, "latest")

    def _transaction_count(self, signer_address: str, block: str | int) -> int:
        try:
            return int(self.web3.eth.get_transaction_count(signer_address, block))
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("signer nonce lookup failed") from exc

    def confirmed_competing_transaction(
        self, signer_address: str, nonce: int, original_hash: bytes, confirmations: int,
    ) -> tuple[bytes, int] | None:
        try:
            upper = int(self.web3.eth.block_number) - confirmations + 1
            if upper < 0 or self._transaction_count(signer_address, upper) <= nonce:
                return None
            # Bracket the first block after this nonce was consumed. Recent
            # conflicts can be located without querying distant historical state.
            step = 1
            while upper >= step and self._transaction_count(signer_address, upper - step) > nonce:
                upper -= step
                step *= 2
            lower = max(-1, upper - step)
            while upper - lower > 1:
                middle = (lower + upper) // 2
                if self._transaction_count(signer_address, middle) > nonce:
                    upper = middle
                else:
                    lower = middle
            block = self.web3.eth.get_block(upper, full_transactions=True)
            for tx in block["transactions"]:
                if tx["from"].lower() != signer_address.lower() or int(tx["nonce"]) != nonce:
                    continue
                tx_hash = bytes(tx["hash"])
                if tx_hash == original_hash:
                    return None
                receipt = self._get_receipt(tx_hash, receipt_only=True)
                if (receipt is not None and receipt.confirmations >= confirmations
                        and receipt.block_number == upper and receipt.block_hash == bytes(block["hash"])):
                    return tx_hash, upper
                return None
            return None
        except (OSError, RequestException, Web3Exception, ValueError, TypeError, KeyError) as exc:
            raise ChainUnavailable("competing transaction lookup failed") from exc

    def send_raw_transaction(self, raw_transaction: bytes, expected_hash: bytes) -> None:
        try:
            actual_hash = bytes(self.web3.eth.send_raw_transaction(raw_transaction))
        except (OSError, RequestException, Web3Exception) as exc:
            raise ChainUnavailable("transaction submission result is unknown") from exc
        if actual_hash != expected_hash:
            raise ChainMisconfigured("RPC returned a transaction hash different from the signed hash")

    def get_transaction(self, tx_hash: bytes) -> Any | None:
        try:
            return self.web3.eth.get_transaction(tx_hash)
        except TransactionNotFound:
            return None
        except (OSError, RequestException, Web3Exception) as exc:
            raise ChainUnavailable("transaction lookup failed") from exc

    def get_receipt(self, tx_hash: bytes) -> ReceiptSnapshot | None:
        return self._get_receipt(tx_hash)

    def get_receipt_only(self, tx_hash: bytes) -> ReceiptSnapshot | None:
        """Validate the chain and receipt without decoding deployment-specific data."""
        try:
            chain_id = self.web3.eth.chain_id
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("RPC chain ID lookup failed") from exc
        if chain_id != self.settings.chain_id:
            raise ChainMisconfigured("RPC chain ID must match the configured chain")
        return self._get_receipt(tx_hash, receipt_only=True)

    def _get_receipt(self, tx_hash: bytes, *, receipt_only: bool = False) -> ReceiptSnapshot | None:
        try:
            receipt = self.web3.eth.get_transaction_receipt(tx_hash)
        except TransactionNotFound:
            return None
        except (OSError, RequestException, Web3Exception) as exc:
            raise ChainUnavailable("receipt lookup failed") from exc
        return self._receipt_snapshot(tx_hash, receipt, receipt_only=receipt_only)

    def _receipt_snapshot(self, tx_hash, receipt, *, block_hash=None, block_timestamp=None, head=None,
                          read_revert=None, receipt_only=False):
        block_number = int(receipt["blockNumber"])
        status = int(receipt["status"])
        if status not in {0, 1}:
            raise ChainMisconfigured("transaction receipt has an invalid status")
        if bytes(receipt["transactionHash"]) != tx_hash:
            raise ChainMisconfigured("receipt transaction hash does not match the requested hash")
        try:
            if block_hash is None:
                header = self.web3.eth.get_block(block_number)
                block_hash = bytes(header["hash"])
                block_timestamp = header.get("timestamp")
            if block_hash != bytes(receipt["blockHash"]):
                return None
            if head is None:
                head = int(self.web3.eth.block_number)
            confirmations = max(0, head - block_number + 1)
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("receipt block validation failed") from exc
        events = [] if receipt_only else self._decode_events(receipt.get("logs", []))
        request_id = next(
            (
                int(event["args"]["requestId"])
                for event in events
                if event.get("event") == "PaymentRequested"
                and event.get("contract") == "SettlementVault" and status == 1
                and "requestId" in event.get("args", {})
            ),
            None,
        )
        selector = None
        error_name = None
        if status == 0 and not receipt_only:
            selector, error_name = (read_revert or self._decode_receipt_revert)(tx_hash, block_number)
        safe_receipt = {
            "transaction_hash": Web3.to_hex(receipt["transactionHash"]),
            "transaction_index": int(receipt["transactionIndex"]),
            "block_number": block_number,
            "block_hash": Web3.to_hex(receipt["blockHash"]),
            "status": status,
            "gas_used": int(receipt["gasUsed"]),
            "cumulative_gas_used": int(receipt["cumulativeGasUsed"]),
        }
        return ReceiptSnapshot(
            status=status,
            block_number=block_number,
            block_hash=bytes(receipt["blockHash"]),
            confirmations=confirmations,
            receipt=safe_receipt,
            events=events,
            request_id=request_id,
            revert_selector=selector,
            revert_name=error_name,
            block_timestamp=block_timestamp,
        )

    def _decode_events(self, logs: list[Any]) -> list[dict[str, Any]]:
        decoded: list[dict[str, Any]] = []
        contract_names = {
            address.lower(): name
            for name, address in self.registry.addresses.items()
        }
        for log in logs:
            found = False
            for name, contract in self.contracts.items():
                if log["address"].lower() != contract.address.lower():
                    continue
                for item in self.registry.abi_for(
                    "MockDepositToken" if name.startswith("MockDepositToken") else name
                ):
                    if item.get("type") != "event":
                        continue
                    try:
                        event = getattr(contract.events, item["name"])().process_log(log)
                    except (MismatchedABI, ValueError):
                        continue
                    decoded.append(
                        {
                            "contract": name,
                            "event": item["name"],
                            "args": _json_safe(dict(event["args"])),
                            "log_index": int(log["logIndex"]),
                        }
                    )
                    found = True
                    break
                if found:
                    break
            if not found:
                decoded.append(
                    {
                        "contract": contract_names.get(log["address"].lower(), "unknown"),
                        "event": None,
                        "args": {},
                        "log_index": int(log["logIndex"]),
                        "topics": [Web3.to_hex(topic) for topic in log["topics"]],
                        "data": Web3.to_hex(log["data"]),
                    }
                )
        return decoded

    def _decode_receipt_revert(self, tx_hash: bytes, block_number: int, *,
                               get_transaction=None, eth_call=None) -> tuple[bytes | None, str | None]:
        if block_number <= 0:
            return None, None
        transaction = (get_transaction or self.get_transaction)(tx_hash)
        if transaction is None:
            return None, None
        call = {
            key: transaction[key]
            for key in ("from", "to", "input", "value", "gas")
            if key in transaction
        }
        try:
            (eth_call or self.web3.eth.call)(call, block_identifier=block_number - 1)
        except ContractLogicError as exc:
            selector, name, _ = self.decode_revert(exc)
            return selector, name
        except (OSError, RequestException, Web3Exception, ValueError):
            return None, None
        return None, None

    def decode_revert(self, error: BaseException) -> tuple[bytes | None, str | None, str | None]:
        data = _extract_revert_data(getattr(error, "data", None))
        if data is None:
            text = str(error)
            marker = "0x"
            index = text.find(marker)
            if index >= 0:
                candidate = text[index : index + 10]
                if len(candidate) == 10:
                    try:
                        data = bytes.fromhex(candidate[2:])
                    except ValueError:
                        data = None
        if not data or len(data) < 4:
            return None, None, None
        selector = data[:4]
        name, reason = self.registry.error_by_selector().get(selector, (None, None))
        return selector, name, reason


def _extract_revert_data(value: object) -> bytes | None:
    if isinstance(value, bytes):
        return value
    if isinstance(value, str) and value.startswith("0x"):
        try:
            return bytes.fromhex(value[2:])
        except ValueError:
            return None
    if isinstance(value, dict):
        for key in ("data", "result", "return", "originalError"):
            if key in value:
                result = _extract_revert_data(value[key])
                if result is not None:
                    return result
    return None


def _json_safe(value: Any) -> Any:
    if isinstance(value, bytes):
        return Web3.to_hex(value)
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if isinstance(value, (int, float, str, bool)) or value is None:
        return value
    return str(value)


def make_chain_gateway(settings: Settings) -> Web3ChainGateway | None:
    if settings.chain_rpc_url is None and settings.chain_deployment_file is None:
        return None
    try:
        return Web3ChainGateway(settings)
    except (ChainMisconfigured, RegistryError) as exc:
        raise ChainMisconfigured(str(exc)) from exc


def make_ledger_reader(settings: Settings) -> Web3ChainGateway | UnavailableLedgerReader:
    return make_chain_gateway(settings) or UnavailableLedgerReader()


class UnavailableLedgerReader:
    def health_status(self) -> str:
        return "not_configured"

    def read_balances(self, building_id: str) -> LedgerSnapshot:
        raise ChainUnavailable("chain RPC and deployment manifest are not configured")
