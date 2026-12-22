import { ApiError, snapshotFromResponses, type Snapshot } from "./model.ts";
import { parsePublicLedger, publicLedgerPath, publicLedgerPurposeLabels, type PublicLedger, type PublicLedgerPage } from "../../../../../shared/public-ledger.ts";
import { withHanaroRequest } from "../../../../../shared/hanaro-request-queue.mjs";
import { POST_TIMEOUT_MS } from "../../../../../shared/hanaro-request-timeouts.mjs";
import type * as Contract from "./contract.ts";
import { latestScenario } from "./scenario.ts";
import type { Deployment } from "../../../../../shared/deployment.ts";
import type { FlowJob } from "../../../../../shared/job-flow.ts";
import type { ResidentBallot, ResidentSnapshot, ResidentUnit } from "./resident.ts";
export type JobStatus = FlowJob["status"];
export type Job = { id:string; status:JobStatus; receipt_status:number|null; error_code:string|null; error_name:string|null; tx_hash:string|null };
export type VoteAttempt = { key:string; proposalId:string; support:boolean; jobId?:string };
async function request<T>(path:string, init:RequestInit): Promise<T> {
  const endpoint = `/api/hanaro/${path}`;
  // The origin omits page URL credentials, which fetch rejects in a request URL.
  const url = typeof window === "undefined" ? endpoint : new URL(endpoint, window.location.origin).href;
  const response=await fetch(url, {...init,cache:"no-store",headers:{Accept:"application/json",...init.headers}});
  const body=await response.json().catch(()=>{throw new ApiError("INVALID_BACKEND_RESPONSE","응답 형식을 확인해 주세요.",response.status);});
  if (!response.ok) throw new ApiError(body?.error?.code ?? "BACKEND_ERROR", body?.error?.message ?? "요청을 처리할 수 없습니다.",response.status);
  return body as T;
}
export function api<T>(path:string, init:RequestInit = {}, timeoutMs = init.method?.toUpperCase() === "POST" ? POST_TIMEOUT_MS : 20_000): Promise<T> {
  return withHanaroRequest(() => {
    const deadline = AbortSignal.timeout(timeoutMs);
    return request<T>(path, { ...init, signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline });
  }, init.signal ?? undefined);
}

const residentRole: Record<ResidentUnit, string> = { "102": "owner1", "103": "owner2", "104": "owner3" };
const residentPath = (buildingId: string, unit: ResidentUnit) => `v1/buildings/${encodeURIComponent(buildingId)}/residents/${unit}`;

export function loadResidentDeployment(unit: ResidentUnit, signal?: AbortSignal) {
  return api<Deployment>("v1/deployment", { signal, headers: { "X-Hanaro-Demo-Role": residentRole[unit] } }, 90_000);
}

export async function loadResident(buildingId: string, unit: ResidentUnit, signal?: AbortSignal, period?: number): Promise<ResidentSnapshot> {
  const path = residentPath(buildingId, unit);
  const snapshot = await api<ResidentSnapshot>(period === undefined ? path : `${path}?period=${period}`, {
    signal, headers: { "X-Hanaro-Demo-Role": residentRole[unit] },
  }, 90_000);
  if (snapshot?.building_id !== buildingId || snapshot.resident !== unit || snapshot.chain_id !== 91342 ||
      !["chain", "chain+database"].includes(snapshot.source)) {
    throw new ApiError("INVALID_BACKEND_RESPONSE", "조회한 세대와 데이터 출처를 확인할 수 없습니다.");
  }
  if (period !== undefined && snapshot.benefit_period !== period) {
    throw new ApiError("INVALID_BACKEND_RESPONSE", "요청한 혜택 월을 확인할 수 없습니다.");
  }
  return snapshot;
}

export async function submitResidentBallot(buildingId: string, unit: ResidentUnit, proposalId: string, support: boolean, signal?: AbortSignal): Promise<ResidentBallot> {
  if (!/^[1-9]\d*$/.test(proposalId)) throw new ApiError("UNSUPPORTED_PROPOSAL_ID", "안건 번호를 확인해 주세요.");
  const ballot = await api<ResidentBallot>(`${residentPath(buildingId, unit)}/votes/${proposalId}`, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", "X-Hanaro-Demo-Role": residentRole[unit] },
    body: JSON.stringify({ support }),
  });
  if (ballot?.resident !== unit || ballot.proposal_id !== proposalId || ballot.source !== "database" || ballot.support !== support) {
    throw new ApiError("INVALID_BACKEND_RESPONSE", "투표 기록을 확인할 수 없습니다.");
  }
  return ballot;
}
export async function loadSnapshot(buildingId:string, signal?:AbortSignal, page?:PublicLedgerPage):Promise<Snapshot> {
  const ledger=await loadPublicLedger(buildingId,signal,page);
  return {buildingId,balances:ledger.balances,chainId:ledger.chainId,blockNumber:ledger.blockNumber,source:ledger.source,window:ledger.window,governance:null,canWrite:false,transactions:[],hasMore:ledger.hasMore,publicEntries:ledger.entries,publicPageOffset:ledger.offset,publicNextPage:ledger.nextPage};
}
export function loadPublicLedger(buildingId:string, signal?:AbortSignal, page?:PublicLedgerPage):Promise<PublicLedger> {
  return withHanaroRequest(async () => {
    const deadline = AbortSignal.timeout(60_000);
    try {
      const ledger = await request<Contract.LedgerResponse>(publicLedgerPath(buildingId, page), {
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
      return parsePublicLedger(ledger, buildingId, page);
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (deadline.aborted || (error instanceof ApiError && (error.status === 408 || error.status === 504))) {
        throw new ApiError("PUBLIC_LEDGER_TIMEOUT", "공개장부 조회가 지연되고 있습니다.", 504);
      }
      throw error;
    }
  }, signal);
}
export async function loadDemoSnapshot(buildingId:string):Promise<Snapshot> {
  return {buildingId,balances:{...latestScenario.remaining},chainId:91342,blockNumber:0,source:latestScenario.source,window:null,governance:null,canWrite:false,transactions:[],hasMore:false,
    publicEntries:latestScenario.payments.map((p,index)=>({id:`fixture-${index}`,purpose:publicLedgerPurposeLabels[p.purpose],effect:"지급",amount:p.amount,proof:"시나리오 예상값",blockNumber:null,txHash:null}))};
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
  if (["REVERTED","PRECHECK_FAILED","NONCE_CONFLICT"].includes(job.status)) return "failed";
  return "pending";
}
