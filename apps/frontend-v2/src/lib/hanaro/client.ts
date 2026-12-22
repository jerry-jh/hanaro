import { ApiError, snapshotFromResponses, type Snapshot } from "./model.ts";
export type Job = { id:string; status:string; receipt_status:number|null; error_code:string|null; error_name:string|null; tx_hash:string|null };
export type VoteAttempt = { key:string; proposalId:string; support:boolean; jobId?:string };
export async function api<T>(path:string, init:RequestInit = {}): Promise<T> {
  const response=await fetch(`/api/hanaro/${path}`, {...init,cache:"no-store",headers:{Accept:"application/json",...init.headers}});
  const body=await response.json();
  if (!response.ok) throw new ApiError(body.error?.code ?? "BACKEND_ERROR", body.error?.message ?? "요청을 처리할 수 없습니다.",response.status);
  return body as T;
}
export async function loadSnapshot(buildingId:string, signal?:AbortSignal):Promise<Snapshot> {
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
