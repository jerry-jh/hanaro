from functools import partial
import json
import os
from threading import Event
import time
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from requests.exceptions import ConnectionError, Timeout
from sqlalchemy import select
from web3 import Web3

from app.auth import get_principal
from app.chain import ChainUnavailable, ChainWriteDisabled, Web3ChainGateway
from app.models import AuditRecord, ChainJob, Settlement, SignerNonceState
from app.rpc import ReadRetryHTTPProvider
from app.schemas import Principal, Role
from tests.integration.test_postgres import _factory, pg_engine
from tests.support_kit import support_application
from tests.test_live_writes import create_proposal
from tests.test_read_api import PURPOSE
from tests.test_settlement_workflow import confirm, create_convert, submit
from tests.workflow_kit import action, activate, login


class SubmissionRPC:
    """Use Web3's RPC calls over a synthetic chain that can drop send responses."""

    def __init__(self, gateway, monkeypatch):
        self.send_calls = []
        self.fail_send = False
        self.next_nonce = 0
        self.transactions = {}
        self.mined_transactions = {}
        make_request = gateway.rpc.make_request
        self.accept = gateway.send_raw_transaction

        def request(method, params):
            if method == "eth_sendRawTransaction":
                raw = bytes(Web3.to_bytes(hexstr=params[0]))
                self.send_calls.append(raw)
                if self.fail_send:
                    raise ConnectionError("synthetic send response loss before chain acceptance")
                tx_hash = bytes(Web3.keccak(raw))
                nonce = int.from_bytes(raw[-8:], "big")
                assert nonce == self.next_nonce
                self.accept(raw, tx_hash)
                result = Web3.to_hex(tx_hash)
                self.transactions[result] = {"hash": result, "nonce": hex(nonce)}
                self.next_nonce += 1
            elif method == "eth_getTransactionByHash":
                result = self.transactions.get(params[0])
            elif method == "eth_getTransactionCount":
                address, block = params
                result = hex(self.next_nonce if block in {"latest", "pending"} else max(
                    (int(tx["nonce"], 16) + 1 for number, tx in self.mined_transactions.items()
                     if number <= int(block, 16) and tx["from"].lower() == address.lower()), default=0,
                ))
            elif method == "eth_getBlockByNumber" and params[1]:
                number = int(params[0], 16)
                result = make_request(method, params)["result"]
                result["transactions"] = [self.mined_transactions[number]] if number in self.mined_transactions else []
            else:
                return make_request(method, params)
            return {"jsonrpc": "2.0", "id": 1, "result": result}

        monkeypatch.setattr(gateway.rpc, "make_request", request)
        for name in ("send_raw_transaction", "get_transaction", "pending_nonce", "latest_nonce"):
            # The baseline has no latest nonce API yet.
            method = getattr(Web3ChainGateway, name, None)
            if method is not None:
                monkeypatch.setattr(gateway, name, partial(method, gateway))


@pytest.fixture(params=[
    "sqlite",
    pytest.param("postgres", marks=pytest.mark.skipif(
        os.getenv("POSTGRES_TESTS") != "1", reason="set POSTGRES_TESTS=1 for isolated PostgreSQL tests",
    )),
])
def recovery(request, monkeypatch):
    postgres = request.param == "postgres"
    factory = _factory(request.getfixturevalue("pg_engine")) if postgres else request.getfixturevalue("db_factory")
    app, gateway = support_application(factory, monkeypatch, postgres=postgres)
    login(app, "representative")
    rpc = SubmissionRPC(gateway, monkeypatch)
    with TestClient(app) as client:
        yield app, client, gateway, rpc


def dispatch(client, route, expected="CONFIRMED"):
    response = client.post(f"{route}/dispatch")
    assert response.status_code == 200, response.text
    job = response.json()
    assert job["status"] == expected
    return job


def signed_artifact(app, job_id):
    with app.state.session_factory() as session:
        job = session.get(ChainJob, UUID(job_id))
        return job.nonce, job.tx_hash, job.signed_tx_ciphertext


def _create_clock_job(client, timestamp, key):
    response = client.post(
        "/v1/actions/advance_clock", headers={"Idempotency-Key": key},
        json={"building_id": "building-1", "payload": {"next_timestamp": timestamp}},
    )
    assert response.status_code == 202, response.text
    return f"/v1/jobs/{response.json()['id']}"


@pytest.mark.parametrize("outcome,entry", [
    ("CONFIRMED", "new_job"), ("REVERTED", "get"), ("NONCE_CONFLICT", "get"),
    ("CONFIRMED", "rebroadcast"), ("CONFIRMED", "old_job_dispatch"),
])
def test_recover_submitted_job_after_deployment_switch(recovery, outcome, entry, monkeypatch):
    app, client, gateway, rpc = recovery
    login(app, "operator")
    current_time = gateway.rpc.state["timestamp"]
    previous_route = _create_clock_job(client, current_time + 86400, "previous-clock")
    gateway.hidden_receipt = True
    if outcome == "REVERTED":
        gateway.revert_once = "ForbiddenRole"
    previous = dispatch(client, previous_route, "SUBMITTED")
    gateway.hidden_receipt = False
    previous_id = UUID(previous["id"])
    previous_hash = previous["tx_hash"]
    artifact = signed_artifact(app, previous["id"])
    with app.state.session_factory() as session:
        assert session.scalar(select(SignerNonceState)).active_job_id == previous_id

    original_clock = gateway.contracts["DemoClock"]
    new_address = Web3.to_checksum_address("0x" + "ab" * 20)
    monkeypatch.setitem(gateway.registry.addresses, "DemoClock", new_address)
    monkeypatch.setitem(gateway.contracts, "DemoClock", gateway.web3.eth.contract(address=new_address, abi=original_clock.abi))
    monkeypatch.setitem(gateway.rpc.addresses, "DemoClock", new_address)
    gateway.rpc.state["timestamp"] = current_time
    gateway.rpc.past[gateway.rpc.head]["timestamp"] = current_time
    assert previous["contract_address"] == original_clock.address
    assert original_clock.address not in gateway.registry.addresses.values()

    if outcome == "NONCE_CONFLICT" or entry == "rebroadcast":
        gateway.rpc.receipts.pop(previous_hash)
        rpc.transactions.pop(previous_hash)
    if entry == "new_job":
        next_route = _create_clock_job(client, current_time + 2 * 86400, "current-clock")
        following = dispatch(client, next_route)
        assert following["nonce"] == previous["nonce"] + 1
        assert following["contract_address"] == new_address
        assert gateway.rpc.state["timestamp"] == current_time + 2 * 86400
        assert gateway.sign_count == len(rpc.send_calls) == 2
    elif outcome == "NONCE_CONFLICT":
        other_hash = Web3.to_hex(Web3.keccak(text="operator transaction replacing the old clock transaction"))
        height = gateway.rpc.head
        block_hash = gateway.rpc.block_hash(height)
        competing = {"hash": other_hash, "nonce": hex(previous["nonce"]), "blockNumber": hex(height),
                     "blockHash": block_hash, "from": previous["signer_address"]}
        rpc.mined_transactions[height] = rpc.transactions[other_hash] = competing
        gateway.rpc.receipts[other_hash] = dict(status="0x1", blockNumber=hex(height), blockHash=block_hash,
            transactionHash=other_hash, transactionIndex="0x0", gasUsed="0x5208", cumulativeGasUsed="0x5208", logs=[])
        app.state.transaction_service.required_confirmations = 2
        pending = client.get(previous_route)
        assert pending.status_code == 200, pending.text
        assert pending.json()["status"] == "SUBMITTED"
        with app.state.session_factory() as session:
            assert session.scalar(select(SignerNonceState)).active_job_id == previous_id
        gateway.rpc.mine()
    elif entry == "rebroadcast":
        rpc.next_nonce = previous["nonce"]
        accept = rpc.accept

        def accept_previous(raw, tx_hash):
            assert Web3.to_hex(tx_hash) == previous_hash
            with monkeypatch.context() as patch:
                patch.setitem(gateway.rpc.addresses, "DemoClock", original_clock.address)
                accept(raw, tx_hash)
            gateway.rpc.state["timestamp"] = current_time
            gateway.rpc.past[gateway.rpc.head]["timestamp"] = current_time

        rpc.accept = accept_previous
    elif entry == "old_job_dispatch":
        with app.state.session_factory() as session:
            session.get(ChainJob, previous_id).building_id = "previous-building"
            session.commit()
        # Access to the previous building must still be explicit.
        assert client.post(f"{previous_route}/dispatch").status_code == 404
        app.dependency_overrides[get_principal] = lambda: Principal(
            user_id="user-operator", roles={Role.OPERATOR}, building_ids={"building-1", "previous-building"},
        )
        recovered_by_dispatch = dispatch(client, previous_route)

    if outcome == "REVERTED":
        def reject_current_deployment_validation():
            pytest.fail("previous deployment receipt recovery validated the current deployment")

        monkeypatch.setattr(gateway, "assert_ready", reject_current_deployment_validation)
        monkeypatch.setattr(gateway, "assert_writes_enabled", reject_current_deployment_validation)

    response = client.get(previous_route)
    assert response.status_code == 200, response.text
    recovered = response.json()
    if entry == "old_job_dispatch":
        assert recovered_by_dispatch == recovered
    assert recovered["status"] == outcome
    assert recovered["id"] == previous["id"] and recovered["tx_hash"] == previous_hash
    assert recovered["contract_address"] == previous["contract_address"]
    assert recovered["receipt_status"] == {"CONFIRMED": 1, "REVERTED": 0, "NONCE_CONFLICT": None}[outcome]
    assert recovered["events"] == []
    assert signed_artifact(app, previous["id"]) == artifact
    assert dispatch(client, previous_route, outcome) == recovered
    if entry != "new_job":
        assert gateway.rpc.state["timestamp"] == current_time
        assert gateway.sign_count == 1
        assert rpc.send_calls == [rpc.send_calls[0]] * (2 if entry == "rebroadcast" else 1)
    with app.state.session_factory() as session:
        assert session.scalar(select(SignerNonceState)).active_job_id is None
        reason = "NONCE_CONFLICT" if outcome == "NONCE_CONFLICT" else "PREVIOUS_DEPLOYMENT_RECEIPT"
        audit = session.scalars(select(AuditRecord).where(
            AuditRecord.job_id == previous_id, AuditRecord.reason_code == reason,
        )).one()
        assert audit.outcome == outcome
        if outcome == "NONCE_CONFLICT":
            assert audit.details["competing_tx_hash"] == other_hash
        else:
            assert audit.details["contract_address"] == original_clock.address
            assert audit.details["receipt_status"] == recovered["receipt_status"]


def test_previous_deployment_receipt_does_not_update_settlement(recovery, monkeypatch):
    app, client, gateway, rpc = recovery
    gateway.hidden_receipt = True
    previous = submit(client, app)
    gateway.hidden_receipt = False
    assert previous["status"] == "SUBMITTED"
    assert gateway.rpc.receipts[previous["tx_hash"]]["logs"]
    monkeypatch.setitem(gateway.registry.addresses, "SettlementVault", Web3.to_checksum_address("0x" + "ab" * 20))

    response = client.get(f"/v1/jobs/{previous['id']}")

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "CONFIRMED"
    assert response.json()["events"] == []
    with app.state.session_factory() as session:
        settlement = session.scalars(select(Settlement)).one()
        assert settlement.submit_job_id == UUID(previous["id"])
        assert settlement.state == "DRAFT"
        assert session.scalar(select(SignerNonceState)).active_job_id is None
    assert gateway.sign_count == len(rpc.send_calls) == 1


def test_rebroadcast_get_recovers_unknown_with_same_signed_bytes(recovery):
    app, client, gateway, rpc = recovery
    route = create_proposal(client, gateway, "recover-by-get")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    artifact = signed_artifact(app, original["id"])
    assert len(rpc.send_calls) == 1 and gateway.rpc.state["proposals"] == {}
    rpc.fail_send = False

    response = client.get(route)

    assert response.status_code == 200, response.text
    confirmed = response.json()
    assert confirmed["status"] == "CONFIRMED"
    assert confirmed["receipt_status"] == 1
    assert confirmed["id"] == original["id"] and confirmed["tx_hash"] == original["tx_hash"]
    assert signed_artifact(app, confirmed["id"]) == artifact
    assert len(gateway.rpc.state["proposals"]) == 1
    assert client.get(route).json() == confirmed
    assert dispatch(client, route) == confirmed
    assert gateway.sign_count == 1
    assert rpc.send_calls == [rpc.send_calls[0]] * 2


@pytest.mark.parametrize("previous_status", ["SIGNED", "SUBMISSION_UNKNOWN"])
def test_rebroadcast_new_job_releases_incumbent_reservation(recovery, previous_status, monkeypatch):
    app, client, gateway, rpc = recovery
    previous_route = create_proposal(client, gateway, "previous-run")
    rpc.fail_send = True
    if previous_status == "SUBMISSION_UNKNOWN":
        dispatch(client, previous_route, previous_status)
    else:
        def interrupted(*args):
            raise RuntimeError("interrupted after signing commit")

        with monkeypatch.context() as patch:
            patch.setattr(app.state.transaction_service, "_submit_persisted", interrupted)
            with pytest.raises(RuntimeError, match="interrupted after signing commit"):
                client.post(f"{previous_route}/dispatch")
    previous_id = previous_route.rsplit("/", 1)[1]
    artifact = signed_artifact(app, previous_id)
    with app.state.session_factory() as session:
        assert session.get(ChainJob, UUID(previous_id)).status == previous_status
    new_route = create_proposal(client, gateway, "new-run")
    busy = client.post(f"{new_route}/dispatch")
    assert busy.status_code == 409, busy.text
    assert busy.json()["error"]["code"] == "SIGNER_BUSY"
    assert busy.json()["error"]["details"]["active_job_id"] == previous_id
    assert gateway.sign_count == 1
    rpc.fail_send = False

    new = dispatch(client, new_route)

    assert new["nonce"] == artifact[0] + 1
    assert signed_artifact(app, previous_id) == artifact
    with app.state.session_factory() as session:
        assert session.get(ChainJob, UUID(previous_id)).status == "CONFIRMED"
        assert session.scalar(select(SignerNonceState)).active_job_id is None
    assert len(gateway.rpc.state["proposals"]) == 2
    assert gateway.sign_count == 2
    attempts = 2 if previous_status == "SIGNED" else 3
    assert rpc.send_calls[:-1] == [rpc.send_calls[0]] * attempts
    assert rpc.send_calls[-1] != rpc.send_calls[0]


def test_rebroadcast_get_requires_confirmed_different_transaction(recovery):
    app, client, gateway, rpc = recovery
    route = create_proposal(client, gateway, "nonce-conflict")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    artifact = signed_artifact(app, original["id"])
    rpc.fail_send = False
    other_hash = Web3.to_hex(Web3.keccak(text="transaction submitted outside Hanaro"))
    assert other_hash != original["tx_hash"]
    gateway.rpc.mine()
    height = gateway.rpc.head
    block_hash = gateway.rpc.block_hash(height)
    transaction = {"hash": other_hash, "nonce": hex(original["nonce"]), "blockNumber": hex(height),
                   "blockHash": block_hash, "from": gateway.registry.roles["representative"]}
    rpc.mined_transactions[height] = rpc.transactions[other_hash] = transaction
    gateway.rpc.receipts[other_hash] = dict(status="0x1", blockNumber=hex(height), blockHash=block_hash,
        transactionHash=other_hash, transactionIndex="0x0", gasUsed="0x5208", cumulativeGasUsed="0x5208", logs=[])
    rpc.next_nonce = original["nonce"] + 1
    app.state.transaction_service.required_confirmations = 2
    assert client.get(route).json() == original
    gateway.rpc.mine()

    response = client.get(route)

    assert response.status_code == 200, response.text
    conflict = response.json()
    assert conflict["status"] == conflict["error_code"] == "NONCE_CONFLICT"
    assert conflict["receipt_status"] is None
    assert conflict["id"] == original["id"] and conflict["tx_hash"] == original["tx_hash"]
    assert signed_artifact(app, original["id"]) == artifact
    with app.state.session_factory() as session:
        audit = session.scalar(select(AuditRecord).where(
            AuditRecord.job_id == UUID(original["id"]), AuditRecord.reason_code == "NONCE_CONFLICT",
        ))
        assert audit is not None
        assert audit.details["competing_tx_hash"] == other_hash
        assert session.scalar(select(SignerNonceState)).active_job_id is None
    assert client.get(route).json() == conflict
    assert dispatch(client, route, "NONCE_CONFLICT") == conflict
    assert gateway.rpc.state["proposals"] == {}
    assert gateway.sign_count == len(rpc.send_calls) == 1


def test_rebroadcast_get_leaves_known_pending_hash_alone(recovery):
    _, client, gateway, rpc = recovery
    route = create_proposal(client, gateway, "known-pending")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    rpc.fail_send = False
    rpc.transactions[original["tx_hash"]] = {
        "hash": original["tx_hash"], "nonce": hex(original["nonce"]), "blockHash": None,
    }

    response = client.get(route)

    assert response.status_code == 200, response.text
    job = response.json()
    assert job["status"] in {"SUBMITTED", "SUBMISSION_UNKNOWN"}
    assert job["tx_hash"] == original["tx_hash"]
    assert gateway.sign_count == len(rpc.send_calls) == 1


def test_rebroadcast_get_preserves_read_only_access_and_write_gate(recovery, monkeypatch):
    app, client, gateway, rpc = recovery
    route = create_proposal(client, gateway, "write-authorization")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    rpc.fail_send = False

    login(app, "auditor")
    response = client.get(route)
    assert response.status_code == 200, response.text
    assert response.json() == original
    assert len(rpc.send_calls) == 1

    def disabled():
        raise ChainWriteDisabled("writes disabled for synthetic test")

    login(app, "representative")
    with monkeypatch.context() as patch:
        patch.setattr(gateway, "assert_writes_enabled", disabled)
        response = client.get(route)
        assert response.status_code == 200, response.text
        assert response.json() == original
    assert len(rpc.send_calls) == 1


def test_advanced_nonce_and_lagging_receipt_recovers_original(recovery, monkeypatch):
    app, client, gateway, rpc = recovery
    route = create_proposal(client, gateway, "lagging-receipt")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    _, tx_hash, _ = signed_artifact(app, original["id"])
    rpc.accept(rpc.send_calls[0], tx_hash)
    rpc.next_nonce += 1

    receipt = gateway.get_receipt
    misses = iter([True, True])

    def lagging_receipt(tx):
        return None if tx == tx_hash and next(misses, False) else receipt(tx)

    monkeypatch.setattr(gateway, "get_receipt", lagging_receipt)
    response = client.get(route)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "CONFIRMED"
    assert response.json()["tx_hash"] == original["tx_hash"]
    assert gateway.sign_count == len(rpc.send_calls) == 1


def mark_legacy_conflict(app, job_id):
    with app.state.session_factory() as session:
        job = session.get(ChainJob, UUID(job_id))
        job.status = job.error_code = "NONCE_CONFLICT"
        session.get(SignerNonceState, (job.chain_id, job.signer_address)).active_job_id = None
        session.add(AuditRecord(job_id=job.id, action=job.action, outcome=job.status, reason_code=job.error_code))
        session.commit()


@pytest.mark.parametrize("recovery_path,outcome", [
    ("get", "CONFIRMED"), ("dispatch", "REVERTED"), ("signer", "CONFIRMED"),
])
def test_legacy_conflict_rechecks_original_receipt(recovery, recovery_path, outcome):
    app, client, gateway, rpc = recovery
    route = create_proposal(client, gateway, "legacy-conflict")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    mark_legacy_conflict(app, original["id"])
    assert client.get(route).json()["status"] == "NONCE_CONFLICT"
    if outcome == "REVERTED":
        gateway.revert_once = "ForbiddenRole"
    _, tx_hash, _ = signed_artifact(app, original["id"])
    rpc.accept(rpc.send_calls[0], tx_hash)
    rpc.next_nonce += 1
    rpc.fail_send = False

    if recovery_path == "get":
        assert client.get(route).json()["status"] == outcome
    elif recovery_path == "dispatch":
        dispatch(client, route, outcome)
    else:
        dispatch(client, create_proposal(client, gateway, "inspect-signer"))
    with app.state.session_factory() as session:
        job = session.get(ChainJob, UUID(original["id"]))
        assert job.status == outcome and job.receipt_status == (outcome == "CONFIRMED")
        assert job.error_code == (None if outcome == "CONFIRMED" else "FORBIDDEN_ROLE")
    assert gateway.sign_count == len(rpc.send_calls) == (2 if recovery_path == "signer" else 1)


def test_released_nonce_conflict_cannot_create_second_payment_request(recovery, monkeypatch):
    app, client, gateway, rpc = recovery
    activate(client, app, gateway)
    login(app, "representative")
    payload = dict(amount=1000, recipient=gateway.registry.roles["vendor"], purpose=Web3.to_hex(PURPOSE), source=0)

    def create(key, **overrides):
        response = client.post("/v1/actions/request_payment", headers={"Idempotency-Key": key},
            json={"building_id": "building-1", "payload": payload | overrides})
        assert response.status_code == 202, response.text
        return f"/v1/jobs/{response.json()['id']}"

    route = create("old-payment")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    mark_legacy_conflict(app, original["id"])
    assert create("old-payment") == route
    rpc.fail_send = False
    signed = gateway.sign_count
    sent = len(rpc.send_calls)
    _, tx_hash, _ = signed_artifact(app, original["id"])
    rpc.accept(rpc.send_calls[-1], tx_hash)
    rpc.next_nonce += 1

    receipt = gateway.get_receipt
    with monkeypatch.context() as patch:
        patch.setattr(gateway, "get_receipt", lambda tx: None if tx == tx_hash else receipt(tx))
        new = dispatch(client, create("different-run", recipient=payload["recipient"].lower()), "PRECHECK_FAILED")
    assert new["error_code"] == "PAYMENT_REQUEST_NONCE_CONFLICT" and new["tx_hash"] is None
    assert gateway.sign_count == signed and len(rpc.send_calls) == sent
    dispatch(client, route)
    after = dispatch(client, create("another-run"), "PRECHECK_FAILED")
    assert after["error_code"] == new["error_code"] and after["tx_hash"] is None
    assert gateway.sign_count == signed and len(rpc.send_calls) == sent
    assert len(gateway.rpc.state["requests"]) == 1
    dispatch(client, create("different-payment", amount=1001))
    assert len(gateway.rpc.state["requests"]) == 2


def test_get_refresh_budget_returns_stored_job_and_can_resume(recovery, monkeypatch):
    _, client, gateway, rpc = recovery
    route = create_proposal(client, gateway, "get-budget")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    rpc.fail_send = False
    provider = ReadRetryHTTPProvider("http://synthetic", min_interval=0)
    monkeypatch.setattr(gateway.web3, "provider", provider)
    elapsed = 0.0
    latency = 3.9

    def advance(seconds):
        nonlocal elapsed
        elapsed += seconds

    def post(_endpoint, data, **kwargs):
        timeout = kwargs["timeout"]
        advance(min(latency, timeout))
        if latency > timeout:
            raise Timeout("synthetic delay")
        request = json.loads(data)

        def reply(call):
            return gateway.rpc.make_request(call["method"], call["params"]) | {"id": call["id"]}

        return json.dumps([reply(call) for call in request] if isinstance(request, list) else reply(request)).encode()

    monkeypatch.setattr(provider._request_session_manager, "make_post_request", post)
    monkeypatch.setattr("app.rpc.time", SimpleNamespace(monotonic=lambda: elapsed, sleep=advance))
    response = client.get(route)
    assert elapsed <= 20.1
    assert response.status_code == 200, response.text
    assert response.json() == original
    assert rpc.send_calls == [rpc.send_calls[0]] * 2

    latency = 0
    assert client.get(route).json()["status"] == "CONFIRMED"
    assert gateway.sign_count == 1 and rpc.send_calls == [rpc.send_calls[0]] * 2


def test_get_refresh_budget_caps_a_stalled_transport(recovery, monkeypatch):
    _, client, gateway, rpc = recovery
    route = create_proposal(client, gateway, "transport-stall")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    provider = ReadRetryHTTPProvider("http://synthetic", min_interval=0)
    monkeypatch.setattr(gateway.web3, "provider", provider)
    monkeypatch.setattr("app.transactions.JOB_REFRESH_SECONDS", 0.2, raising=False)
    started = Event()
    release = Event()

    def stalled(*args, **kwargs):
        started.set()
        release.wait(timeout=3)
        raise Timeout("synthetic stalled response")

    monkeypatch.setattr(provider._request_session_manager, "make_post_request", stalled)
    start = time.monotonic()
    try:
        response = client.get(route)
        assert time.monotonic() - start < 1.5
        assert started.is_set()
        assert response.status_code == 200, response.text
        assert response.json() == original
    finally:
        release.set()


@pytest.mark.parametrize("action_name", ["fund_budget", "convert_settlement"])
def test_get_returns_stored_support_or_conversion_on_rpc_failure(recovery, monkeypatch, action_name):
    app, client, gateway, rpc = recovery
    if action_name == "convert_settlement":
        predecessor = submit(client, app)
        assert confirm(client, app).status_code == 200
        created = create_convert(client, app)
    else:
        predecessor = action(client, app, "district", "fund_budget_approve", {"amount": 300})
        created = client.post("/v1/actions/fund_budget", headers={"Idempotency-Key": "support-rpc"},
            json={"building_id": "building-1",
                  "payload": {"program": 0, "amount": 300, "approval_job_id": predecessor["id"]}})
    assert created.status_code == 202, created.text
    route = f"/v1/jobs/{created.json()['id']}"
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    sent = len(rpc.send_calls)

    predecessor_hash = Web3.to_bytes(hexstr=predecessor["tx_hash"])
    receipt = gateway.get_receipt

    def failed(tx_hash):
        if tx_hash != predecessor_hash:
            return receipt(tx_hash)
        if action_name == "convert_settlement":
            raise ChainUnavailable("synthetic settlement verification RPC outage")
        return None

    monkeypatch.setattr(gateway, "get_receipt", failed)
    response = client.get(route)
    assert response.status_code == 200, response.text
    assert response.json() == original
    assert client.post(f"{route}/dispatch").status_code == 503
    assert len(rpc.send_calls) == sent


def test_postgres_get_does_not_wait_on_job_row_lock(recovery):
    app, client, gateway, rpc = recovery
    with app.state.session_factory() as session:
        if session.connection().dialect.name != "postgresql":
            pytest.skip("requires real PostgreSQL locking")
    route = create_proposal(client, gateway, "locked-get")
    rpc.fail_send = True
    original = dispatch(client, route, "SUBMISSION_UNKNOWN")
    with app.state.session_factory() as holder:
        holder.get(ChainJob, UUID(original["id"]), with_for_update=True)
        start = time.monotonic()
        response = client.get(route)
    assert time.monotonic() - start < 2
    assert response.status_code == 200, response.text
    assert response.json() == original
    assert len(rpc.send_calls) == 1
