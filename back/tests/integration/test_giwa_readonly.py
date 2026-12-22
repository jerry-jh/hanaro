from __future__ import annotations

import os
from pathlib import Path

import pytest

from app.chain import Web3ChainGateway
from app.config import Settings


@pytest.mark.skipif(
    not os.getenv("GIWA_RPC_URL") or not os.getenv("GIWA_DEPLOYMENT_FILE"),
    reason="set GIWA_RPC_URL and GIWA_DEPLOYMENT_FILE to enable GIWA read-only integration tests",
)
def test_giwa_sepolia_deployment_and_three_balances() -> None:
    settings = Settings(
        chain_rpc_url=os.environ["GIWA_RPC_URL"],
        chain_deployment_file=Path(os.environ["GIWA_DEPLOYMENT_FILE"]),
        ledger_building_id=os.getenv("LEDGER_BUILDING_ID", "building-1"),
    )
    gateway = Web3ChainGateway(settings)
    gateway.assert_ready()
    snapshot = gateway.read_balances(settings.ledger_building_id)
    assert snapshot.block_number > 0
    assert [balance.fund for balance in snapshot.balances] == [
        "parking_revenue",
        "operating_voucher",
        "incentive_voucher",
    ]
    block = snapshot.block_number
    vault = gateway.registry.address_for("SettlementVault")
    expected = [
        gateway.contracts[gateway.registry.parking_token].functions.balanceOf(vault).call(block_identifier=block),
        gateway.contracts["VoucherIssuer"].functions.voucherBalance(vault, 0).call(block_identifier=block),
        gateway.contracts["VoucherIssuer"].functions.voucherBalance(vault, 1).call(block_identifier=block),
    ]
    assert [balance.amount for balance in snapshot.balances] == expected

    # Phase 4-1: read-only getters; no signer or write flag is consulted.
    building = settings.ledger_building_id
    clock = gateway.read_clock(building, reveal_operator=False)
    assert clock["chain_id"] == 91342 and clock["source"] == "chain"
    assert clock["operator"] is None
    policy = gateway.read_governance(building)
    assert policy["owner_count"] == 8
    support = gateway.read_support(building)
    assert [p["program"] for p in support["programs"]] == [0, 1]
    for program in (0, 1):
        claim = gateway.read_claim(building, program, clock["period"])
        assert claim["program"] == program and claim["status_code"] in range(6)
