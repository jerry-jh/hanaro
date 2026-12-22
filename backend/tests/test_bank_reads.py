"""Institutional bank read projections at a confirmed deployment snapshot."""
import json
from uuid import uuid4

import pytest
from web3 import Web3

from app.auth import get_principal
from app.chain import Web3ChainGateway
from app.config import DEFAULT_CONTRACT_ROOT, Settings
from app.models import AuditRecord, ChainJob
from app.schemas import Principal, Role
from tests.test_read_api import PURPOSE, ReadRPC


@pytest.fixture
def bank_rpc(app, monkeypatch):
    manifest = DEFAULT_CONTRACT_ROOT / "deployments/giwa-sepolia-grant-integration.json"
    rpc = ReadRPC()
    data = json.loads(manifest.read_text())
    rpc.addresses = {name: Web3.to_checksum_address(address) for name, address in data["contracts"].items()}
    rpc.addresses["MockDepositToken"] = rpc.addresses["MockDepositToken (은행 A)"]
    rpc.roles = {name: Web3.to_checksum_address(address) for name, address in data["roles"].items()}
    rpc.head = data["deploymentBlock"] + 3000
    rpc.logs.clear()
    rpc.receipts.clear()
    gateway = Web3ChainGateway(Settings(chain_rpc_url="http://unused", chain_deployment_file=manifest), web3=Web3(rpc))
    gateway.assert_ready = lambda: None
    app.state.chain_gateway = gateway
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="reader", roles={Role.AUDITOR}, building_ids={"building-1"})
    original = rpc.make_request
    values = gateway._read_many

    def make_request(method, params):
        response = original(method, params)
        if method == "eth_getBlockByNumber":
            response["result"]["timestamp"] = hex(1795439400)
        return response

    def read_many(point, calls):
        if calls and all(name.startswith("MockDepositToken") and getter == "balanceOf" for name, getter, *_ in calls):
            return [{("MockDepositTokenH", rpc.addresses["SettlementVault"]): 26240,
                     ("MockDepositToken", rpc.addresses["SettlementVault"]): 8000,
                     ("MockDepositToken", rpc.addresses["GrantIssuer"]): 10000}[name, address]
                    for name, _, address in calls]
        return values(point, calls)

    monkeypatch.setattr(rpc, "make_request", make_request)
    monkeypatch.setattr(gateway, "_read_many", read_many)
    return rpc, data["deploymentBlock"]


def test_bank_customers_only_read_the_registered_banks_token(client, bank_rpc):
    rpc, start = bank_rpc
    for bank, customer in (("bankH", "SettlementVault"), ("bankA", "GrantIssuer")):
        rpc.event("MockWholesaleCBDC", "CustomerRegistered", dict(bank=rpc.roles[bank], customer=rpc.addresses[customer]),
                  start + 2, bank, len(rpc.logs))
    for bank, customer, balance in (("bankH", "SettlementVault", 26240), ("bankA", "GrantIssuer", 10000)):
        response = client.get(f"/v1/banks/{bank}/customers")
        assert response.status_code == 200, response.text
        item, = response.json()["items"]
        assert (item["address"], item["bank_role"], item["balance"]) == (rpc.addresses[customer], bank, balance)
        assert item["building_id"] == ("building-1" if bank == "bankH" else None)

    # Exercise same-wallet separation without depending on today's single-bank registration rule.
    vault = rpc.addresses["SettlementVault"]
    rpc.event("MockWholesaleCBDC", "CustomerRegistered", dict(bank=rpc.roles["bankA"], customer=vault),
              start + 3, "second-token", len(rpc.logs))
    for bank, balance in (("bankH", 26240), ("bankA", 8000)):
        items = client.get(f"/v1/banks/{bank}/customers").json()["items"]
        assert [item["balance"] for item in items if item["address"] == vault] == [balance]


def test_bank_activity_links_confirmed_jobs_outside_recent_window_and_scopes_failures(client, bank_rpc, db_factory):
    rpc, start = bank_rpc
    vault = rpc.addresses["SettlementVault"]
    approvals = {}
    original = rpc.value

    def value(contract, name, args):
        if contract == "SettlementVault" and name == "getRequest" and args == (8,):
            return (80000, rpc.roles["vendor"], PURPOSE, 1, 202610, 1, True, False)
        return original(contract, name, args)

    rpc.value = value
    for request_id, source in ((7, 0), (8, 1)):
        created = rpc.event("SettlementVault", "PaymentRequested", dict(
            requestId=request_id, representative=rpc.roles["representative"], recipient=rpc.roles["vendor"],
            amount=80000, purpose=PURPOSE, source=source, period=202610), start + 10, f"request-{request_id}", len(rpc.logs))
        approved = rpc.event("SettlementVault", "PaymentApproved", dict(
            requestId=request_id, resident=rpc.roles["owner1"], approvalCount=1),
            start + 11, f"approval-{request_id}", len(rpc.logs))
        for log in (created, approved):
            rpc.receipts[log["transactionHash"]] = dict(status="0x1", blockNumber=log["blockNumber"],
                blockHash=log["blockHash"], transactionHash=log["transactionHash"], transactionIndex="0x0",
                gasUsed="0x5208", cumulativeGasUsed="0x5208", logs=[log])
        approvals[request_id] = approved["transactionHash"]

    with db_factory.begin() as session:
        for key, state, error, tx in (("confirmed", "CONFIRMED", None, approvals[7]),
                                      ("unsent", "PRECHECK_FAILED", "CHAIN_UNAVAILABLE", None)):
            job = ChainJob(id=uuid4(), building_id="building-1", user_id="reader", actor_role="owner1",
                action="approve_payment", idempotency_key=key, request_digest=b"x" * 32, request_payload={"request_id": 7},
                chain_id=91342, contract_name="SettlementVault", contract_address=vault, function_name="approvePayment",
                signer_role="owner1", status=state, error_code=error, tx_hash=bytes.fromhex(tx[2:]) if tx else None,
                block_number=start + 11 if tx else None)
            session.add(job)
            if tx:
                session.add(AuditRecord(building_id="building-1", user_id="reader", job=job, actor_role="owner1",
                    action="approve_payment", outcome="DENIED", reason_code="CHAIN_UNAVAILABLE", tx_hash=job.tx_hash,
                    details={"stage": "dispatch"}))
                session.add(AuditRecord(building_id="building-1", user_id="reader", job=job, actor_role="owner1",
                    action="approve_payment", outcome="DENIED", reason_code="CHAIN_UNAVAILABLE",
                    details={"stage": "dispatch"}))

    h = client.get("/v1/banks/bankH/activity")
    a = client.get("/v1/banks/bankA/activity")
    assert h.status_code == a.status_code == 200, (h.text, a.text)
    h_entries = [row for row in h.json()["entries"] if row["action"] == "approve_payment"]
    a_entries = [row for row in a.json()["entries"] if row["action"] == "approve_payment"]
    h_confirmed, = [row for row in h_entries if row["proof_status"] == "confirmed"]
    assert (h_confirmed["tx_hash"], h_confirmed["source"], h_confirmed["business_id"]) == (approvals[7], "chain+database", "7")
    h_failed = [row for row in h_entries if row["proof_status"] == "database_only"]
    assert {row["stage"] for row in h_failed} == {"precheck", "dispatch"}
    assert len(h_failed) == 2 and all(row["reason_code"] == "CHAIN_UNAVAILABLE" and row["tx_hash"] is None for row in h_failed)
    a_confirmed, = a_entries
    assert (a_confirmed["tx_hash"], a_confirmed["source"], a_confirmed["business_id"]) == (approvals[8], "chain", "8")


def test_bank_activity_names_the_external_agreement_not_its_close_event(client, bank_rpc):
    rpc, start = bank_rpc
    closed = rpc.event("BuildingGovernance", "ProposalClosedEvent", dict(proposalId=1, passed=True, yesCount=6, yesWeight=6),
                       start + 10, "agreement", 0)
    agreement = rpc.event("BuildingGovernance", "AgreementRecorded", dict(id=1, yesCount=6, yesWeight=6, evidence=b"x" * 32),
                          start + 10, "agreement", 1)
    tx = agreement["transactionHash"]
    rpc.receipts[tx] = dict(status="0x1", blockNumber=agreement["blockNumber"], blockHash=agreement["blockHash"],
        transactionHash=tx, transactionIndex="0x0", gasUsed="0x5208", cumulativeGasUsed="0x5208", logs=[closed, agreement])

    response = client.get("/v1/banks/bankH/activity")
    assert response.status_code == 200, response.text
    row, = response.json()["entries"]
    assert (row["action"], row["proof_status"], row["source"], row["tx_hash"]) == ("record_agreement", "confirmed", "chain", tx)
