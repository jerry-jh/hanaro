from sqlalchemy import select

from app.auth import get_principal
from app.schemas import Principal, Role
from tests.test_read_api import PURPOSE, SCOPE, read_env


RESIDENT = "/v1/buildings/building-1/residents/104"


def authorize(app, role=Role.OWNER3, building="building-1"):
    app.dependency_overrides[get_principal] = lambda: Principal(
        user_id="resident-test", roles={role}, building_ids={building},
    )


def test_resident_snapshot_uses_chain_period_events_and_owner_count(client, app, read_env, monkeypatch):
    rpc, gateway = read_env
    authorize(app)
    rpc.payment_status = 2
    original = rpc.value

    def value(contract, getter, args):
        if contract == "SettlementVault" and getter == "getRequest" and args == (40,):
            return (30006, rpc.roles["vendor"], PURPOSE, 1, rpc.period, 2, True, True)
        return original(contract, getter, args)

    monkeypatch.setattr(rpc, "value", value)
    rpc.event("GrantIssuer", "GrantSpent", {
        "building": gateway.registry.address_for("SettlementVault"), "recipient": rpc.roles["vendor"],
        "purpose": PURPOSE, "scope": SCOPE, "operatingAmount": 10001, "incentiveAmount": 20005,
    }, 40, "grant-payment")
    for block, label, amount, period in ((40, "grant-payment", 30006, rpc.period), (45, "older", 9000, 202609)):
        rpc.event("SettlementVault", "PaymentExecuted", {
            "requestId": block, "recipient": rpc.roles["vendor"], "amount": amount,
            "payerBank": rpc.roles["bankA"], "payeeBank": rpc.roles["bankB"],
            "purpose": PURPOSE, "period": period, "policyId": 1,
        }, block, label, 1)

    response = client.get(RESIDENT)
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["resident"] == "104"
    assert body["demo_period"] == rpc.period
    assert body["block"] == 99
    assert body["balances"] == {"parking_revenue": 13120, "operating_voucher": 100000, "incentive_voucher": 40000}
    assert body["benefits"]["owner_count"] == 8
    assert body["benefits"]["total_share"] == 13750
    assert body["benefits"]["parking_fee_reduction"] == 10000
    assert body["benefits"]["funds"]["operating_voucher"]["unallocated_remainder"] == 1
    assert body["benefits"]["funds"]["incentive_voucher"]["unallocated_remainder"] == 5
    assert body["benefits"]["formula"]
    assert len(body["benefits"]["payments"]) == 2
    assert all(p["source"] == "chain" and p["tx_hash"] for p in body["benefits"]["payments"])
    assert body["maintenance_fee"] is None and body["payable_amount"] is None
    assert body["source"] == "chain"
    assert body["active_policy_id"] == "1"
    assert [p["proposal_id"] for p in body["proposals"]] == ["2", "1"]
    assert body["proposals"][0]["source"] == "chain" and body["proposals"][0]["tx_hash"]
    assert body["proposals"][1]["passed"] is True

    from app.models import ResidentMaintenanceFee

    with app.state.session_factory.begin() as session:
        session.add(ResidentMaintenanceFee(building_id="building-1", resident="104", period=rpc.period,
                                           amount=7000, evidence_reference="test-individual-bill"))
    with_fee = client.get(RESIDENT).json()
    assert with_fee["source"] == "chain+database"
    assert with_fee["maintenance_fee"]["source"] == "database"
    assert with_fee["maintenance_fee"]["amount"] == 7000
    assert with_fee["payable_amount"] == 0
    assert with_fee["applied_fee_reduction"] == 7000

    rpc.logs = [log for log in rpc.logs if log["address"].lower()
                != gateway.registry.address_for("GrantIssuer").lower()]
    mismatch = client.get(RESIDENT)
    assert mismatch.status_code == 503
    assert mismatch.json()["error"]["code"] == "CHAIN_MISCONFIGURED"


def test_resident_read_and_ballot_are_scoped_to_role_and_building(client, app, read_env):
    for role, building in ((Role.OWNER2, "building-1"), (Role.OWNER3, "another-building")):
        authorize(app, role, building)
        assert client.get(RESIDENT).status_code == 403
        assert client.post(f"{RESIDENT}/votes/2", json={"support": True}).status_code == 403
    app.dependency_overrides.clear()
    assert client.get(RESIDENT).status_code == 401


def test_resident_can_read_november_benefits_after_demo_clock_advances(client, app, read_env, monkeypatch):
    from app.models import ResidentMaintenanceFee

    authorize(app)
    rpc, _ = read_env
    rpc.period = 202701
    original = rpc.value

    def value(contract, getter, args):
        if (contract, getter, args) == ("SettlementVault", "getRequest", (40,)):
            return (80000, rpc.roles["vendor"], PURPOSE, 0, 202611, 2, True, True)
        return original(contract, getter, args)

    monkeypatch.setattr(rpc, "value", value)
    rpc.event("SettlementVault", "PaymentExecuted", {
        "requestId": 40, "recipient": rpc.roles["vendor"], "amount": 80000,
        "payerBank": rpc.roles["bankA"], "payeeBank": rpc.roles["bankB"],
        "purpose": PURPOSE, "period": 202611, "policyId": 1,
    }, 40, "november-payment")
    with app.state.session_factory.begin() as session:
        session.add(ResidentMaintenanceFee(building_id="building-1", resident="104", period=202611,
                                           amount=12000, evidence_reference="november-bill"))

    historical = client.get(RESIDENT, params={"period": 202611})
    assert historical.status_code == 200, historical.json()
    november = historical.json()
    assert [item["amount"] for item in november["benefits"]["payments"]] == [80000]
    assert november["demo_period"] == 202701
    assert november["benefit_period"] == 202611
    assert november["benefits"]["parking_fee_reduction"] == 10000
    assert november["maintenance_fee"]["amount"] == 12000
    assert november["payable_amount"] == 2000

    current = client.get(RESIDENT).json()
    assert current["demo_period"] == current["benefit_period"] == 202701
    assert current["maintenance_fee"] is None
    assert current["benefits"]["payments"] == []
    assert november["balances"] == current["balances"]
    assert november["proposals"] == current["proposals"]
    for invalid_period in (202613, 202702):
        assert client.get(RESIDENT, params={"period": invalid_period}).status_code == 422


def test_ballot_database_write_is_durable_idempotent_and_checks_chain_deadline(client, app, read_env):
    authorize(app)
    url = f"{RESIDENT}/votes/2"
    assert client.post(f"{RESIDENT}/votes/1", json={"support": True}).status_code == 409
    first = client.post(url, json={"support": False})
    assert first.status_code == 200, first.json()
    assert first.json()["source"] == "database" and first.json()["tx_hash"] is None
    assert client.post(url, json={"support": False}).json() == first.json()
    assert client.post(url, json={"support": True}).status_code == 409
    assert client.post(url, json={"support": 1}).status_code == 422
    body = client.get(RESIDENT).json()
    proposal = body["proposals"][0]
    assert (proposal["votes"], proposal["yes_count"]) == (2, 1)
    assert proposal["ballots"]["opposed"] == 1
    assert proposal["ballots"]["source"] == "database"
    assert proposal["my_ballot"]["support"] is False
    assert proposal["can_vote"] is False

    from app.models import ResidentBallot

    with app.state.session_factory() as session:
        assert len(session.scalars(select(ResidentBallot)).all()) == 1
