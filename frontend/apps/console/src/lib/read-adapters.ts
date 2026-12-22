import type * as Wire from "./contract";
import type { ActivityEntry, ChainRead, ClaimHistoryResponse, ClaimResponse, GovernanceResponse, Job, LedgerResponse, PaymentExecutionAttempt, PaymentReadResponse, ReasonCode, SettlementReadResponse, SupportResponse } from "./api";
import { auditTarget, SCOPE_LABEL } from "./labels";

function chain(value: Pick<Wire.SupportResponse, keyof ChainRead>): ChainRead {
  return {...value,source:"chain",unit:"KRW",unsupported:value.unsupported ?? []};
}

function scopeLabel(program: Wire.ProgramRead): string {
  if (program.scopes_complete === false) return "체인 조회 범위 밖";
  const labels = new Set(program.allowed_scopes?.map(scope => {
    const code = auditTarget(scope).text;
    return Object.hasOwn(SCOPE_LABEL, code) ? SCOPE_LABEL[code] : "등록된 사용 용도";
  }));
  return [...labels].join(", ") || "허용 용도 없음";
}

export function supportView(value: Wire.SupportResponse): SupportResponse {
  return {...chain(value),building_wallet:value.building_wallet,
    support_mode:value.active_support_mode === "OperatingSubsidy" ? "operating_subsidy" : value.active_support_mode === "FacilityImprovement" ? "facility_improvement" : null,
    enrolled:value.enrollment.enrolled, balances:value.balances.map(b=>({...b,source:"chain",unit:"KRW"})),
    programs:value.programs.map(p=>({program:p.program,scope:scopeLabel(p),expiry:p.expiry,expired:p.expired,voucher_balance:p.voucher_balance,unallocated_budget:p.unallocated_budget,budget_scope:"program_global_unallocated",rule:p.program===0?{min_open_spaces:p.min_spaces,amount_per_space:p.rate}:{usage_threshold_bps:p.threshold_bps,amount_per_used_space:p.rate}})),
  };
}
export function claimView(value: Wire.ClaimResponse): ClaimResponse {
  return {
    ...value, ...chain(value), claim_id: null, evidence_reference: null,
    reason_code: claimReason(value.reason_code), budget_scope: "program_global_unallocated",
  };
}

function claimReason(code?: string | null): ReasonCode | null {
  if (code === "CAPACITY_REDUCED" || code === "USAGE_BELOW_THRESHOLD" || code === "MANUAL_REVIEW") return code;
  return null;
}

export function claimHistoryView(value: Wire.SupportHistoryResponse): ClaimHistoryResponse {
  if (!("program" in value.state)) throw new Error("INVALID_CLAIM_HISTORY");
  return {
    ...value, source: "chain+database",
    state: { ...claimView(value.state), claim_id: value.business_id },
    jobs: value.jobs.map(jobView),
  };
}

export function jobView(job: Wire.JobResponse): Job {
  return {
    id: job.id, action: job.action, status: job.status, tx_hash: job.tx_hash ?? null, block_number: job.block_number ?? null,
    error_code: job.error_code ?? null, error_name: job.error_name ?? null, precheck_selector: job.precheck_selector ?? null,
    program: job.program === 0 || job.program === 1 ? job.program : null,
    claim_period: job.claim_period ?? null, claim_id: job.claim_id ?? null, approval_job_id: job.approval_job_id ?? null,
    request_id: job.request_id ?? null, target_request_id: job.target_request_id ?? null,
    recorded_at: job.confirmed_at ?? job.submitted_at ?? job.created_at, audit_url: job.audit_url ?? "",
  };
}

export function settlementView(value: Wire.SettlementReadResponse): SettlementReadResponse {
  return {
    ...value, source: "chain+database", chain: { ...value.chain, ...chain(value.chain) }, unsupported: value.unsupported ?? [],
    record: settlementRecordView(value.record),
  };
}

export function settlementRecordView(record: Wire.SettlementRecordResponse): SettlementReadResponse["record"] {
  const proof = record.deposit_confirmation;
  return {
      record_id: record.record_id, period: record.period, settlement_id: record.settlement_id,
      gross_amount: record.gross_amount, pg_fee: record.pg_fee_amount, net_amount: record.net_amount,
      building_amount: record.building_share, operator_amount: record.operator_share, state: record.state,
      submitter_role: "platform", source_reference: record.offchain_reference,
      submit_job_id: record.submit_job_id, convert_job_id: record.convert_job_id,
      deposit_confirmation: proof ? {
        source: "database", confirmation_kind: "demo_evidence_only", settlement_id: record.settlement_id,
        amount: proof.amount, reference: proof.reference, actor_role: proof.actor_role ?? null, recorded_at: proof.recorded_at,
      } : null,
  };
}

/** Use the recorded split, or the total when the event has precisely one fund. */
export function fundAmount(entry: Pick<ActivityEntry, "funds" | "fund_parts" | "amount">, fund: string): number | null {
  if (!entry.funds.includes(fund)) return 0;
  const parts = entry.fund_parts?.filter(part => part.fund === fund);
  if (parts?.length && parts.every(part => part.amount !== null)) {
    return parts.reduce((sum, part) => sum + (part.amount ?? 0), 0);
  }
  return entry.funds.length === 1 ? entry.amount : null;
}

export function voucherReturnTotal(entries: ActivityEntry[], program: "op" | "inc"): number {
  const fund = program === "op" ? "operating_voucher" : "incentive_voucher";
  return entries.reduce((total, entry) => total + (entry.effect === "return" ? fundAmount(entry, fund) ?? 0 : 0), 0);
}

export function paymentView(value: Wire.PaymentReadResponse & { execution_attempts?: PaymentExecutionAttempt[] }): PaymentReadResponse {
  return {
    ...value, ...chain(value), payment_source: value.payment_source === "ParkingRevenue" ? 0 : 1,
    approvals: value.approval_count, creation_event: value.request_event,
    execution_attempts: value.execution_attempts ?? [],
    related_jobs: (value.related_jobs ?? []).map(j => ({ ...j, status: knownJobStatus(j.status), source: "database" })),
  };
}
function knownJobStatus(status:string):import("./api").JobStatus {
  switch(status) {case "CREATED":case "SIGNED":case "SUBMITTED":case "SUBMISSION_UNKNOWN":case "PRECHECK_FAILED":case "REVERTED":case "CONFIRMED":case "NONCE_CONFLICT":return status;default:throw new Error("UNSUPPORTED_JOB_STATUS");}
}
export function governanceView(value: Wire.GovernanceResponse): GovernanceResponse {
  const proposal=value.current_proposal;
  return {...chain(value),current_proposal_id:value.current_proposal_id,owner_count:value.owner_count,total_weight:value.total_weight,current_proposal:proposal?{
    proposal_id:proposal.proposal_id,state:proposal.closed?(proposal.passed?"Passed":"Failed"):"Open",created_at:null,deadline:proposal.deadline,
    // Representative reports do not disclose individual votes, opposition or non-voters.
    voters:proposal.decision_method === "onchain_votes" ? proposal.voters.map(v=>({owner:v.address,weight:v.weight,voted:v.voted,support:v.support??null})) : [],
    decision_method:proposal.decision_method ?? "unknown",yes_count:proposal.yes_count,votes:proposal.votes,
    voting_open:proposal.voting_open,deadline_passed:proposal.deadline_passed,can_close:proposal.can_close,close_event:null,
  }:null};
}
/** Preserve per-fund amounts while adapting the existing screen's fund-name array. */
export function ledgerView(value: Wire.LedgerResponse): LedgerResponse {
  return {...value,source:"chain+database",balances:value.balances.map(b=>({...b,source:"chain",unit:"KRW"})),activity:value.activity?{
    source:"chain+database",audience:value.activity.audience,has_more:value.activity.has_more,
    entries:ledgerEntriesView(value.activity.entries),
  }:null};
}

export function ledgerEntriesView(entries: (Wire.LedgerActivityRead & { block_timestamp?: number | null })[]): ActivityEntry[] {
  return entries.map(e=>({entry_key:e.entry_key,action:e.action,category:e.category,
      effect:e.effect === "deposit" && e.category === "parking_conversion" ? "conversion" : e.effect,
      funds:e.funds.map(f=>f.fund),fund_parts:e.funds.map(f=>({fund:f.fund,amount:f.amount??null})),purpose:e.purpose??null,
      amount:e.amount??null,amount_source:e.amount_source??null,program:e.program===0||e.program===1?e.program:null,period:e.period??null,
      request_id:e.business_kind === "payment" ? e.business_id??null : null,settlement_id:e.business_kind === "settlement" ? e.business_id??null : null,
      job_id:e.job_id??null,job_status:e.job_status?knownJobStatus(e.job_status):null,chain_status:e.chain_status??null,proof_status:e.proof_status,
      tx_hash:e.tx_hash??null,receipt:e.receipt?{...e.receipt,gas_used:e.receipt.gas_used??null}:null,source:e.source,stage:e.stage,reason_code:e.reason_code??null,
      block_timestamp:e.block_timestamp??null,demo_timestamp:e.demo_timestamp??null,demo_time_source:e.demo_time_source??null}));
}
