from __future__ import annotations

import re
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from eth_account import Account
from eth_abi import encode
from web3 import Web3
from web3.exceptions import ContractLogicError

from app.auth import get_principal
from app.chain import ChainMisconfigured, PrecheckFailed, SignedTransaction, Web3ChainGateway
from app.config import DEFAULT_CONTRACT_ROOT, Settings
from app.contract_registry import ContractRegistry
from app.schemas import Principal, Role
from app.transactions import TransactionCipherError, TransactionService
from tests.test_transactions import _fixture

MANIFEST = DEFAULT_CONTRACT_ROOT / "deployments/giwa-sepolia-grant.json"


def gateway():
    return Web3ChainGateway(
        Settings(chain_rpc_url="http://127.0.0.1:1", chain_deployment_file=MANIFEST),
        web3=Web3(),
    )


def test_all_project_solidity_error_declarations_resolve():
    registry = ContractRegistry.load(MANIFEST, expected_chain_id=91342)
    declarations = re.findall(r"error (\w+)\(\);", (DEFAULT_CONTRACT_ROOT / "src/Errors.sol").read_text(encoding="utf-8"))
    assert len(declarations) == 55
    for name in declarations:
        assert registry.error_by_selector()[bytes(Web3.keccak(text=f"{name}()")[:4])][0] == name


@pytest.mark.parametrize("name", [
    "ApprovalsMissing", "CommitmentMissing", "InsufficientGrantBalance",
    "MinimumOpenSpacesNotMet", "MonthlyLimit", "ScopeNotAllowed",
    "UnregisteredRecipient", "UsageBelowThreshold",
])
def test_missing_abi_precheck_errors_are_decoded_and_rejected(name):
    chain = gateway()
    selector = bytes(Web3.keccak(text=f"{name}()")[:4])
    decoded = chain.decode_revert(ContractLogicError("execution reverted", data=Web3.to_hex(selector)))
    assert decoded[0] == selector and decoded[1] == name and decoded[2]
    chain.assert_ready = lambda: None
    chain.action_function = lambda *args: MagicMock()
    contract = MagicMock()
    contract.functions.precheckExecution.return_value.call.return_value = selector
    chain.contracts["SettlementVault"] = contract
    job = SimpleNamespace(action="execute_payment", contract_name="SettlementVault", request_payload={"request_id": 1})
    with pytest.raises(PrecheckFailed) as caught:
        chain.check_action(job, "0x" + "1" * 40, None)
    assert caught.value.error_name == name
    assert caught.value.selector == selector


def test_fixed_gas_signing_does_not_estimate_a_revert():
    chain = gateway()
    function = MagicMock()
    chain.action_function = lambda *args: function
    chain.web3 = MagicMock()
    chain.web3.eth.get_block.return_value = {"gasLimit": 1_000_000}
    chain.web3.eth.gas_price = 1
    signed = chain.web3.eth.account.sign_transaction.return_value
    signed.raw_transaction, signed.hash = b"raw", b"x" * 32
    job = SimpleNamespace(action="execute_payment", request_payload={"request_id": 1, "allow_approval_revert": True})
    address = "0x" + "1" * 40
    result = chain.sign_action(job, signer_address=address, private_key="fixture", nonce=1,
                               settlement=None, gas_limit_override=500_000)
    function.estimate_gas.assert_not_called()
    assert function.build_transaction.call_args.args[0]["gas"] == 500_000
    assert result.tx_hash == b"x" * 32


def test_actual_abi_event_logs_decode_for_all_deployment_contracts():
    chain = gateway()
    count = 0
    for name, contract in chain.contracts.items():
        for event in contract.abi:
            if event.get("type") != "event":
                continue
            signature = event["name"] + "(" + ",".join(i["type"] for i in event["inputs"]) + ")"
            topics = [Web3.keccak(text=signature)]
            types, values, expected = [], [], {}
            for item in event["inputs"]:
                typ = item["type"]
                value = "0x" + "1" * 40 if typ == "address" else b"\x22" * 32 if typ == "bytes32" else True if typ == "bool" else 99
                expected[item["name"]] = Web3.to_hex(value) if typ == "bytes32" else value
                if item.get("indexed"):
                    topics.append(encode([typ], [value]))
                else:
                    types.append(typ)
                    values.append(value)
            log = {
                "address": contract.address, "topics": topics, "data": encode(types, values),
                "logIndex": 0, "transactionIndex": 0, "transactionHash": b"\x33" * 32,
                "blockHash": b"\x44" * 32, "blockNumber": 1,
            }
            decoded = chain._decode_events([log])[0]
            assert (decoded["contract"], decoded["event"], decoded["args"]) == (name, event["name"], expected)
            if name == "SettlementVault" and event["name"] == "PaymentRequested":
                eth = MagicMock()
                eth.block_number = 12
                eth.get_block.return_value = {"hash": log["blockHash"]}
                eth.get_transaction_receipt.return_value = {
                    "blockNumber": 1, "status": 1, "transactionHash": log["transactionHash"],
                    "blockHash": log["blockHash"], "transactionIndex": 0,
                    "gasUsed": 21000, "cumulativeGasUsed": 21000, "logs": [log],
                }
                chain.web3 = SimpleNamespace(eth=eth)
                receipt = chain.get_receipt(log["transactionHash"])
                assert receipt.request_id == 99 and receipt.status == 1
                assert receipt.events[0]["args"] == expected
                assert receipt.confirmations == 12
            count += 1
    assert count == 108


def test_ledger_reads_all_funds_at_one_block():
    chain = gateway()
    chain.assert_ready = lambda: None
    chain.web3 = SimpleNamespace(eth=SimpleNamespace(block_number=123))
    token, issuer = MagicMock(), MagicMock()
    token.functions.balanceOf.return_value.call.return_value = 13120
    issuer.functions.grantBalance.return_value.call.return_value = 100000
    chain.contracts["MockDepositTokenH"] = token
    chain.contracts["GrantIssuer"] = issuer
    result = chain.read_balances("building-1")
    assert result.block_number == 123
    token.functions.balanceOf.return_value.call.assert_called_once_with(block_identifier=123)
    assert issuer.functions.grantBalance.return_value.call.call_count == 2
    assert all(call.kwargs == {"block_identifier": 123} for call in issuer.functions.grantBalance.return_value.call.call_args_list)


def test_rpc_chain_id_mismatch_fails_before_signing():
    chain = gateway()
    chain.web3 = SimpleNamespace(is_connected=lambda: True, eth=SimpleNamespace(chain_id=1))
    with pytest.raises(ChainMisconfigured, match="chain ID"):
        chain.assert_ready()


def test_actual_offline_signature_has_expected_hash_signer_nonce_and_chain():
    import rlp

    chain = gateway()
    account = Account.create()
    function = MagicMock()
    function.estimate_gas.return_value = 21000
    function.build_transaction.side_effect = lambda tx: {
        **tx, "to": chain.registry.address_for("SettlementVault"), "value": 0, "data": "0x"
    }
    chain.action_function = lambda *args: function
    eth = MagicMock()
    eth.get_block.return_value = {"gasLimit": 30000000}
    eth.gas_price = 1
    eth.account = Account
    chain.web3 = SimpleNamespace(eth=eth)
    signed = chain.sign_action(
        SimpleNamespace(), signer_address=account.address,
        private_key=account.key, nonce=7, settlement=None,
    )
    assert signed.nonce == 7
    assert signed.tx_hash == bytes(Web3.keccak(signed.raw_transaction))
    assert Account.recover_transaction(signed.raw_transaction) == account.address
    fields = rlp.decode(signed.raw_transaction)
    assert int.from_bytes(fields[0], "big") == 7
    assert (int.from_bytes(fields[6], "big") - 35) // 2 == 91342
    function.build_transaction.assert_called_once_with({
        "from": account.address, "chainId": 91342, "nonce": 7, "gas": 25200, "gasPrice": 1,
    })
    eth.send_raw_transaction.assert_not_called()


def test_orphaned_receipt_is_not_counted_as_confirmed():
    chain = gateway()
    receipt = {"blockNumber": 10, "status": 1, "transactionHash": b"\xaa" * 32, "blockHash": b"\xbb" * 32}
    eth = MagicMock()
    eth.get_transaction_receipt.return_value = receipt
    eth.get_block.return_value = {"hash": b"\xcc" * 32}
    chain.web3 = SimpleNamespace(eth=eth)
    assert chain.get_receipt(b"\xaa" * 32) is None


def test_dropped_submitted_transaction_rebroadcasts_without_new_signature():
    chain, session = _fixture()
    service = TransactionService(chain, required_confirmations=2)
    first = service.dispatch(session, session.job.id)
    original = first.nonce, first.tx_hash, first.signed_tx_ciphertext
    second = service.dispatch(session, first.id)
    assert (second.nonce, second.tx_hash, second.signed_tx_ciphertext) == original
    assert chain.sign_count == 1
    assert chain.send_calls == [b"raw-signed-tx", b"raw-signed-tx"]


def test_signed_job_cannot_be_rebroadcast_to_another_manifest():
    chain, session = _fixture()
    service = TransactionService(chain, required_confirmations=2)
    service.dispatch(session, session.job.id)
    chain.registry.address_for = lambda name: "0x" + "9" * 40
    with pytest.raises(ChainMisconfigured, match="different deployment"):
        service.dispatch(session, session.job.id)
    assert len(chain.send_calls) == 1
    assert chain.sign_count == 1


def test_rpc_known_submitted_transaction_is_only_polled():
    chain, session = _fixture()
    service = TransactionService(chain, required_confirmations=2)
    service.dispatch(session, session.job.id)
    chain.get_transaction = lambda tx_hash: {"hash": tx_hash}
    assert service.dispatch(session, session.job.id).status == "SUBMITTED"
    assert chain.sign_count == 1 and len(chain.send_calls) == 1


def test_corrupt_ciphertext_does_not_trigger_resigning_or_submission():
    chain, session = _fixture()
    service = TransactionService(chain, required_confirmations=2)
    service.dispatch(session, session.job.id)
    session.job.signed_tx_ciphertext = b"corrupted-ciphertext"
    with pytest.raises(TransactionCipherError):
        service.dispatch(session, session.job.id)
    assert chain.sign_count == 1 and len(chain.send_calls) == 1


def test_settings_and_signed_transaction_repr_hide_secrets():
    settings = Settings(database_url="postgresql+psycopg://user:secret-canary@localhost/db", transaction_encryption_key="cipher-canary", role_signer_private_keys_json='{"representative":"key-canary"}')
    for secret in ("secret-canary", "cipher-canary", "key-canary"):
        assert secret not in repr(settings)
    assert "raw-canary" not in repr(SignedTransaction(b"raw-canary", b"\xaa" * 32, 1))


@pytest.mark.parametrize("role", [Role.ADMIN, Role.AUDITOR, Role.VIEWER, Role.OWNER2])
def test_dispatch_rechecks_current_role(client, app, representative, role):
    app.dependency_overrides[get_principal] = lambda: representative
    response = client.post(
        "/v1/actions/request_payment", headers={"Idempotency-Key": "recheck-role"},
        json={"building_id": "building-1", "payload": {"amount": 1, "recipient": "0x" + "3" * 40, "purpose": "0x" + "4" * 64, "source": 0}},
    )
    assert response.status_code == 202
    app.dependency_overrides[get_principal] = lambda: Principal(user_id=representative.user_id, roles={role}, building_ids={"building-1"})
    denied = client.post(f"/v1/jobs/{response.json()['id']}/dispatch")
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "ROLE_FORBIDDEN"


@pytest.mark.parametrize("role", [Role.ADMIN, Role.AUDITOR])
def test_other_user_cannot_dispatch_an_institution_job(client, app, role):
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="bank-user", roles={Role.BANK_A}, building_ids={"building-1"})
    created = client.post(
        "/v1/actions/execute_payment", headers={"Idempotency-Key": "bank-created"},
        json={"building_id": "building-1", "payload": {"request_id": 1}},
    )
    assert created.status_code == 202
    app.dependency_overrides[get_principal] = lambda: Principal(user_id="other-user", roles={role}, building_ids={"building-1"})
    assert client.post(f"/v1/jobs/{created.json()['id']}/dispatch").status_code == 404
