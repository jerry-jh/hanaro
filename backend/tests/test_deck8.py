import json

import pytest
from fastapi.testclient import TestClient
from web3 import Web3

from app.auth import get_principal, load_token_principals
from app.chain import ReadPoint, Web3ChainGateway
from app.config import DEFAULT_CONTRACT_ROOT, Settings
from app.contract_registry import ContractRegistry, RegistryError
from app.main import create_app
from app.models import ChainJob, Settlement
from app.schemas import Principal, Role
from app.settlements import calculate_settlement, encode_settlement_id


@pytest.fixture
def deck_manifest(tmp_path):
    original = DEFAULT_CONTRACT_ROOT / "deployments/giwa-sepolia-grant-integration.json"
    manifest = json.loads(original.read_text(encoding="utf-8"))
    manifest["network"] = "anvil-deck8"
    manifest["writeEnabled"] = True
    names = ("구금고", "정산은행", "아파트 관리단", "빌라 관리단", "주택 관리단", "청소업체", "수선·도색업체", "조명업체")
    manifest["banks"] = {}
    for index, (letter, name) in enumerate(zip("ABCDEFGH", names, strict=True)):
        key = f"MockDepositToken (은행 {letter})"
        token = manifest["contracts"].setdefault(key, f"0x{100 + index:040x}")
        role = f"bank{letter}"
        manifest["roles"].setdefault(role, f"0x{200 + index:040x}")
        manifest["banks"][role] = dict(letter=letter, name=f"{letter}은행", role=name, token=token)
    manifest["buildings"] = {}
    for index, (type_, bank) in enumerate(zip(("아파트", "빌라", "주택"), ("bankC", "bankD", "bankE"), strict=True), 1):
        suffix = "" if index == 2 else f" (건물 {index})"
        vault = manifest["contracts"].setdefault("SettlementVault" + suffix, f"0x{300 + index:040x}")
        governance = manifest["contracts"].setdefault("BuildingGovernance" + suffix, f"0x{400 + index:040x}")
        manifest["roles"][f"building{index}"] = vault
        if index != 2:
            manifest["roles"][f"building{index}Representative"] = f"0x{500 + index:040x}"
            for owner in range(1, 3):
                manifest["roles"][f"building{index}Owner{owner}"] = f"0x{600 + 10 * index + owner:040x}"
        manifest["buildings"][f"building-{index}"] = dict(name=f"건물 {index}", type=type_, bank=bank, wallet=vault, governance=governance)
    manifest["defaultBuilding"] = "building-2"
    manifest["vendorBanks"] = dict(vendor="bankF", paintingVendor="bankG", lightingVendor="bankH")
    manifest["scenarioPeriod"] = 202611
    manifest["rejectedRecipient"] = "0x000000000000000000000000000000000000dEaD"
    path = tmp_path / "deck8.json"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    return path


def test_deck8_registry_routes_to_the_building_and_bank_from_manifest(deck_manifest):
    registry = ContractRegistry.load(deck_manifest, expected_chain_id=91342)
    assert len(registry.addresses) == 18
    assert registry.default_building_id == "building-2"
    assert registry.parking_token == "MockDepositTokenD"
    assert registry.parking_bank_role == "bankD"
    assert registry.token_for_bank(registry.roles["bankF"]) == "MockDepositTokenF"
    assert registry.wallet_for_building("building-3") != registry.address_for("SettlementVault")
    assert registry.parking_bank_for("building-3") == "bankE"


@pytest.mark.parametrize("field", ["bank", "wallet"])
def test_deck8_rejects_unregistered_or_aliased_building_metadata(deck_manifest, field):
    manifest = json.loads(deck_manifest.read_text(encoding="utf-8"))
    manifest["buildings"]["building-3"][field] = manifest["buildings"]["building-2"][field]
    deck_manifest.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(RegistryError):
        ContractRegistry.load(deck_manifest, expected_chain_id=91342)


def test_deck8_bearer_supports_new_banks_and_topology_is_scoped(deck_manifest, db_factory):
    digest = "a" * 64
    actors = load_token_principals(json.dumps({digest: {
        "user_id": "bank", "roles": ["bankE", "bankF", "bankG"], "building_ids": ["building-2"],
    }}))
    assert actors[digest].roles == {Role.BANK_E, Role.BANK_F, Role.BANK_G}
    settings = Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=deck_manifest)
    gateway = Web3ChainGateway(settings, web3=Web3())
    app = create_app(Settings(), ledger_reader=gateway, session_factory=db_factory)
    app.dependency_overrides[get_principal] = lambda: actors[digest]
    response = TestClient(app).get("/v1/deployment")
    assert response.status_code == 200
    deployment = response.json()
    assert deployment["default_building_id"] == "building-2"
    assert deployment["grant_issuer_address"] == gateway.registry.address_for("GrantIssuer")
    assert deployment["rejected_recipient"] == gateway.registry.rejected_recipient
    assert [item["id"] for item in deployment["banks"]] == [f"bank{letter}" for letter in "ABCDEFGH"]
    assert [(item["id"], item["type"], item["bank_role"]) for item in deployment["buildings"]] == [
        ("building-2", "빌라", "bankD"),
    ]
    assert {item["id"]: item["bank_role"] for item in deployment["vendors"]} == {
        "vendor": "bankF", "paintingVendor": "bankG", "lightingVendor": "bankH",
    }


def test_deck8_converts_and_executes_parking_payments_with_bank_d(deck_manifest, monkeypatch):
    gateway = Web3ChainGateway(Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=deck_manifest), web3=Web3())
    point = ReadPoint("building-2", 10, b"x" * 32, 1, 0, 202609)
    monkeypatch.setattr(gateway, "_read_point", lambda _: point)
    monkeypatch.setattr(gateway, "_read_call", lambda *args: (80_000, "recipient", b"p" * 32, 0, 202609, 2, True, False))
    assert gateway.action_binding("convert_settlement", {}, "bankD", "building-2") == ("MockDepositTokenD", "bankD")
    assert gateway.action_binding("execute_payment", {"request_id": 1}, "bankD", "building-2") == ("SettlementVault", "bankD")


@pytest.mark.parametrize("action,role,contract,terms", [
    ("approve_claim", Role.DISTRICT, "GrantIssuer", {"program": 1, "period": 202611}),
    ("issue_claim", Role.BANK_A, "GrantIssuer", {"program": 1, "period": 202611}),
    ("execute_payment", Role.BANK_A, "SettlementVault", {"request_id": 1}),
])
def test_deck8_creates_institutional_jobs_for_the_nondefault_building(deck_manifest, db_factory, monkeypatch,
                                                                  action, role, contract, terms):
    gateway = Web3ChainGateway(Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=deck_manifest), web3=Web3())
    building_id = "building-3"
    point = ReadPoint(building_id, 10, b"x" * 32, 1, 0, 202611)
    monkeypatch.setattr(gateway, "_read_point", lambda _: point)
    monkeypatch.setattr(gateway, "_read_call", lambda *_: (40_000, "recipient", b"p" * 32, 1, 202611, 2, True, False))
    app = create_app(Settings(), ledger_reader=gateway, session_factory=db_factory)
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="institution", roles={role}, building_ids={building_id})
    payload = terms if action == "execute_payment" else {**terms, "building_wallet": gateway.registry.wallet_for_building(building_id)}
    with TestClient(app) as client:
        headers = {"Idempotency-Key": "building-3-action"}
        body = {"building_id": building_id, "payload": payload}
        response = client.post(f"/v1/actions/{action}", headers=headers, json=body)
        assert response.status_code == 202, response.text
        job = response.json()
        assert job["contract_address"] == gateway.registry.address_for(gateway.registry.building_contract(building_id, contract))
        assert job["signer_role"] == role.value
        if action != "execute_payment":
            denied = client.post(f"/v1/actions/{action}", headers=headers, json={
                **body, "payload": {**payload, "building_wallet": gateway.registry.wallet_for_building("building-2")},
            })
            assert denied.status_code == 403 and denied.json()["error"]["code"] == "BUILDING_WALLET_FORBIDDEN"


def test_deck8_bank_d_deposit_confirmation_returns_the_same_proof_on_replay(deck_manifest, db_factory):
    settings = Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=deck_manifest)
    gateway = Web3ChainGateway(settings, web3=Web3())
    settlement_id = "deck8-live-conversion"
    with db_factory.begin() as session:
        submitted = ChainJob(building_id="building-2", user_id="platform", actor_role="platform",
            action="submit_settlement", idempotency_key=settlement_id, request_digest=b"d" * 32,
            request_payload={}, chain_id=91342, contract_name="SettlementVault", function_name="submitSettlement",
            status="CONFIRMED", receipt_status=1)
        session.add(submitted)
        session.flush()
        session.add(Settlement(building_id="building-2", period=202611, settlement_id_text=settlement_id,
            settlement_id_bytes32=encode_settlement_id(settlement_id), submit_job_id=submitted.id,
            state="SUBMITTED", **calculate_settlement(160_000)))
    app = create_app(Settings(), ledger_reader=gateway, session_factory=db_factory)
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="bank-d", roles={Role.BANK_D},
        building_ids={"building-2"})
    route = "/v1/buildings/building-2/settlement/deposit-confirmation"
    payload = dict(settlement_id=settlement_id, amount=93_120, reference="local-proof", simulation_only=True)
    with TestClient(app, raise_server_exceptions=False) as client:
        recorded = client.post(route, json=payload)
        assert recorded.status_code == 200
        assert recorded.json()["actor_role"] == "bankD"
        assert client.post(route, json=payload).json() == recorded.json()


def test_deck8_outcomes_use_each_buildings_canonical_decision_and_payment(deck_manifest, db_factory, monkeypatch):
    settings = Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=deck_manifest)
    gateway = Web3ChainGateway(settings, web3=Web3())
    registry = gateway.registry
    point = ReadPoint("building-2", 30, b"x" * 32, 1, 0, 202701)
    wallet_1, wallet_2, wallet_3 = [registry.wallet_for_building(f"building-{i}") for i in (1, 2, 3)]
    payee = registry.roles["paintingVendor"]
    issue = dict(building=wallet_2, program=0, period=202611, amount=100_000)
    paid = dict(building=wallet_3, operatingAmount=100_000, incentiveAmount=0, recipient=payee)

    def event(name, args, block, contract="GrantIssuer"):
        return dict(event=name, contract=contract, args=args, tx_hash=f"0x{block:064x}", block_number=block)

    events = [event("ClaimHeld", dict(building=wallet_1, program=0, period=202611), 20),
              event("GrantIssued", issue, 21), event("GrantIssued", issue | {"building": wallet_3}, 22),
              event("GrantSpent", paid, 23), event("PaymentExecuted", dict(period=202611, recipient=payee,
                    payeeBank=registry.roles["bankG"]), 23, "SettlementVault (건물 3)")]
    monkeypatch.setattr("app.operations_api.read_snapshot", lambda *args: (
        point, events, 1, [], gateway._format_read_result,
    ))

    def read_call(at, contract, function, *args):
        if function == "period":
            return 202701
        assert (at.block_number, contract, function) == (21, "SettlementVault", "precheckRequest")
        assert args == (registry.roles["representative"], 100_000, registry.rejected_recipient,
                        b"painting".ljust(32, b"\0"), 1)
        return Web3.keccak(text="UnregisteredRecipient()")[:4]

    def claim(contract, function, wallet, program, period):
        assert (contract, function) == ("GrantIssuer", "getClaim")
        if period != 202611 or program == 1:
            return 0, 0, 0, 0, bytes(32)
        if wallet == wallet_1:
            return 5, 0, 0, 2, b"opening-unverified".ljust(32, b"\0")
        return 5, 5, 100_000, 5, bytes(32)

    monkeypatch.setattr(gateway, "_read_call", read_call)
    monkeypatch.setattr(gateway, "_read_many", lambda _at, calls: [claim(*call) for call in calls])
    app = create_app(Settings(), ledger_reader=gateway, session_factory=db_factory)
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="reader", roles={Role.DISTRICT},
        building_ids={"building-1", "building-2", "building-3"})
    with TestClient(app) as client:
        response = client.get("/v1/support/outcomes")
        assert response.status_code == 200
        body = response.json()
        assert body["demo_period"] == 202701
        operating = [row for row in body["items"] if row["program"] == 0]
        assert [(r["status"], r["allocated_amount"], r["paid_amount"], r["block"]) for r in operating] == [
            ("unallocated", 0, 0, 20), ("rejected", 100_000, 0, 21), ("paid", 100_000, 100_000, 23),
        ]
        assert operating[1]["reason"] == "UNREGISTERED_RECIPIENT" and operating[1]["tx_hash"] is None
        assert operating[2]["recipient_bank"] == "bankG" and operating[2]["tx_hash"] == events[-1]["tx_hash"]
        assert all(r["status"] == "unallocated" for r in client.get("/v1/support/outcomes?period=202702").json()["items"])


def test_deck8_outcomes_show_recorded_lighting_retry_only_with_matching_chain_event(db_factory, monkeypatch):
    deployment_dir = DEFAULT_CONTRACT_ROOT / "deployments"
    manifest = deployment_dir / "giwa-sepolia-deck8.json"
    settings = Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=manifest,
                        ledger_building_id="building-2")
    gateway = Web3ChainGateway(settings, web3=Web3())
    registry = gateway.registry
    point = ReadPoint("building-2", 42_124_710, b"x" * 32, 1, 0, 202701)
    wallet = registry.wallet_for_building("building-3")
    payee = registry.roles["lightingVendor"]
    hash_ = "0x10c0541d6f45e37237ac8179e7b5698fd0eb99fbdc24a3a6b5827f99503f303d"
    common = dict(tx_hash=hash_, block_number=42_124_686)
    events = [
        dict(**common, event="GrantSpent", contract="GrantIssuer", args=dict(
            building=wallet, operatingAmount=0, incentiveAmount=40_000, recipient=payee,
        )),
        dict(**common, event="PaymentExecuted", contract=registry.building_contract("building-3", "SettlementVault"),
             args=dict(period=202611, requestId=2, amount=40_000, recipient=payee,
                       payerBank=registry.roles["bankA"], payeeBank=registry.roles["bankH"])),
    ]
    monkeypatch.setattr("app.operations_api.read_snapshot", lambda *args: (
        point, events, registry.deployment_block, [], gateway._format_read_result,
    ))
    monkeypatch.setattr(gateway, "_read_call", lambda *_: 202701)
    monkeypatch.setattr(gateway, "_read_many", lambda _at, calls: [
        (4, 5, 40_000, 5, bytes(32)) if call[2:] == (wallet, 1, 202611) else (0, 0, 0, 0, bytes(32))
        for call in calls
    ])
    app = create_app(Settings(), ledger_reader=gateway, session_factory=db_factory)
    app.dependency_overrides[get_principal] = lambda: Principal(
        user_id="reader", roles={Role.DISTRICT}, building_ids={"building-1", "building-2", "building-3"},
    )
    with TestClient(app) as client:
        def row():
            response = client.get("/v1/support/outcomes")
            assert response.status_code == 200, response.text
            return next(item for item in response.json()["items"]
                        if (item["building_id"], item["program"]) == ("building-3", 1))

        assert row()["retry_evidence"] == {
            "failed": {"tx_hash": "0xf4c6dc4adcd3593ea4f640462f1f9ae1ceb27586e1da732508dcaa03810bf40f",
                       "block": 42_124_678, "status": 0},
            "succeeded": {"tx_hash": hash_, "block": 42_124_686, "status": 1},
        }
        events[-1]["args"]["requestId"] = 3
        assert row()["retry_evidence"] is None
        events.pop()
        assert row()["retry_evidence"] is None


def test_settlement_history_uses_the_requested_buildings_receipt_binding(deck_manifest, db_factory, monkeypatch):
    from app.chain import ReceiptSnapshot

    gateway = Web3ChainGateway(Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=deck_manifest))
    building, settlement_id = "building-1", "LW-building-one"
    vault = gateway.registry.building_contract(building, "SettlementVault")
    encoded = encode_settlement_id(settlement_id)
    tx_hash = b"s" * 32
    with db_factory.begin() as session:
        job = ChainJob(building_id=building, user_id="platform", actor_role="platform",
                       action="submit_settlement", idempotency_key=settlement_id, request_digest=b"d" * 32,
                       request_payload={"settlement_id": settlement_id}, chain_id=91342, contract_name="SettlementVault",
                       contract_address=gateway.registry.wallet_for_building(building), function_name="submitSettlement",
                       status="CONFIRMED", receipt_status=1, tx_hash=tx_hash)
        session.add(job)
        session.flush()
        session.add(Settlement(building_id=building, period=202611, settlement_id_text=settlement_id,
                               settlement_id_bytes32=encoded, submit_job_id=job.id, state="SUBMITTED",
                               **calculate_settlement(160_000)))
        job_id = job.id
    point = ReadPoint(building, 20, b"x" * 32, 2, 0, 202611)
    receipt = ReceiptSnapshot(status=1, block_number=20, block_hash=point.block_hash, confirmations=2,
                              receipt={}, request_id=None, events=[dict(contract=vault, event="SettlementSubmitted", log_index=0,
                                                       args=dict(settlementId=Web3.to_hex(encoded), buildingShare=93_120))])
    monkeypatch.setattr(gateway, "_read_point", lambda *_: point)
    monkeypatch.setattr(gateway, "get_receipt", lambda _: receipt)
    monkeypatch.setattr(gateway, "_read_call", lambda _point, contract, *_: (93_120, False, True) if contract == "SettlementVault" else 0)
    monkeypatch.setattr(gateway.web3.eth, "get_block", lambda _: {"hash": point.block_hash})
    app = create_app(Settings(), ledger_reader=gateway, session_factory=db_factory)
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="platform", roles={Role.PLATFORM}, building_ids={building})
    with TestClient(app) as client:
        url = f"/v1/buildings/{building}/settlement/history"
        params = {"settlement_id": settlement_id}
        response = client.get(url, params=params)
        assert response.status_code == 200, response.text
        assert response.json()["state"]["submission_event"]["tx_hash"] == Web3.to_hex(tx_hash)
        assert response.json()["state"]["record"]["operator_share"] == 62_080
        with db_factory.begin() as session:
            session.get(ChainJob, job_id).contract_address = gateway.registry.wallet_for_building("building-2")
        response = client.get(url, params=params)
        assert response.status_code == 200, response.text
        assert response.json()["state"]["submission_event"] is None
        assert response.json()["jobs"] == []


@pytest.mark.parametrize("right_conversion", [True, False])
def test_public_deck8_settlement_terms_require_the_archived_conversion(db_factory, monkeypatch, right_conversion):
    deployment = DEFAULT_CONTRACT_ROOT / "deployments/giwa-sepolia-deck8.json"
    archive = json.loads(deployment.with_name("giwa-sepolia-deck8-evidence.json").read_text())
    gateway = Web3ChainGateway(Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=deployment))
    building, amount = "building-2", 93_120
    point = ReadPoint(building, archive["scenario"]["lastBlock"], b"x" * 32, 2, 0, 202701)
    conversion = archive["parkingSettlement"]["conversion"]
    event = dict(event="SettlementConverted", contract="SettlementVault", block_number=conversion["block"], log_index=0,
                 tx_hash=conversion["hash"] if right_conversion else "0x" + "11" * 32,
                 args={"settlementId": Web3.to_hex(encode_settlement_id("archive")), "amount": amount})
    monkeypatch.setattr("app.operations_api.read_snapshot", lambda *_args: (
        point, [event], archive["deploymentBlock"], [], gateway._format_read_result,
    ))
    monkeypatch.setattr(gateway, "_read_many", lambda *_args: [(amount, True, True)])
    app = create_app(Settings(), ledger_reader=gateway, session_factory=db_factory)
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="bank-b", roles={Role.BANK_B}, building_ids={building})
    response = TestClient(app).get(f"/v1/buildings/{building}/settlements")
    assert response.status_code == 200, response.text
    row, = response.json()["items"]
    assert row["record"] is None and row["building_share"] == amount
    if right_conversion:
        assert row["evidence"] == {"period": 202611, "gross_amount": 160_000, "pg_fee_amount": 4_800,
                                   "net_amount": 155_200, "operator_share": 62_080}
    else:
        assert row.get("evidence") is None
