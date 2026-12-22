"""Opt-in PostgreSQL checks; each test owns a disposable, isolated schema.

Run with POSTGRES_TESTS=1. POSTGRES_TEST_DATABASE_URL overrides root .env DATABASE_URL.
The public application tables are never used by these tests. Blockchain operations
use an in-memory gateway with synthetic transaction bytes and no RPC provider.
"""
from __future__ import annotations

import hashlib
import os
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier, Event, Lock
from unittest.mock import patch
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from dotenv import dotenv_values
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.auth import get_principal
from app.chain import SignedTransaction
from app.chain import PrecheckFailed, ReceiptSnapshot
from app.config import DEFAULT_CONTRACT_ROOT, Settings
from app.main import create_app
from app.models import ChainJob, SignerNonceState
from app.schemas import Principal, Role
from app.transactions import SignerBusy, TransactionService
from tests.test_transactions import FakeGateway, _job

ROOT = Path(__file__).resolve().parents[2]
pytestmark = pytest.mark.skipif(
    os.getenv("POSTGRES_TESTS") != "1",
    reason="set POSTGRES_TESTS=1 for isolated PostgreSQL tests using .env",
)


@pytest.fixture
def pg_engine():
    raw_url = os.getenv("POSTGRES_TEST_DATABASE_URL") or dotenv_values(ROOT / ".env").get("DATABASE_URL")
    if not raw_url:
        pytest.fail(".env DATABASE_URL is required", pytrace=False)
    try:
        url = make_url(raw_url)
        if url.get_backend_name() != "postgresql":
            pytest.fail(".env DATABASE_URL must select PostgreSQL", pytrace=False)
        if url.drivername != "postgresql+psycopg":
            pytest.fail("use postgresql+psycopg in .env DATABASE_URL", pytrace=False)
        admin = create_engine(url, connect_args={"connect_timeout": 5}, echo=False)
        with admin.connect() as connection:
            assert connection.scalar(text("SELECT 1")) == 1
    except Exception as exc:
        pytest.fail(f"PostgreSQL connection failed ({type(exc).__name__}); URL suppressed", pytrace=False)

    schema = "codex_pgtest_" + uuid4().hex
    assert re.fullmatch(r"codex_pgtest_[0-9a-f]{32}", schema)
    created = False
    engine = None
    try:
        with admin.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        created = True
        engine = create_engine(
            url,
            echo=False,
            pool_pre_ping=True,
            connect_args={
                "connect_timeout": 5,
                "options": f"-csearch_path={schema},pg_catalog -clock_timeout=8000 -cstatement_timeout=15000",
            },
        )
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT current_schema()")) == schema
        config = Config(str(ROOT / "alembic.ini"))
        config.set_main_option("script_location", str(ROOT / "alembic"))
        # Existing migration env uses engine_from_config. Inject only our engine;
        # even a configured application DATABASE_URL cannot redirect this DDL.
        with patch("sqlalchemy.engine_from_config", return_value=engine):
            command.upgrade(config, "head")
        yield engine
    finally:
        if engine is not None:
            engine.dispose()
        if created:
            # The UUID name was generated here, and CREATE SCHEMA succeeded.
            # Remove only this test's objects; never drop a database/public table.
            with admin.begin() as connection:
                connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()


def _factory(engine, session_class=Session):
    return sessionmaker(engine, class_=session_class, autoflush=False, expire_on_commit=False)


def test_postgres_multibank_binding_and_replay_without_rpc(pg_engine, monkeypatch):
    """Real PG persistence/unique key; the source getter is explicitly synthetic."""
    from app.chain import Web3ChainGateway, ReadPoint, ChainUnavailable
    from web3 import Web3
    registry_file = DEFAULT_CONTRACT_ROOT / "deployments/giwa-sepolia-grant-integration.json"
    gateway = Web3ChainGateway(Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=registry_file), web3=Web3())
    point = ReadPoint("building-1", 10, b"b" * 32, 1, 0, 202610)
    monkeypatch.setattr(gateway, "_read_point", lambda _: point)
    source = [0]
    monkeypatch.setattr(gateway, "_read_call", lambda *args: (80000, "recipient", b"p"*32, source[0], 202610, 2, True, False))
    monkeypatch.setattr(gateway, "business_snapshot", lambda *a, **kw: {"available": False})
    monkeypatch.setattr("app.main.make_chain_gateway", lambda _: gateway)
    app = create_app(Settings(), session_factory=_factory(pg_engine))
    actor = [Principal(user_id="two-bank-operator", roles=frozenset({Role.BANK_A}), building_ids=frozenset({"building-1"}))]
    app.dependency_overrides[get_principal] = lambda: actor[0]
    with TestClient(app) as client:
        def create(key):
            return client.post("/v1/actions/execute_payment", headers={"Idempotency-Key": key},
                json={"building_id": "building-1", "payload": {"request_id": 77}})
        assert create("cash").status_code == 403
        actor[0] = Principal(user_id="two-bank-operator", roles=frozenset({Role.BANK_A, Role.BANK_H}), building_ids=frozenset({"building-1"}))
        cash = create("cash")
        assert cash.status_code == 202 and cash.json()["signer_role"] == "bankH"
        source[0] = 1
        voucher = create("voucher")
        assert voucher.status_code == 202 and voucher.json()["signer_role"] == "bankA"
        def unavailable(*args, **kwargs): raise ChainUnavailable("synthetic offline")
        monkeypatch.setattr(gateway, "action_binding", unavailable)
        replay = create("cash")
        assert replay.status_code == 202 and replay.json()["id"] == cash.json()["id"]
        assert replay.json()["signer_role"] == "bankH"
    with _factory(pg_engine)() as session:
        jobs = session.scalars(select(ChainJob)).all()
        assert len(jobs) == 2 and {j.signer_role for j in jobs} == {"bankH", "bankA"}
        assert all(j.nonce is None and j.signed_tx_ciphertext is None for j in jobs)


def _client(factory):
    # DB access uses the injected PostgreSQL factory; no default app engine/RPC.
    assert factory.kw["bind"].dialect.name == "postgresql"
    application = create_app(Settings(database_url="postgresql+psycopg://"), session_factory=factory)
    application.dependency_overrides[get_principal] = lambda: Principal(
        user_id="postgres-test-user",
        roles=frozenset({Role.REPRESENTATIVE}),
        building_ids=frozenset({"building-1"}),
    )
    return TestClient(application, raise_server_exceptions=False)


def _create(client, amount=1):
    response = client.post(
        "/v1/actions/request_payment",
        headers={"Idempotency-Key": "postgres-idempotency"},
        json={
            "building_id": "building-1",
            "payload": {
                "amount": amount,
                "recipient": "0x" + "3" * 40,
                "purpose": "0x" + "4" * 64,
                "source": 0,
            },
        },
    )
    return response.status_code, response.json()["id"] if response.status_code == 202 else None


class OfflineGateway(FakeGateway):
    """Synthetic signing and submission only; cannot submit an EVM transaction."""

    def __init__(self):
        super().__init__()
        self.lock = Lock()

    def sign_action(self, job, **kwargs):
        nonce = int(kwargs["nonce"])
        raw = f"postgres-test-only:{job.id}:{nonce}".encode("ascii")
        with self.lock:
            self.sign_count += 1
        return SignedTransaction(raw, hashlib.sha256(raw).digest(), nonce)

    def send_raw_transaction(self, raw_transaction, expected_hash):
        assert raw_transaction.startswith(b"postgres-test-only:")
        with self.lock:
            super().send_raw_transaction(raw_transaction, expected_hash)


def _seed(factory, count=1):
    ids = []
    with factory() as session:
        for index in range(count):
            job = _job()
            job.idempotency_key = f"postgres-job-{index}"
            session.add(job)
            ids.append(job.id)
        session.commit()
    return ids


def test_postgres_migrations_and_constraints(pg_engine):
    with pg_engine.connect() as connection:
        assert connection.dialect.name == "postgresql"
        assert connection.scalar(text("SELECT 1")) == 1
        assert connection.scalar(text("SELECT version_num FROM alembic_version")) == "0006_job_nonce_conflict"
        inspector = inspect(connection)
        assert set(inspector.get_table_names()) == {
            "alembic_version", "chain_jobs", "audit_records", "settlements", "signer_nonce_states",
            "resident_ballots", "resident_maintenance_fees",
            "chain_log_cache", "chain_read_deployments",
        }
        unique = {c["name"] for c in inspector.get_unique_constraints("chain_jobs")}
        assert {"uq_chain_job_idempotency", "uq_chain_job_signer_nonce", "uq_chain_job_tx_hash"} <= unique
        assert "uq_settlement_building_id" in {
            c["name"] for c in inspector.get_unique_constraints("settlements")
        }
        assert "uq_signer_nonce_active_job" in {
            c["name"] for c in inspector.get_unique_constraints("signer_nonce_states")
        }
        assert "ix_chain_jobs_building_created" in {
            i["name"] for i in inspector.get_indexes("chain_jobs")
        }


@pytest.mark.parametrize("status", ["SIGNED", "SUBMISSION_UNKNOWN"])
def test_postgres_0002_upgrade_preserves_pending_and_ciphertext(pg_engine, status):
    from sqlalchemy import MetaData, Table
    from app.models import Settlement
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "alembic"))
    with patch("sqlalchemy.engine_from_config", return_value=pg_engine):
        command.downgrade(config, "0002_chain_submission")
    old_table = Table("settlements", MetaData(), autoload_with=pg_engine)
    assert "convert_job_id" not in old_table.c
    job = _job()
    job.status, job.nonce = status, 7
    job.signer_address = "0x" + "1" * 40
    job.tx_hash, job.signed_tx_ciphertext = b"t" * 32, b"opaque-test-only-ciphertext"
    with _factory(pg_engine).begin() as session:
        session.add(job)
        session.flush()
        session.add(SignerNonceState(chain_id=91342, signer_address=job.signer_address,
                                     next_nonce=8, active_job_id=job.id))
    settlement_id = uuid4()
    with pg_engine.begin() as connection:
        connection.execute(old_table.insert().values(id=settlement_id, building_id="building-1", period=202610,
            settlement_id_text="migration-preserve", settlement_id_bytes32=b"migration-preserve".ljust(32, b"\0"),
            gross_amount=160000, pg_fee_amount=4800, net_amount=155200, building_share=93120,
            operator_share=62080, state="SUBMITTED", submit_job_id=job.id, created_at=job.created_at))
    with patch("sqlalchemy.engine_from_config", return_value=pg_engine):
        command.upgrade(config, "head")
    inspector = inspect(pg_engine)
    assert "fk_settlement_convert_job" in {c["name"] for c in inspector.get_foreign_keys("settlements")}
    assert "uq_settlements_convert_job_id" in {c["name"] for c in inspector.get_unique_constraints("settlements")}
    with _factory(pg_engine)() as session:
        stored = session.get(ChainJob, job.id)
        assert (stored.status, stored.nonce, bytes(stored.tx_hash), bytes(stored.signed_tx_ciphertext)) == (
            status, 7, b"t" * 32, b"opaque-test-only-ciphertext")
        nonce = session.get(SignerNonceState, (91342, job.signer_address))
        assert nonce.next_nonce == 8 and nonce.active_job_id == job.id
        settlement = session.get(Settlement, settlement_id)
        assert settlement.building_share == 93120 and settlement.submit_job_id == job.id
        assert settlement.convert_job_id is None
    from tests.conftest import TestLedgerReader
    application = create_app(Settings(), ledger_reader=TestLedgerReader(),
                             session_factory=_factory(pg_engine))
    with TestClient(application) as client:
        assert client.get("/ready").status_code == 200


def test_postgres_job_idempotency_and_payload_conflict(pg_engine):
    with _client(_factory(pg_engine)) as client:
        first = _create(client)
        assert first[0] == 202
        assert _create(client) == first
        assert _create(client, amount=2)[0] == 409


@pytest.mark.parametrize("amounts,expected", [((1, 1), [202, 202]), ((1, 2), [202, 409])])
def test_postgres_concurrent_same_key_returns_same_job(pg_engine, amounts, expected):
    barrier = Barrier(2, timeout=10)

    class RacingSession(Session):
        def scalar(self, statement, *args, **kwargs):
            result = super().scalar(statement, *args, **kwargs)
            if (
                not self.info.get("idempotency_read")
                and result is None
                and "chain_jobs.idempotency_key" in str(statement)
            ):
                self.info["idempotency_read"] = True
                barrier.wait()
            return result

    with _client(_factory(pg_engine, RacingSession)) as client:
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda amount: _create(client, amount), amounts))
    assert sorted(item[0] for item in results) == expected, results
    if expected == [202, 202]:
        assert results[0][1] == results[1][1]


def test_postgres_same_signer_serializes_different_jobs(pg_engine):
    factory = _factory(pg_engine)
    ids = _seed(factory, 2)
    gateway = OfflineGateway()
    service = TransactionService(gateway, required_confirmations=2)
    barrier = Barrier(2, timeout=10)

    def dispatch(job_id):
        with factory() as session:
            barrier.wait()
            try:
                return service.dispatch(session, job_id).status
            except SignerBusy:
                session.rollback()
                return "SIGNER_BUSY"

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(dispatch, ids))
    assert sorted(outcomes) == ["SIGNER_BUSY", "SUBMITTED"]
    assert gateway.sign_count == 1
    with factory() as session:
        state = session.scalar(select(SignerNonceState))
        assert state.next_nonce == 8
        assert state.active_job_id in ids


def test_postgres_signer_recovery_does_not_wait_for_concurrent_refresh(pg_engine):
    factory = _factory(pg_engine)
    first_id, next_id = _seed(factory, 2)
    gateway = OfflineGateway()
    service = TransactionService(gateway, required_confirmations=2)
    with factory() as session:
        first = service.dispatch(session, first_id)
        first_hash, first_nonce = bytes(first.tx_hash), first.nonce

    checking_receipt, finish_refresh = Event(), Event()

    def receipt(tx_hash):
        if tx_hash != first_hash:
            return None
        checking_receipt.set()
        assert finish_refresh.wait(timeout=5)
        return ReceiptSnapshot(
            status=0, block_number=10, block_hash=b"\xbb" * 32, confirmations=2,
            receipt={"status": 0}, events=[], request_id=None,
        )

    def refresh():
        with factory() as session:
            return service.refresh(session, first_id).status

    with patch.object(gateway, "get_receipt", side_effect=receipt):
        with ThreadPoolExecutor(max_workers=1) as pool:
            result = pool.submit(refresh)
            try:
                assert checking_receipt.wait(timeout=5)
                with factory() as session, pytest.raises(SignerBusy) as caught:
                    service.dispatch(session, next_id)
                assert (caught.value.active_job_id, caught.value.tx_hash) == (first_id, first_hash)
                assert len(gateway.send_calls) == 1
            finally:
                finish_refresh.set()
            assert result.result(timeout=5) == "REVERTED"

        with factory() as session:
            second = service.dispatch(session, next_id)
            assert second.status == "SUBMITTED" and second.nonce == first_nonce + 1
        assert len(gateway.send_calls) == 2


def test_postgres_same_job_with_preloaded_sessions_signs_once(pg_engine):
    factory = _factory(pg_engine)
    job_id = _seed(factory)[0]
    gateway = OfflineGateway()
    service = TransactionService(gateway, required_confirmations=2)
    barrier = Barrier(2, timeout=10)

    def dispatch(_):
        with factory() as session:
            cached_job = session.get(ChainJob, job_id)
            assert cached_job.status == "CREATED"
            barrier.wait()
            result = service.dispatch(session, job_id)
            return result.nonce, bytes(result.tx_hash)

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(dispatch, range(2)))
    assert gateway.sign_count == 1, f"same job signed {gateway.sign_count} times"
    assert outcomes[0] == outcomes[1]


def test_postgres_interleaved_dispatch_does_not_repeat_acknowledged_broadcast(pg_engine):
    factory = _factory(pg_engine)
    job_id = _seed(factory)[0]
    gateway = OfflineGateway()
    service = TransactionService(gateway, required_confirmations=2)
    signed, resume = Event(), Event()
    submit = service._submit_persisted

    def pause_first_submit(session, job):
        if not signed.is_set():
            signed.set()
            assert resume.wait(timeout=5)
        return submit(session, job)

    def dispatch():
        with factory() as session:
            job = service.dispatch(session, job_id)
            assert job.status == "SUBMITTED"
            return job.nonce, bytes(job.tx_hash)

    with patch.object(service, "_submit_persisted", side_effect=pause_first_submit):
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(dispatch)
            try:
                assert signed.wait(timeout=5)
                second = dispatch()
            finally:
                resume.set()
            assert first.result(timeout=5) == second

    assert gateway.sign_count == len(gateway.send_calls) == 1


def test_postgres_submission_retry_after_new_session_reuses_signed_bytes(pg_engine):
    factory = _factory(pg_engine)
    job_id = _seed(factory)[0]
    gateway = OfflineGateway()
    gateway.fail_send_once = True
    service = TransactionService(gateway, required_confirmations=2)
    with factory() as session:
        first = service.dispatch(session, job_id)
        assert first.status == "SUBMISSION_UNKNOWN"
        original = (first.nonce, bytes(first.tx_hash), bytes(first.signed_tx_ciphertext))
    with factory() as session:
        second = service.dispatch(session, job_id)
        assert second.status == "SUBMITTED"
        assert (second.nonce, bytes(second.tx_hash), bytes(second.signed_tx_ciphertext)) == original
    assert gateway.sign_count == 1
    assert len(gateway.send_calls) == 2
    assert gateway.send_calls[0] == gateway.send_calls[1]


def test_postgres_unique_signer_nonce_is_enforced(pg_engine):
    factory = _factory(pg_engine)
    with factory() as session:
        first, second = _job(), _job()
        for index, job in enumerate((first, second)):
            job.idempotency_key = f"nonce-unique-{index}"
            job.signer_address = "0x" + "1" * 40
            job.nonce = 7
        session.add(first)
        session.commit()
        session.add(second)
        with pytest.raises(IntegrityError) as caught:
            session.flush()
        assert caught.value.orig.diag.constraint_name == "uq_chain_job_signer_nonce"
        session.rollback()


def test_postgres_empty_schema_migration_roundtrip_matches_models(pg_engine):
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext
    from app.database import Base

    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "alembic"))
    # Only this test's empty schema is downgraded. Public is never in search_path.
    with patch("sqlalchemy.engine_from_config", return_value=pg_engine):
        command.downgrade(config, "base")
        with pg_engine.connect() as connection:
            assert inspect(connection).get_table_names() == ["alembic_version"]
        command.upgrade(config, "head")
    with pg_engine.connect() as connection:
        assert compare_metadata(MigrationContext.configure(connection, opts={"compare_type": True}), Base.metadata) == []


@pytest.mark.parametrize("receipt_status,expected", [(1, "CONFIRMED"), (0, "REVERTED")])
def test_postgres_receipt_transitions_persist_and_release_nonce(pg_engine, receipt_status, expected):
    factory = _factory(pg_engine)
    job_id = _seed(factory)[0]
    gateway = OfflineGateway()
    service = TransactionService(gateway, required_confirmations=2)
    with factory() as session:
        assert service.dispatch(session, job_id).status == "SUBMITTED"
    def receipt(confirmations):
        return ReceiptSnapshot(
            status=receipt_status, block_number=10, block_hash=b"\xbb" * 32,
            confirmations=confirmations, receipt={"status": receipt_status},
            events=[{"contract": "SettlementVault", "event": "PaymentRequested", "args": {"requestId": 99}, "log_index": 0}] if receipt_status else [],
            request_id=99 if receipt_status else None,
            revert_selector=b"\x12\x34\x56\x78" if not receipt_status else None,
            revert_name="ForbiddenRole" if not receipt_status else None,
        )
    gateway.receipt = receipt(1)
    with factory() as session:
        job = service.refresh(session, job_id)
        assert job.status == "SUBMITTED" and job.request_id is None
        assert session.scalar(select(SignerNonceState)).active_job_id == job_id
    gateway.receipt = receipt(2)
    with factory() as session:
        assert service.refresh(session, job_id).status == expected
    with factory() as session:
        job = session.get(ChainJob, job_id)
        assert job.status == expected and job.receipt_status == receipt_status
        assert job.request_id == (99 if receipt_status else None)
        assert session.scalar(select(SignerNonceState)).active_job_id is None


def test_postgres_commit_failure_does_not_broadcast_or_reserve_nonce(pg_engine):
    from sqlalchemy.exc import SQLAlchemyError

    factory = _factory(pg_engine)
    job_id = _seed(factory)[0]
    gateway = OfflineGateway()
    service = TransactionService(gateway, required_confirmations=2)

    class FailingCommitSession(Session):
        def commit(self):
            if any(isinstance(job, ChainJob) and job.status == "SIGNED" for job in self.dirty):
                self.flush()
                raise SQLAlchemyError("simulated commit failure")
            return super().commit()

    with _factory(pg_engine, FailingCommitSession)() as session:
        with pytest.raises(SQLAlchemyError, match="simulated commit failure"):
            service.dispatch(session, job_id)
        session.rollback()
    assert gateway.send_calls == []
    with factory() as session:
        job = session.get(ChainJob, job_id)
        assert job.status == "CREATED" and job.tx_hash is None and job.nonce is None
        assert session.scalar(select(SignerNonceState)) is None


def test_postgres_signed_commit_before_broadcast_can_resume(pg_engine):
    factory = _factory(pg_engine)
    job_id = _seed(factory)[0]
    gateway = OfflineGateway()
    service = TransactionService(gateway, required_confirmations=2)
    with patch.object(service, "_submit_persisted", side_effect=RuntimeError("simulated interruption")):
        with factory() as session:
            with pytest.raises(RuntimeError, match="simulated interruption"):
                service.dispatch(session, job_id)
    assert gateway.send_calls == []
    with factory() as session:
        stored = session.get(ChainJob, job_id)
        assert stored.status == "SIGNED"
        original = stored.nonce, bytes(stored.tx_hash), bytes(stored.signed_tx_ciphertext)
    resumed = TransactionService(gateway, required_confirmations=2)
    with factory() as session:
        job = resumed.dispatch(session, job_id)
        assert job.status == "SUBMITTED"
        assert (job.nonce, bytes(job.tx_hash), bytes(job.signed_tx_ciphertext)) == original
    assert gateway.sign_count == 1 and len(gateway.send_calls) == 1


def test_postgres_precheck_failure_persists_without_transaction(pg_engine):
    factory = _factory(pg_engine)
    job_id = _seed(factory)[0]
    gateway = OfflineGateway()
    gateway.precheck_error = PrecheckFailed(code="POLICY_MISSING", error_name="PolicyMissing")
    with factory() as session:
        assert TransactionService(gateway, required_confirmations=2).dispatch(session, job_id).status == "PRECHECK_FAILED"
    with factory() as session:
        job = session.get(ChainJob, job_id)
        assert job.error_code == "POLICY_MISSING"
        assert job.tx_hash is None and job.nonce is None and job.signed_tx_ciphertext is None
        assert session.scalar(select(SignerNonceState)).active_job_id is None
    assert gateway.sign_count == 0 and gateway.send_calls == []


def test_postgres_governance_payment_workflow_and_history(pg_engine, monkeypatch):
    """Real PostgreSQL transactions/locks; synthetic ABI chain, no EVM writes."""
    from tests.workflow_kit import application
    from tests.test_governance_payment import exercise_success

    app, gateway = application(_factory(pg_engine), monkeypatch, postgres=True)
    with TestClient(app) as client:
        exercise_success(client, app, gateway)


def test_postgres_settlement_conversion_and_payment(pg_engine, monkeypatch):
    from tests.workflow_kit import application
    from tests.test_settlement_workflow import exercise_settlement_flow
    app, gateway = application(_factory(pg_engine), monkeypatch, postgres=True)
    gateway.rpc.state["parking"] = 0
    gateway.rpc.mine()
    with TestClient(app) as client:
        exercise_settlement_flow(client, app, gateway)


def test_postgres_populated_settlement_migration(pg_engine):
    from tests.test_settlement_workflow import exercise_populated_migration
    exercise_populated_migration(pg_engine)


@pytest.mark.parametrize("same_key", [True, False])
def test_postgres_concurrent_conversion_creation_and_dispatch(pg_engine, monkeypatch, same_key):
    from tests.workflow_kit import application, login
    from tests.test_settlement_workflow import submit, confirm
    app, gateway = application(_factory(pg_engine), monkeypatch, postgres=True)
    with TestClient(app) as client:
        submit(client, app)
        assert confirm(client, app).status_code == 200
    login(app, "bankA")
    barrier = Barrier(2)
    def create(index):
        with TestClient(app) as client:
            barrier.wait(timeout=15)
            response = client.post("/v1/actions/convert_settlement",headers={"Idempotency-Key": "same-conversion" if same_key else f"conversion-{index}"},
                json={"building_id":"building-1","payload":{"settlement_id":"ST-202610-001","amount":93120}})
            return response.status_code,response.json()
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses=list(pool.map(create,(0,1)))
    assert sorted(code for code,data in responses) == ([202,202] if same_key else [202,409])
    ids={data["id"] for code,data in responses if code==202}
    assert len(ids)==1
    job_id=ids.pop()
    barrier=Barrier(2)
    def dispatch(index):
        with TestClient(app) as client:
            barrier.wait(timeout=15)
            response=client.post(f"/v1/jobs/{job_id}/dispatch")
            assert response.status_code==200,response.text
            return response.json()["status"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert set(pool.map(dispatch,(0,1))) <= {"SUBMITTED","CONFIRMED"}
    assert gateway.sign_count==2  # one submit and one conversion, never two conversion signatures


@pytest.mark.parametrize("changed", [False, True])
def test_postgres_concurrent_settlement_id_collision(pg_engine, monkeypatch, changed):
    from tests.workflow_kit import application, login
    app, gateway=application(_factory(pg_engine),monkeypatch,postgres=True)
    login(app,"platform")
    barrier=Barrier(2)
    def create(index):
        with TestClient(app) as client:
            barrier.wait(timeout=15)
            return client.post("/v1/actions/submit_settlement",headers={"Idempotency-Key":f"submit-{index}"},
                json={"building_id":"building-1","payload":{"settlement_id":"same-business-id","period":202610,
                    "gross_amount":200000 if changed and index else 160000,"evidence_reference":"demo-monthly-report"}})
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses=list(pool.map(create,(0,1)))
    assert sorted(r.status_code for r in responses)==[202,409]
    assert next(r for r in responses if r.status_code==409).json()["error"]["code"] == ("SETTLEMENT_CONTENT_CONFLICT" if changed else "DUPLICATE_SETTLEMENT")
    with _factory(pg_engine)() as session:
        from app.models import Settlement
        assert len(session.scalars(select(Settlement)).all())==1


def test_postgres_support_payment_return_workflow(pg_engine, monkeypatch):
    from tests.support_kit import support_application
    from tests.test_voucher_support import exercise_support
    app, gateway = support_application(_factory(pg_engine), monkeypatch, postgres=True)
    with TestClient(app) as client:
        exercise_support(client, app, gateway)


@pytest.mark.parametrize("same_key", [True, False])
def test_postgres_funding_approval_reservation_and_dispatch(pg_engine, monkeypatch, same_key):
    from tests.support_kit import support_application
    from tests.workflow_kit import action, login
    factory = _factory(pg_engine)
    app, gateway = support_application(factory, monkeypatch, postgres=True)
    with TestClient(app) as client:
        approval = action(client, app, "district", "fund_budget_approve", {"amount": 100000})
    login(app, "district")
    barrier = Barrier(2)
    def create(index):
        with TestClient(app) as client:
            barrier.wait(timeout=15)
            response = client.post("/v1/actions/fund_budget", headers={"Idempotency-Key": "same-fund" if same_key else f"fund-{index}"},
                json=dict(building_id="building-1", payload=dict(program=0, amount=100000, approval_job_id=approval["id"])))
            return response.status_code, response.json()
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(create, (0, 1)))
    assert sorted(code for code, data in responses) == ([202, 202] if same_key else [202, 409])
    identifiers = {data["id"] for code, data in responses if code == 202}
    assert len(identifiers) == 1
    job_id = identifiers.pop()
    barrier = Barrier(2)
    def dispatch(index):
        with TestClient(app) as client:
            barrier.wait(timeout=15)
            response = client.post(f"/v1/jobs/{job_id}/dispatch")
            assert response.status_code == 200, response.text
            return response.json()["status"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert set(pool.map(dispatch, (0, 1))) <= {"SUBMITTED", "CONFIRMED"}
    assert gateway.sign_count == 2 and gateway.rpc.state["budgets"] == [100000, 0]
    from uuid import UUID
    with factory() as session:
        job = session.get(ChainJob, UUID(job_id))
        assert job.signed_tx_ciphertext and job.nonce == 1


def test_postgres_public_ledger_projection_is_read_only(pg_engine, monkeypatch):
    from app.models import AuditRecord
    from tests.support_kit import support_application
    from tests.test_public_ledger import ledger, headers
    from tests.test_voucher_support import fund
    factory = _factory(pg_engine)
    app, gateway = support_application(factory, monkeypatch, postgres=True)
    with TestClient(app) as client:
        funded = fund(client, app, gateway, 0, 100000)
        with factory() as session:
            before = len(session.scalars(select(ChainJob)).all()), len(session.scalars(select(AuditRecord)).all())
        response = ledger(client, view="public", limit=100)
        assert response.status_code == 200, response.text
        assert response.json()["activity"]["audience"] == "public"
        assert all(e["job_id"] is None for e in response.json()["activity"]["entries"])
        member = ledger(client, auth=headers(app, "auditor"), limit=100)
        assert member.status_code == 200, member.text
        assert funded["id"] in {e["job_id"] for e in member.json()["activity"]["entries"]}
        with factory() as session:
            after = len(session.scalars(select(ChainJob)).all()), len(session.scalars(select(AuditRecord)).all())
        assert before == after and gateway.sign_count == 2
