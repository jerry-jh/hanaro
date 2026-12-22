import type * as Wire from "./contract";
import type { ChainRead, SupportResponse, PaymentReadResponse, GovernanceResponse, LedgerResponse } from "./api";

function chain(value: Pick<Wire.SupportResponse, keyof ChainRead>): ChainRead {
  return {...value,source:"chain",unit:"KRW",unsupported:value.unsupported ?? []};
}
export function supportView(value: Wire.SupportResponse): SupportResponse {
  return {...chain(value),building_wallet:value.building_wallet,
    support_mode:value.active_support_mode === "OperatingSubsidy" ? "operating_subsidy" : value.active_support_mode === "FacilityImprovement" ? "facility_improvement" : null,
    enrolled:value.enrollment.enrolled, balances:value.balances.map(b=>({...b,source:"chain",unit:"KRW"})),
    programs:value.programs.map(p=>({program:p.program,scope:p.allowed_scopes?.join(", ") ?? "미지원",expiry:p.expiry,expired:p.expired,voucher_balance:p.voucher_balance,unallocated_budget:p.unallocated_budget,budget_scope:"program_global_unallocated",rule:p.program===0?{min_open_spaces:p.min_spaces,amount_per_space:p.rate}:{usage_threshold_bps:p.threshold_bps,amount_per_used_space:p.rate}})),
  };
}
export function paymentView(value: Wire.PaymentReadResponse): PaymentReadResponse {
  return {...value,...chain(value),payment_source:value.payment_source === "ParkingRevenue" ? 0 : 1,approvals:value.approval_count,creation_event:value.request_event,related_jobs:(value.related_jobs??[]).map(j=>({...j,status:knownJobStatus(j.status),source:"database"}))};
}
function knownJobStatus(status:string):import("./api").JobStatus {
  switch(status) {case "CREATED":case "SIGNED":case "SUBMITTED":case "SUBMISSION_UNKNOWN":case "PRECHECK_FAILED":case "REVERTED":case "CONFIRMED":return status;default:throw new Error("UNSUPPORTED_JOB_STATUS");}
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
    entries:value.activity.entries.map(e=>({entry_key:e.entry_key,action:e.action,category:e.category,effect:e.effect,
      funds:e.funds.map(f=>f.fund),fund_parts:e.funds.map(f=>({fund:f.fund,amount:f.amount??null})),purpose:e.purpose??null,
      amount:e.amount??null,amount_source:e.amount_source??null,program:e.program===0||e.program===1?e.program:null,period:e.period??null,
      request_id:e.business_kind === "payment" ? e.business_id??null : null,settlement_id:e.business_kind === "settlement" ? e.business_id??null : null,
      job_id:e.job_id??null,job_status:e.job_status?knownJobStatus(e.job_status):null,chain_status:e.chain_status??null,proof_status:e.proof_status,
      tx_hash:e.tx_hash??null,receipt:e.receipt?{...e.receipt,gas_used:e.receipt.gas_used??null}:null,source:e.source,stage:e.stage,reason_code:e.reason_code??null,demo_timestamp:e.demo_timestamp??null,demo_time_source:e.demo_time_source??null})),
  }:null};
}
