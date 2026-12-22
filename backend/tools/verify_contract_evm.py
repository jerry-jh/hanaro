"""Independent real-Anvil verification; requires a fresh local-kit deployment and disposable PG.

Never loads .env. RPC and PostgreSQL endpoints are deliberately fixed to loopback test ports.
Run from backend/ with requirements.txt installed and Anvil/PostgreSQL already running.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import sys
import time
from uuid import UUID, uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.update(PYTHON_DOTENV_DISABLED="1", DATABASE_URL="sqlite://", CHAIN_RPC_URL="",
                  CHAIN_DEPLOYMENT_FILE="", CHAIN_WRITES_ENABLED="false",
                  ROLE_SIGNER_PRIVATE_KEYS_JSON="{}", TRANSACTION_ENCRYPTION_KEY="",
                  AUTH_TOKEN_HASHES_JSON="{}", CHAIN_ID="91342", CHAIN_CONFIRMATIONS="1")

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from web3 import Web3
from app.config import DEFAULT_CONTRACT_ROOT, Settings
from app.database import Base
from app.main import create_app
from app.models import ChainJob, SignerNonceState
from app.actions import ACTION_SPECS


def main():
    work = Path(os.getenv("EVM_OUTPUT_DIR", str(ROOT / ".evm-verification")))
    assert work.resolve().is_relative_to((ROOT / ".evm-verification").resolve())
    work.mkdir(exist_ok=True)
    # Refuse a fork or a different RPC implementation before doing any writes.
    rpc = "http://127.0.0.1:18545"
    w3 = Web3(Web3.HTTPProvider(rpc))
    assert "anvil" in w3.client_version.lower() and w3.eth.chain_id == 91342
    info = w3.provider.make_request("anvil_nodeInfo", [])
    assert "result" in info, info
    assert not any(info["result"].get("forkConfig", {}).values()), "forked nodes are not allowed"
    default_deployment = DEFAULT_CONTRACT_ROOT / "deployments/evm-verification-isolated.local.json"
    source = Path(os.getenv("EVM_DEPLOYMENT_FILE", str(default_deployment)))
    assert source.name.endswith(".local.json") and source.resolve().is_relative_to(ROOT.parent)
    manifest = json.loads(source.read_text(encoding="utf-8"))
    manifest["writeEnabled"] = True
    local_manifest = work / "gateway.local.json"
    local_manifest.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    default_keys = DEFAULT_CONTRACT_ROOT / ".local-kit/evm-verification-roles.json"
    keys_file = Path(os.getenv("EVM_ROLE_KEYS_FILE", str(default_keys)))
    wallets = json.loads(keys_file.read_text(encoding="utf-8"))
    assert manifest["roles"] == {r: w["address"] for r, w in wallets.items()}
    tokens = {r: uuid4().hex for r in wallets}
    auth = {hashlib.sha256(t.encode()).hexdigest(): dict(user_id=f"evm-{r}", roles=[r],
            building_ids=["building-1"]) for r, t in tokens.items() if r in
            {"platform", "representative", "operator", "bankA", "bankB", "bankH", "bankC", "bankD", "district",
             *(f"owner{i}" for i in range(1, 9))}}
    db_url = "postgresql+psycopg://evmverify@127.0.0.1:55439/evmverification"
    admin = create_engine(db_url)
    schema = "evm_job_" + uuid4().hex
    with admin.begin() as connection:
        connection.exec_driver_sql(f'CREATE SCHEMA "{schema}"')
    engine = create_engine(db_url, connect_args={"options": f"-csearch_path={schema},pg_catalog"})
    # No public tables are used, even inside this disposable loopback cluster.
    from sqlalchemy import inspect
    assert not inspect(engine).get_table_names(), "requires an empty disposable database"
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False, autoflush=False)
    settings = Settings(database_url=db_url, chain_rpc_url=rpc, chain_rpc_min_interval=0, chain_deployment_file=local_manifest,
        chain_writes_enabled=True, chain_write_confirmation="I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES",
        role_signer_private_keys_json=json.dumps({r: w["private_key"] for r, w in wallets.items()}),
        transaction_encryption_key=Fernet.generate_key().decode(), auth_token_hashes_json=json.dumps(auth))
    app = create_app(settings, session_factory=factory)
    g = app.state.chain_gateway
    g.assert_writes_enabled()
    result = {"rpc": rpc, "client": w3.client_version, "chain_id": w3.eth.chain_id,
              "deployment": manifest, "jobs": [], "abi": {}, "schema": schema}
    for path in (DEFAULT_CONTRACT_ROOT / "abi").glob("*.json"):
        if path.name == "Errors.json":
            # The file-level error registry has no compiled contract artifact.
            continue
        artifact = DEFAULT_CONTRACT_ROOT / "out" / (path.stem + ".sol") / path.name
        actual = json.loads(artifact.read_text())["abi"]
        assert actual == json.loads(path.read_text()), path.name
        result["abi"][path.stem] = "exact JSON equality"
    result["actions"] = {name: f"{s.contract}.{s.function}" for name, s in ACTION_SPECS.items()}
    contracts = g.contracts
    a, b, wholesale = [contracts[n] for n in (g.registry.parking_token, "MockDepositTokenB", "MockWholesaleCBDC")]
    issuer_token = contracts["MockDepositToken"]
    issuer = contracts["GrantIssuer"]
    parking_bank = g.registry.parking_bank_role
    roles = g.registry.roles
    vault_contract = contracts["SettlementVault"]
    vault, vendor = vault_contract.address, roles["vendor"]
    assert len({a.address, b.address, wholesale.address}) == 3

    def state():
        values = {}
        for label, c in (("a", a), ("issuer_a", issuer_token), ("b", b), ("c", contracts["MockDepositTokenC"]),
                         ("d", contracts["MockDepositTokenD"]), ("wholesale", wholesale)):
            values[label + "_supply"] = c.functions.totalSupply().call()
            for who in ("bankA", "bankB", "bankH", "bankC", "bankD", "district", "vendor", "operator"):
                values[label + "_" + who] = c.functions.balanceOf(roles[who]).call()
            values[label + "_vault"] = c.functions.balanceOf(vault).call()
        for label, c in (("a", a), ("issuer_a", issuer_token), ("b", b)):
            for field in ("cumulativeConverted", "cumulativeRedeemed", "cumulativeSent", "cumulativeReceived"):
                values[label + "_" + field] = getattr(c.functions, field)().call()
            values[label + "_district_deposit"] = c.functions.depositBalance(roles["district"]).call()
        for program in (0, 1):
            values[f"grant_{program}"] = issuer.functions.grantBalance(vault, program).call()
            values[f"budget_{program}"] = issuer.functions.budget(program).call()
        return values

    def direct(function, role, expected_status):
        # Fixed gas intentionally permits mining a reverting transaction (no estimate/precheck).
        tx = function.build_transaction(dict(chainId=91342, **{"from": roles[role]},
            nonce=w3.eth.get_transaction_count(roles[role], "pending"), gas=1000000,
            gasPrice=w3.eth.gas_price))
        signed = w3.eth.account.sign_transaction(tx, wallets[role]["private_key"])
        txhash = w3.eth.send_raw_transaction(signed.raw_transaction)
        receipt = w3.eth.wait_for_transaction_receipt(txhash)
        assert receipt.status == expected_status
        return receipt

    with TestClient(app) as client:
        def action(role, name, payload, key=None, expected="CONFIRMED"):
            headers = {"Authorization": "Bearer " + tokens[role], "Idempotency-Key": key or uuid4().hex}
            body = dict(building_id="building-1", payload=payload)
            created = client.post("/v1/actions/" + name, headers=headers, json=body)
            assert created.status_code == 202, created.text
            jid = created.json()["id"]
            sent = client.post(f"/v1/jobs/{jid}/dispatch", headers=headers)
            assert sent.status_code == 200, sent.text
            latest = sent.json()
            for _ in range(20):
                if latest["status"] in {"CONFIRMED", "REVERTED", "PRECHECK_FAILED"}:
                    break
                time.sleep(.1)
                latest = client.get(f"/v1/jobs/{jid}", headers=headers).json()
            assert latest["status"] == expected, latest
            if name == "convert_settlement":
                assert latest["contract"] == g.registry.parking_token and latest["signer_role"] == parking_bank
            if name == "execute_payment":
                source = contracts["SettlementVault"].functions.getRequest(payload["request_id"]).call()[3]
                assert latest["signer_role"] == (parking_bank if source == 0 else "bankA")
            with factory() as session:
                job = session.get(ChainJob, UUID(jid))
                if expected in {"CONFIRMED", "REVERTED"}:
                    assert job.nonce is not None and job.signed_tx_ciphertext and job.receipt_status == (1 if expected == "CONFIRMED" else 0)
                    assert Web3.to_hex(job.tx_hash) == latest["tx_hash"]
                    nonce_state = session.get(SignerNonceState, (91342, job.signer_address))
                    assert nonce_state.next_nonce > job.nonce and nonce_state.active_job_id is None
                else:
                    assert job.tx_hash is None and job.signed_tx_ciphertext is None and job.nonce is None
            result["jobs"].append(latest)
            return latest

        voucher_mode = os.getenv("EVM_VOUCHER_SCENARIO")
        if voucher_mode:
            from tools.verify_voucher_evm import preflight
            preflight(action)
        purpose, scope = [Web3.to_hex(x.encode().ljust(32, b"\0")) for x in ("cleaning", "building")]
        painting, lighting = [Web3.to_hex(x.encode().ljust(32, b"\0")) for x in ("painting", "lighting")]
        rules = [dict(purpose=purpose, scope=scope, recipients=[vendor], limit=80000, approvalsRequired=2),
            dict(purpose=painting, scope=Web3.to_hex(b"parking-maintenance".ljust(32, b"\0")),
                 recipients=[roles["paintingVendor"]], limit=150000, approvalsRequired=2),
            dict(purpose=lighting, scope=Web3.to_hex(b"parking-lighting".ljust(32, b"\0")),
                 recipients=[roles["lightingVendor"]], limit=40000, approvalsRequired=2)]
        proposal = action("representative", "propose_policy", dict(rules=rules, mode=1, opening_terms="0x" + "00"*32))
        pid = int(proposal["proposal_id"])
        action("representative", "record_agreement", dict(proposal_id=pid, yes_count=6, yes_weight=6,
            evidence="0x" + b"local-agreement".ljust(32, b"\0").hex()))
        action("platform", "submit_settlement", dict(settlement_id="EVM-202610-001", period=202610,
               gross_amount=160000, evidence_reference="local-anvil-only"))
        response = client.post("/v1/buildings/building-1/settlement/deposit-confirmation",
            headers={"Authorization": "Bearer " + tokens[parking_bank]}, json=dict(settlement_id="EVM-202610-001",
            amount=93120, reference="mock-local-deposit", simulation_only=True))
        assert response.status_code == 200, response.text
        action(parking_bank, "convert_settlement", dict(settlement_id="EVM-202610-001", amount=93120))
        assert a.functions.balanceOf(vault).call() == 93120
        before_refusal = state()
        refused = action("representative", "request_payment", dict(amount=20000, recipient=roles["paintingVendor"],
            purpose=painting, source=0), expected="PRECHECK_FAILED")
        assert refused["error_code"] == "SCOPE_NOT_ALLOWED" and state() == before_refusal
        refused = action("representative", "request_payment", dict(amount=100, recipient=roles["operator"],
            purpose=purpose, source=0), expected="PRECHECK_FAILED")
        assert refused["error_code"] == "UNREGISTERED_RECIPIENT" and state() == before_refusal
        next_request_id = vault_contract.functions.nextRequestId()
        next_before = next_request_id.call()
        reverted = action("representative", "request_payment", dict(amount=40000, recipient=roles["operator"],
            purpose=lighting, source=1, allow_recipient_revert=True), expected="REVERTED")
        receipt = w3.eth.get_transaction_receipt(reverted["tx_hash"])
        assert reverted["error_code"] == "UNREGISTERED_RECIPIENT" and receipt.status == 0 and not receipt.logs
        next_after = next_request_id.call()
        assert next_before == next_after and state() == before_refusal
        gas_limit = w3.eth.get_transaction(reverted["tx_hash"]).gas
        assert gas_limit == 500_000
        read = client.get("/v1/buildings/building-1/requests",
            headers={"Authorization": "Bearer " + tokens["bankA"]})
        assert read.status_code == 200, read.text
        refusal, = read.json()["request_refusals"]
        assert refusal == dict(tx_hash=reverted["tx_hash"], block=receipt.blockNumber,
            block_timestamp=w3.eth.get_block(receipt.blockNumber).timestamp, reason_code="UNREGISTERED_RECIPIENT",
            amount=40000, recipient=roles["operator"], purpose=lighting, payment_source=1)
        result["recipient_refusal"] = dict(job_status=reverted["status"], receipt_status=receipt.status,
            next_request_id_before=next_before, next_request_id_after=next_after,
            balances_unchanged=True, gas_limit=gas_limit, refusal=refusal)
        requested = action("representative", "request_payment", dict(amount=80000, recipient=vendor,
            purpose=purpose, source=0))
        rid = int(requested["request_id"])
        action("owner1", "confirm_service", dict(request_id=rid))
        wrong_bank = client.post("/v1/actions/execute_payment", headers={"Authorization": "Bearer " + tokens["bankA"],
            "Idempotency-Key": uuid4().hex}, json=dict(building_id="building-1", payload=dict(request_id=rid)))
        assert wrong_bank.status_code == 403 and wrong_bank.json()["error"]["code"] == "ROLE_FORBIDDEN"
        refused = action(parking_bank, "execute_payment", dict(request_id=rid), expected="PRECHECK_FAILED")
        assert refused["error_code"] == "APPROVALS_MISSING" and state() == before_refusal
        action("owner1", "approve_payment", dict(request_id=rid))
        action("owner2", "approve_payment", dict(request_id=rid))
        before = state()
        paid = action(parking_bank, "execute_payment", dict(request_id=rid), key="atomic-payment-once")
        after = state()
        assert before["a_vault"] - after["a_vault"] == 80000
        assert after["b_vendor"] - before["b_vendor"] == 80000
        assert before["wholesale_" + parking_bank] - after["wholesale_" + parking_bank] == 80000
        assert after["wholesale_bankB"] - before["wholesale_bankB"] == 80000
        receipt = w3.eth.get_transaction_receipt(paid["tx_hash"])
        transfers = [e for e in paid["events"] if e["event"] == "Transfer"]
        assert [e["contract"] for e in transfers] == [g.registry.parking_token, "MockWholesaleCBDC", "MockDepositTokenB"]
        assert all(e["args"]["value"] == 80000 for e in transfers)
        assert transfers[0]["args"]["from"] == vault and int(transfers[0]["args"]["to"], 16) == 0
        assert transfers[1]["args"]["from"] == roles[parking_bank] and transfers[1]["args"]["to"] == roles["bankB"]
        assert int(transfers[2]["args"]["from"], 16) == 0 and transfers[2]["args"]["to"] == vendor
        assert {e["event"] for e in paid["events"]} >= {"InterbankSettled", "PaymentExecuted"}
        assert len({Web3.to_hex(log.transactionHash) for log in receipt.logs}) == 1
        repeated = action(parking_bank, "execute_payment", dict(request_id=rid), key="atomic-payment-once")
        assert repeated["tx_hash"] == paid["tx_hash"] and repeated["nonce"] == paid["nonce"]
        assert state() == after
        assert a.functions.balanceOf(vault).call() == 13120
        other = action("representative", "propose_policy", dict(rules=rules, mode=1, opening_terms="0x" + "00"*32))
        action("owner1", "vote", dict(proposal_id=int(other["proposal_id"]), support=True))
        mixed = action("representative", "record_agreement", dict(proposal_id=int(other["proposal_id"]),
            yes_count=6, yes_weight=6, evidence="0x" + "12"*32), expected="PRECHECK_FAILED")
        assert mixed["error_code"] == "VOTES_ALREADY_CAST" and state() == after
        for job in result["jobs"]:
            if job["status"] == "CONFIRMED":
                assert all(e["event"] is not None for e in job["events"])
        headers = {"Authorization": "Bearer " + tokens["representative"]}
        for path in ("policy", "support"):
            read = client.get("/v1/buildings/building-1/" + path, headers=headers)
            assert read.status_code == 200, read.text
            result[path] = read.json()
        assert result["policy"]["active_policy"]["decision_method"] == "representative_reported_agreement"
        ledger = client.get("/v1/ledger/building-1?include_activity=true&limit=100", headers=headers)
        assert ledger.status_code == 200, ledger.text
        result["ledger"] = ledger.json()
        entry = next(e for e in result["ledger"]["activity"]["entries"] if e["tx_hash"] == paid["tx_hash"])
        assert entry["proof_status"] == "confirmed" and entry["chain_status"] == "Paid", entry
        assert "evidence" not in json.dumps(entry["events"])
        result["payment"] = dict(before=before, after=after, job=paid, log_count=len(receipt.logs),
                                 idempotent_redispatch=True)
        if voucher_mode:
            from tools.verify_voucher_evm import run
            result["voucher"] = run(client, action, g, w3, wallets, tokens, factory, result, voucher_mode)
        else:
            amount = 40000
            direct(issuer_token.functions.recordDeposit(roles["district"], b"scope-seed".ljust(32, b"\0"), amount), "bankA", 1)
            direct(issuer_token.functions.issue(roles["district"], amount), "bankA", 1)
            approval = action("district", "fund_budget_approve", dict(amount=amount))
            action("district", "fund_budget", dict(program=1, amount=amount, approval_job_id=approval["id"]))
            action("representative", "apply_for_support", {})
            action("district", "enroll", dict(building_wallet=vault, spaces=5, start=1790780400, end=1798729199))
            claim = dict(building_wallet=vault, program=1, period=202610)
            action("platform", "submit_record", dict(**claim, first=4, second=5))
            action("district", "approve_claim", claim)
            action("bankA", "issue_claim", claim)

            def approved_grant_payment(payment_purpose, recipient):
                job = action("representative", "request_payment", dict(amount=amount, recipient=recipient,
                    purpose=payment_purpose, source=1))
                payload = dict(request_id=int(job["request_id"]))
                action("owner1", "confirm_service", payload)
                action("owner1", "approve_payment", payload)
                action("owner2", "approve_payment", payload)
                return payload

            painting_payment = approved_grant_payment(painting, roles["paintingVendor"])
            painting_id = painting_payment["request_id"]
            painting_path = f"/v1/buildings/building-1/requests/{painting_id}"
            painting_balance = contracts["MockDepositTokenC"].functions.balanceOf(roles["paintingVendor"])
            lighting_balance = contracts["MockDepositTokenD"].functions.balanceOf(roles["lightingVendor"])
            before = state()
            request_before = vault_contract.functions.getRequest(painting_id).call()
            vendor_before = painting_balance.call()
            assert (before["grant_0"], before["grant_1"]) == (0, amount)
            refused = action("bankA", "execute_payment", painting_payment, expected="PRECHECK_FAILED")
            assert refused["error_code"] == "SCOPE_NOT_ALLOWED"
            reverted = action("bankA", "execute_payment", dict(**painting_payment, allow_scope_revert=True), expected="REVERTED")
            reverted_receipt = w3.eth.get_transaction_receipt(reverted["tx_hash"])
            assert reverted["error_code"] == "SCOPE_NOT_ALLOWED" and reverted_receipt.status == 0 and not reverted_receipt.logs
            assert state() == before and painting_balance.call() == vendor_before
            assert vault_contract.functions.getRequest(painting_id).call() == request_before

            lighting_payment = approved_grant_payment(lighting, roles["lightingVendor"])
            vendor_before = lighting_balance.call()
            lit = action("bankA", "execute_payment", lighting_payment)
            assert lighting_balance.call() == vendor_before + amount
            assert issuer.functions.grantBalance(vault, 1).call() == 0

            read = client.get(painting_path, headers=headers)
            assert read.status_code == 200, read.text
            painting_read = read.json()
            assert painting_read["chain_status"] == "Ready" and not painting_read["paid"]
            attempt, = painting_read["execution_attempts"]
            assert attempt["tx_hash"] == reverted["tx_hash"] and attempt["block"] == reverted_receipt.blockNumber
            assert (attempt["result"], attempt["reason_code"]) == ("reverted", "SCOPE_NOT_ALLOWED")
            assert (attempt["approval_count"], attempt["approvals_required"]) == (2, 2)
            assert attempt["funded_programs"] == [1]
            result["scope_refusal"] = dict(request_id=painting_id, job_status=reverted["status"],
                receipt_status=reverted_receipt.status, attempt=attempt, balances_unchanged=True,
                request_status=painting_read["chain_status"], lighting_status=lit["status"], lighting_tx=lit["tx_hash"])

    direct(issuer_token.functions.recordDeposit(roles["district"], b"rollback-seed".ljust(32, b"\0"), 600000), "bankA", 1)
    direct(issuer_token.functions.issue(roles["district"], 600000), "bankA", 1)
    result["rollback"] = []
    for label, payee, amount, error in (("last_leg", roles["operator"], 100, "NotRegisteredCustomer"),
                                       ("middle_leg", vendor, 550000, "InsufficientWholesale")):
        before = state()
        receipt = direct(contracts["InterbankSettlement"].functions.pay(issuer_token.address, b.address, payee, amount), "district", 0)
        after = state()
        assert before == after and len(receipt.logs) == 0
        trace = w3.provider.make_request("debug_traceTransaction", [Web3.to_hex(receipt.transactionHash), {"tracer": "callTracer"}])
        assert "result" in trace, trace
        output = trace["result"].get("output", "")
        selector = Web3.to_hex(Web3.keccak(text=error + "()")[:4])
        assert output == selector, (output, selector)
        legs = [c for c in trace["result"]["calls"] if c["type"] == "CALL"]
        expected = [issuer_token.address, wholesale.address] + ([b.address] if label == "last_leg" else [])
        assert [c["to"].lower() for c in legs] == [v.lower() for v in expected]
        assert all("error" not in c for c in legs[:-1]) and "error" in legs[-1]
        decoded = g.get_receipt(bytes(receipt.transactionHash))
        assert decoded.status == 0 and not decoded.events and decoded.revert_name == error
        result["rollback"].append(dict(stage=label, tx_hash=Web3.to_hex(receipt.transactionHash),
            status=receipt.status, block=receipt.blockNumber, error=error, selector=selector,
            before=before, after=after, logs=0, gateway_revert_name=decoded.revert_name, trace=trace["result"],
            gas_used=receipt.gasUsed, gas_fee_wei=receipt.gasUsed * receipt.effectiveGasPrice,
            submission_path="direct local fixture; not a FastAPI Job"))
    result["unique_confirmed_jobs"] = len({j["id"] for j in result["jobs"] if j["status"] == "CONFIRMED"})
    result["unique_precheck_failed_jobs"] = len({j["id"] for j in result["jobs"] if j["status"] == "PRECHECK_FAILED"})
    result["unique_reverted_jobs"] = len({j["id"] for j in result["jobs"] if j["status"] == "REVERTED"})
    with factory() as session:
        from sqlalchemy import select
        result["persisted_jobs"] = [{"id": str(j.id), "action": j.action, "status": j.status,
            "signer_role": j.signer_role, "nonce": j.nonce, "receipt_status": j.receipt_status,
            "tx_hash": Web3.to_hex(j.tx_hash) if j.tx_hash else None, "encrypted_bytes_present": j.signed_tx_ciphertext is not None}
            for j in session.scalars(select(ChainJob)).all()]
    engine.dispose()
    with admin.begin() as connection:
        connection.exec_driver_sql(f'DROP SCHEMA "{schema}" CASCADE')
        assert connection.scalar(text("SELECT count(*) FROM information_schema.schemata WHERE schema_name=:name"),
                                 {"name": schema}) == 0
    admin.dispose()
    result["schema_removed"] = True
    (work / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(dict(confirmed_jobs=result["unique_confirmed_jobs"], payment_tx=paid["tx_hash"],
                         recipient_refusal=result["recipient_refusal"],
                         scope_refusal=result.get("scope_refusal"),
                         rollback=[r["tx_hash"] for r in result["rollback"]]), indent=2))


if __name__ == "__main__":
    main()
