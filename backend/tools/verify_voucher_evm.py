"""Opt-in scenarios for verify_contract_evm; all money operations hit its local Anvil.

This is a verification fixture, not a production transaction processor. Transport
faults and clock races are injected only around the existing Gateway methods.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import replace
from uuid import UUID, uuid4
from unittest.mock import patch

from web3 import Web3

from app.chain import ChainUnavailable
from app.models import ChainJob


def preflight(action):
    rejected = action("representative", "apply_for_support", {}, expected="PRECHECK_FAILED")
    assert rejected["error_name"] == "PolicyMissing"


def run(client, action, gateway, w3, wallets, tokens, factory, result, mode):
    assert mode in {"full", "hold", "reject"}
    g = gateway
    r, c = g.registry.roles, g.contracts
    issuer, vault = c["VoucherIssuer"], c["SettlementVault"]
    a, wholesale = c["MockDepositToken"], c["MockWholesaleCBDC"]
    period = int(c["DemoClock"].functions.period().call())
    assert period == 202610
    out = {"mode": mode, "checks": [], "initialization": [], "faults": []}

    def word(value): return Web3.to_hex(value.encode().ljust(32, b"\0"))
    def headers(role, key=None):
        return {"Authorization": "Bearer " + tokens[role], "Idempotency-Key": key or uuid4().hex}
    def create(role, name, payload, key=None):
        response = client.post("/v1/actions/" + name, headers=headers(role, key),
            json={"building_id": "building-1", "payload": payload})
        assert response.status_code == 202, response.text
        return response.json()
    def dispatch(role, job):
        response = client.post(f"/v1/jobs/{job['id']}/dispatch", headers=headers(role))
        assert response.status_code == 200, response.text
        return response.json()
    def read(path, role="representative"):
        response = client.get("/v1/buildings/building-1/" + path, headers=headers(role))
        assert response.status_code == 200, response.text
        return response.json()
    def safe(value):
        if isinstance(value, bytes): return Web3.to_hex(value)
        if isinstance(value, (list, tuple)): return [safe(v) for v in value]
        if isinstance(value, dict): return {k: safe(v) for k, v in value.items()}
        return value
    def assets():
        state = {}
        accounts = {**r, "vault": vault.address, "issuer": issuer.address}
        for bank in "HABCD":
            token = c["MockDepositToken" if bank == "A" else "MockDepositToken" + bank]
            state[bank] = {who: int(token.functions.balanceOf(address).call()) for who, address in accounts.items()}
            state[bank].update({f: int(getattr(token.functions, f)().call()) for f in
                ("totalSupply", "cumulativeConverted", "cumulativeRedeemed", "cumulativeSent", "cumulativeReceived")})
        state["wholesale"] = {bank: int(wholesale.functions.balanceOf(r["bank" + bank]).call()) for bank in "HABCD"}
        state["programs"] = [{f: int(getattr(issuer.functions, f)(p).call()) for f in
            ("budget", "outstanding", "cumulativeIssued", "cumulativeSpent", "cumulativeReturned", "cumulativeBudgetReturned")} for p in (0, 1)]
        state["vouchers"] = [int(issuer.functions.voucherBalance(vault.address, p).call()) for p in (0, 1)]
        state["claims"] = [safe(issuer.functions.getClaim(vault.address, p, period).call()) for p in (0, 1)]
        state["requests"] = [safe(vault.functions.getRequest(i).call()) for i in range(1, int(vault.functions.nextRequestId().call()))]
        return state
    def refused(role, name, payload, error=None, code=None):
        before = assets()
        job = action(role, name, payload, expected="PRECHECK_FAILED")
        if error: assert job["error_name"] == error, job
        if code: assert job["error_code"] == code, job
        after = assets()
        assert before == after and job["tx_hash"] is None and job["nonce"] is None
        out["checks"].append({"action": name, "job_id": job["id"], "error": job["error_name"],
            "code": job["error_code"], "status": job["status"], "tx_hash": None,
            "assets_unchanged": True, "before": before, "after": after})
        return job
    def direct(function, role):
        tx = function.build_transaction({"from": r[role], "chainId": 91342,
            "nonce": w3.eth.get_transaction_count(r[role], "pending"), "gas": 1000000, "gasPrice": w3.eth.gas_price})
        signed = w3.eth.account.sign_transaction(tx, wallets[role]["private_key"])
        receipt = w3.eth.wait_for_transaction_receipt(w3.eth.send_raw_transaction(signed.raw_transaction))
        assert receipt.status == 1
        return {"tx_hash": Web3.to_hex(receipt.transactionHash), "status": 1, "block": receipt.blockNumber}
    def claim(program): return {"building_wallet": vault.address, "program": program, "period": period}
    def funding(program, amount, fault=None):
        approval = create("district", "fund_budget_approve", {"amount": amount})
        denied = client.post("/v1/actions/fund_budget", headers=headers("district"), json={"building_id": "building-1",
            "payload": {"program": program, "amount": amount, "approval_job_id": approval["id"]}})
        assert denied.status_code == 409 and denied.json()["error"]["code"] == "BUDGET_APPROVAL_NOT_CONFIRMED", denied.text
        approval = dispatch("district", approval)
        assert approval["status"] == "CONFIRMED" and approval["receipt_status"] == 1
        result["jobs"].append(approval)
        assert a.functions.allowance(r["district"], issuer.address).call() == amount
        payload = {"program": program, "amount": amount, "approval_job_id": approval["id"]}
        budget_before = issuer.functions.budget(program).call()
        if not fault:
            job = action("district", "fund_budget", payload)
        else:
            replay_key = uuid4().hex
            job = create("district", "fund_budget", payload, key=replay_key)
            original_send, original_tx, original_receipt = g.send_raw_transaction, g.get_transaction, g.get_receipt
            hidden = []
            def lost(raw, tx_hash):
                hidden.append(bytes(tx_hash))
                if fault == "after_broadcast": original_send(raw, tx_hash)
                raise ChainUnavailable("injected local transport timeout")
            def tx_lookup(tx_hash):
                if bytes(tx_hash) in hidden: raise ChainUnavailable("injected lookup timeout")
                return original_tx(tx_hash)
            def receipt_lookup(tx_hash):
                if bytes(tx_hash) in hidden: raise ChainUnavailable("injected lookup timeout")
                return original_receipt(tx_hash)
            with patch.object(g, "send_raw_transaction", lost), patch.object(g, "get_transaction", tx_lookup), patch.object(g, "get_receipt", receipt_lookup):
                unknown = dispatch("district", job)
                replay = create("district", "fund_budget", payload, key=replay_key)
                assert replay["id"] == job["id"] and replay["status"] == "SUBMISSION_UNKNOWN"
            assert unknown["status"] == "SUBMISSION_UNKNOWN" and unknown["tx_hash"]
            with factory() as session:
                row = session.get(ChainJob, UUID(job["id"]))
                ciphertext = bytes(row.signed_tx_ciphertext)
                nonce, digest = row.nonce, hashlib.sha256(ciphertext).hexdigest()
            recovered = dispatch("district", job)
            assert recovered["status"] == "CONFIRMED" and recovered["tx_hash"] == unknown["tx_hash"] and recovered["nonce"] == nonce
            with factory() as session:
                row = session.get(ChainJob, UUID(job["id"]))
                assert hashlib.sha256(bytes(row.signed_tx_ciphertext)).hexdigest() == digest
            out["faults"].append({"injection": fault, "job_id": job["id"], "unknown": unknown,
                "recovered": recovered, "same_hash_nonce_ciphertext": True})
            result["jobs"].append(recovered)
            job = recovered
        assert issuer.functions.budget(program).call() == budget_before + amount
        assert a.functions.allowance(r["district"], issuer.address).call() == 0
        out.setdefault("funding", []).append({"program": program, "amount": amount,
            "approval": approval, "funding": job, "budget_after": budget_before + amount})
        return job
    def request(amount, recipient, purpose):
        return action("representative", "request_payment", {"amount": amount, "recipient": recipient, "purpose": word(purpose), "source": 1})
    def ready(job):
        rid = int(job["request_id"])
        action("owner1", "confirm_service", {"request_id": rid})
        action("owner1", "approve_payment", {"request_id": rid})
        action("owner2", "approve_payment", {"request_id": rid})
        return rid

    assert wholesale.functions.customerBank(vault.address).call() == r["bankH"]
    assert issuer.functions.bank().call() == r["bankA"] and issuer.functions.token().call() == a.address
    out["initialization"].append(direct(a.functions.recordDeposit(r["district"], b"voucher-fixture".ljust(32, b"\0"), 1000000), "bankA"))
    out["initialization"].append(direct(a.functions.issue(r["district"], 1000000), "bankA"))
    refused("district", "enroll", {"building_wallet": vault.address, "spaces": 5, "start": 1790780400, "end": 1798729199}, code="SUPPORT_PREREQUISITE_NOT_CONFIRMED")
    refused("platform", "submit_record", {**claim(0), "first": 5, "second": 5}, code="SUPPORT_PREREQUISITE_NOT_CONFIRMED")
    action("representative", "apply_for_support", {})
    action("district", "enroll", {"building_wallet": vault.address, "spaces": 10 if mode == "reject" else 5, "start": 1790780400, "end": 1798729199})
    if mode in {"hold", "reject"}:
        program, first, second, error, review = (0, 5, 3, "MinimumOpenSpacesNotMet", "hold_claim") if mode == "hold" else (1, 6, 10, "UsageBelowThreshold", "reject_claim")
        action("platform", "submit_record", {**claim(program), "first": first, "second": second})
        refused("district", "approve_claim", claim(program), error=error)
        reviewed = action("district", review, {**claim(program), "reason": word("CAPACITY_REDUCED" if mode == "hold" else "USAGE_BELOW_THRESHOLD")})
        out["review"] = {"job": reviewed, "chain": read(f"claims/{program}/{period}"), "assets": assets()}
        assert issuer.functions.getClaim(vault.address, program, period).call()[3] == (2 if mode == "hold" else 3)
        assert issuer.functions.voucherBalance(vault.address, program).call() == 0
        return out

    funding(0, 1000, "before_broadcast")
    action("platform", "submit_record", {**claim(0), "first": 5, "second": 5, "evidence_reference": "local-operating"})
    refused("platform", "submit_record", {**claim(0), "first": 5, "second": 5}, error="DuplicateRecord")
    action("district", "approve_claim", claim(0))
    out["approved_operating"] = read(f"claims/0/{period}")
    assert issuer.functions.voucherBalance(vault.address, 0).call() == 0
    refused("bankA", "issue_claim", claim(0), error="BudgetExceeded")
    funding(0, 299000)
    issued0 = action("bankA", "issue_claim", claim(0))
    assert issuer.functions.voucherBalance(vault.address, 0).call() == 100000
    refused("bankA", "issue_claim", claim(0), error="AlreadyIssued")
    mismatch = request(20000, r["lightingVendor"], "lighting")
    refused("bankA", "execute_payment", {"request_id": ready(mismatch)}, error="ScopeNotAllowed")
    funding(1, 200000, "after_broadcast")
    action("platform", "submit_record", {**claim(1), "first": 4, "second": 5, "evidence_reference": "local-incentive"})
    action("district", "approve_claim", claim(1))
    out["approved_incentive"] = read(f"claims/1/{period}")
    assert issuer.functions.voucherBalance(vault.address, 1).call() == 0
    issued1 = action("bankA", "issue_claim", claim(1))
    assert issuer.functions.voucherBalance(vault.address, 1).call() == 40000
    out["issued"] = [issued0, issued1]
    out["issued_claims"] = [read(f"claims/{p}/{period}") for p in (0, 1)]
    refused("representative", "request_payment", {"amount": 1, "recipient": r["operator"], "purpose": word("painting"), "source": 1}, error="UnregisteredRecipient")
    too_much = request(120000, r["paintingVendor"], "painting")
    refused("bankA", "execute_payment", {"request_id": ready(too_much)}, error="InsufficientVoucherBalance")
    out["payments"] = []
    for amount, vendor, purpose, token_name, balances in (
        (100000, "paintingVendor", "painting", "MockDepositTokenC", [0, 40000]),
        (20000, "lightingVendor", "lighting", "MockDepositTokenD", [0, 20000])):
        requested = request(amount, r[vendor], purpose)
        rid = int(requested["request_id"])
        action("owner1", "confirm_service", {"request_id": rid})
        refused("bankA", "execute_payment", {"request_id": rid}, error="ApprovalsMissing")
        action("owner1", "approve_payment", {"request_id": rid})
        action("owner2", "approve_payment", {"request_id": rid})
        before = assets()
        paid = action("bankA", "execute_payment", {"request_id": rid}, key="voucher-pay-" + purpose)
        after = assets()
        assert paid["signer_role"] == "bankA"
        transfers = [e for e in paid["events"] if e["event"] == "Transfer"]
        assert [e["contract"] for e in transfers] == ["MockDepositToken", "MockWholesaleCBDC", token_name]
        assert all(e["args"]["value"] == amount for e in transfers)
        assert after["vouchers"] == balances and after["H"] == before["H"]
        assert c[token_name].functions.balanceOf(r[vendor]).call() == amount
        repeated = action("bankA", "execute_payment", {"request_id": rid}, key="voucher-pay-" + purpose)
        assert repeated["id"] == paid["id"] and assets() == after
        refused("bankA", "execute_payment", {"request_id": rid}, error="AlreadyPaid")
        out["payments"].append({"job": paid, "before": before, "after": after, "chain": read(f"requests/{rid}")})

    pending = request(20000, r["lightingVendor"], "lighting")
    rid = ready(pending)
    expiry = int(issuer.functions.expiry(1).call())
    action("operator", "advance_clock", {"next_timestamp": expiry})
    refused("operator", "return_expired", {"building_wallet": vault.address, "program": 1}, error="NotExpired")
    original_send = g.send_raw_transaction
    race = {}
    def expire_after_signing(raw, tx_hash):
        race["clock_transaction"] = direct(c["DemoClock"].functions.advance(expiry + 1), "operator")
        race["before"] = assets()
        race["payer_eth_before"] = w3.eth.get_balance(r["bankA"])
        return original_send(raw, tx_hash)
    with patch.object(g, "send_raw_transaction", expire_after_signing):
        reverted = action("bankA", "execute_payment", {"request_id": rid}, expected="REVERTED")
    receipt = w3.eth.get_transaction_receipt(reverted["tx_hash"])
    after = assets()
    assert receipt.status == 0 and len(receipt.logs) == 0 and race["before"] == after
    assert reverted["error_name"] == "VoucherExpired" and after["vouchers"] == [0, 20000]
    fee = int(receipt.gasUsed * receipt.effectiveGasPrice)
    assert race["payer_eth_before"] - w3.eth.get_balance(r["bankA"]) == fee
    out["actual_reverted_job"] = {"job": reverted, "before": race["before"], "after": after,
        "clock_transaction": race["clock_transaction"], "assets_unchanged": True, "gas_fee_wei": fee,
        "trace": w3.provider.make_request("debug_traceTransaction", [reverted["tx_hash"], {"tracer": "callTracer"}])["result"]}
    out["actual_reverted_job"]["chain"] = read(f"requests/{rid}")
    assert out["actual_reverted_job"]["chain"]["chain_status"] == "Ready" and not out["actual_reverted_job"]["chain"]["paid"]
    refused("bankA", "execute_payment", {"request_id": rid}, error="VoucherExpired")
    returned = action("operator", "return_expired", {"building_wallet": vault.address, "program": 1}, key="voucher-return-once")
    assert issuer.functions.voucherBalance(vault.address, 1).call() == 0
    event = next(e for e in returned["events"] if e["event"] == "VoucherReturned")
    assert event["args"]["amount"] == 20000
    assert action("operator", "return_expired", {"building_wallet": vault.address, "program": 1}, key="voucher-return-once")["id"] == returned["id"]
    refused("operator", "return_expired", {"building_wallet": vault.address, "program": 1}, error="EmptyVoucherBalance")
    out["returned"] = returned
    out["unallocated_before_return"] = [int(issuer.functions.budget(p).call()) for p in (0, 1)]
    assert out["unallocated_before_return"] == [200000, 160000]
    out["budget_returns"] = [action("operator", "return_budget_expired", {"program": p}) for p in (0, 1)]
    out["final"] = assets()
    assert out["final"]["vouchers"] == [0, 0] and out["final"]["H"]["vault"] == 13120
    assert [v["budget"] for v in out["final"]["programs"]] == [0, 0]
    out["claim_history"] = [read(f"claims/{p}/{period}/history") for p in (0, 1)]
    member = client.get("/v1/ledger/building-1?include_activity=true&limit=100", headers=headers("representative"))
    public = client.get("/v1/ledger/building-1?view=public&limit=100")
    assert member.status_code == public.status_code == 200
    out["ledger"], out["public_ledger"] = member.json(), public.json()
    entries = out["ledger"]["activity"]["entries"]
    for job in [issued0, issued1, returned, *[p["job"] for p in out["payments"]]]:
        entry = next(e for e in entries if e["tx_hash"] == job["tx_hash"])
        assert entry["proof_status"] == "confirmed", entry
    failed_entry = next(e for e in entries if e["tx_hash"] == reverted["tx_hash"])
    assert failed_entry["proof_status"] == "reverted" and failed_entry["receipt"]["status"] == 0
    assert all("evidence" not in e["values"] for row in out["public_ledger"]["activity"]["entries"] for e in row["events"])
    assert all(address.lower() not in json.dumps(out["public_ledger"]).lower() for address in [*r.values(), vault.address, issuer.address])
    out["incomplete_ledger_checks"] = []
    original_receipt = g.get_receipt
    for payment, omitted in zip(out["payments"], ("Transfer", "VoucherSpent")):
        target = payment["job"]["tx_hash"]
        def incomplete(tx_hash):
            snapshot = original_receipt(tx_hash)
            if Web3.to_hex(tx_hash) == target and snapshot:
                kept = [e for e in snapshot.events if not (e["event"] == omitted and
                    (omitted != "Transfer" or e["contract"] == "MockDepositTokenC"))]
                return replace(snapshot, events=kept)
            return snapshot
        with patch.object(g, "get_receipt", incomplete):
            response = client.get("/v1/ledger/building-1?include_activity=true&limit=100", headers=headers("representative"))
        assert response.status_code == 200, response.text
        entry = next(e for e in response.json()["activity"]["entries"] if e["tx_hash"] == target)
        assert entry["proof_status"] == "missing_event" and entry["effect"] == "none" and entry["chain_status"] is None
        if omitted == "VoucherSpent":
            assert entry["category"] == "voucher_payment_unverified" and entry["funds"][0]["fund"] == "voucher_combined"
        out["incomplete_ledger_checks"].append({"tx_hash": target, "omitted": omitted, "entry": entry})
    return out
