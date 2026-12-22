"""Business references and audit evidence using existing Job/Audit JSON fields."""
from __future__ import annotations

from typing import Any

from app.models import ChainJob
from app.support import SUPPORT_ACTIONS, CLAIM_ACTIONS, claim_key

GOVERNANCE_ACTIONS = frozenset({"propose_policy", "vote", "close_proposal", "record_agreement"})
PAYMENT_ACTIONS = frozenset({"request_payment", "confirm_service", "approve_payment", "execute_payment"})
SETTLEMENT_ACTIONS = frozenset({"submit_settlement", "convert_settlement"})
BUSINESS_ACTIONS = GOVERNANCE_ACTIONS | PAYMENT_ACTIONS | SETTLEMENT_ACTIONS | SUPPORT_ACTIONS


def creation_id(action: str, events: list[dict]) -> int | None:
    contract, name, key = (("BuildingGovernance", "ProposalRegistered", "proposalId")
                           if action == "propose_policy" else ("SettlementVault", "PaymentRequested", "requestId"))
    if action not in {"propose_policy", "request_payment"}:
        return None
    found = [e.get("args", {}).get(key) for e in events if e.get("contract") == contract and e.get("event") == name]
    if len(found) != 1 or type(found[0]) is not int or not 0 < found[0] < 2**256:
        return None
    return found[0]


def reference(job: ChainJob) -> dict[str, Any]:
    if job.action not in BUSINESS_ACTIONS:
        return {}
    if job.action in SUPPORT_ACTIONS:
        p = job.request_payload
        kind = "claim" if job.action in CLAIM_ACTIONS else "support"
        value = claim_key(p["building_wallet"], p["program"], p["period"]) if kind == "claim" else job.building_id
        return {"business_kind": kind, "business_id": value, "business_id_source": "composite_contract_key" if kind == "claim" else "building_scope"}
    if job.action in SETTLEMENT_ACTIONS:
        from app.settlements import encode_settlement_id
        return {"business_kind": "settlement", "business_id": "0x" + encode_settlement_id(job.request_payload["settlement_id"]).hex(),
                "business_id_source": "offchain_utf8_bytes32"}
    kind = "proposal" if job.action in GOVERNANCE_ACTIONS else "payment"
    key = "proposal_id" if kind == "proposal" else "request_id"
    if job.action in {"propose_policy", "request_payment"}:
        value = creation_id(job.action, job.events_json or []) if job.status == "CONFIRMED" and job.receipt_status == 1 else None
        source = "confirmed_event"
    else:
        value = job.request_payload.get(key)
        source = "input_reference"
    return {"business_kind": kind, "business_id": str(value) if value is not None else None,
            "business_id_source": source if value is not None else None}


def capture(gateway: Any, building_id: str, action: str, *, block_number: int | None = None,
            proposal_id: int | None = None, request_id: int | None = None, settlement_id: str | None = None,
            program: int | None = None, period: int | None = None) -> dict[str, Any]:
    if action not in BUSINESS_ACTIONS:
        return {}
    if gateway is None or not callable(getattr(gateway, "business_snapshot", None)):
        return {"available": False, "reason": "CHAIN_NOT_CONFIGURED"}
    # Optional evidence must not change signing/recovery semantics. Never include
    # exception text: providers can put credential-bearing URLs in it.
    from app.chain import ChainMisconfigured, ChainUnavailable, ReadUnsupported
    try:
        extra = {"include_support": True, "program": program, "period": period} if action in SUPPORT_ACTIONS else {}
        return gateway.business_snapshot(building_id, block_number=block_number,
                                         proposal_id=proposal_id, request_id=request_id, settlement_id=settlement_id, **extra)
    except (ChainUnavailable, ChainMisconfigured, ReadUnsupported, ValueError, TypeError, KeyError, IndexError):
        return {"available": False, "reason": "CHAIN_EVIDENCE_UNAVAILABLE"}


def context_for_job(gateway: Any, job: ChainJob, *, block_number: int | None = None) -> dict[str, Any]:
    ref = reference(job)
    value = int(ref["business_id"]) if ref.get("business_id") is not None and ref.get("business_kind") in {"proposal", "payment"} else None
    return capture(gateway, job.building_id, job.action, block_number=block_number,
                   proposal_id=value if ref.get("business_kind") == "proposal" else None,
                   request_id=value if ref.get("business_kind") == "payment" else None,
                   settlement_id=job.request_payload["settlement_id"] if job.action in SETTLEMENT_ACTIONS else None,
                   program=job.request_payload.get("program"), period=job.request_payload.get("period"))


def evidence(before: dict, after: dict, *, comparison: str) -> dict[str, Any]:
    available = bool(before.get("available") and after.get("available"))
    return {"before": before, "after": after, "comparison": comparison,
            "balances_equal": before.get("balances") == after.get("balances") if available else None,
            "transaction_isolation_proven": False}
