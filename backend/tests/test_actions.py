from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select

from app.auth import get_principal
from app.models import AuditRecord, ChainJob, Settlement
from app.schemas import Principal, Role


def set_principal(app, principal: Principal) -> None:
    app.dependency_overrides[get_principal] = lambda: principal


def request_payment_payload() -> dict[str, object]:
    return {
        "amount": 80000,
        "recipient": "0x" + "1" * 40,
        "purpose": "0x" + "2" * 64,
        "source": 0,
    }


def test_create_action_persists_job_without_transaction(client, app, representative, db_factory) -> None:
    set_principal(app, representative)
    response = client.post(
        "/v1/actions/request_payment",
        headers={"Idempotency-Key": "request-1"},
        json={"building_id": "building-1", "payload": request_payment_payload()},
    )
    assert response.status_code == 202
    body = response.json()
    assert body["status"] == "CREATED"
    assert body["execution"] == "dispatch"
    assert body["tx_hash"] is None
    assert body["contract"] == "SettlementVault"
    assert body["function"] == "requestPayment"
    with db_factory() as session:
        job = session.get(ChainJob, UUID(body["id"]))
        audit = session.scalar(select(AuditRecord).where(AuditRecord.job_id == job.id))
        assert job is not None
        assert job.tx_hash is None
        assert audit.outcome == "ACCEPTED"
        assert audit.tx_hash is None


def test_idempotent_replay_returns_same_job(client, app, representative, db_factory) -> None:
    set_principal(app, representative)
    body = {"building_id": "building-1", "payload": request_payment_payload()}
    headers = {"Idempotency-Key": "same-request"}
    first = client.post("/v1/actions/request_payment", headers=headers, json=body)
    second = client.post("/v1/actions/request_payment", headers=headers, json=body)
    assert first.status_code == 202
    assert second.status_code == 202
    assert first.json()["id"] == second.json()["id"]
    with db_factory() as session:
        assert session.scalar(select(func.count()).select_from(ChainJob)) == 1
        outcomes = set(session.scalars(select(AuditRecord.outcome)).all())
        assert outcomes == {"ACCEPTED", "IDEMPOTENT_REPLAY"}


def test_reused_idempotency_key_with_different_payload_conflicts(client, app, representative) -> None:
    set_principal(app, representative)
    headers = {"Idempotency-Key": "same-key"}
    first = client.post(
        "/v1/actions/request_payment",
        headers=headers,
        json={"building_id": "building-1", "payload": request_payment_payload()},
    )
    changed = request_payment_payload()
    changed["amount"] = 90000
    second = client.post(
        "/v1/actions/request_payment",
        headers=headers,
        json={"building_id": "building-1", "payload": changed},
    )
    assert first.status_code == 202
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"


def test_role_denial_is_audited_and_does_not_create_job(client, app, owner, db_factory) -> None:
    set_principal(app, owner)
    response = client.post(
        "/v1/actions/request_payment",
        headers={"Idempotency-Key": "role-deny"},
        json={"building_id": "building-1", "payload": request_payment_payload()},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "ROLE_FORBIDDEN"
    with db_factory() as session:
        assert session.scalar(select(func.count()).select_from(ChainJob)) == 0
        audit = session.scalar(select(AuditRecord))
        assert audit.outcome == "DENIED"
        assert audit.reason_code == "ROLE_FORBIDDEN"
        assert audit.tx_hash is None


def test_unknown_action_is_denied_and_audited(client, app, representative, db_factory) -> None:
    set_principal(app, representative)
    response = client.post(
        "/v1/actions/arbitrary_call",
        headers={"Idempotency-Key": "unknown-action"},
        json={"building_id": "building-1", "payload": {}},
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ACTION_NOT_ALLOWED"
    with db_factory() as session:
        audit = session.scalar(select(AuditRecord))
        assert audit.reason_code == "ACTION_NOT_ALLOWED"


def test_payload_rejects_unknown_fields(client, app, representative, db_factory) -> None:
    set_principal(app, representative)
    payload = request_payment_payload()
    payload["contract_address"] = "0x" + "9" * 40
    response = client.post(
        "/v1/actions/request_payment",
        headers={"Idempotency-Key": "extra-field"},
        json={"building_id": "building-1", "payload": payload},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_ACTION_PAYLOAD"
    with db_factory() as session:
        assert session.scalar(select(func.count()).select_from(ChainJob)) == 0
        assert session.scalar(select(AuditRecord.reason_code)) == "INVALID_ACTION_PAYLOAD"


def test_budget_approval_payload_matches_token_approve_arguments(client, app) -> None:
    district = Principal(
        user_id="district-user",
        roles=frozenset({Role.DISTRICT}),
        building_ids=frozenset({"building-1"}),
    )
    set_principal(app, district)
    response = client.post(
        "/v1/actions/fund_budget_approve",
        headers={"Idempotency-Key": "budget-approval"},
        json={
            "building_id": "building-1",
            "payload": {"amount": 100000},
        },
    )
    assert response.status_code == 202
    assert response.json()["function"] == "approve"
    assert response.json()["tx_hash"] is None


def test_submit_settlement_calculates_exact_three_percent_and_sixty_forty(
    client, app, platform_user, db_factory
) -> None:
    set_principal(app, platform_user)
    response = client.post(
        "/v1/actions/submit_settlement",
        headers={"Idempotency-Key": "settlement-160000"},
        json={
            "building_id": "building-1",
            "payload": {
                "settlement_id": "ST-2026-10-001",
                "period": 202610,
                "gross_amount": 160000,
            },
        },
    )
    assert response.status_code == 202
    with db_factory() as session:
        settlement = session.scalar(select(Settlement))
        assert settlement.gross_amount == Decimal(160000)
        assert settlement.pg_fee_amount == Decimal(4800)
        assert settlement.net_amount == Decimal(155200)
        assert settlement.building_share == Decimal(93120)
        assert settlement.operator_share == Decimal(62080)
        assert settlement.state == "DRAFT"
        assert settlement.settlement_id_bytes32 == b"ST-2026-10-001".ljust(32, b"\0")


def test_settlement_fractional_won_requires_rounding_policy(client, app, platform_user, db_factory) -> None:
    set_principal(app, platform_user)
    response = client.post(
        "/v1/actions/submit_settlement",
        headers={"Idempotency-Key": "settlement-fractional"},
        json={
            "building_id": "building-1",
            "payload": {
                "settlement_id": "ST-FRACTIONAL",
                "period": 202610,
                "gross_amount": 100001,
            },
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "ROUNDING_POLICY_REQUIRED"
    with db_factory() as session:
        assert session.scalar(select(func.count()).select_from(Settlement)) == 0
        audit = session.scalar(select(AuditRecord))
        assert audit.reason_code == "ROUNDING_POLICY_REQUIRED"


def test_duplicate_settlement_id_rejected(client, app, platform_user) -> None:
    set_principal(app, platform_user)
    body = {
        "building_id": "building-1",
        "payload": {"settlement_id": "DUPLICATE", "period": 202610, "gross_amount": 160000},
    }
    first = client.post(
        "/v1/actions/submit_settlement",
        headers={"Idempotency-Key": "settlement-a"},
        json=body,
    )
    second = client.post(
        "/v1/actions/submit_settlement",
        headers={"Idempotency-Key": "settlement-b"},
        json=body,
    )
    assert first.status_code == 202
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "DUPLICATE_SETTLEMENT"


def test_get_job_returns_only_persisted_status(client, app, representative) -> None:
    set_principal(app, representative)
    created = client.post(
        "/v1/actions/request_payment",
        headers={"Idempotency-Key": "poll-job"},
        json={"building_id": "building-1", "payload": request_payment_payload()},
    )
    job_id = created.json()["id"]
    result = client.get(f"/v1/jobs/{job_id}")
    assert result.status_code == 200
    assert result.json()["status"] == "CREATED"
    assert result.json()["execution"] == "dispatch"
    assert result.json()["tx_hash"] is None


def test_missing_bearer_is_not_authenticated(client) -> None:
    response = client.get("/v1/actions")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHENTICATED"


def test_configured_bearer_token_is_sha256_authenticated(client, app) -> None:
    import hashlib

    token = "test-token-only"
    digest = hashlib.sha256(token.encode()).hexdigest()
    app.state.token_principals = {
        digest: Principal(
            user_id="configured-user",
            roles=frozenset({Role.REPRESENTATIVE}),
            building_ids=frozenset({"building-1"}),
        )
    }
    response = client.get("/v1/actions", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert "request_payment" in {item["action"] for item in response.json()["actions"]}
