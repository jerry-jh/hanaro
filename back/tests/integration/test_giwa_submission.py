from __future__ import annotations

import hashlib
import json
import os
import time
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from web3 import Web3

from app.config import Settings
from app.main import create_app
from app.models import ChainJob


SUBMISSION_ENABLED = os.getenv("CHAIN_SUBMISSION_TESTS") == "1"


@pytest.mark.skipif(
    not SUBMISSION_ENABLED,
    reason="set CHAIN_SUBMISSION_TESTS=1 to explicitly enable a real GIWA write test",
)
def test_explicit_disposable_deployment_can_dispatch_clock_advance() -> None:
    required = (
        "GIWA_RPC_URL",
        "GIWA_DISPOSABLE_DEPLOYMENT_FILE",
        "GIWA_SUBMISSION_TEST_DATABASE_URL",
        "ROLE_SIGNER_PRIVATE_KEYS_JSON",
        "TRANSACTION_ENCRYPTION_KEY",
    )
    missing = [name for name in required if not os.getenv(name)]
    if missing:
        pytest.skip(f"missing explicit submission test configuration: {', '.join(missing)}")

    manifest_path = Path(os.environ["GIWA_DISPOSABLE_DEPLOYMENT_FILE"]).resolve()
    checked_in_evidence = (
        Path(__file__).resolve().parents[2]
        / "contracts-main"
        / "deployments"
        / "giwa-sepolia.json"
    ).resolve()
    if manifest_path == checked_in_evidence:
        pytest.fail("the checked-in evidence deployment must never receive test transactions")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("chainId") != 91342 or manifest.get("writeEnabled") is not True:
        pytest.fail("submission test requires an explicit writeEnabled GIWA disposable deployment")

    signer_keys = json.loads(os.environ["ROLE_SIGNER_PRIVATE_KEYS_JSON"])
    if not isinstance(signer_keys, dict) or not signer_keys.get("operator"):
        pytest.skip("operator signer key is required for the gated submission test")

    token = "giwa-submission-integration-test"
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    settings = Settings(
        database_url=os.environ["GIWA_SUBMISSION_TEST_DATABASE_URL"],
        chain_rpc_url=os.environ["GIWA_RPC_URL"],
        chain_deployment_file=manifest_path,
        chain_writes_enabled=True,
        chain_write_confirmation="I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES",
        role_signer_private_keys_json=os.environ["ROLE_SIGNER_PRIVATE_KEYS_JSON"],
        transaction_encryption_key=os.environ["TRANSACTION_ENCRYPTION_KEY"],
        chain_confirmations=int(os.getenv("CHAIN_CONFIRMATIONS", "1")),
        auth_token_hashes_json=json.dumps(
            {
                token_hash: {
                    "user_id": "integration-operator",
                    "roles": ["operator"],
                    "building_ids": ["building-1"],
                }
            }
        ),
    )
    application = create_app(settings)
    gateway = application.state.chain_gateway
    gateway.assert_ready()
    clock = gateway.contracts["DemoClock"]
    next_timestamp = int(clock.functions.timestamp().call()) + 1
    with TestClient(application) as client:
        headers = {"Authorization": f"Bearer {token}"}
        ledger = client.get("/v1/ledger/building-1", headers=headers)
        assert ledger.status_code == 200
        assert ledger.json()["chain_id"] == 91342
        assert len(ledger.json()["balances"]) == 3
        created = client.post(
            "/v1/actions/advance_clock",
            headers={"Authorization": f"Bearer {token}", "Idempotency-Key": f"clock-{next_timestamp}"},
            json={
                "building_id": "building-1",
                "payload": {"next_timestamp": next_timestamp},
            },
        )
        assert created.status_code == 202, created.text
        job_id = created.json()["id"]
        dispatched = client.post(
            f"/v1/jobs/{job_id}/dispatch",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert dispatched.status_code == 200, dispatched.text
        assert dispatched.json()["tx_hash"]

        deadline = time.monotonic() + 120
        latest = dispatched.json()
        while time.monotonic() < deadline and latest["status"] not in {"CONFIRMED", "REVERTED"}:
            time.sleep(2)
            response = client.get(
                f"/v1/jobs/{job_id}",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert response.status_code == 200, response.text
            latest = response.json()
        assert latest["status"] == "CONFIRMED", latest
        assert latest["receipt_status"] == 1
        assert latest["confirmations"] >= settings.chain_confirmations
        assert any(
            event["contract"] == "DemoClock" and event["event"] == "ClockAdvanced"
            and event["args"]["timestamp"] == next_timestamp
            for event in latest["events"]
        )
        with application.state.session_factory() as session:
            stored = session.get(ChainJob, UUID(job_id))
            assert stored.status == "CONFIRMED"
            assert stored.signed_tx_ciphertext is not None and stored.nonce is not None
            assert Web3.to_hex(stored.tx_hash) == latest["tx_hash"]
        repeated = client.post(
            "/v1/actions/advance_clock",
            headers={**headers, "Idempotency-Key": f"clock-{next_timestamp}"},
            json={"building_id": "building-1", "payload": {"next_timestamp": next_timestamp}},
        )
        assert repeated.status_code == 202 and repeated.json()["id"] == job_id
        redispatched = client.post(f"/v1/jobs/{job_id}/dispatch", headers=headers)
        assert redispatched.status_code == 200
        assert redispatched.json()["tx_hash"] == latest["tx_hash"]
        assert redispatched.json()["nonce"] == latest["nonce"]
        assert int(clock.functions.timestamp().call()) == next_timestamp
