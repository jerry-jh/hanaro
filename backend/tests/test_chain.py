from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from cryptography.fernet import Fernet
from eth_account import Account
from web3 import Web3
from app.actions import ACTION_SPECS
from app.chain import (
    ChainMisconfigured,
    ChainWriteDisabled,
    SignerMisconfigured,
    Web3ChainGateway,
)
from app.config import DEFAULT_CONTRACT_ROOT, Settings
from app.contract_registry import ContractRegistry, RegistryError
from app.transactions import TransactionCipherError, TransactionService


DEPLOYMENTS = DEFAULT_CONTRACT_ROOT / "deployments"
GIWA_MANIFEST = DEPLOYMENTS / "giwa-sepolia-grant.json"


def test_registry_loads_actual_giwa_abis_and_keeps_evidence_writes_disabled() -> None:
    registry = ContractRegistry.load(GIWA_MANIFEST, expected_chain_id=91342)
    assert registry.network == "giwa-sepolia-grant"
    assert len(registry.abis) == 7
    assert len(registry.addresses) == 11
    assert registry.address_for("MockDepositToken") != registry.address_for("MockDepositTokenB")
    assert registry.write_enabled is False
    assert "precheckRequest" in {
        item["name"] for item in registry.abis["SettlementVault"] if item.get("type") == "function"
    }


def test_registry_resolves_precheck_output_event_fields_and_custom_errors() -> None:
    registry = ContractRegistry.load(GIWA_MANIFEST, expected_chain_id=91342)
    error_selectors = registry.error_by_selector()
    settlement_abi = registry.abi_for("SettlementVault")
    prechecks = {
        "SettlementVault": {"precheckRequest", "precheckExecution"},
        "GrantIssuer": {"precheckApproval"},
    }
    for contract, names in prechecks.items():
        abi = registry.abi_for(contract)
        for name in names:
            precheck = next(
                item
                for item in abi
                if item.get("type") == "function" and item.get("name") == name
            )
            assert [item["type"] for item in precheck["outputs"]] == ["bytes4"]
    precheck = next(
        item
        for item in settlement_abi
        if item.get("type") == "function" and item.get("name") == "precheckRequest"
    )
    payment_requested = next(
        item
        for item in settlement_abi
        if item.get("type") == "event" and item.get("name") == "PaymentRequested"
    )

    assert [item["type"] for item in precheck["outputs"]] == ["bytes4"]
    request_id = next(item for item in payment_requested["inputs"] if item["name"] == "requestId")
    assert request_id["type"] == "uint256"
    assert request_id["indexed"] is True
    clock_abi = registry.abi_for("DemoClock")
    for name, output_type in (("timestamp", "uint256"), ("period", "uint32")):
        clock_function = next(
            item
            for item in clock_abi
            if item.get("type") == "function" and item.get("name") == name
        )
        assert [item["type"] for item in clock_function["outputs"]] == [output_type]
    forbidden_role = bytes(Web3.keccak(text="ForbiddenRole()")[:4])
    assert error_selectors[forbidden_role] == ("ForbiddenRole", "FORBIDDEN_ROLE")
    issuance_held = bytes(Web3.keccak(text="IssuanceHeld()")[:4])
    assert error_selectors[issuance_held] == ("IssuanceHeld", "ISSUANCE_HELD")
    for abi in registry.abis.values():
        for error in (item for item in abi if item.get("type") == "error"):
            signature = f"{error['name']}({','.join(value['type'] for value in error.get('inputs', []))})"
            selector = bytes(Web3.keccak(text=signature)[:4])
            assert error_selectors[selector][0] == error["name"]


def test_gateway_rejects_legacy_voucher_manifest_with_replacement_paths() -> None:
    with pytest.raises(ChainMisconfigured) as caught:
        Web3ChainGateway(
            Settings(
                chain_rpc_url="http://127.0.0.1:1",
                chain_deployment_file=DEPLOYMENTS / "giwa-sepolia.json",
            ),
            web3=Web3(),
        )
    message = str(caught.value)
    assert "VoucherIssuer" in message
    assert "CHAIN_DEPLOYMENT_FILE" in message
    assert "../contracts/deployments/giwa-sepolia-grant.json" in message
    assert "../contracts/deployments/giwa-sepolia-grant-integration.json" in message


def test_registry_rejects_non_giwa_chain_id(tmp_path: Path) -> None:
    manifest = json.loads(GIWA_MANIFEST.read_text(encoding="utf-8"))
    manifest["chainId"] = 31337
    deployment = tmp_path / "deployment.json"
    deployment.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(RegistryError, match="chain ID"):
        ContractRegistry.load(deployment, expected_chain_id=91342)


def test_registry_rejects_invalid_deployment_address(tmp_path: Path) -> None:
    manifest = json.loads(GIWA_MANIFEST.read_text(encoding="utf-8"))
    manifest["contracts"]["SettlementVault"] = "0x1234"
    deployment = tmp_path / "deployment.json"
    deployment.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(RegistryError, match="valid address"):
        ContractRegistry.load(deployment, expected_chain_id=91342)


def test_role_signer_key_must_derive_to_deployment_address(tmp_path: Path) -> None:
    manifest = json.loads(GIWA_MANIFEST.read_text(encoding="utf-8"))
    private_key = "0x" + "01" * 32
    expected_address = Account.from_key(private_key).address
    manifest["roles"]["representative"] = expected_address
    deployment = tmp_path / "deployment.json"
    deployment.write_text(json.dumps(manifest), encoding="utf-8")
    gateway = Web3ChainGateway(
        Settings(
            chain_rpc_url="http://127.0.0.1:8545",
            chain_deployment_file=deployment,
            role_signer_private_keys_json=json.dumps({"representative": private_key}),
        ),
        web3=Web3(),
    )
    gateway._role_is_authorized = lambda role, address: True
    address, resolved_key = gateway.resolve_signer("representative")
    assert address == expected_address
    assert resolved_key == private_key

    gateway._role_is_authorized = lambda role, address: False
    with pytest.raises(SignerMisconfigured, match="on-chain role authorization"):
        gateway.resolve_signer("representative")

    gateway.settings = Settings(
        chain_rpc_url="http://127.0.0.1:8545",
        chain_deployment_file=deployment,
        role_signer_private_keys_json=json.dumps({"representative": "0x" + "02" * 32}),
    )
    with pytest.raises(SignerMisconfigured, match="does not match"):
        gateway.resolve_signer("representative")


def test_budget_approval_binds_spender_to_configured_grant_issuer() -> None:
    gateway = Web3ChainGateway(
        Settings(
            chain_rpc_url="http://127.0.0.1:8545",
            chain_deployment_file=GIWA_MANIFEST,
        ),
        web3=Web3(),
    )
    job = SimpleNamespace(
        action="fund_budget_approve",
        contract_name="MockDepositToken",
        function_name="approve",
        request_payload={"amount": 100},
    )
    function = gateway.action_function(job)
    assert function.fn_name == "approve"
    assert function.args == (gateway.registry.address_for("GrantIssuer"), 100)
    token_a = gateway.contracts["MockDepositToken"]
    token_b = gateway.contracts["MockDepositTokenB"]
    assert token_a.address != token_b.address
    assert token_a.abi == token_b.abi


def test_all_allowlisted_action_builders_bind_to_real_abi() -> None:
    gateway = Web3ChainGateway(
        Settings(
            chain_rpc_url="http://127.0.0.1:8545",
            chain_deployment_file=GIWA_MANIFEST,
        ),
        web3=Web3(),
    )
    address = "0x" + "1" * 40
    word = "0x" + "2" * 64
    shared = {
        "building_wallet": address,
        "program": 0,
        "period": 202610,
    }
    payloads = {
        "record_agreement": {"proposal_id": 1, "yes_count": 6, "yes_weight": 6, "evidence": word},
        "propose_policy": {
            "rules": [
                {
                    "purpose": word,
                    "scope": word,
                    "recipients": [address],
                    "limit": 1,
                    "approvalsRequired": 1,
                }
            ],
            "mode": 0,
            "opening_terms": word,
        },
        "vote": {"proposal_id": 1, "support": True},
        "close_proposal": {"proposal_id": 1},
        "submit_settlement": {"settlement_id": "test", "period": 202610, "gross_amount": 100},
        "convert_settlement": {"settlement_id": "test", "amount": 1},
        "request_payment": {"amount": 1, "recipient": address, "purpose": word, "source": 0},
        "confirm_service": {"request_id": 1},
        "approve_payment": {"request_id": 1},
        "execute_payment": {"request_id": 1},
        "fund_budget_approve": {"amount": 1},
        "fund_budget": {"program": 0, "amount": 1},
        "apply_for_support": {},
        "enroll": {**shared, "spaces": 1, "start": 1, "end": 2},
        "submit_record": {**shared, "first": 1, "second": 1},
        "approve_claim": shared,
        "hold_claim": {**shared, "reason": word},
        "reject_claim": {**shared, "reason": word},
        "issue_claim": shared,
        "return_expired": {"building_wallet": address, "program": 0},
        "return_budget_expired": {"program": 0},
        "advance_clock": {"next_timestamp": 1},
    }
    settlement = SimpleNamespace(
        settlement_id_bytes32=b"test".ljust(32, b"\0"),
        building_share=1,
    )
    expected_signatures = {
        "record_agreement": (("uint256", "uint256", "uint256", "bytes32"), ()),
        "propose_policy": (("tuple[]", "uint8", "bytes32"), ("uint256",)),
        "vote": (("uint256", "bool"), ()),
        "close_proposal": (("uint256",), ()),
        "submit_settlement": (("bytes32", "uint256"), ()),
        "convert_settlement": (("address", "bytes32", "uint256"), ()),
        "request_payment": (("uint256", "address", "bytes32", "uint8"), ("uint256",)),
        "confirm_service": (("uint256",), ()),
        "approve_payment": (("uint256",), ()),
        "execute_payment": (("uint256",), ()),
        "fund_budget_approve": (("address", "uint256"), ("bool",)),
        "fund_budget": (("uint8", "uint256"), ()),
        "apply_for_support": ((), ()),
        "enroll": (("address", "uint256", "uint256", "uint256"), ()),
        "submit_record": (("address", "uint8", "uint32", "uint256", "uint256"), ()),
        "approve_claim": (("address", "uint8", "uint32"), ()),
        "hold_claim": (("address", "uint8", "uint32", "bytes32"), ()),
        "reject_claim": (("address", "uint8", "uint32", "bytes32"), ()),
        "issue_claim": (("address", "uint8", "uint32"), ()),
        "return_expired": (("address", "uint8"), ()),
        "return_budget_expired": (("uint8",), ()),
        "advance_clock": (("uint256",), ()),
    }
    assert set(payloads) == set(ACTION_SPECS)
    for action, payload in payloads.items():
        spec = ACTION_SPECS[action]
        job = SimpleNamespace(
            action=action,
            building_id=gateway.default_building_id,
            contract_name=gateway.registry.parking_token if action == "convert_settlement" else spec.contract,
            function_name=spec.function,
            request_payload=payload,
        )
        function = gateway.action_function(
            job,
            settlement if action == "submit_settlement" else None,
        )
        assert function.fn_name == spec.function
        assert tuple(item["type"] for item in function.abi["inputs"]) == expected_signatures[action][0]
        assert tuple(item["type"] for item in function.abi["outputs"]) == expected_signatures[action][1]
        if action == "propose_policy":
            components = function.abi["inputs"][0]["components"]
            assert tuple(item["type"] for item in components) == (
                "bytes32",
                "bytes32",
                "address[]",
                "uint256",
                "uint256",
            )
        assert function._encode_transaction_data().startswith("0x")


def test_transaction_cipher_requires_valid_fernet_key() -> None:
    settings = Settings(
        chain_rpc_url="http://127.0.0.1:8545",
        chain_deployment_file=GIWA_MANIFEST,
        transaction_encryption_key=Fernet.generate_key().decode("ascii"),
    )
    gateway = Web3ChainGateway(settings, web3=Web3())
    service = TransactionService(gateway, required_confirmations=1)
    ciphertext = service._cipher().encrypt(b"signed transaction bytes")
    assert service._cipher().decrypt(ciphertext) == b"signed transaction bytes"

    invalid_gateway = Web3ChainGateway(
        Settings(
            chain_rpc_url="http://127.0.0.1:8545",
            chain_deployment_file=GIWA_MANIFEST,
            transaction_encryption_key="not-a-fernet-key",
        ),
        web3=Web3(),
    )
    with pytest.raises(TransactionCipherError):
        TransactionService(invalid_gateway, required_confirmations=1)._cipher()


def test_evidence_deployment_cannot_enable_transaction_writes() -> None:
    gateway = Web3ChainGateway(
        Settings(
            chain_rpc_url="http://127.0.0.1:8545",
            chain_deployment_file=GIWA_MANIFEST,
            chain_writes_enabled=True,
            chain_write_confirmation="I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES",
            transaction_encryption_key=Fernet.generate_key().decode("ascii"),
            database_url="postgresql+psycopg://user:pass@localhost/db",
        ),
        web3=Web3(),
    )
    assert gateway.writes_enabled is False
    with pytest.raises(ChainWriteDisabled):
        gateway.assert_writes_enabled()


def test_dispatch_api_fails_closed_when_chain_is_not_configured(
    client, app, representative
) -> None:
    from app.auth import get_principal

    app.dependency_overrides[get_principal] = lambda: representative
    created = client.post(
        "/v1/actions/request_payment",
        headers={"Idempotency-Key": "dispatch-not-configured"},
        json={
            "building_id": "building-1",
            "payload": {
                "amount": 100,
                "recipient": "0x" + "1" * 40,
                "purpose": "0x" + "2" * 64,
                "source": 0,
            },
        },
    )
    assert created.status_code == 202
    response = client.post(f"/v1/jobs/{created.json()['id']}/dispatch")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "CHAIN_NOT_CONFIGURED"
    persisted = client.get(f"/v1/jobs/{created.json()['id']}")
    assert persisted.status_code == 200
    assert persisted.json()["status"] == "CREATED"
    assert persisted.json()["tx_hash"] is None
