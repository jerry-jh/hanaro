"""Observable operations are indexed by deployment events and scoped by principal."""
from decimal import Decimal

from app.auth import get_principal
from app.models import Settlement
from app.schemas import Principal, Role
from tests.test_read_api import read_env  # noqa: F401


def test_request_index_uses_the_same_chain_state_as_the_vault(client, read_env):
    rpc, _ = read_env
    response = client.get("/v1/buildings/building-1/requests")
    assert response.status_code == 200, response.text
    page = response.json()
    assert page["block_number"] == 99
    row, = page["items"]
    assert (row["request_id"], row["recipient"], row["amount"]) == ("7", rpc.roles["vendor"], 80000)
    assert (row["source"], row["block"], row["tx_hash"]) == ("chain", 20, rpc.logs[8]["transactionHash"])
    assert row["chain_status"] == "AwaitingApproval"


def test_settlements_keep_database_only_rows_separate(client, read_env, db_factory, monkeypatch):
    rpc, _ = read_env
    encoded = b"ST-RPC".ljust(32, b"\0")
    event = rpc.event("SettlementVault", "SettlementSubmitted", dict(settlementId=encoded, buildingShare=93120), 15, "submit")
    original = rpc.value

    def value(contract, name, args):
        if contract == "SettlementVault" and name == "getSettlement" and args == (encoded,):
            return 93120, False, True
        return original(contract, name, args)

    monkeypatch.setattr(rpc, "value", value)
    with db_factory.begin() as session:
        session.add(Settlement(building_id="building-1", period=202610, settlement_id_text="ST-DB",
                               settlement_id_bytes32=b"ST-DB".ljust(32, b"\0"), gross_amount=Decimal(160000),
                               pg_fee_amount=Decimal(4800), net_amount=Decimal(155200),
                               building_share=Decimal(93120), operator_share=Decimal(62080)))
    response = client.get("/v1/buildings/building-1/settlements")
    assert response.status_code == 200, response.text
    rows = {item["settlement_id"]: item for item in response.json()["items"]}
    assert rows["ST-RPC"]["building_share"] == 93120
    assert rows["ST-RPC"]["source"] == "chain"
    assert rows["ST-RPC"]["tx_hash"] == event["transactionHash"]
    assert rows["ST-RPC"]["record"] is None
    assert rows["ST-DB"]["source"] == "database"
    assert rows["ST-DB"]["tx_hash"] is None and rows["ST-DB"]["block"] is None


def test_interbank_uses_real_event_route_and_recipient(client, read_env):
    rpc, _ = read_env
    vault = rpc.addresses["SettlementVault"]
    clock = rpc.event("DemoClock", "ClockConfigured", dict(operator=rpc.roles["operator"], timestamp=rpc.timestamp), 4, "clock")
    assert clock
    event = rpc.event("InterbankSettlement", "InterbankSettled", dict(
        payerBank=rpc.roles["bankA"], payeeBank=rpc.roles["bankB"], payer=vault,
        payee=rpc.roles["vendor"], amount=80000), 40, "banks")
    response = client.get("/v1/interbank")
    assert response.status_code == 200, response.text
    row, = response.json()["items"]
    assert (row["from_bank"], row["to_bank"], row["payee"], row["amount"]) == ("bankA", "bankB", rpc.roles["vendor"], 80000)
    assert (row["timestamp"], row["tx_hash"], row["block"]) == (rpc.timestamp, event["transactionHash"], 40)
    assert client.get("/v1/interbank", params={"recipient": rpc.roles["vendor"]}).json()["items"] == [row]
    assert client.get("/v1/interbank", params={"recipient": vault}).json()["items"] == []


def test_transaction_time_uses_canonical_block_and_preserves_demo_clock(client, read_env, monkeypatch):
    rpc, _ = read_env
    vault = rpc.addresses["SettlementVault"]
    rpc.event("DemoClock", "ClockConfigured", dict(operator=rpc.roles["operator"], timestamp=rpc.timestamp), 4, "clock")
    rpc.event("InterbankSettlement", "InterbankSettled", dict(
        payerBank=rpc.roles["bankA"], payeeBank=rpc.roles["bankB"], payer=vault,
        payee=rpc.roles["vendor"], amount=80000), 40, "banks")
    real_time = 1795439400
    original = rpc.make_request

    def response(method, params):
        value = original(method, params)
        if method == "eth_getBlockByNumber":
            value["result"]["timestamp"] = hex(real_time if params[0] == hex(40) else real_time + 100)
        return value

    monkeypatch.setattr(rpc, "make_request", response)
    for route in ("/v1/interbank", "/v1/banks/bankA/transactions"):
        result = client.get(route)
        assert result.status_code == 200, result.text
        row, = result.json()["items"]
        assert row["block_timestamp"] == real_time
        assert row["timestamp"] == rpc.timestamp != real_time


def test_lists_reject_unscoped_tokens(client, app, read_env):
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="other", roles={Role.VIEWER}, building_ids={"other"})
    assert client.get("/v1/banks/accounts").status_code == 403
    assert client.get("/v1/buildings/building-1/claims").status_code == 403


def test_recorded_claim_eligibility_uses_pinned_contract_precheck(client, read_env, monkeypatch):
    rpc, _ = read_env
    vault = rpc.addresses["SettlementVault"]
    for period, first, second in ((202609, 5, 5), (202610, 5, 3)):
        rpc.event("GrantIssuer", "MonthRecorded", dict(
            building=vault, program=0, period=period, first=first, second=second,
        ), 13, str(period))
    original = rpc.value

    def value(contract, name, args):
        if contract == "GrantIssuer" and name == "getClaim":
            return 5, 5 if args[-1] == 202609 else 3, 0, 1, bytes(32)
        if contract == "GrantIssuer" and name == "precheckApproval":
            assert args[0].lower() == rpc.roles["district"].lower()
            return bytes(4) if args[-1] == 202609 else bytes.fromhex("badd0000")
        return original(contract, name, args)

    monkeypatch.setattr(rpc, "value", value)
    response = client.get("/v1/buildings/building-1/claims")
    assert response.status_code == 200, response.text
    rows = {row["period"]: row for row in response.json()["items"]}
    assert rows[202609]["amount"] == 0
    assert rows[202609]["approval_ready"] is True
    assert rows[202609]["expected_amount"] == 100000
    assert rows[202610]["approval_ready"] is False
    assert rows[202610]["approval_error"] == "0xbadd0000"
    assert rows[202610]["expected_amount"] is None
