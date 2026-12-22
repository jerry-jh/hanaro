#!/usr/bin/env python3
"""Compare the Deck8 backend's public GIWA reads with the committed scenario evidence."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
from secrets import token_urlsafe
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
from unittest.mock import patch

import httpx
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
DEPLOYMENT = ROOT / "contracts/deployments/giwa-sepolia-deck8.json"
EVIDENCE = DEPLOYMENT.with_name("giwa-sepolia-deck8-evidence.json")
OUTPUT = ROOT / "docs/integration/verification/deck8/giwa-reads.json"
RPC = "https://sepolia-rpc.giwa.io"
BUILDING = "building-2"

sys.path.insert(0, str(BACKEND))


@contextmanager
def serve(manifest):
    banks = manifest["banks"]
    building_ids = list(manifest["buildings"])
    tokens = {role: token_urlsafe(32) for role in (*banks, "centralBank", "district", "platform", "vendor")}
    principals = {
        sha256(token.encode()).hexdigest(): {
            "user_id": f"giwa-read-{role}", "roles": [role],
            "building_ids": building_ids if role in ("district", "platform", "bankA") else [BUILDING],
        }
        for role, token in tokens.items()
    }
    with TemporaryDirectory(prefix="hanaro-deck8-reads-") as work, socket.socket() as listener:
        env = {
            "PYTHON_DOTENV_DISABLED": "1", "DATABASE_URL": f"sqlite:///{work}/verification.sqlite",
            "CHAIN_RPC_URL": RPC, "CHAIN_DEPLOYMENT_FILE": str(DEPLOYMENT), "LEDGER_BUILDING_ID": BUILDING,
            "CHAIN_WRITES_ENABLED": "false", "AUTH_TOKEN_HASHES_JSON": json.dumps(principals),
        }
        subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND, check=True, env=env)
        with patch.dict(os.environ, env, clear=True):
            from app.main import app

        gateway = app.state.chain_gateway
        if gateway is None or gateway.writes_enabled:
            raise RuntimeError("The GIWA backend must start with writes disabled")
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", access_log=False))
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = monotonic() + 5
            while not server.started:
                if not thread.is_alive() or monotonic() > deadline:
                    raise RuntimeError("Loopback backend did not start")
                sleep(0.05)
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=120, trust_env=False) as client:
                yield client, tokens, gateway
        finally:
            server.should_exit = True
            thread.join(timeout=5)
            app.state.engine.dispose()


def payment_proof(row):
    return {"tx_hash": row["hash"], "block": row["block"], "amount": row["amount"]}


def record_support_scopes(report, equal, building, support):
    scopes = [{key: row[key] for key in ("program", "allowed_scopes", "scopes_complete")}
              for row in support.get("programs", [])]
    report.setdefault("support_scopes", {})[building] = scopes
    equal(f"{building} support programs with verified scopes", [0, 1],
          [row["program"] for row in scopes if row["scopes_complete"] and row["allowed_scopes"]])
    print(f"{building} scopes {json.dumps(scopes)}", flush=True)


def check_reads(manifest, evidence, client, tokens, gateway, report):
    def equal(name, expected, actual):
        if expected != actual:
            report["mismatches"].append({"check": name, "expected": expected, "actual": actual})

    def get(path, role=None):
        headers = {"Authorization": f"Bearer {tokens[role]}"} if role else {}
        try:
            response = client.get(path, headers=headers)
            payload = response.json()
            status = response.status_code
        except (httpx.RequestError, ValueError) as exc:
            payload, status = {"error": type(exc).__name__}, None
        sample = {"path": path, "status": status}
        report["requests"].append(sample)
        equal(f"{path} status", 200, status)
        print(f"{status} {path}", flush=True)
        if status != 200:
            sample["error"] = payload.get("error")
            return {}
        if "block_number" in payload:
            sample["block"] = payload["block_number"]
            equal(f"{path} chain ID", manifest["chainId"], payload["chain_id"])
        if "items" in payload:
            sample["items"] = len(payload["items"])
        if "deployment_history" in payload:
            equal(f"{path} full deployment history", True, payload["deployment_history"])
            equal(f"{path} unpaginated results", False, payload["has_more"])
        return payload

    equal("backend readiness", True, get("/ready").get("ready"))
    deployment = get("/v1/deployment", "district")
    equal("deployment default building", BUILDING, deployment.get("default_building_id"))
    equal("deployment banks", sorted(manifest["banks"]), sorted(row["id"] for row in deployment.get("banks", [])))
    equal("deployment buildings", sorted(manifest["buildings"]),
          sorted(row["id"] for row in deployment.get("buildings", [])))
    equal("backend writes disabled", False, get("/v1/actions", "district").get("chain_writes_enabled"))
    for building in ("building-2", "building-3"):
        record_support_scopes(report, equal, building, get(f"/v1/buildings/{building}/support", "district"))

    addresses = manifest["roles"]
    vault_address = manifest["buildings"][BUILDING]["wallet"].lower()
    issuer_address = manifest["contracts"]["GrantIssuer"].lower()
    parking = evidence["payments"]["parking"]
    operating = evidence["payments"]["operating"]
    lighting = evidence["payments"]["lightingRetry"]
    expiry = evidence["controls"]["returnExpired"]
    conversion = evidence["parkingSettlement"]["conversion"]
    share = evidence["parkingSettlement"]["buildingShare"]
    rejected = manifest["rejectedRecipient"].lower()

    ledger = get(f"/v1/ledger/{BUILDING}?view=public&limit=100")
    activity = ledger.get("activity") or {}
    ledger_balances = {row["fund"]: row["amount"] for row in ledger.get("balances", [])}
    report["ledger"] = {"building_id": ledger.get("building_id"), "balances": ledger_balances, "events": {}}
    equal("public ledger building", BUILDING, ledger.get("building_id"))
    equal("public ledger anonymous audience", "public", activity.get("audience"))
    equal("public ledger complete page", False, activity.get("has_more"))
    equal("public ledger balances", {
        "parking_revenue": parking["after"]["depositTokens"]["payer"],
        "operating_voucher": evidence["allocations"]["operating"][BUILDING]["after"],
        "incentive_voucher": expiry["after"]["grant"],
    }, ledger_balances)
    for action, record, amount in (("convert_settlement", conversion, share),
                                   ("execute_payment", parking, parking["amount"]),
                                   ("return_expired", expiry, expiry["amount"])):
        actual = [{key: row[key] for key in ("tx_hash", "block_number", "amount", "proof_status")}
                  for row in activity.get("entries", []) if row["action"] == action]
        report["ledger"]["events"][action] = actual
        equal(f"public ledger {action}", [{"tx_hash": record["hash"], "block_number": record["block"],
                                          "amount": amount, "proof_status": "confirmed"}], actual)

    expected_payments = []
    expected_transactions = {bank: [] for bank in manifest["banks"]}
    for record, payer in ((parking, vault_address), (operating, issuer_address), (lighting, issuer_address)):
        sender = record["signerRole"]
        recipient = record["recipientRole"]
        receiver = manifest["vendorBanks"][recipient]
        payee = addresses[recipient].lower()
        proof = payment_proof(record)
        expected_payments.append({**proof, "from_bank": sender, "to_bank": receiver, "payer": payer, "payee": payee})
        expected_transactions[sender].append({**proof, "event": "InterbankSent", "account": payer, "counterparty": receiver})
        expected_transactions[receiver].append({**proof, "event": "InterbankReceived", "account": payee, "counterparty": sender})

    account_rows = get("/v1/banks/accounts", "centralBank").get("items", [])
    account_balances = {row["bank_role"]: row["balance"] for row in account_rows}
    equal("all bank wholesale balances", lighting["after"]["wholesale"], account_balances)
    seeded = parking["before"]["wholesale"]
    for row in account_rows:
        bank = row["bank_role"]
        incoming = sum(item["amount"] for item in expected_payments if item["to_bank"] == bank)
        outgoing = sum(item["amount"] for item in expected_payments if item["from_bank"] == bank)
        expected_account = (addresses[bank].lower(), manifest["banks"][bank]["token"].lower(),
                            seeded[bank], incoming, outgoing, 0)
        equal(f"{bank} wholesale account", expected_account,
              (row["bank_address"].lower(), row["token_address"].lower(), row["issued"],
               row["incoming"], row["outgoing"], row["redeemed"]))
    report["accounts"] = account_rows

    district_issue, = (row for row in evidence["scenario"]["staged"]
                        if row["function"] == "issue(address,uint256)" and row["signerRole"] == "bankA")
    expected_transactions["bankA"].append({
        "event": "DepositIssued", "account": addresses["district"].lower(), "counterparty": None,
        **payment_proof(district_issue | {"amount": operating["before"]["depositTokens"]["payerSupply"]}),
    })
    expected_transactions["bankD"].append({
        "event": "DepositIssued", "account": vault_address, "counterparty": None,
        **payment_proof(conversion | {"amount": share}),
    })
    report["bank_transactions"] = {}
    for bank, expected in expected_transactions.items():
        rows = get(f"/v1/banks/{bank}/transactions", bank).get("items", [])
        report["bank_transactions"][bank] = rows
        actual = [{**row, "account": row["account"].lower()} for row in rows]
        equal(f"{bank} total transaction rows", len(expected) + bool(seeded[bank]), len(actual))
        for transaction in expected:
            equal(f"{bank} {transaction['event']} {transaction['tx_hash']}", [transaction],
                  [{key: row[key] for key in transaction} for row in actual
                   if row["tx_hash"] == transaction["tx_hash"] and row["event"] == transaction["event"]])
        equal(f"{bank} wholesale issuance", [(addresses[bank].lower(), seeded[bank])] if seeded[bank] else [],
              [(row["account"], row["amount"]) for row in actual if row["event"] == "WholesaleIssued"])

    customer_rows = get("/v1/banks/bankD/customers", "bankD").get("items", [])
    report["building_wallet"] = customer_rows
    equal("building-2 bank D deposit token balance", [parking["after"]["depositTokens"]["payer"]],
          [row["balance"] for row in customer_rows if row["building_id"] == BUILDING and row["address"].lower() == vault_address])

    interbank = get("/v1/interbank", "centralBank").get("items", [])
    report["interbank"] = interbank
    fields = ("tx_hash", "block", "amount", "from_bank", "to_bank", "payer", "payee")
    actual_payments = [{key: row[key].lower() if key in ("payer", "payee") else row[key] for key in fields}
                       for row in interbank]
    equal("settled interbank payments", sorted(expected_payments, key=lambda row: row["block"]),
          sorted(actual_payments, key=lambda row: row["block"]))

    vendors = get("/v1/vendors", "vendor").get("items", [])
    report["vendors"] = vendors
    expected_vendors = {
        row["recipientRole"]: (manifest["vendorBanks"][row["recipientRole"]], addresses[row["recipientRole"]].lower(),
                               row["after"]["depositTokens"]["recipient"])
        for row in (parking, operating, lighting)
    }
    equal("vendor accounts", expected_vendors,
          {row["vendor_role"]: (row["bank_role"], row["address"].lower(), row["balance"]) for row in vendors})

    period = manifest["scenarioPeriod"]
    outcomes = get(f"/v1/support/outcomes?period={period}", "district").get("items", [])
    report["support_outcomes"] = outcomes
    equal("support outcome count", 6, len(outcomes))
    for program, (name, payment) in enumerate((("operating", operating), ("incentive", lighting))):
        for building, allocation in evidence["allocations"][name].items():
            claim = allocation["claim"]
            expected = {
                "period": period, "first": claim["first"], "second": claim["second"], "allocated_amount": claim["amount"],
                "paid_amount": 0, "recipient": None, "recipient_bank": None,
                "status": "unallocated", "tx_hash": allocation["hash"], "block": allocation["block"],
                "reason": bytes.fromhex(claim["reason"][2:]).rstrip(b"\0").decode() or None,
            }
            if building == BUILDING:
                expected.update(status="rejected", tx_hash=None, recipient=rejected, reason="UNREGISTERED_RECIPIENT")
            elif building == "building-3":
                recipient = payment["recipientRole"]
                expected.update(status="paid", tx_hash=payment["hash"], block=payment["block"],
                                recipient=addresses[recipient].lower(), recipient_bank=manifest["vendorBanks"][recipient],
                                paid_amount=payment["amount"])
            actual = [{key: row[key].lower() if key == "recipient" and row[key] else row[key] for key in expected}
                      for row in outcomes if row["building_id"] == building and row["program"] == program]
            equal(f"{building} {name} support outcome", [expected], actual)

    requests = get(f"/v1/buildings/{BUILDING}/requests", "bankD").get("items", [])
    request_matches = [row["tx_hash"] for row in requests if row["recipient"].lower() == rejected]
    interbank_matches = [row["tx_hash"] for row in interbank if row["payee"].lower() == rejected]
    equal("on-chain requests to rejected recipient", [], request_matches)
    equal("interbank transfers to rejected recipient", [], interbank_matches)
    report["rejected_recipient"] = {"address": rejected, "request_transactions": request_matches,
                                    "interbank_transactions": interbank_matches, "prechecks": {}}
    vault = gateway.contracts["SettlementVault"]
    for source, purpose, kind in (("parking", "cleaning", 0), ("operating", "painting", 1), ("incentive", "lighting", 1)):
        row = evidence["rejections"][source]
        block, amount = row["block"], row["amount"]
        sender = gateway.web3.to_checksum_address(addresses[row["signerRole"]])
        selector = vault.functions.precheckRequest(
            sender, amount, gateway.web3.to_checksum_address(rejected), purpose.encode().ljust(32, b"\0"), kind,
        ).call(block_identifier=block, ccip_read_enabled=False)
        next_request = vault.functions.nextRequestId().call(block_identifier=block, ccip_read_enabled=False)
        actual = {"block": block, "amount": amount, "selector": gateway.web3.to_hex(selector),
                  "next_request_id": next_request, "evidence_tx_hash": row["hash"]}
        report["rejected_recipient"]["prechecks"][source] = actual
        equal(f"{source} refusal at evidence block", {"block": block, "amount": amount, "selector": row["selector"],
              "next_request_id": row["nextRequestId"], "evidence_tx_hash": None}, actual)


def check_screen_reads(manifest, evidence, client, tokens, gateway, report):
    def equal(label, expected, actual):
        if actual != expected:
            report["mismatches"].append({"check": label, "expected": expected, "actual": actual})

    def get(path, role):
        start = monotonic()
        response = client.get(path, headers={"Authorization": f"Bearer {tokens[role]}"})
        return path, role, response.status_code, round(monotonic() - start, 2), response.json()

    def record(result):
        path, role, status, seconds, payload = result
        report["requests"].append(dict(path=path, role=role, status=status, seconds=seconds))
        print(f"{status} {role} {path} ({seconds:.2f}s)", flush=True)
        equal(f"{role} {path}", 200, status)
        equal(f"{role} {path} within 90s browser deadline", True, seconds < 90)
        return payload

    # The support routes start on a fresh process and database, concurrently as on the console.
    with ThreadPoolExecutor(max_workers=3) as workers:
        results = workers.map(lambda building: get(f"/v1/buildings/{building}/support", "district"), manifest["buildings"])
        for building, result in zip(manifest["buildings"], results, strict=True):
            payload = record(result)
            if building in ("building-2", "building-3"):
                record_support_scopes(report, equal, building, payload)
    parking = evidence["parkingSettlement"]
    expected = dict(period=evidence["scenarioPeriod"], gross_amount=parking["gross"], pg_fee_amount=parking["pgFee"],
                    net_amount=parking["settled"], operator_share=parking["platformShare"])
    for role in ("platform", "bankB"):
        payload = record(get(f"/v1/buildings/{BUILDING}/settlements", role))
        rows = [row for row in payload.get("items", []) if row["tx_hash"] == parking["conversion"]["hash"]]
        equal(f"{role} canonical parking settlement", [(parking["buildingShare"], expected)],
              [(row["building_share"], row.get("evidence")) for row in rows])
    period = manifest["scenarioPeriod"]
    payload = record(get(f"/v1/support/outcomes?period={period}", "district"))
    proof = {key: {field: row[field] for field in ("block", "status")} | {"tx_hash": row["hash"]}
             for key, row in (("failed", evidence["payments"]["issuanceHeld"]),
                              ("succeeded", evidence["payments"]["lightingRetry"]))}
    rows = [row.get("retry_evidence") for row in payload.get("items", [])
            if (row["building_id"], row["program"], row["period"]) == ("building-3", 1, period)]
    equal("H-bank retry evidence", [proof], rows)
    for stage, expected_receipt in proof.items():
        receipt = gateway.web3.eth.get_transaction_receipt(expected_receipt["tx_hash"])
        equal(stage, expected_receipt,
              dict(tx_hash=gateway.web3.to_hex(receipt["transactionHash"]), block=receipt["blockNumber"], status=receipt["status"]))
        canonical = gateway.web3.eth.get_block(receipt["blockNumber"])
        equal(f"{stage} canonical block", gateway.web3.to_hex(canonical["hash"]), gateway.web3.to_hex(receipt["blockHash"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screens", action="store_true", help="exercise the Deck8 screen repair reads")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    manifest = json.loads(DEPLOYMENT.read_text())
    evidence = json.loads(EVIDENCE.read_text())
    report = {
        "rpc": RPC, "manifest": DEPLOYMENT.name, "evidence": EVIDENCE.name, "chain_id": manifest["chainId"],
        "deployment_block": manifest["deploymentBlock"], "scenario_last_block": evidence["scenario"]["lastBlock"],
        "database": "temporary SQLite migrated through Alembic", "chain_writes_enabled": False,
        "requests": [], "mismatches": [], "complete": False,
    }
    try:
        with serve(manifest) as (client, tokens, gateway):
            verify = check_screen_reads if args.screens else check_reads
            verify(manifest, evidence, client, tokens, gateway, report)
        report["complete"] = True
    finally:
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(f"{len(report['requests'])} GETs, {len(report['mismatches'])} mismatches", flush=True)
    return bool(report["mismatches"])


if __name__ == "__main__":
    raise SystemExit(main())
