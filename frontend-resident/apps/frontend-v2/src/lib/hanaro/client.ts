import { ApiError, snapshotFromResponses, type Snapshot } from "./model.ts";
import { parsePublicLedger, type PublicLedger } from "./public-ledger.ts";
import type * as Contract from "./contract.ts";
import { latestScenario } from "./scenario.ts";
export type JobStatus = "CREATED"|"SIGNED"|"SUBMITTED"|"SUBMISSION_UNKNOWN"|"PRECHECK_FAILED"|"REVERTED"|"CONFIRMED";
export type Job = { id:string; status:JobStatus; receipt_status:number|null; error_code:string|null; error_name:string|null; tx_hash:string|null };
export type VoteAttempt = { key:string; proposalId:string; support:boolean; jobId?:string };
export async function api<T>(path:string, init:RequestInit = {}): Promise<T> {
  const response=await fetch(`/api/hanaro/${path}`, {...init,signal:init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(20_000)]):AbortSignal.timeout(20_000),cache:"no-store",headers:{Accept:"application/json",...init.headers}});
  const body=await response.json().catch(()=>{throw new ApiError("INVALID_BACKEND_RESPONSE","응답 형식을 확인해 주세요.",response.status);});
  if (!response.ok) throw new ApiError(body.error?.code ?? "BACKEND_ERROR", body.error?.message ?? "요청을 처리할 수 없습니다.",response.status);
  return body as T;
}
export async function loadSnapshot(buildingId:string, signal?:AbortSignal):Promise<Snapshot> {
  const ledger=await loadPublicLedger(buildingId,signal);
  return {buildingId,balances:ledger.balances,chainId:ledger.chainId,blockNumber:ledger.blockNumber,source:ledger.source,window:ledger.window,governance:null,canWrite:false,transactions:[],hasMore:ledger.hasMore,publicEntries:ledger.entries};
}
export async function loadPublicLedger(buildingId:string, signal?:AbortSignal):Promise<PublicLedger> {
  return parsePublicLedger(await api<Contract.LedgerResponse>(`v1/ledger/${encodeURIComponent(buildingId)}?view=public`,{signal}),buildingId);
}
export async function loadDemoSnapshot(buildingId:string):Promise<Snapshot> {
  return {buildingId,balances:{...latestScenario.remaining},chainId:91342,blockNumber:0,source:latestScenario.source,window:null,governance:null,canWrite:false,transactions:[],hasMore:false,
    publicEntries:latestScenario.payments.map((p,index)=>({id:`fixture-${index}`,purpose:p.purpose,effect:"payment",amount:p.amount,proof:"시나리오 예상값",source:latestScenario.source}))};
}
/** Protected interfaces for FE-3; never called by anonymous screen initialization. */
export const protectedReads = {
  policy:(id:string)=>api<Contract.GovernanceResponse>(`v1/buildings/${encodeURIComponent(id)}/policy`),
  support:(id:string)=>api<Contract.SupportResponse>(`v1/buildings/${encodeURIComponent(id)}/support`),
  claim:(id:string,program:0|1,period:number)=>api<Contract.ClaimResponse>(`v1/buildings/${encodeURIComponent(id)}/claims/${program}/${period}`),
  payment:(id:string,requestId:string)=>api<Contract.PaymentReadResponse>(`v1/buildings/${encodeURIComponent(id)}/requests/${encodeURIComponent(requestId)}`),
};
export async function loadMemberSnapshot(buildingId:string, signal?:AbortSignal):Promise<Snapshot> {
  const id=encodeURIComponent(buildingId);
  const [ledger,governance,actions]=await Promise.all([
    api(`v1/ledger/${id}?include_activity=true&limit=20`,{signal}),
    api(`v1/buildings/${id}/policy`,{signal}),
    api("v1/actions",{signal}),
  ]);
  return snapshotFromResponses(buildingId,ledger,governance,actions);
}
export async function submitVote(buildingId:string, attempt:VoteAttempt, save:(attempt:VoteAttempt)=>void):Promise<Job> {
  if (attempt.jobId) {
    const job=await api<Job>(`v1/jobs/${attempt.jobId}`);
    return ["CREATED","SIGNED","SUBMISSION_UNKNOWN"].includes(job.status)
      ? api<Job>(`v1/jobs/${job.id}/dispatch`,{method:"POST"}) : job;
  }
  const id=Number(attempt.proposalId);
  if (!Number.isSafeInteger(id) || id<1) throw new ApiError("UNSUPPORTED_PROPOSAL_ID","안건 번호를 확인해 주세요.");
  save(attempt);
  const job=await api<Job>("v1/actions/vote",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":attempt.key},body:JSON.stringify({building_id:buildingId,payload:{proposal_id:id,support:attempt.support}})});
  attempt={...attempt,jobId:job.id}; save(attempt);
  return api<Job>(`v1/jobs/${job.id}/dispatch`,{method:"POST"});
}
export function jobOutcome(job:Job):"confirmed"|"failed"|"pending" {
  if (job.status === "CONFIRMED" && job.receipt_status === 1) return "confirmed";
  if (["REVERTED","PRECHECK_FAILED"].includes(job.status)) return "failed";
  return "pending";
}
