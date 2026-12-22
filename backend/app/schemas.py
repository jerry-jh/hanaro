from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class Role(str, Enum):
    VIEWER = "viewer"
    AUDITOR = "auditor"
    ADMIN = "admin"
    PLATFORM = "platform"
    REPRESENTATIVE = "representative"
    OWNER1 = "owner1"
    OWNER2 = "owner2"
    OWNER3 = "owner3"
    OWNER4 = "owner4"
    OWNER5 = "owner5"
    OWNER6 = "owner6"
    OWNER7 = "owner7"
    OWNER8 = "owner8"
    BANK_A = "bankA"
    BANK_H = "bankH"
    BANK_C = "bankC"
    BANK_D = "bankD"
    BANK_B = "bankB"
    BANK_E = "bankE"
    BANK_F = "bankF"
    BANK_G = "bankG"
    DISTRICT = "district"
    OPERATOR = "operator"
    CENTRAL_BANK = "centralBank"
    VENDOR = "vendor"


BANK_ROLES = frozenset(Role(f"bank{letter}") for letter in "ABCDEFGH")


OWNER_ROLES = frozenset(
    {
        Role.OWNER1,
        Role.OWNER2,
        Role.OWNER3,
        Role.OWNER4,
        Role.OWNER5,
        Role.OWNER6,
        Role.OWNER7,
        Role.OWNER8,
    }
)


class Principal(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    user_id: str = Field(min_length=1, max_length=128)
    roles: frozenset[Role]
    building_ids: frozenset[str]


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    ready: bool
    database: Literal["ok", "unavailable"]
    chain: Literal["ok", "not_configured", "unavailable", "misconfigured"]
    chain_id: int


class ReadinessResponse(HealthResponse):
    schema_status: Literal["ok", "outdated", "unavailable"]


class ActionInfo(BaseModel):
    action: str
    allowed_roles: list[Role]
    contract: str
    function: str
    signer_role: Role | None
    execution: Literal["dispatch"]


class ActionsResponse(BaseModel):
    actions: list[ActionInfo]
    chain_writes_enabled: bool


class ActionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    building_id: str = Field(min_length=1, max_length=128)
    payload: dict[str, Any]


class JobResponse(BaseModel):
    id: UUID
    building_id: str
    action: str
    status: Literal[
        "CREATED",
        "SIGNED",
        "SUBMITTED",
        "CONFIRMED",
        "REVERTED",
        "PRECHECK_FAILED",
        "SUBMISSION_UNKNOWN",
        "NONCE_CONFLICT",
    ]
    execution: Literal["dispatch"] = "dispatch"
    actor_role: Role
    chain_id: int
    contract: str
    function: str
    contract_address: str | None = None
    signer_role: Role | None
    signer_address: str | None = None
    nonce: int | None = None
    tx_hash: str | None = None
    request_id: str | None = None
    proposal_id: str | None = None
    target_proposal_id: str | None = None
    target_request_id: str | None = None
    program: int | None = None
    claim_period: int | None = None
    claim_id: str | None = None
    approval_job_id: str | None = None
    audit_url: str | None = None
    precheck_selector: str | None = None
    error_selector: str | None = None
    error_name: str | None = None
    error_code: str | None = None
    receipt_status: int | None = None
    block_number: int | None = None
    block_hash: str | None = None
    confirmations: int = 0
    receipt: dict[str, Any] | None = None
    events: list[dict[str, Any]] = Field(default_factory=list)
    created_at: datetime
    signed_at: datetime | None = None
    submitted_at: datetime | None = None
    confirmed_at: datetime | None = None


class LedgerBalance(BaseModel):
    fund: Literal["parking_revenue", "operating_voucher", "incentive_voucher"]
    amount: int = Field(ge=0)
    unit: Literal["KRW"]
    custody: str
    source: Literal["chain"]


class SettlementLedgerEntry(BaseModel):
    settlement_id: str
    period: int
    building_share: int
    state: Literal["DRAFT", "SUBMITTED", "CONVERTED", "REVERTED"]
    source: Literal["database"]
    created_at: datetime


class LedgerResponse(BaseModel):
    building_id: str
    chain_id: int
    block_number: int
    balances: list[LedgerBalance]
    settlements: list[SettlementLedgerEntry]
    source: Literal["chain+database"]
    activity: LedgerActivityPage | None = None


class ApiError(BaseModel):
    code: str
    message: str
    details: Any | None = None


class ApiErrorResponse(BaseModel):
    error: ApiError


class ChainReadResponse(BaseModel):
    source: Literal["chain"] = "chain"
    chain_id: int
    building_id: str
    block_number: int
    block_hash: str
    confirmations: int
    demo_timestamp: int
    demo_period: int
    unit: Literal["KRW"] = "KRW"
    unsupported: list[str] = Field(default_factory=list)


class ClockResponse(ChainReadResponse):
    timestamp: int
    period: int
    timezone: Literal["UTC+09:00"] = "UTC+09:00"
    operator: str | None
    operator_visible: bool


class LiveDemoScenario(BaseModel):
    source: Literal["configuration"] = "configuration"
    payment_amount: int
    settlement_gross: int
    building_share: int
    approvals_required: int
    yes_count: int
    yes_weight: int


class LiveWritesResponse(ChainReadResponse):
    vault_address: str
    recipient: str
    parking_scope: str
    payer_bank_role: Role | None = None
    recipient_bank_role: Role | None = None
    paid_this_period: int = Field(ge=0)
    vault_balance: int = Field(ge=0)
    recipient_balance: int = Field(ge=0)
    scenario: LiveDemoScenario | None = None


class EventReference(BaseModel):
    source: Literal["chain_log", "database_receipt"]
    event: str
    tx_hash: str
    block_number: int
    block_hash: str
    log_index: int
    recorded_at: datetime | None = None


class EventWindow(BaseModel):
    from_block: int
    to_block: int
    full_history: Literal[False] = False


class VoterRead(BaseModel):
    address: str
    eligible: bool
    weight: int
    voted: bool
    support: bool | None = None


class PolicyRuleRead(BaseModel):
    purpose: str
    scope: str
    monthly_limit: int
    approvals_required: int
    recipients: list[str]


class ProposalRead(BaseModel):
    agreement_recorded: bool = False
    decision_method: Literal["onchain_votes", "representative_reported_agreement", "unknown"] = "unknown"
    proposal_id: str
    deadline: int
    votes: int
    yes_count: int
    yes_weight: int
    support_mode: Literal["None", "OperatingSubsidy", "FacilityImprovement"]
    opening_terms: str
    closed: bool
    passed: bool
    deadline_passed: bool
    voting_open: bool
    can_close: bool
    voters: list[VoterRead]
    rules: list[PolicyRuleRead] | None
    rules_complete: bool


class GovernanceResponse(ChainReadResponse):
    active_policy_id: str | None
    current_proposal_id: str | None
    owner_count: int
    total_weight: int
    caller_voting_eligible: bool
    event_window: EventWindow
    current_proposal: ProposalRead | None
    active_policy: ProposalRead | None


class ProposalResponse(ChainReadResponse):
    owner_count: int
    total_weight: int
    active_policy_id: str | None
    caller_voting_eligible: bool
    event_window: EventWindow
    proposal: ProposalRead


class RuleResponse(ChainReadResponse):
    active_policy_id: str | None
    purpose: str
    scope: str
    registered: bool
    monthly_limit: int
    paid_this_period: int
    approvals_required: int
    recipient: str | None
    recipient_allowed: bool | None
    recipients: list[str] | None
    recipients_complete: bool
    event_window: EventWindow


class ApprovalRead(BaseModel):
    address: str
    approved: bool


class RelatedJobRead(BaseModel):
    job_id: UUID
    status: str
    source: Literal["database"] = "database"
    recorded_at: datetime


class PaymentExecutionAttempt(BaseModel):
    tx_hash: str
    block: int
    result: Literal["reverted", "succeeded"]
    reason_code: str | None
    block_timestamp: int | None = None
    approval_count: int | None = None
    approvals_required: int | None = None
    funded_programs: list[Literal[0, 1]] | None = None


class PaymentReadResponse(ChainReadResponse):
    request_id: str
    request_id_source: Literal["PaymentRequested"] = "PaymentRequested"
    amount: int
    recipient: str
    purpose: str
    payment_source: Literal["ParkingRevenue", "Voucher"]
    created_period: int
    approval_count: int
    approvals_required: int
    service_confirmed: bool
    paid: bool
    chain_status: Literal["AwaitingApproval", "Ready", "Paid"]
    chain_status_code: int
    approvals: list[ApprovalRead]
    request_event: EventReference
    execution_event: EventReference | None
    event_window: EventWindow
    related_jobs: list[RelatedJobRead] = Field(default_factory=list)
    execution_attempts: list[PaymentExecutionAttempt] = Field(default_factory=list)


class EnrollmentRead(BaseModel):
    mode: Literal["None", "OperatingSubsidy", "FacilityImprovement"]
    spaces: int
    start: int
    end: int
    enrolled: bool


class ProgramRead(BaseModel):
    program: Literal[0, 1]
    fund: Literal["operating_voucher", "incentive_voucher"]
    min_spaces: int
    rate: int
    threshold_bps: int
    cap: int
    expiry: int
    expired: bool
    voucher_balance: int
    unallocated_budget: int
    budget_scope: Literal["program_global_unallocated"] = "program_global_unallocated"
    allowed_scopes: list[str] | None
    scopes_complete: bool


class SupportResponse(ChainReadResponse):
    building_wallet: str
    active_support_mode: Literal["None", "OperatingSubsidy", "FacilityImprovement"]
    application_mode: Literal["None", "OperatingSubsidy", "FacilityImprovement"]
    registered_vault: bool
    enrollment: EnrollmentRead
    programs: list[ProgramRead]
    balances: list[LedgerBalance]
    event_window: EventWindow


class ClaimResponse(ChainReadResponse):
    building_wallet: str
    program: Literal[0, 1]
    period: int
    exists: bool
    first: int
    second: int
    first_meaning: str
    second_meaning: str
    amount: int
    status: Literal["Missing", "Recorded", "Held", "Rejected", "Approved", "Issued"]
    status_code: int
    reason: str
    reason_code: str | None = None
    issued_amount: int
    voucher_balance: int
    unallocated_budget: int
    budget_scope: Literal["program_global_unallocated"] = "program_global_unallocated"
    expiry: int
    expired: bool


class AuditEntry(BaseModel):
    id: UUID
    job_id: UUID | None
    actor_role: str | None
    action: str
    outcome: str
    reason_code: str | None
    tx_hash: str | None
    details: dict[str, Any]
    recorded_at: datetime


class AuditResponse(BaseModel):
    source: Literal["database"] = "database"
    building_id: str
    chain_id: int
    limit: int
    offset: int
    has_more: bool
    entries: list[AuditEntry]


class BusinessHistoryResponse(BaseModel):
    source: Literal["chain+database"] = "chain+database"
    business_kind: Literal["proposal", "payment"]
    business_id: str
    state: ProposalResponse | PaymentReadResponse
    jobs: list[JobResponse]
    limit: int
    offset: int
    has_more: bool


class SupportHistoryResponse(BaseModel):
    source: Literal["chain+database"] = "chain+database"
    business_kind: Literal["support", "claim"]
    business_id: str
    state: SupportResponse | ClaimResponse
    jobs: list[JobResponse]
    limit: int
    offset: int
    has_more: bool


class DepositConfirmationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    settlement_id: str = Field(min_length=1, max_length=32)
    amount: int = Field(gt=0, le=(1 << 256) - 1)
    reference: str = Field(pattern=r"^[A-Za-z0-9_.:-]{1,128}$")
    simulation_only: Literal[True]


class DepositConfirmationResponse(BaseModel):
    source: Literal["database"] = "database"
    settlement_id_hex: str
    confirmation_kind: Literal["demo_evidence_only"] = "demo_evidence_only"
    simulation_only: Literal[True] = True
    amount: int
    reference: str | None
    actor_role: Literal["bankA", "bankH", "bankD"]
    recorded_at: datetime


class SettlementChainResponse(ChainReadResponse):
    settlement_id: str
    settlement_id_hex: str
    exists: bool
    converted: bool
    building_share: int
    vault_balance: int


class SettlementRecordResponse(BaseModel):
    source: Literal["database"] = "database"
    record_id: UUID
    period: int
    settlement_id: str
    building_share: int
    gross_amount: int
    pg_fee_amount: int
    net_amount: int
    operator_share: int
    state: str
    submitter_role: Literal["platform"] = "platform"
    offchain_reference: str | None
    submit_job_id: UUID | None
    convert_job_id: UUID | None
    deposit_confirmation: DepositConfirmationResponse | None


class SettlementReadResponse(BaseModel):
    source: Literal["chain+database"] = "chain+database"
    record: SettlementRecordResponse
    chain: SettlementChainResponse
    amount_matches: bool
    submission_event: EventReference | None
    conversion_event: EventReference | None
    conversion_verified: bool
    unsupported: list[str] = Field(default_factory=list)


class SettlementHistoryResponse(BaseModel):
    source: Literal["chain+database"] = "chain+database"
    state: SettlementReadResponse
    jobs: list[JobResponse]


class LedgerEventRead(BaseModel):
    contract: str
    event: str
    log_index: int | None = None
    values: dict[str, int | bool | str]


class LedgerReceiptRead(BaseModel):
    status: Literal[0, 1]
    block_number: int
    confirmations: int
    gas_used: int | None = None


class LedgerFundRead(BaseModel):
    fund: str
    amount: int | None = None


class LedgerActivityRead(BaseModel):
    entry_key: str
    action: str
    category: str
    effect: Literal["none", "deposit", "payment", "issue", "return", "budget_fund", "budget_return"]
    funds: list[LedgerFundRead]
    amount: int | None = None
    amount_source: Literal["chain_event", "database_request"] | None = None
    purpose: Literal["cleaning", "painting", "lighting", "other"] | None = None
    program: int | None = None
    period: int | None = None
    job_id: UUID | None = None
    business_kind: str | None = None
    business_id: str | None = None
    requested_role: str | None = None
    signer_role: str | None = None
    job_status: str | None = None
    chain_status: str | None = None
    proof_status: Literal["confirmed", "reverted", "pending", "missing_receipt", "missing_event", "database_only"]
    tx_hash: str | None = None
    receipt: LedgerReceiptRead | None = None
    events: list[LedgerEventRead]
    reason_code: str | None = None
    stage: str
    demo_timestamp: int | None = None
    demo_time_source: Literal["receipt_block_end", "database_audit_snapshot"] | None = None
    block_number: int | None = None
    block_timestamp: int | None = None
    source: Literal["chain", "database", "chain+database"]
    unsupported: list[str] = Field(default_factory=list)


class LedgerActivityPage(ChainReadResponse):
    source: Literal["chain+database"] = "chain+database"
    audience: Literal["public", "resident", "institution"]
    entries: list[LedgerActivityRead]
    event_window: EventWindow
    limit: int
    offset: int
    has_more: bool
    has_more_chain_entries: bool | None = None
    database_scan_limit: int = 201
    database_window: Literal["latest_records_not_pinned_to_chain_block"] = "latest_records_not_pinned_to_chain_block"


LedgerResponse.model_rebuild()
