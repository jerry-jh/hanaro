from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.models import ChainJob, Settlement
from app.settlements import encode_settlement_id
from tests.workflow_kit import action, activate, application, login, ready, request_payment


@pytest.fixture
def settlement_env(db_factory, monkeypatch):
    app, g = application(db_factory, monkeypatch)
    g.rpc.state["parking"] = 0
    g.rpc.mine()
    with TestClient(app) as client:
        yield client, app, g


def submit(client, app, **changes):
    payload = dict(settlement_id="ST-202610-001", period=202610, gross_amount=160000, evidence_reference="demo-parking-oct")
    payload.update(changes)
    return action(client, app, "platform", "submit_settlement", payload, key="submit-oct")


def confirm(client, app, settlement_id="ST-202610-001", **changes):
    login(app, "bankA")
    data = dict(settlement_id=settlement_id, amount=93120, reference="demo-deposit-oct", simulation_only=True)
    data.update(changes)
    return client.post("/v1/buildings/building-1/settlement/deposit-confirmation", json=data)


def create_convert(client, app, settlement_id="ST-202610-001", **changes):
    login(app, "bankA")
    payload = dict(settlement_id=settlement_id, amount=93120)
    payload.update(changes)
    return client.post("/v1/actions/convert_settlement", headers={"Idempotency-Key": str(uuid4())}, json={"building_id": "building-1", "payload": payload})


def read(client, settlement_id="ST-202610-001"):
    return client.get("/v1/buildings/building-1/settlement", params={"settlement_id": settlement_id})


def exercise_settlement_flow(client, app, g):
    activate(client, app, g)
    unfunded = request_payment(client, app, g)
    assert unfunded["status"] == "PRECHECK_FAILED" and unfunded["error_name"] == "InsufficientBalance"
    assert unfunded["tx_hash"] is None
    submitted = submit(client, app)
    assert submitted["status"] == "CONFIRMED"
    assert g.rpc.state["parking"] == 0
    before = read(client).json()
    assert before["record"]["building_share"] == 93120 and before["chain"]["exists"]
    assert before["record"]["pg_fee_amount"] == 4800 and before["record"]["operator_share"] == 62080
    assert before["record"]["settlement_id"] == "ST-202610-001"
    assert before["submission_event"]["tx_hash"] == submitted["tx_hash"]
    assert create_convert(client, app).json()["error"]["code"] == "DEPOSIT_CONFIRMATION_REQUIRED"
    denied = client.get("/v1/buildings/building-1/audit").json()["entries"][0]
    assert denied["action"] == "convert_settlement" and denied["details"]["function"] == "convertSettlement"
    proof = confirm(client, app)
    assert proof.status_code == 200 and proof.json()["confirmation_kind"] == "demo_evidence_only"
    assert confirm(client, app).json()["recorded_at"] == proof.json()["recorded_at"]
    converted = action(client, app, "bankA", "convert_settlement", {"settlement_id": "ST-202610-001", "amount": 93120}, key="convert-oct")
    assert converted["status"] == "CONFIRMED"
    assert {e["event"] for e in converted["events"]} >= {"SettlementConverted", "DepositRecorded", "DepositIssued", "Transfer"}
    assert g.rpc.state["parking"] == 93120
    current = read(client).json()
    assert current["conversion_verified"] and current["record"]["state"] == "CONVERTED"
    count = g.sign_count
    replay = action(client, app, "bankA", "convert_settlement", {"settlement_id": "ST-202610-001", "amount": 93120}, key="convert-oct")
    assert replay["id"] == converted["id"] and g.sign_count == count
    assert create_convert(client, app).json()["error"]["code"] == "CONVERSION_ALREADY_CREATED"
    requested = request_payment(client, app, g)
    ready(client, app, int(requested["request_id"]))
    paid = action(client, app, "bankA", "execute_payment", {"request_id": int(requested["request_id"])})
    assert paid["status"] == "CONFIRMED" and g.rpc.state["parking"] == 13120
    login(app, "auditor")
    final = client.get("/v1/buildings/building-1/settlement/history", params={"settlement_id": "ST-202610-001"})
    assert final.status_code == 200, final.text
    assert final.json()["state"]["chain"]["vault_balance"] == 13120
    assert final.json()["state"]["conversion_verified"]
    assert len(final.json()["jobs"]) == 2


def test_settlement_conversion_and_cleaning_payment(settlement_env):
    exercise_settlement_flow(*settlement_env)


def test_unknown_submission_same_bytes_and_receipt_failure(settlement_env):
    client, app, g = settlement_env
    g.timeout_once = True
    unknown = submit(client, app)
    assert unknown["status"] == "SUBMISSION_UNKNOWN"
    assert confirm(client, app).status_code == 409
    assert create_convert(client, app).json()["error"]["code"] == "SETTLEMENT_SUBMISSION_NOT_CONFIRMED"
    count = g.sign_count
    login(app, "platform")
    recovered = client.post(f"/v1/jobs/{unknown['id']}/dispatch").json()
    assert recovered["status"] == "CONFIRMED" and recovered["tx_hash"] == unknown["tx_hash"] and g.sign_count == count
    assert confirm(client, app).status_code == 200
    g.revert_once = "SettlementAmountMismatch"
    converted = action(client, app, "bankA", "convert_settlement", {"settlement_id": "ST-202610-001", "amount": 93120})
    assert converted["status"] == "REVERTED" and converted["receipt_status"] == 0
    assert read(client).json()["chain"]["converted"] is False and g.rpc.state["parking"] == 0


def test_amount_conflicts_proof_and_submission_event_required(settlement_env):
    client, app, g = settlement_env
    s = submit(client, app)
    assert create_convert(client, app, amount=90000).json()["error"]["code"] == "SETTLEMENT_AMOUNT_MISMATCH"
    assert confirm(client, app, amount=90000).status_code == 409
    assert confirm(client, app, simulation_only=False).status_code == 422
    confirm(client, app)
    assert confirm(client, app, reference="changed-proof").status_code == 409
    g.rpc.receipts[s["tx_hash"]]["logs"] = []
    job = create_convert(client, app).json()
    failed = client.post(f"/v1/jobs/{job['id']}/dispatch")
    assert failed.status_code == 503 and g.sign_count == 1


def test_db_chain_amount_mismatch_rejected_before_signing(settlement_env):
    client, app, g = settlement_env
    submit(client, app)
    confirm(client, app)
    job = create_convert(client, app).json()
    encoded = encode_settlement_id("ST-202610-001")
    g.rpc.state["settlements"][encoded]["amount"] = 99999
    g.rpc.mine()
    # The earlier receipt remains valid at its historical block; current getter differs.
    response = client.post(f"/v1/jobs/{job['id']}/dispatch").json()
    assert response["status"] == "PRECHECK_FAILED" and response["error_code"] == "SETTLEMENT_AMOUNT_MISMATCH"
    assert g.sign_count == 1


def test_invalid_period_id_and_permissions(settlement_env):
    client, app, g = settlement_env
    login(app, "platform")
    for period in (202600, 202613, 197001):
        response = client.post("/v1/actions/submit_settlement", headers={"Idempotency-Key": str(uuid4())},
                               json={"building_id": "building-1", "payload": {"settlement_id": "invalid", "period": period, "gross_amount": 160000}})
        assert response.status_code == 422
    assert create_convert(client, app, settlement_id="missing").status_code == 409
    submit(client, app)
    login(app, "viewer")
    assert client.post("/v1/buildings/building-1/settlement/deposit-confirmation", json=dict(settlement_id="ST-202610-001", amount=93120, reference="demo", simulation_only=True)).status_code == 403
    assert read(client).json()["record"]["offchain_reference"] is None
    assert len(encode_settlement_id("정산-10")) == 32
    assert read(client, "한"*11).status_code == 422


def test_submission_evidence_and_duplicate_content(settlement_env):
    client, app, g = settlement_env
    missing = submit(client, app, evidence_reference=None)
    assert missing["status"] == "PRECHECK_FAILED" and missing["error_code"] == "SETTLEMENT_EVIDENCE_REQUIRED"
    assert g.sign_count == 0
    login(app, "platform")
    for gross, code in ((160000, "DUPLICATE_SETTLEMENT"), (200000, "SETTLEMENT_CONTENT_CONFLICT")):
        duplicate = client.post("/v1/actions/submit_settlement", headers={"Idempotency-Key": str(uuid4())},
                                json={"building_id": "building-1", "payload": dict(settlement_id="ST-202610-001", period=202610, gross_amount=gross)})
        assert duplicate.json()["error"]["code"] == code


def test_conversion_receipt_must_include_mint_and_getter(settlement_env, monkeypatch):
    client, app, g = settlement_env
    submit(client, app)
    confirm(client, app)
    send = g.send_raw_transaction
    def hide_after_conversion(*args):
        send(*args)
        g.hidden_receipt = True
    monkeypatch.setattr(g, "send_raw_transaction", hide_after_conversion)
    converted = action(client, app, "bankA", "convert_settlement", {"settlement_id": "ST-202610-001", "amount": 93120})
    assert converted["status"] == "SUBMITTED"
    g.hidden_receipt = False
    receipt = g.rpc.receipts[converted["tx_hash"]]
    transfer_topic = g.web3.to_hex(g.web3.keccak(text="Transfer(address,address,uint256)"))
    receipt["logs"] = [log for log in receipt["logs"] if log["topics"][0] != transfer_topic]
    response = client.get(f"/v1/jobs/{converted['id']}")
    assert response.status_code == 503
    with app.state.session_factory() as session:
        assert session.scalar(select(Settlement)).state == "SUBMITTED"


def test_conversion_timeout_and_signing_failure_reuse_job(settlement_env, monkeypatch):
    from app.chain import ChainUnavailable
    client, app, g = settlement_env
    submit(client, app)
    confirm(client, app)
    created = create_convert(client, app).json()
    sign = g.sign_action
    def offline(*args, **kwargs): raise ChainUnavailable("synthetic signing RPC outage")
    monkeypatch.setattr(g, "sign_action", offline)
    assert client.post(f"/v1/jobs/{created['id']}/dispatch").status_code == 503
    with app.state.session_factory() as session:
        stored = session.get(ChainJob, UUID(created["id"]))
        assert stored.status == "CREATED" and stored.tx_hash is None and stored.nonce is None
    monkeypatch.setattr(g, "sign_action", sign)
    g.timeout_once = True
    unknown = client.post(f"/v1/jobs/{created['id']}/dispatch").json()
    assert unknown["status"] == "SUBMISSION_UNKNOWN"
    assert create_convert(client, app).json()["error"]["code"] == "CONVERSION_ALREADY_CREATED"
    count = g.sign_count
    result = client.post(f"/v1/jobs/{created['id']}/dispatch").json()
    assert result["status"] == "CONFIRMED" and result["tx_hash"] == unknown["tx_hash"]
    assert result["nonce"] == unknown["nonce"] and g.sign_count == count and g.rpc.state["parking"] == 93120


def test_legacy_signed_conversion_cannot_bypass_workflow_guard(settlement_env):
    client, app, g = settlement_env
    submit(client, app)
    confirm(client, app)
    g.timeout_once = True
    signed = action(client, app, "bankA", "convert_settlement", {"settlement_id":"ST-202610-001","amount":93120})
    assert signed["status"] == "SUBMISSION_UNKNOWN"
    with app.state.session_factory() as session:
        session.scalar(select(Settlement)).convert_job_id = None  # isolated legacy-data fixture only
        job = session.get(ChainJob, UUID(signed["id"]))
        original = job.nonce, bytes(job.tx_hash), bytes(job.signed_tx_ciphertext)
        session.commit()
    count = g.sign_count
    assert client.post(f"/v1/jobs/{signed['id']}/dispatch").status_code == 503
    with app.state.session_factory() as session:
        job = session.get(ChainJob, UUID(signed["id"]))
        assert job.status == "SUBMISSION_UNKNOWN"
        assert (job.nonce, bytes(job.tx_hash), bytes(job.signed_tx_ciphertext)) == original
    assert g.sign_count == count and g.rpc.state["parking"] == 0


def test_mined_conversion_receipt_wins_over_stale_signed_state(settlement_env):
    client, app, g = settlement_env
    submit(client, app)
    confirm(client, app)
    converted = action(client, app, "bankA", "convert_settlement", {"settlement_id":"ST-202610-001","amount":93120})
    count = g.sign_count
    with app.state.session_factory() as session:
        job = session.get(ChainJob, UUID(converted["id"]))
        # Simulate a second dispatcher that acquires the lock after broadcast
        # committed but before the first dispatcher persisted finality.
        job.status = "SIGNED"
        job.receipt_json = None
        session.scalar(select(Settlement)).state = "SUBMITTED"
        session.commit()
        refreshed = app.state.transaction_service._submit_persisted(session, job)
        assert refreshed.status == "CONFIRMED"
        assert session.scalar(select(Settlement)).state == "CONVERTED"
    assert g.sign_count == count and g.rpc.state["parking"] == 93120


@pytest.mark.parametrize("role,name,payload", [("viewer", "submit_settlement", {"settlement_id":"deny","period":202610,"gross_amount":160000}),
    ("bankA", "submit_settlement", {"settlement_id":"deny","period":202610,"gross_amount":160000}),
    ("platform", "convert_settlement", {"settlement_id":"deny","amount":93120}),
    ("bankB", "convert_settlement", {"settlement_id":"deny","amount":93120})])
def test_role_denials(settlement_env, role, name, payload):
    client, app, g = settlement_env
    login(app, role)
    response = client.post(f"/v1/actions/{name}", headers={"Idempotency-Key": str(uuid4())}, json={"building_id":"building-1","payload":payload})
    assert response.status_code == 403 and g.sign_count == 0


def test_id_encoding_alias_and_rpc_failure(settlement_env):
    client, app, g = settlement_env
    submit(client, app, settlement_id="한"*10+"ab")
    assert read(client, "bad\x00id").status_code == 422
    login(app, "platform")
    invalid = client.post("/v1/actions/submit_settlement", headers={"Idempotency-Key":str(uuid4())},
        json={"building_id":"building-1","payload":{"settlement_id":"bad\x00id","period":202610,"gross_amount":160000}})
    assert invalid.status_code == 422
    assert read(client, "한"*10+"ab").json()["chain"]["settlement_id_hex"] == "0x"+encode_settlement_id("한"*10+"ab").hex()
    g.rpc.fail = True
    assert read(client, "한"*10+"ab").status_code == 503


def exercise_populated_migration(engine):
    from unittest.mock import patch
    from pathlib import Path
    from alembic import command
    from alembic.config import Config
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext
    from sqlalchemy import inspect, text
    from app.database import Base
    config = Config(str(Path(__file__).resolve().parents[1]/"alembic.ini"))
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1]/"alembic"))
    old_id = uuid4()
    with patch("sqlalchemy.engine_from_config", return_value=engine):
        command.upgrade(config,"head")
        command.downgrade(config,"0002_chain_submission")
        with engine.begin() as connection:
            connection.execute(Settlement.__table__.insert().values(id=old_id, building_id="legacy", period=202610,
                settlement_id_text="legacy",settlement_id_bytes32=encode_settlement_id("legacy"),gross_amount=160000,
                pg_fee_amount=4800,net_amount=155200,building_share=93120,operator_share=62080,state="DRAFT"))
        command.upgrade(config,"head")
        with engine.connect() as connection:
            assert connection.scalar(select(Settlement.convert_job_id).where(Settlement.id==old_id)) is None
            assert int(connection.scalar(select(Settlement.building_share).where(Settlement.id==old_id))) == 93120
            assert compare_metadata(MigrationContext.configure(connection),Base.metadata) == []
        command.downgrade(config,"0002_chain_submission")
        with engine.connect() as connection:
            assert "convert_job_id" not in {c["name"] for c in inspect(connection).get_columns("settlements")}
            assert connection.scalar(text("SELECT count(*) FROM settlements WHERE building_id='legacy'")) == 1
        command.upgrade(config,"head")


def test_populated_sqlite_migration_preserves_legacy_settlement(tmp_path):
    from sqlalchemy import create_engine
    engine = create_engine("sqlite:///"+str(tmp_path/"migration.db"))
    exercise_populated_migration(engine)
    engine.dispose()
