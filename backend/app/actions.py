from __future__ import annotations

import re

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr

from app.schemas import OWNER_ROLES, Principal, Role

UINT256_MAX = (1 << 256) - 1
HEX_BYTES32 = r"^0x[0-9a-fA-F]{64}$"
HEX_ADDRESS = r"^0x[0-9a-fA-F]{40}$"


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class RuleInput(Payload):
    purpose: StrictStr = Field(pattern=HEX_BYTES32)
    scope: StrictStr = Field(pattern=HEX_BYTES32)
    recipients: list[StrictStr] = Field(min_length=1)
    limit: StrictInt = Field(gt=0, le=UINT256_MAX)
    approvalsRequired: StrictInt = Field(gt=0, le=8)


class ProposePolicyPayload(Payload):
    rules: list[RuleInput] = Field(min_length=1)
    mode: StrictInt = Field(ge=0, le=2)
    opening_terms: StrictStr = Field(pattern=HEX_BYTES32)


class VotePayload(Payload):
    proposal_id: StrictInt = Field(gt=0, le=UINT256_MAX)
    support: StrictBool


class ProposalIdPayload(Payload):
    proposal_id: StrictInt = Field(gt=0, le=UINT256_MAX)


class AgreementPayload(ProposalIdPayload):
    yes_count: StrictInt = Field(ge=0, le=UINT256_MAX)
    yes_weight: StrictInt = Field(ge=0, le=UINT256_MAX)
    evidence: StrictStr = Field(pattern=HEX_BYTES32)


class SettlementPayload(Payload):
    settlement_id: StrictStr = Field(min_length=1, max_length=32)
    period: StrictInt = Field(ge=197002, le=999912)
    gross_amount: StrictInt = Field(gt=0, le=UINT256_MAX)
    evidence_reference: StrictStr | None = Field(default=None, pattern=r"^[A-Za-z0-9_.:-]{1,128}$")


class ConvertSettlementPayload(Payload):
    settlement_id: StrictStr = Field(min_length=1, max_length=32)
    amount: StrictInt = Field(gt=0, le=UINT256_MAX)


class RequestPaymentPayload(Payload):
    amount: StrictInt = Field(gt=0, le=UINT256_MAX)
    recipient: StrictStr = Field(pattern=HEX_ADDRESS)
    purpose: StrictStr = Field(pattern=HEX_BYTES32)
    source: StrictInt = Field(ge=0, le=1)
    allow_recipient_revert: StrictBool = False


class RequestIdPayload(Payload):
    request_id: StrictInt = Field(gt=0, le=UINT256_MAX)


class ExecutePaymentPayload(RequestIdPayload):
    allow_approval_revert: StrictBool = False
    allow_scope_revert: StrictBool = False


class ProgramPayload(Payload):
    program: StrictInt = Field(ge=0, le=1)


class FundBudgetPayload(ProgramPayload):
    amount: StrictInt = Field(gt=0, le=UINT256_MAX)
    approval_job_id: StrictStr | None = Field(default=None, pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


class ApproveBudgetPayload(Payload):
    amount: StrictInt = Field(gt=0, le=UINT256_MAX)


class EnrollPayload(Payload):
    building_wallet: StrictStr = Field(pattern=HEX_ADDRESS)
    spaces: StrictInt = Field(gt=0, le=UINT256_MAX)
    start: StrictInt = Field(ge=0, le=UINT256_MAX)
    end: StrictInt = Field(ge=0, le=UINT256_MAX)


class SupportPayload(Payload):
    pass


class ClaimKeyPayload(Payload):
    building_wallet: StrictStr = Field(pattern=HEX_ADDRESS)
    program: StrictInt = Field(ge=0, le=1)
    period: StrictInt = Field(ge=197002, le=999912)


class SubmitRecordPayload(ClaimKeyPayload):
    first: StrictInt = Field(ge=0, le=UINT256_MAX)
    second: StrictInt = Field(ge=0, le=UINT256_MAX)
    evidence_reference: StrictStr | None = Field(default=None, pattern=r"^[A-Za-z0-9_.:-]{1,128}$")


class ClaimReasonPayload(ClaimKeyPayload):
    reason: StrictStr = Field(pattern=HEX_BYTES32)


class ReturnExpiredPayload(Payload):
    building_wallet: StrictStr = Field(pattern=HEX_ADDRESS)
    program: StrictInt = Field(ge=0, le=1)


class AdvanceClockPayload(Payload):
    next_timestamp: StrictInt = Field(ge=0, le=UINT256_MAX)


class ActionSpec:
    def __init__(
        self,
        contract: str,
        function: str,
        roles: frozenset[Role],
        payload_model: type[Payload],
        signer_role: Role | None,
    ) -> None:
        self.contract = contract
        self.function = function
        self.roles = roles
        self.payload_model = payload_model
        self.signer_role = signer_role


ALL_OWNERS = OWNER_ROLES
ADMIN_OR_OPERATOR = frozenset({Role.ADMIN, Role.OPERATOR})
DISTRICT_OR_OPERATOR = frozenset({Role.DISTRICT, Role.OPERATOR, Role.ADMIN})

ACTION_SPECS: dict[str, ActionSpec] = {
    "record_agreement": ActionSpec("BuildingGovernance", "recordAgreement", frozenset({Role.REPRESENTATIVE}), AgreementPayload, Role.REPRESENTATIVE),
    "propose_policy": ActionSpec("BuildingGovernance", "propose", frozenset({Role.REPRESENTATIVE}), ProposePolicyPayload, Role.REPRESENTATIVE),
    "vote": ActionSpec("BuildingGovernance", "vote", ALL_OWNERS, VotePayload, None),
    "close_proposal": ActionSpec("BuildingGovernance", "close", ADMIN_OR_OPERATOR, ProposalIdPayload, Role.OPERATOR),
    "submit_settlement": ActionSpec("SettlementVault", "submitSettlement", frozenset({Role.PLATFORM}), SettlementPayload, Role.PLATFORM),
    "convert_settlement": ActionSpec("MockDepositToken", "convertSettlement", frozenset({Role.BANK_A, Role.BANK_D, Role.BANK_H}), ConvertSettlementPayload, None),
    "request_payment": ActionSpec("SettlementVault", "requestPayment", frozenset({Role.REPRESENTATIVE}), RequestPaymentPayload, Role.REPRESENTATIVE),
    "confirm_service": ActionSpec("SettlementVault", "confirmService", ALL_OWNERS, RequestIdPayload, None),
    "approve_payment": ActionSpec("SettlementVault", "approvePayment", ALL_OWNERS, RequestIdPayload, None),
    "execute_payment": ActionSpec("SettlementVault", "executePayment", frozenset({Role.BANK_A, Role.BANK_D, Role.BANK_H}), ExecutePaymentPayload, None),
    "fund_budget_approve": ActionSpec("MockDepositToken", "approve", frozenset({Role.DISTRICT}), ApproveBudgetPayload, Role.DISTRICT),
    "fund_budget": ActionSpec("GrantIssuer", "fundBudget", frozenset({Role.DISTRICT}), FundBudgetPayload, Role.DISTRICT),
    "apply_for_support": ActionSpec("SettlementVault", "applyForSupport", frozenset({Role.REPRESENTATIVE}), SupportPayload, None),
    "enroll": ActionSpec("GrantIssuer", "enroll", frozenset({Role.DISTRICT}), EnrollPayload, Role.DISTRICT),
    "submit_record": ActionSpec("GrantIssuer", "submitRecord", frozenset({Role.PLATFORM}), SubmitRecordPayload, Role.PLATFORM),
    "approve_claim": ActionSpec("GrantIssuer", "approveClaim", frozenset({Role.DISTRICT}), ClaimKeyPayload, Role.DISTRICT),
    "hold_claim": ActionSpec("GrantIssuer", "holdClaim", frozenset({Role.DISTRICT}), ClaimReasonPayload, Role.DISTRICT),
    "reject_claim": ActionSpec("GrantIssuer", "rejectClaim", frozenset({Role.DISTRICT}), ClaimReasonPayload, Role.DISTRICT),
    "issue_claim": ActionSpec("GrantIssuer", "issueClaim", frozenset({Role.BANK_A}), ClaimKeyPayload, Role.BANK_A),
    "return_expired": ActionSpec("GrantIssuer", "returnExpired", DISTRICT_OR_OPERATOR, ReturnExpiredPayload, Role.OPERATOR),
    "return_budget_expired": ActionSpec("GrantIssuer", "returnBudgetExpired", DISTRICT_OR_OPERATOR, ProgramPayload, Role.OPERATOR),
    "advance_clock": ActionSpec("DemoClock", "advance", frozenset({Role.OPERATOR}), AdvanceClockPayload, Role.OPERATOR),
}


def validate_payload(action: str, payload: dict[str, object]) -> dict[str, object]:
    spec = ACTION_SPECS[action]
    parsed = spec.payload_model.model_validate(payload)
    if isinstance(parsed, (SettlementPayload, ConvertSettlementPayload)):
        from app.settlements import encode_settlement_id
        encode_settlement_id(parsed.settlement_id)
        if "\x00" in parsed.settlement_id:
            raise ValueError("settlement_id cannot contain NUL in PostgreSQL text")
    if isinstance(parsed, EnrollPayload) and parsed.start > parsed.end:
        raise ValueError("start must be less than or equal to end")
    if isinstance(parsed, (ClaimKeyPayload, SubmitRecordPayload, ClaimReasonPayload)):
        if not 1 <= parsed.period % 100 <= 12:
            raise ValueError("period must use YYYYMM with a valid calendar month")
    if isinstance(parsed, SettlementPayload) and not 1 <= parsed.period % 100 <= 12:
        raise ValueError("period must use YYYYMM with a valid calendar month")
    if isinstance(parsed, ProposePolicyPayload):
        for rule in parsed.rules:
            if any(not re.fullmatch(HEX_ADDRESS, address) for address in rule.recipients):
                raise ValueError("recipients must be 20-byte hexadecimal addresses")
    # Keep omitted and explicit false equivalent to existing idempotency digests.
    if isinstance(parsed, (RequestPaymentPayload, ExecutePaymentPayload)):
        return parsed.model_dump(mode="json", exclude_defaults=True)
    return parsed.model_dump(mode="json", exclude_none=True)


def actor_role(principal: Principal, spec: ActionSpec) -> Role:
    matches = sorted(principal.roles.intersection(spec.roles), key=lambda role: role.value)
    if not matches:
        raise PermissionError("ROLE_FORBIDDEN")
    owner_matches = [role for role in matches if role in OWNER_ROLES]
    if owner_matches:
        if len(owner_matches) != 1:
            raise PermissionError("AMBIGUOUS_OWNER_ROLE")
        return owner_matches[0]
    return matches[0]


def action_catalog(principal: Principal) -> list[dict[str, object]]:
    entries: list[dict[str, object]] = []
    for action, spec in ACTION_SPECS.items():
        available_roles = sorted(principal.roles.intersection(spec.roles), key=lambda role: role.value)
        if not available_roles:
            continue
        entries.append(
            {
                "action": action,
                "allowed_roles": available_roles,
                "contract": spec.contract,
                "function": spec.function,
                "signer_role": spec.signer_role,
                "execution": "dispatch",
            }
        )
    return entries
