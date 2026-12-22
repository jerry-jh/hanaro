from pathlib import Path
from copy import deepcopy
from types import SimpleNamespace
import json

import pytest
from web3 import Web3
from eth_abi import encode

from app.chain import ChainMisconfigured, ReadPoint, Web3ChainGateway
from app.config import Settings
from app.contract_registry import ContractRegistry, RegistryError
from app.ledger import _proof_complete, _safe_events

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "contracts-main/deployments/giwa-sepolia-5bank-integration.json"


@pytest.fixture
def gateway():
    return Web3ChainGateway(Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=MANIFEST), web3=Web3())


def test_five_banks_reuse_seven_abis_and_keep_evidence_readonly(gateway):
    r = gateway.registry
    assert len(r.abis) == 7 and len(r.addresses) == 11 and len(r.roles) == 25
    assert r.parking_token == "MockDepositTokenH" and r.parking_bank_role == "bankH"
    assert not r.write_enabled
    for suffix in ("", "B", "C", "D", "H"):
        assert gateway.contracts["MockDepositToken" + suffix].abi == r.abi_for("MockDepositToken")


@pytest.mark.parametrize("name,reason", [("BudgetExceeded", "BUDGET_EXCEEDED"),
    ("AlreadyIssued", "ALREADY_ISSUED"), ("DuplicateRecord", "DUPLICATE_RECORD"),
    ("NotExpired", "NOT_EXPIRED"), ("EmptyVoucherBalance", "EMPTY_VOUCHER_BALANCE"), ("EmptyBudget", "EMPTY_BUDGET")])
def test_voucher_rejections_have_public_safe_reason_codes(gateway, name, reason):
    assert gateway.registry.error_by_selector()[bytes(Web3.keccak(text=name+"()")[:4])] == (name, reason)


@pytest.mark.parametrize("change", ["missing_h_role", "duplicate_role", "duplicate_token", "missing_c_token", "chain"])
def test_incomplete_or_aliased_five_bank_manifest_is_rejected(tmp_path, change):
    m = json.loads(MANIFEST.read_text(encoding="utf8"))
    if change == "missing_h_role": del m["roles"]["bankH"]
    elif change == "duplicate_role": m["roles"]["bankH"] = m["roles"]["bankA"]
    elif change == "duplicate_token": m["contracts"]["MockDepositToken (은행 H)"] = m["contracts"]["MockDepositToken (은행 A)"]
    elif change == "missing_c_token": del m["contracts"]["MockDepositToken (은행 C)"]
    else: m["chainId"] = 1
    path = tmp_path / "manifest.json"
    path.write_text(json.dumps(m), encoding="utf8")
    with pytest.raises(RegistryError): ContractRegistry.load(path, expected_chain_id=91342)


@pytest.mark.parametrize("source,expected", [(0, "bankH"), (1, "bankA")])
def test_signer_binding_uses_chain_source_not_client_actor(gateway, monkeypatch, source, expected):
    point = ReadPoint("building-1", 10, b"x" * 32, 1, 0, 202610)
    monkeypatch.setattr(gateway, "_read_point", lambda _: point)
    monkeypatch.setattr(gateway, "_read_call", lambda p, c, f, rid: (80, "recipient", b"p" * 32, source, 202610, 2, True, False))
    assert gateway.action_binding("execute_payment", {"request_id": 99}, "bankA", "building-1") == ("SettlementVault", expected)
    assert gateway.action_binding("convert_settlement", {}, "bankA", "building-1") == ("MockDepositTokenH", "bankH")


def test_agreement_selector_and_argument_builder(gateway):
    payload = dict(proposal_id=7, yes_count=6, yes_weight=6, evidence="0x" + "11" * 32)
    job = SimpleNamespace(action="record_agreement", contract_name="BuildingGovernance", function_name="recordAgreement", request_payload=payload)
    function = gateway.action_function(job)
    assert function._encode_transaction_data().startswith("0xf5c56d99")
    assert gateway.registry.error_by_selector()[bytes(Web3.keccak(text="VotesAlreadyCast()")[:4])] == ("VotesAlreadyCast", "VOTES_ALREADY_CAST")
    public = _safe_events([dict(contract="BuildingGovernance", event="AgreementRecorded", log_index=1,
        args=dict(id=7, yesCount=6, yesWeight=6, evidence=payload["evidence"]))])
    assert public[0]["values"] == dict(id=7, yesCount=6, yesWeight=6)


@pytest.mark.parametrize("suffix", ["", "B", "C", "D", "H"])
def test_each_bank_transfer_decodes_to_its_own_instance(gateway, suffix):
    name = "MockDepositToken" + suffix
    zero = "0x" + "0" * 40
    recipient = gateway.registry.roles["vendor"]
    log = {"address": gateway.registry.address_for(name),
        "topics": [Web3.keccak(text="Transfer(address,address,uint256)"), encode(["address"], [zero]), encode(["address"], [recipient])],
        "data": encode(["uint256"], [123]), "logIndex": 1, "transactionIndex": 0,
        "transactionHash": b"t" * 32, "blockHash": b"b" * 32, "blockNumber": 10}
    decoded = gateway._decode_events([log])
    assert decoded == [{"contract": name, "event": "Transfer", "args": {"from": zero, "to": recipient, "value": 123}, "log_index": 1}]


def test_atomic_proof_requires_registered_banks_and_all_three_legs(gateway, monkeypatch):
    r = gateway.registry
    point = ReadPoint("building-1", 10, b"x" * 32, 1, 0, 202610)
    vault = r.address_for("SettlementVault"); vendor = r.roles["vendor"]; purpose = b"cleaning".ljust(32, b"\0")
    def read(p, contract, function, *args):
        if function == "getRequest": return (80000, vendor, purpose, 0, 202610, 2, True, True)
        if function == "customerBank": return r.roles["bankB"]
        if function == "tokenOf": return r.address_for(r.token_for_bank(args[0]))
        raise AssertionError(function)
    monkeypatch.setattr(gateway, "_read_call", read)
    zero = "0x" + "0" * 40
    def e(c, n, a, i): return dict(contract=c, event=n, args=a, log_index=i)
    events = [e("MockDepositTokenH", "Transfer", {"from": vault, "to": zero, "value": 80000}, 0),
        e("MockWholesaleCBDC", "Transfer", {"from": r.roles["bankH"], "to": r.roles["bankB"], "value": 80000}, 1),
        e("MockDepositTokenB", "Transfer", {"from": zero, "to": vendor, "value": 80000}, 2),
        e("InterbankSettlement", "InterbankSettled", dict(payerBank=r.roles["bankH"], payeeBank=r.roles["bankB"], payer=vault, payee=vendor, amount=80000), 3),
        e("SettlementVault", "PaymentExecuted", dict(requestId=9, recipient=vendor, amount=80000,
            payerBank=r.roles["bankH"], payeeBank=r.roles["bankB"], purpose=Web3.to_hex(purpose)), 4)]
    assert gateway.payment_proof(point, 9, events)["verified"]
    job = SimpleNamespace(action="execute_payment", contract_name="SettlementVault", request_payload={"request_id": 9})
    assert _proof_complete(gateway, point, job, events, {})
    assert not _proof_complete(gateway, point, job, events[1:], {})
    events[0]["args"]["value"] = 79999
    with pytest.raises(ChainMisconfigured): gateway.payment_proof(point, 9, events)


@pytest.mark.parametrize("bank,program,amount", [("C", 0, 100000), ("D", 1, 20000)])
def test_voucher_proof_rejects_missing_draw_and_incomplete_atomic_legs(gateway, monkeypatch, bank, program, amount):
    r = gateway.registry
    vendor = r.roles["paintingVendor" if bank == "C" else "lightingVendor"]
    purpose = (b"painting" if bank == "C" else b"lighting").ljust(32, b"\0")
    point = ReadPoint("building-1", 10, b"x"*32, 1, 0, 202610)
    def read(p, contract, function, *args):
        if function == "getRequest": return (amount, vendor, purpose, 1, 202610, 2, True, True)
        if function == "customerBank": return r.roles["bank"+bank]
        if function == "tokenOf": return r.address_for(r.token_for_bank(args[0]))
        raise AssertionError(function)
    monkeypatch.setattr(gateway, "_read_call", read)
    issuer = r.address_for("VoucherIssuer"); zero = "0x"+"0"*40
    def e(c, n, a, i): return dict(contract=c, event=n, args=a, log_index=i)
    events = [e("MockDepositToken", "Transfer", {"from":issuer,"to":zero,"value":amount},0),
        e("MockWholesaleCBDC","Transfer",{"from":r.roles["bankA"],"to":r.roles["bank"+bank],"value":amount},1),
        e("MockDepositToken"+bank,"Transfer",{"from":zero,"to":vendor,"value":amount},2),
        e("InterbankSettlement","InterbankSettled",dict(payerBank=r.roles["bankA"],payeeBank=r.roles["bank"+bank],payer=issuer,payee=vendor,amount=amount),3),
        e("SettlementVault","PaymentExecuted",dict(requestId=9,recipient=vendor,amount=amount,payerBank=r.roles["bankA"],payeeBank=r.roles["bank"+bank],purpose=Web3.to_hex(purpose)),4),
        e("VoucherIssuer","VoucherSpent",dict(building=r.address_for("SettlementVault"),recipient=vendor,purpose=Web3.to_hex(purpose),operatingAmount=amount if program==0 else 0,incentiveAmount=amount if program==1 else 0),5)]
    assert gateway.payment_proof(point,9,events)["verified"]
    wrong_draw=deepcopy(events);wrong_draw[-1]["args"]["operatingAmount"]+=1
    wrong_value=deepcopy(events);wrong_value[2]["args"]["value"]-=1
    wrong_bank=deepcopy(events);wrong_bank[4]["args"]["payerBank"]=r.roles["bankH"]
    job=SimpleNamespace(action="execute_payment",contract_name="SettlementVault",request_payload={"request_id":9})
    for broken in (events[:-1],events[:2]+events[3:],wrong_draw,wrong_value,wrong_bank):
        with pytest.raises(ChainMisconfigured): gateway.payment_proof(point,9,broken)
        cache = {}
        assert not _proof_complete(gateway,point,job,broken,cache)
        assert cache["request_entry",9][3] == 1  # Missing draw evidence must not reclassify vouchers as parking.
