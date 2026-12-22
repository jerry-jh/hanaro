from __future__ import annotations

from decimal import Decimal, localcontext


class RoundingPolicyRequired(ValueError):
    pass


def deposit_confirmation(session, settlement):
    """Immutable demo evidence; this is not bank/PG verification."""
    if settlement.submit_job_id is None:
        return None
    from sqlalchemy import select
    from app.models import AuditRecord
    return session.scalar(select(AuditRecord).where(
        AuditRecord.job_id == settlement.submit_job_id,
        AuditRecord.building_id == settlement.building_id,
        AuditRecord.actor_role.in_(["bankA", "bankD", "bankH"]), AuditRecord.outcome == "DEPOSIT_CONFIRMED",
        AuditRecord.action == "confirm_settlement_deposit",
    ).order_by(AuditRecord.created_at.desc()).limit(1))


def encode_settlement_id(value: str) -> bytes:
    raw = value.encode("utf-8")
    if not raw or len(raw) > 32:
        raise ValueError("settlement_id must encode to 1..32 UTF-8 bytes")
    return raw.ljust(32, b"\x00")


def calculate_settlement(gross_amount: int) -> dict[str, int]:
    if gross_amount <= 0:
        raise ValueError("gross_amount must be positive")
    with localcontext() as context:
        context.prec = 100
        gross = Decimal(gross_amount)
        pg_fee = gross * Decimal(3) / Decimal(100)
        net = gross - pg_fee
        building_share = net * Decimal(60) / Decimal(100)
        operator_share = net * Decimal(40) / Decimal(100)
        amounts = (pg_fee, net, building_share, operator_share)
        if any(amount != amount.to_integral_value() for amount in amounts):
            raise RoundingPolicyRequired(
                "whole-KRW amounts require an approved fee/share rounding policy"
            )
        return {
            "gross_amount": int(gross),
            "pg_fee_amount": int(pg_fee),
            "net_amount": int(net),
            "building_share": int(building_share),
            "operator_share": int(operator_share),
        }
