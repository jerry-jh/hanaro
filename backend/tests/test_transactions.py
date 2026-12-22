from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

from cryptography.fernet import Fernet
from web3 import Web3

from app.chain import (
    ChainUnavailable,
    PrecheckFailed,
    PrecheckResult,
    ReceiptSnapshot,
    SignedTransaction,
)
from app.config import Settings
from app.models import ChainJob, SignerNonceState
from app.transactions import TransactionService


class FakeRegistry:
    roles = {"representative": "0x" + "1" * 40}
    addresses = {"SettlementVault": "0x" + "2" * 40}

    def address_for(self, name: str) -> str:
        return self.addresses[name]

    def error_by_selector(self) -> dict[bytes, tuple[str, str | None]]:
        return {b"\x12\x34\x56\x78": ("ForbiddenRole", "FORBIDDEN_ROLE")}


class FakeGateway:
    def __init__(self) -> None:
        self.settings = Settings(
            transaction_encryption_key=Fernet.generate_key().decode("ascii"),
            database_url="postgresql+psycopg://user:pass@localhost/db",
        )
        self.registry = FakeRegistry()
        self.sign_count = 0
        self.send_calls: list[bytes] = []
        self.fail_send_once = False
        self.receipt: ReceiptSnapshot | None = None
        self.precheck_error: PrecheckFailed | None = None

    def assert_writes_enabled(self) -> None:
        return None

    def assert_ready(self) -> None:
        return None

    def resolve_signer(self, role: str) -> tuple[str, str]:
        return "0x" + "1" * 40, "test-private-key"

    def check_action(self, job: ChainJob, signer: str, settlement: object) -> PrecheckResult:
        if self.precheck_error is not None:
            raise self.precheck_error
        return PrecheckResult(selector=b"\x00\x00\x00\x00", source="eth_call")

    def pending_nonce(self, signer: str) -> int:
        return 7

    def latest_nonce(self, signer: str) -> int:
        return 7

    def sign_action(self, job: ChainJob, **kwargs: object) -> SignedTransaction:
        self.sign_count += 1
        return SignedTransaction(b"raw-signed-tx", b"\xaa" * 32, int(kwargs["nonce"]))

    def send_raw_transaction(self, raw_transaction: bytes, expected_hash: bytes) -> None:
        self.send_calls.append(raw_transaction)
        if self.fail_send_once:
            self.fail_send_once = False
            raise ChainUnavailable("simulated network timeout")

    def get_transaction(self, tx_hash: bytes) -> None:
        return None

    def get_receipt(self, tx_hash: bytes) -> ReceiptSnapshot | None:
        return self.receipt


class FakeSession:
    def __init__(self, job: ChainJob, nonce_state: SignerNonceState) -> None:
        self.job = job
        self.nonce_state = nonce_state
        self.added: list[object] = []
        self.commits = 0
        self.bind = SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

    def get_bind(self) -> SimpleNamespace:
        return self.bind

    def connection(self) -> SimpleNamespace:
        return self.bind

    def scalar(self, statement: object) -> object:
        entity = statement.column_descriptions[0]["entity"]
        if entity is ChainJob:
            return self.job
        if entity is SignerNonceState:
            return self.nonce_state
        return None

    def execute(self, statement: object) -> None:
        return None

    def scalars(self, statement: object) -> list[object]:
        return []

    def flush(self) -> None:
        pass

    def get(self, model: type[object], key: object, **kwargs: object) -> object | None:
        return None

    def add(self, instance: object) -> None:
        self.added.append(instance)

    def commit(self) -> None:
        self.commits += 1


def _job() -> ChainJob:
    return ChainJob(
        id=uuid4(),
        building_id="building-1",
        user_id="rep-user",
        actor_role="representative",
        action="request_payment",
        idempotency_key="test-key",
        request_digest=b"\x00" * 32,
        request_payload={
            "amount": 1,
            "recipient": "0x" + "3" * 40,
            "purpose": "0x" + "4" * 64,
            "source": 0,
        },
        chain_id=91342,
        contract_name="SettlementVault",
        function_name="requestPayment",
        signer_role="representative",
        status="CREATED",
    )


def _fixture() -> tuple[FakeGateway, FakeSession]:
    gateway = FakeGateway()
    job = _job()
    state = SignerNonceState(
        chain_id=91342,
        signer_address="0x" + "1" * 40,
        next_nonce=0,
        active_job_id=None,
        updated_at=datetime.now(timezone.utc),
    )
    return gateway, FakeSession(job, state)


def test_precheck_failure_is_persisted_without_nonce_or_tx_hash() -> None:
    gateway, session = _fixture()
    gateway.precheck_error = PrecheckFailed(
        code="POLICY_MISSING",
        selector=b"\x12\x34\x56\x78",
        error_name="ForbiddenRole",
    )
    service = TransactionService(gateway, required_confirmations=2)

    job = service.dispatch(session, session.job.id)

    assert job.status == "PRECHECK_FAILED"
    assert job.tx_hash is None
    assert job.nonce is None
    assert job.precheck_selector == b"\x12\x34\x56\x78"
    assert gateway.sign_count == 0
    assert session.nonce_state.active_job_id is None


def test_unknown_submission_retry_reuses_encrypted_signed_bytes_and_nonce() -> None:
    gateway, session = _fixture()
    gateway.fail_send_once = True
    service = TransactionService(gateway, required_confirmations=2)

    first = service.dispatch(session, session.job.id)
    persisted_hash = first.tx_hash
    persisted_nonce = first.nonce
    assert first.status == "SUBMISSION_UNKNOWN"
    assert persisted_hash == b"\xaa" * 32
    assert persisted_nonce == 7

    second = service.dispatch(session, session.job.id)

    assert second.status == "SUBMITTED"
    assert second.tx_hash == persisted_hash
    assert second.nonce == persisted_nonce
    assert gateway.sign_count == 1
    assert gateway.send_calls == [b"raw-signed-tx", b"raw-signed-tx"]


def test_confirmed_receipt_extracts_payment_request_id_and_releases_signer() -> None:
    gateway, session = _fixture()
    job = session.job
    job.status = "SUBMITTED"
    job.tx_hash = b"\xaa" * 32
    session.nonce_state.active_job_id = job.id
    gateway.receipt = ReceiptSnapshot(
        status=1,
        block_number=10,
        block_hash=b"\xbb" * 32,
        confirmations=2,
        receipt={"status": 1, "block_number": 10},
        events=[
            {
                "contract": "SettlementVault",
                "event": "PaymentRequested",
                "args": {"requestId": 99},
                "log_index": 0,
            }
        ],
        request_id=99,
    )
    service = TransactionService(gateway, required_confirmations=2)

    result = service.refresh(session, job.id)

    assert result.status == "CONFIRMED"
    assert result.request_id == Decimal(99)
    assert result.receipt_status == 1
    assert session.nonce_state.active_job_id is None


def test_reverted_receipt_keeps_chain_error_and_does_not_confirm() -> None:
    gateway, session = _fixture()
    job = session.job
    job.status = "SUBMITTED"
    job.tx_hash = b"\xaa" * 32
    session.nonce_state.active_job_id = job.id
    gateway.receipt = ReceiptSnapshot(
        status=0,
        block_number=11,
        block_hash=b"\xbb" * 32,
        confirmations=2,
        receipt={"status": 0, "block_number": 11},
        events=[],
        request_id=None,
        revert_selector=b"\x12\x34\x56\x78",
        revert_name="ForbiddenRole",
    )
    service = TransactionService(gateway, required_confirmations=2)

    result = service.refresh(session, job.id)

    assert result.status == "REVERTED"
    assert result.error_selector == b"\x12\x34\x56\x78"
    assert result.error_name == "ForbiddenRole"
    assert result.error_code == "FORBIDDEN_ROLE"
    assert result.request_id is None
