"""v1.1 scenes 0..6: real ABI codecs and synthetic RPC, not EVM/GIWA."""
import pytest
from web3 import Web3

from tests.test_public_ledger import ledger_env, ledger, headers
from tests.test_read_api import PURPOSE, SCOPE
from tests.test_settlement_workflow import submit, confirm
from tests.test_voucher_support import enroll, fund, issue, record, key
from tests.workflow_kit import action, login, ready, request_payment

PAINTING = Web3.to_hex(b"painting".ljust(32, b"\0"))


def exercise_scenes(client, app, g):
    # 0: no invented revenue, separated custody, actual configured chain ID.
    g.rpc.state["parking"] = 0
    g.rpc.mine()
    initial = ledger(client, view="public").json()
    assert initial["chain_id"] == 91342
    assert [x["amount"] for x in initial["balances"]] == [0, 0, 0]
    assert len({g.registry.address_for(n) for n in ("MockDepositToken", "MockDepositTokenB", "MockWholesaleCBDC")}) == 3
    # 1: purpose-specific rules, 6 yes/1 no/1 abstention, DemoClock deadline.
    proposal = action(client, app, "representative", "propose_policy", dict(rules=[
        dict(purpose=purpose, scope=Web3.to_hex(SCOPE), recipients=[g.registry.roles["vendor"]], limit=amount, approvalsRequired=2)
        for purpose, amount in ((Web3.to_hex(PURPOSE), 80000), (PAINTING, 120000))], mode=1, opening_terms=Web3.to_hex(bytes(32))))
    pid = int(proposal["proposal_id"])
    for owner in range(1, 8): action(client, app, f"owner{owner}", "vote", {"proposal_id": pid, "support": owner <= 6})
    action(client, app, "operator", "advance_clock", {"next_timestamp": g.rpc.state["proposals"][pid]["deadline"]})
    action(client, app, "operator", "close_proposal", {"proposal_id": pid})
    policy = client.get(f"/v1/buildings/building-1/proposals/{pid}").json()["proposal"]
    assert policy["passed"] and policy["yes_count"] == 6 and policy["votes"] == 7
    # 2: rejection before conversion, confirmed settlement, separate demo deposit evidence.
    unfunded = request_payment(client, app, g)
    assert unfunded["status"] == "PRECHECK_FAILED" and unfunded["tx_hash"] is None
    submitted = submit(client, app)
    assert submitted["status"] == "CONFIRMED"
    assert confirm(client, app).status_code == 200
    converted = action(client, app, "bankA", "convert_settlement", {"settlement_id": "ST-202610-001", "amount": 93120})
    assert converted["status"] == "CONFIRMED" and g.rpc.state["parking"] == 93120
    cleaning = request_payment(client, app, g)
    rid = int(cleaning["request_id"])
    refused = action(client, app, "bankA", "execute_payment", {"request_id": rid})
    assert refused["status"] == "PRECHECK_FAILED" and refused["tx_hash"] is None
    ready(client, app, rid)
    cleaned = action(client, app, "bankA", "execute_payment", {"request_id": rid})
    assert cleaned["status"] == "CONFIRMED" and g.rpc.state["parking"] == 13120
    login(app, "platform")
    assert client.post("/v1/actions/request_payment", headers={"Idempotency-Key": "unauthorized-scene"},
        json={"building_id": "building-1", "payload": {"amount": 1, "recipient": g.registry.roles["vendor"], "purpose": PAINTING, "source": 1}}).status_code == 403
    # 3/4: one immutable enrollment and one immutable record per program/month.
    fund(client, app, g, 0, 100000)
    fund(client, app, g, 1, 40000)
    action(client, app, "representative", "apply_for_support", {})
    action(client, app, "district", "enroll", dict(building_wallet=g.registry.address_for("SettlementVault"), spaces=5, start=1793458800, end=1796050799))
    assert issue(client, app, g, 0)["status"] == "CONFIRMED"
    assert issue(client, app, g, 1)["status"] == "CONFIRMED"
    assert g.rpc.state["vouchers"] == [100000, 40000]
    # 5: painting has its own policy rule; issuer pays atomically, program 0 first.
    painting = action(client, app, "representative", "request_payment", dict(amount=120000,
        recipient=g.registry.roles["vendor"], purpose=PAINTING, source=1))
    ready(client, app, int(painting["request_id"]))
    painted = action(client, app, "bankA", "execute_payment", {"request_id": int(painting["request_id"])})
    assert painted["status"] == "CONFIRMED" and g.rpc.state["vouchers"] == [0, 20000]
    assert {e["contract"] for e in painted["events"] if e["event"] == "Transfer"} == {"MockDepositToken", "MockWholesaleCBDC", "MockDepositTokenB"}
    action(client, app, "operator", "advance_clock", {"next_timestamp": g.rpc.state["expiry"][1]+1})
    returned = action(client, app, "operator", "return_expired", dict(building_wallet=g.registry.address_for("SettlementVault"), program=1))
    assert returned["status"] == "CONFIRMED" and g.rpc.state["vouchers"] == [0, 0]
    # 6: disclose verified evidence, preserve offchain refusals, do not refresh Jobs.
    public = ledger(client, view="public", limit=100)
    assert public.status_code == 200, public.text
    data = public.json()
    assert [x["amount"] for x in data["balances"]] == [13120, 0, 0]
    entries = data["activity"]["entries"]
    payment = next(e for e in entries if e["tx_hash"] == painted["tx_hash"])
    assert payment["purpose"] == "painting" and payment["chain_status"] == "Paid"
    assert payment["effect"] == "payment" and payment["funds"] == [dict(fund="operating_voucher", amount=100000), dict(fund="incentive_voucher", amount=20000)]
    assert any(e["category"] == "rejected_attempt" and e["tx_hash"] is None for e in entries)
    assert any(e["job_status"] == "PRECHECK_FAILED" and e["tx_hash"] is None for e in entries)
    assert all(e["job_id"] is None for e in entries)
    assert all(e["proof_status"] != "missing_event" for e in entries)
    authorized = ledger(client, auth=headers(app, "auditor"), limit=100).json()["activity"]["entries"]
    assert painted["id"] in {e["job_id"] for e in authorized}
    return data


def test_scene_0_through_6_integrated_api_flow(ledger_env):
    exercise_scenes(*ledger_env)


@pytest.mark.parametrize("scene,program,spaces,first,second,review,reason", [
    (3, 0, 5, 5, 3, "hold_claim", "CAPACITY_REDUCED"),
    (4, 1, 10, 6, 10, "reject_claim", "USAGE_BELOW_THRESHOLD"),
])
def test_scene_3_4_rejection_uses_independent_immutable_fixture(ledger_env, scene, program, spaces, first, second, review, reason):
    client, app, g = ledger_env
    enroll(client, app, g, spaces)
    record(client, app, g, program, first, second)
    assert action(client, app, "district", "approve_claim", key(g, program))["status"] == "PRECHECK_FAILED"
    decided = action(client, app, "district", review, dict(**key(g, program), reason=Web3.to_hex(reason.encode().ljust(32, b"\0"))))
    page = ledger(client, view="public", limit=100).json()["activity"]
    entry = next(e for e in page["entries"] if e["tx_hash"] == decided["tx_hash"])
    assert entry["chain_status"] == ("Held" if scene == 3 else "Rejected")
    assert entry["effect"] == "none" and entry["reason_code"] == reason
    assert g.rpc.state["vouchers"] == [0, 0]
