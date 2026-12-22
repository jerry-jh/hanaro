"""Business GETs through real ABI encoding/decoding and a synthetic JSON-RPC provider."""
from __future__ import annotations

import json
from dataclasses import replace
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

import pytest
from eth_abi import decode, encode
from requests.exceptions import ConnectionError
from web3 import Web3
from web3.providers.base import BaseProvider

from app.auth import get_principal
from app.chain import GRANT_PROGRAM_STREAMS, Web3ChainGateway
from app.chain_log_cache import DeploymentLogCache
from app.config import DEFAULT_CONTRACT_ROOT, Settings
from app.models import ChainJob
from app.schemas import Principal, Role

MANIFEST = Path(__file__).with_name("fixtures") / "grant-two-bank.json"
PURPOSE = b"cleaning".ljust(32, b"\0")
SCOPE = b"building".ljust(32, b"\0")


def abi_type(item):
    return "(" + ",".join(abi_type(c) for c in item["components"]) + ")" + item["type"][5:] if item["type"].startswith("tuple") else item["type"]


class ReadRPC(BaseProvider):
    def __init__(self):
        super().__init__()
        self.manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        self.abis = {
            path.stem: json.loads(path.read_text(encoding="utf-8"))
            for path in (DEFAULT_CONTRACT_ROOT / "abi").glob("*.json")
        }
        self.addresses = {name: Web3.to_checksum_address(address) for name, address in self.manifest["contracts"].items()}
        self.roles = {name: Web3.to_checksum_address(address) for name, address in self.manifest["roles"].items()}
        self.selectors = {}
        for name, abi in self.abis.items():
            for item in abi:
                if item.get("type") == "function":
                    signature = item["name"] + "(" + ",".join(abi_type(i) for i in item["inputs"]) + ")"
                    self.selectors[name, Web3.to_hex(Web3.keccak(text=signature)[:4])] = item
        self.head = 100
        self.timestamp = 1793404800
        self.period = 202610
        self.payment_status = 0
        self.claim_status = 4
        self.calls = []
        self.logs = []
        self.receipts = {}
        self.fail = False
        self.orphan = False
        self.seed_logs()

    def block_hash(self, number):
        return Web3.to_hex(Web3.keccak(text=f"read-block-{number}"))

    def event(self, contract, name, args, number, label, index=0):
        item = next(i for i in self.abis[contract] if i.get("type") == "event" and i["name"] == name)
        topics = [Web3.to_hex(Web3.keccak(text=name + "(" + ",".join(abi_type(x) for x in item["inputs"]) + ")"))]
        types, values = [], []
        for field in item["inputs"]:
            if field.get("indexed"):
                topics.append(Web3.to_hex(encode([field["type"]], [args[field["name"]]])))
            else:
                types.append(field["type"])
                values.append(args[field["name"]])
        log = dict(address=self.addresses[contract], topics=topics, data=Web3.to_hex(encode(types, values)),
                   blockNumber=hex(number), blockHash=self.block_hash(number), logIndex=hex(index),
                   transactionIndex="0x0", transactionHash=Web3.to_hex(Web3.keccak(text=label)), removed=False)
        self.logs.append(log)
        return log

    def seed_logs(self):
        for pid in (1, 2):
            self.event("BuildingGovernance", "ProposalRegistered", dict(proposalId=pid, deadline=self.timestamp + 100, supportMode=1, openingTerms=bytes(32)), 10, f"proposal-{pid}")
            self.event("BuildingGovernance", "RuleRegistered", dict(proposalId=pid, purpose=PURPOSE, scope=SCOPE, limit=80000, approvalsRequired=2), 10, f"proposal-{pid}", 1)
            self.event("BuildingGovernance", "RecipientRegistered", dict(proposalId=pid, purpose=PURPOSE, recipient=self.roles["vendor"]), 10, f"proposal-{pid}", 2)
        for index, choice in ((1, True), (2, False)):
            self.event("BuildingGovernance", "VoteCast", dict(proposalId=2, owner=self.roles[f"owner{index}"], support=choice, weight=1), 12, f"vote-{index}", index)
        request = self.event("SettlementVault", "PaymentRequested", dict(requestId=7, representative=self.roles["representative"], recipient=self.roles["vendor"], amount=80000, purpose=PURPOSE, source=0, period=202610), 20, "request")
        self.receipts[request["transactionHash"]] = dict(status="0x1", blockNumber="0x14", blockHash=request["blockHash"], transactionHash=request["transactionHash"], logs=[request])
        self.event("SettlementVault", "PaymentExecuted", dict(requestId=7, recipient=self.roles["vendor"], amount=80000, payerBank=self.roles["bankA"], payeeBank=self.roles["bankB"], purpose=PURPOSE, period=202610, policyId=1), 30, "execution")
        for program in (0, 1):
            self.event("GrantIssuer", "ProgramConfigured", dict(program=program, minSpaces=5 if program == 0 else 0, rate=20000 if program == 0 else 10000, thresholdBps=0 if program == 0 else 8000, cap=0 if program == 0 else 100000, expiry=1798729199), 5, "programs", program * 2)
            self.event("GrantIssuer", "ProgramScopeRegistered", dict(program=program, scope=SCOPE), 5, "programs", program * 2 + 1)

    def value(self, contract, name, args):
        if contract == "DemoClock":
            return {"timestamp": self.timestamp, "period": self.period, "operator": self.roles["operator"]}[name]
        if contract == "BuildingGovernance":
            if name in {"activePolicy", "nextProposalId", "ownerCount", "totalWeight"}:
                return {"activePolicy": 1, "nextProposalId": 3, "ownerCount": 8, "totalWeight": 8}[name]
            if name == "proposals":
                if args[0] not in (1, 2): return (0, 0, 0, 0, 0, bytes(32), False, False)
                return (self.timestamp - 1, 7, 6, 6, 1, bytes(32), True, True) if args[0] == 1 else (self.timestamp + 100, 2, 1, 1, 1, bytes(32), False, False)
            if name == "owners": return args[0].lower() in {self.roles[f"owner{i}"].lower() for i in range(1, 9)}
            if name == "weightOf": return 1
            if name == "voted": return args[1].lower() in {self.roles["owner1"].lower(), self.roles["owner2"].lower()}
            if name == "rule": return (80000, 2, SCOPE)
            if name == "isRecipient": return args[1].lower() == self.roles["vendor"].lower()
        if contract == "SettlementVault":
            if name == "getRequest": return (0, "0x" + "0" * 40, bytes(32), 0, 0, 0, False, False) if args[0] != 7 else (80000, self.roles["vendor"], PURPOSE, 0, 202610, 1 if self.payment_status == 0 else 2, True, self.payment_status == 2)
            if name == "requestStatus": return self.payment_status
            if name == "approved": return args[1].lower() in {self.roles[f"owner{i}"].lower() for i in range(1, 2 if self.payment_status == 0 else 3)}
            if name == "paidByPeriod": return 0
            if name == "activeSupportMode": return 1
        if contract == "MockDepositToken": return 13120
        if contract == "GrantIssuer":
            if name == "enrollment": return (1, 5, 1790780400, 1798729199, True)
            if name == "application": return 1
            if name == "registeredVault": return True
            if name == "programs": return (5, 20000, 0, 0, 1798729199) if args[0] == 0 else (0, 10000, 8000, 100000, 1798729199)
            if name == "grantBalance": return 100000 if args[1] == 0 else 40000
            if name == "budget": return 200000 if args[0] == 0 else 160000
            if name == "allowedScope": return args[1] == SCOPE
            if name == "expiry": return 1798729199
            if name == "getClaim":
                if self.claim_status == 0: return (0, 0, 0, 0, bytes(32))
                amount = (100000 if args[1] == 0 else 40000) if self.claim_status >= 4 else 0
                return (5 if args[1] == 0 else 4, 5, amount, self.claim_status, b"review".ljust(32, b"\0") if self.claim_status in (2, 3) else bytes(32))
        raise AssertionError((contract, name, args))

    def make_request(self, method, params):
        if self.fail: raise ConnectionError("synthetic read failure")
        if method.startswith("eth_send"): raise AssertionError("reads must never submit transactions")
        if method == "eth_chainId": result = hex(91342)
        elif method == "eth_blockNumber": result = hex(self.head)
        elif method == "eth_getBlockByNumber":
            number = self.head if params[0] == "latest" else int(params[0], 16)
            result = dict(number=hex(number), hash=self.block_hash(number) if not self.orphan else "0x" + "ff" * 32)
        elif method == "eth_call":
            tx, block = params
            address = tx["to"].lower()
            contract = next(n.split(" (")[0] for n, a in self.addresses.items() if a.lower() == address)
            data = tx.get("data", tx.get("input"))
            item = self.selectors[contract, data[:10]]
            args = decode([abi_type(i) for i in item["inputs"]], bytes.fromhex(data[10:]))
            self.calls.append((contract, item["name"], args, block))
            value = self.value(contract, item["name"], args)
            result = Web3.to_hex(encode([abi_type(i) for i in item["outputs"]], [value] if len(item["outputs"]) == 1 else list(value)))
        elif method == "eth_getLogs":
            query = params[0]
            start, end = int(query["fromBlock"], 16), int(query["toBlock"], 16)
            addresses = query["address"] if isinstance(query["address"], list) else [query["address"]]
            result = [log for log in self.logs if log["address"].lower() in {a.lower() for a in addresses}
                      and start <= int(log["blockNumber"], 16) <= end and log["topics"][0] in query["topics"][0]
                      and (self.payment_status == 2 or log["transactionHash"] != Web3.to_hex(Web3.keccak(text="execution")))]
        elif method == "eth_getTransactionReceipt": result = self.receipts.get(params[0])
        else: raise AssertionError(method)
        return {"jsonrpc": "2.0", "id": 1, "result": result}


@pytest.fixture
def read_env(app):
    rpc = ReadRPC()
    gateway = Web3ChainGateway(Settings(chain_rpc_url="http://unused", chain_deployment_file=MANIFEST, chain_confirmations=2), web3=Web3(rpc))
    gateway.assert_ready = lambda: None  # Link/RPC readiness has separate Phase 3 tests.
    app.state.chain_gateway = gateway
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="reader", roles={Role.VIEWER}, building_ids={"building-1"})
    return rpc, gateway


def test_clock_fixed_block_visibility_and_no_server_clock(client, app, read_env, monkeypatch):
    rpc, _ = read_env
    monkeypatch.setattr("time.time", lambda: 0)
    response = client.get("/v1/demo/clock")
    assert response.status_code == 200, response.text
    data = response.json()
    assert (data["timestamp"], data["period"], data["block_number"], data["source"]) == (rpc.timestamp, 202610, 99, "chain")
    assert data["operator"] is None and not data["operator_visible"]
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="op", roles={Role.OPERATOR}, building_ids={"building-1"})
    assert client.get("/v1/demo/clock").json()["operator"] == rpc.roles["operator"]
    assert {call[3] for call in rpc.calls} == {"0x63"}


@pytest.mark.parametrize("timestamp,period", [(1790780399, 202609), (1790780400, 202610)])
def test_clock_returns_contract_utc9_month_boundary(client, read_env, timestamp, period):
    rpc, _ = read_env
    rpc.timestamp, rpc.period = timestamp, period
    data = client.get("/v1/demo/clock").json()
    assert (data["timestamp"], data["period"]) == (timestamp, period)


def test_governance_latest_active_rules_and_votes(client, app, read_env):
    rpc, _ = read_env
    response = client.get("/v1/buildings/building-1/policy")
    assert response.status_code == 200, response.text
    data = response.json()
    assert (data["current_proposal_id"], data["active_policy_id"]) == ("2", "1")
    assert data["active_policy"]["passed"] and not data["current_proposal"]["closed"]
    assert not data["caller_voting_eligible"]
    voters = data["current_proposal"]["voters"]
    assert voters[0]["support"] is True and voters[1]["support"] is False
    assert data["active_policy"]["rules"][0]["recipients"] == [rpc.roles["vendor"]]
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="owner", roles={Role.OWNER1}, building_ids={"building-1"})
    assert client.get("/v1/buildings/building-1/proposals/2").json()["caller_voting_eligible"]
    assert {call[3] for call in rpc.calls} == {"0x63"}


def test_missing_proposal_and_unsupported_getter(client, read_env):
    _, gateway = read_env
    assert client.get("/v1/buildings/building-1/proposals/999").status_code == 404
    contract = gateway.contracts["BuildingGovernance"]
    contract.abi = [i for i in contract.abi if i.get("name") != "proposals"]
    response = client.get("/v1/buildings/building-1/proposals/2")
    assert response.status_code == 501 and response.json()["error"]["code"] == "READ_NOT_SUPPORTED"


def test_incomplete_event_history_is_not_empty_complete_policy(client, read_env):
    response = client.get("/v1/buildings/building-1/policy?from_block=80")
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["active_policy"]["rules"] is None and not data["active_policy"]["rules_complete"]
    assert data["current_proposal"]["voters"][0]["voted"] and data["current_proposal"]["voters"][0]["support"] is None
    assert data["unsupported"]


def test_rule_getter_membership_and_monthly_limit(client, read_env):
    rpc, _ = read_env
    response = client.get(f"/v1/buildings/building-1/policy/rules/{Web3.to_hex(PURPOSE)}?recipient={rpc.roles['vendor']}")
    assert response.status_code == 200, response.text
    data = response.json()
    assert (data["monthly_limit"], data["approvals_required"], data["recipient_allowed"]) == (80000, 2, True)


@pytest.mark.parametrize("state,name", [(0, "AwaitingApproval"), (1, "Ready"), (2, "Paid")])
def test_payment_state_uses_getter_and_event_id(client, read_env, state, name):
    rpc, _ = read_env
    rpc.payment_status = state
    response = client.get("/v1/buildings/building-1/requests/7")
    assert response.status_code == 200, response.text
    data = response.json()
    assert (data["request_id"], data["chain_status"], data["paid"]) == ("7", name, state == 2)
    assert data["request_event"]["source"] == "chain_log"
    assert data["request_event"]["tx_hash"] == Web3.to_hex(Web3.keccak(text="request"))
    assert all(c[1] != "nextRequestId" for c in rpc.calls)


def seed_request_job(app, rpc, status="CONFIRMED"):
    log = next(log for log in rpc.logs if log["transactionHash"] == Web3.to_hex(Web3.keccak(text="request")))
    gateway = app.state.chain_gateway
    event = gateway._decode_events([dict(log, logIndex=0)])[0]
    job = ChainJob(id=uuid4(), building_id="building-1", user_id="reader", actor_role="representative", action="request_payment",
                   idempotency_key="cached-request", request_digest=bytes(32), request_payload={}, chain_id=91342,
                   contract_name="SettlementVault", function_name="requestPayment", contract_address=rpc.addresses["SettlementVault"],
                   status=status, tx_hash=bytes(Web3.keccak(text="request")), request_id=Decimal(7), receipt_status=1,
                   block_number=20, block_hash=bytes.fromhex(log["blockHash"][2:]), confirmations=2,
                   events_json=[event], confirmed_at=datetime.now(timezone.utc))
    with app.state.session_factory() as session:
        session.add(job)
        session.commit()
    return job.id


def test_job_confirmed_does_not_make_payment_paid_and_cache_is_revalidated(client, app, read_env):
    rpc, _ = read_env
    job_id = seed_request_job(app, rpc)
    response = client.get("/v1/buildings/building-1/requests/7?from_block=80")
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["chain_status"] == "AwaitingApproval" and not data["paid"]
    assert data["request_event"]["source"] == "database_receipt"
    assert data["related_jobs"][0]["status"] == "CONFIRMED"
    assert data["related_jobs"][0]["job_id"] == str(job_id) and data["request_id"] == "7"
    rpc.receipts.clear()
    assert client.get("/v1/buildings/building-1/requests/7?from_block=80").status_code == 409
    with app.state.session_factory() as session:
        assert session.get(ChainJob, job_id).status == "CONFIRMED"


def test_uuid_missing_request_and_missing_confirmed_event(client, read_env):
    assert client.get(f"/v1/buildings/building-1/requests/{uuid4()}").status_code == 422
    assert client.get("/v1/buildings/building-1/requests/999").status_code == 404
    response = client.get("/v1/buildings/building-1/requests/7?from_block=80")
    assert response.status_code == 409 and response.json()["error"]["code"] == "REQUEST_EVENT_REQUIRED"


def test_support_three_funds_and_global_budget_are_separate(client, read_env):
    response = client.get("/v1/buildings/building-1/support")
    assert response.status_code == 200, response.text
    data = response.json()
    assert [b["amount"] for b in data["balances"]] == [13120, 100000, 40000]
    assert [p["unallocated_budget"] for p in data["programs"]] == [200000, 160000]
    assert [p["program"] for p in data["programs"]] == [0, 1]
    assert data["programs"][1]["threshold_bps"] == 8000
    assert data["programs"][0]["allowed_scopes"] == [Web3.to_hex(SCOPE)]
    assert data["enrollment"]["enrolled"] and data["active_support_mode"] == "OperatingSubsidy"


def test_support_reads_and_caches_deployment_scopes_at_distant_head(client, app, read_env, monkeypatch):
    rpc, gateway = read_env
    rpc.head = 40_000
    gateway.registry = replace(gateway.registry, deployment_block=1)

    def make_cache():
        return DeploymentLogCache(gateway, app.state.session_factory, streams=GRANT_PROGRAM_STREAMS)

    gateway.grant_program_log_cache = make_cache()
    removed_scope = b"removed".ljust(32, b"\0")
    rpc.event("GrantIssuer", "ProgramScopeRegistered", dict(program=0, scope=removed_scope), 5, "programs", 4)

    def check():
        response = client.get("/v1/buildings/building-1/support")
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["event_window"] == {"from_block": 1, "to_block": 2000, "full_history": False}
        assert all(p["scopes_complete"] and p["allowed_scopes"] == [Web3.to_hex(SCOPE)] for p in data["programs"])

    check()
    assert {(args, int(block, 16)) for _, name, args, block in rpc.calls if name == "allowedScope"} == {
        ((0, SCOPE), 39_999), ((0, removed_scope), 39_999), ((1, SCOPE), 39_999),
    }
    gateway.grant_program_log_cache = make_cache()
    monkeypatch.setattr(gateway.grant_program_log_cache, "_fetch", lambda *_: pytest.fail("cache fetched from RPC"))
    rpc.head += 1
    check()
    assert int(rpc.calls[-1][3], 16) == 40_000


@pytest.mark.parametrize("failed_method", ["eth_getLogs", "allowedScope", "incomplete_logs"])
def test_support_scope_rpc_failure_preserves_core_program_state(client, app, read_env, monkeypatch, failed_method):
    rpc, gateway = read_env
    rpc.head = 40_000
    gateway.registry = replace(gateway.registry, deployment_block=1)
    gateway.grant_program_log_cache = DeploymentLogCache(gateway, app.state.session_factory, streams=GRANT_PROGRAM_STREAMS)
    original = rpc.make_request
    selector = Web3.to_hex(Web3.keccak(text="allowedScope(uint8,bytes32)")[:4])
    available = False
    failures = []

    def failing_request(method, params):
        if not available and failed_method == "incomplete_logs" and method == "eth_getLogs":
            failures.append(method)
            return original(method, params) | {"result": []}
        if not available and (method == failed_method or (
            failed_method == "allowedScope" and method == "eth_call" and params[0]["data"].startswith(selector)
        )):
            failures.append(method)
            raise ConnectionError("synthetic scope read failure")
        return original(method, params)

    monkeypatch.setattr(rpc, "make_request", failing_request)
    response = client.get("/v1/buildings/building-1/support")
    assert response.status_code == 200, response.text
    data = response.json()
    programs = data["programs"]
    assert [p["unallocated_budget"] for p in programs] == [200000, 160000]
    assert all(p["allowed_scopes"] is None and not p["scopes_complete"] for p in programs)
    assert data["unsupported"] == (["scope_verification_unavailable"] if failed_method == "allowedScope"
                                   else ["scope_enumeration_requires_program_creation_events"])
    assert failures

    available = True
    assert all(p["scopes_complete"] for p in client.get("/v1/buildings/building-1/support").json()["programs"])


@pytest.mark.parametrize("state,name", [(0, "Missing"), (1, "Recorded"), (2, "Held"), (3, "Rejected"), (4, "Approved"), (5, "Issued")])
@pytest.mark.parametrize("program,amount", [(0, 100000), (1, 40000)])
def test_claim_status_program_and_expiry(client, read_env, state, name, program, amount):
    rpc, _ = read_env
    rpc.claim_status = state
    rpc.timestamp = 1798729200
    response = client.get(f"/v1/buildings/building-1/claims/{program}/202610")
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["status"] == name and data["program"] == program and data["amount"] == (amount if state >= 4 else 0)
    assert data["expired"] and data["expiry"] == 1798729199
    assert data["issued_amount"] == (amount if state == 5 else 0)


@pytest.mark.parametrize("path", ["/v1/demo/clock", "/v1/buildings/building-1/policy", "/v1/buildings/building-1/requests/7", "/v1/buildings/building-1/support", "/v1/buildings/building-1/claims/0/202610"])
def test_rpc_failure_never_returns_cached_current_state(client, read_env, path):
    rpc, _ = read_env
    rpc.fail = True
    response = client.get(path)
    assert response.status_code == 503 and "block_number" not in response.json()


def test_auth_building_scope_and_read_only_roles(client, app, read_env):
    app.dependency_overrides.pop(get_principal)
    assert client.get("/v1/demo/clock").status_code == 401
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="outside", roles={Role.VIEWER}, building_ids=set())
    assert client.get("/v1/demo/clock").status_code == 403
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="outside", roles=set(), building_ids={"building-1"})
    assert client.get("/v1/buildings/building-1/policy").status_code == 403


def test_invalid_windows_inputs_and_schema(client, read_env):
    assert client.get("/v1/buildings/building-1/policy?from_block=100").status_code == 422
    assert client.get("/v1/buildings/building-1/policy?to_block=100").status_code == 422
    assert client.get("/v1/buildings/building-1/policy/rules/not-bytes32").status_code == 422
    assert client.get("/v1/buildings/building-1/claims/2/202610").status_code == 422
    assert client.get("/v1/buildings/building-1/claims/0/202613").status_code == 422
    paths = client.get("/openapi.json").json()["paths"]
    assert "/v1/demo/clock" in paths and "/v1/buildings/{building_id}/requests/{request_id}" in paths


def test_event_window_limits_and_reorg_fail_closed(client, read_env, monkeypatch):
    rpc, _ = read_env
    rpc.head = 3000
    assert client.get("/v1/buildings/building-1/policy?from_block=0").status_code == 422
    rpc.head = 100
    original = rpc.value
    def reorganize(contract, function, args):
        result = original(contract, function, args)
        rpc.orphan = True
        return result
    monkeypatch.setattr(rpc, "value", reorganize)
    assert client.get("/v1/demo/clock").status_code == 503


def test_too_many_events_requires_narrower_window(client, read_env):
    rpc, _ = read_env
    rpc.logs.extend([rpc.logs[0]] * 201)
    response = client.get("/v1/buildings/building-1/policy")
    assert response.status_code == 422


def test_expiry_equal_is_still_valid_and_missing_scopes_explicit(client, read_env):
    rpc, _ = read_env
    rpc.timestamp = 1798729199
    response = client.get("/v1/buildings/building-1/support?from_block=80")
    assert response.status_code == 200, response.text
    assert all(not p["expired"] and p["allowed_scopes"] is None and not p["scopes_complete"] for p in response.json()["programs"])
    assert response.json()["unsupported"]
    assert not client.get("/v1/buildings/building-1/claims/0/202610").json()["expired"]


def test_unconfirmed_job_cannot_supply_request_id(client, app, read_env):
    rpc, _ = read_env
    seed_request_job(app, rpc, status="SUBMITTED")
    assert client.get("/v1/buildings/building-1/requests/7?from_block=80").status_code == 409


def test_other_users_job_is_not_exposed_to_viewer(client, app, read_env):
    rpc, _ = read_env
    seed_request_job(app, rpc)
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="other", roles={Role.VIEWER}, building_ids={"building-1"})
    data = client.get("/v1/buildings/building-1/requests/7?from_block=80").json()
    assert data["request_id"] == "7" and data["related_jobs"] == []


def test_empty_governance_has_no_fabricated_current_policy(client, read_env, monkeypatch):
    rpc, _ = read_env
    original = rpc.value
    def initial(contract, function, args):
        if contract == "BuildingGovernance" and function in {"activePolicy", "nextProposalId"}:
            return 0 if function == "activePolicy" else 1
        return original(contract, function, args)
    monkeypatch.setattr(rpc, "value", initial)
    rpc.logs.clear()
    response = client.get("/v1/buildings/building-1/policy")
    assert response.status_code == 200, response.text
    assert response.json()["current_proposal"] is None and response.json()["active_policy"] is None


def test_chain_not_configured_is_explicit(client, app, read_env):
    app.state.chain_gateway = None
    assert client.get("/v1/demo/clock").status_code == 503
