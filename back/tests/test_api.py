from __future__ import annotations

from uuid import UUID

from app.auth import get_principal, get_ledger_principal
from app.models import ChainJob
from app.schemas import Principal, Role
from tests.conftest import seed_settlement


def override_principal(app, principal: Principal) -> None:
    app.dependency_overrides[get_principal] = lambda: principal
    # The ledger's optional public view has its own authentication dependency.
    app.dependency_overrides[get_ledger_principal] = lambda: principal


def test_health_reports_database_and_chain_reader_state(client) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "ready": True,
        "database": "ok",
        "chain": "ok",
        "chain_id": 91342,
    }


def test_health_is_degraded_without_chain_configuration(client, app) -> None:
    from app.chain import UnavailableLedgerReader

    app.state.ledger_reader = UnavailableLedgerReader()
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "degraded"
    assert response.json()["ready"] is False
    assert response.json()["chain"] == "not_configured"


def test_actions_returns_only_allowed_actions(client, app, representative) -> None:
    override_principal(app, representative)
    response = client.get("/v1/actions")
    assert response.status_code == 200
    names = {item["action"] for item in response.json()["actions"]}
    assert "propose_policy" in names
    assert "request_payment" in names
    assert "execute_payment" not in names


def test_ledger_reads_three_chain_balances_and_database_settlements(
    client, app, db_factory
) -> None:
    override_principal(
        app,
        Principal(
            user_id="viewer",
            roles=frozenset({Role.VIEWER}),
            building_ids=frozenset({"building-1"}),
        ),
    )
    seed_settlement(db_factory)
    response = client.get("/v1/ledger/building-1")
    assert response.status_code == 200
    body = response.json()
    assert body["block_number"] == 123
    assert [entry["fund"] for entry in body["balances"]] == [
        "parking_revenue",
        "operating_voucher",
        "incentive_voucher",
    ]
    assert all(entry["source"] == "chain" for entry in body["balances"])
    assert body["settlements"][0]["source"] == "database"
    assert body["settlements"][0]["building_share"] == 93120


def test_ledger_without_chain_reader_returns_explicit_error(client, app) -> None:
    override_principal(
        app,
        Principal(
            user_id="viewer",
            roles=frozenset({Role.VIEWER}),
            building_ids=frozenset({"building-1"}),
        ),
    )
    from app.chain import UnavailableLedgerReader

    app.state.ledger_reader = UnavailableLedgerReader()
    response = client.get("/v1/ledger/building-1")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "CHAIN_UNAVAILABLE"


def test_ledger_enforces_building_scope(client, app) -> None:
    override_principal(
        app,
        Principal(user_id="viewer", roles=frozenset({Role.VIEWER}), building_ids=frozenset()),
    )
    response = client.get("/v1/ledger/building-1")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "BUILDING_FORBIDDEN"


def test_job_access_is_limited_to_owner_or_building_auditor(client, app, representative) -> None:
    override_principal(app, representative)
    create = client.post(
        "/v1/actions/request_payment",
        headers={"Idempotency-Key": "job-auth-1"},
        json={
            "building_id": "building-1",
            "payload": {
                "amount": 10,
                "recipient": "0x" + "1" * 40,
                "purpose": "0x" + "2" * 64,
                "source": 0,
            },
        },
    )
    job_id = create.json()["id"]
    app.dependency_overrides[get_principal] = lambda: Principal(
        user_id="other-user",
        roles=frozenset({Role.VIEWER}),
        building_ids=frozenset({"building-1"}),
    )
    denied = client.get(f"/v1/jobs/{job_id}")
    assert denied.status_code == 404


def test_action_idempotency_replays_same_job_and_rejects_changed_payload(
    client, app, representative
) -> None:
    override_principal(app, representative)
    headers = {"Idempotency-Key": "idempotency-replay-check"}
    request = {
        "building_id": "building-1",
        "payload": {
            "amount": 10,
            "recipient": "0x" + "1" * 40,
            "purpose": "0x" + "2" * 64,
            "source": 0,
        },
    }

    created = client.post("/v1/actions/request_payment", headers=headers, json=request)
    replayed = client.post("/v1/actions/request_payment", headers=headers, json=request)
    changed_request = {
        **request,
        "payload": {**request["payload"], "amount": 11},
    }
    conflict = client.post(
        "/v1/actions/request_payment", headers=headers, json=changed_request
    )

    assert created.status_code == replayed.status_code == 202
    assert created.json()["id"] == replayed.json()["id"]
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"


def test_job_response_does_not_expose_signed_transaction_storage(
    client, app, representative
) -> None:
    override_principal(app, representative)
    created = client.post(
        "/v1/actions/request_payment",
        headers={"Idempotency-Key": "job-response-secret-check"},
        json={
            "building_id": "building-1",
            "payload": {
                "amount": 10,
                "recipient": "0x" + "1" * 40,
                "purpose": "0x" + "2" * 64,
                "source": 0,
            },
        },
    )
    job_id = UUID(created.json()["id"])
    with app.state.session_factory() as session:
        job = session.get(ChainJob, job_id)
        assert job is not None
        job.signed_tx_ciphertext = b"encrypted-signed-transaction"
        session.commit()

    response = client.get(f"/v1/jobs/{job_id}")

    assert response.status_code == 200
    assert not {
        "signed_tx_ciphertext",
        "raw_transaction",
        "private_key",
        "transaction_encryption_key",
    }.intersection(response.json())


def test_openapi_exposes_first_slice_routes(client) -> None:
    response = client.get("/openapi.json")
    assert response.status_code == 200
    paths = response.json()["paths"]
    assert "/health" in paths
    assert "/v1/actions" in paths
    assert "/v1/ledger/{building_id}" in paths
    assert "/v1/actions/{action}" in paths
    assert "/v1/jobs/{job_id}" in paths
    assert "/v1/jobs/{job_id}/dispatch" in paths
    assert response.json()["components"]["securitySchemes"]["HTTPBearer"] == {
        "type": "http",
        "scheme": "bearer",
    }


def test_cors_allows_both_frontend_origins(client) -> None:
    for origin in ("http://localhost:3000", "http://localhost:3001"):
        response = client.options(
            "/v1/actions",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization",
            },
        )
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
