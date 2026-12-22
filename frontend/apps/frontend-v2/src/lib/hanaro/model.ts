import { publicLedgerPurposeLabels, type PublicLedger } from "../../../../../shared/public-ledger.ts";

export type Fund = "parking_revenue" | "operating_voucher" | "incentive_voucher";
export type Balances = Record<Fund, number>;
export type Proposal = { proposal_id: string; deadline: number; votes: number; yes_count: number; yes_weight?: number; support_mode?: string; decision_method?: "onchain_votes" | "representative_reported_agreement" | "unknown"; closed: boolean; passed: boolean; voting_open: boolean; rules: { purpose: string; scope: string; monthly_limit: number; approvals_required?: number; recipients?: string[] }[] | null };
export type Governance = { chain_id: number; demo_timestamp: number; demo_period: number; owner_count: number; total_weight?: number; caller_voting_eligible: boolean; current_proposal: Proposal | null; active_policy: Proposal | null };
export type Activity = { entry_key: string; action: string; effect: string; funds: { fund: string; amount: number | null }[]; amount: number | null; purpose: string | null; program: number | null; period:number|null; proof_status: string; tx_hash: string | null; demo_timestamp: number | null; business_id: string | null; business_kind: string | null; receipt: { status: number; block_number?: number; confirmations?: number } | null; events: { contract: string; event: string; values?: Record<string,string|number|boolean> }[]; unsupported: string[]; source:string; reason_code?:string|null; job_status?:string|null; chain_status?:string|null; stage?:string };
export type LiveTransaction = { id: string; title: string; amount: number | null; fund: string; direction: "in" | "out" | "none"; status: string; hash: string | null; timestamp: number | null; activity: Activity };
export type Snapshot = { buildingId: string; balances: Balances; chainId: number; blockNumber: number; governance: Governance | null; canWrite: boolean; transactions: LiveTransaction[]; hasMore: boolean; source?: string; window?: PublicLedger["window"]; publicEntries?: PublicLedger["entries"]; publicPageOffset?: number; publicNextPage?: PublicLedger["nextPage"] };
export class ApiError extends Error { code: string; status: number; constructor(code: string, message: string, status = 0) { super(message); this.code=code; this.status=status; } }
export const fundNames: Record<Fund, string> = { parking_revenue:"수익금", operating_voucher:"운영보전금", incentive_voucher:"과태료 인센티브" };
export const purposeNames: Record<string,string> = publicLedgerPurposeLabels;
export const statusNames: Record<string,string> = { confirmed:"확정", reverted:"실패", pending:"처리 중", missing_receipt:"영수증 확인 필요", missing_event:"거래 증빙 확인 필요", database_only:"접수" };
function integer(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new ApiError("INVALID_BACKEND_RESPONSE", `${field} 응답을 확인할 수 없습니다.`);
  return value;
}
function object(value: unknown): Record<string,unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError("INVALID_BACKEND_RESPONSE", "서버 응답 형식을 확인할 수 없습니다.");
  return value as Record<string,unknown>;
}
export function transactionFromActivity(entry: Activity): LiveTransaction {
  const confirmed = entry.proof_status === "confirmed" && entry.receipt?.status === 1 && ["deposit","issue","payment","return"].includes(entry.effect);
  const outgoing = ["payment","return"].includes(entry.effect);
  const fund = [...new Set(entry.funds.filter(f=>f.amount===null||f.amount>0).map(f => fundNames[f.fund as Fund] ?? (f.fund === "voucher_combined" ? "지원금" : "기타 재원")))].join(" · ") || "—";
  const programName=entry.program===0?"운영보전금":entry.program===1?"과태료 인센티브":"지원금";
  const title = entry.effect === "deposit" ? "주차 수익 정산" : entry.effect === "issue" ? `${programName} 수령` : entry.effect === "return" ? `${programName} 반납` : entry.action==="hold_claim"?`${programName} 청구 보류`:entry.action==="reject_claim"?`${programName} 청구 반려`:entry.effect === "payment" || entry.action === "execute_payment" ? `${purposeNames[entry.purpose ?? "other"] ?? "기타 비용"} 지급` : "지급 처리";
  const amount = confirmed && entry.amount !== null ? integer(entry.amount, "거래 금액") * (outgoing ? -1 : 1) : null;
  const status=entry.job_status==="PRECHECK_FAILED"?"사전 점검 거부":entry.proof_status==="reverted"?"실행 실패":entry.proof_status==="confirmed"&&entry.action==="hold_claim"?"보류":entry.proof_status==="confirmed"&&entry.action==="reject_claim"?"반려":statusNames[entry.proof_status]??"확인 필요";
  // tx_hash is the backend's receipt/Job reference, never a guessed event argument.
  const hash=entry.tx_hash&&/^0x[\da-f]{64}$/i.test(entry.tx_hash)?entry.tx_hash:null;
  return { id:entry.entry_key,title,amount,fund,direction:amount === null ? "none" : outgoing ? "out" : "in",status,hash,timestamp:entry.demo_timestamp,activity:entry };
}
export function snapshotFromResponses(buildingId: string, rawLedger: unknown, rawGovernance: unknown, rawActions: unknown): Snapshot {
  const ledger=object(rawLedger), governance=object(rawGovernance), actions=object(rawActions);
  if (ledger.building_id !== buildingId || governance.building_id !== buildingId || ledger.source !== "chain+database" || governance.source !== "chain" || !Array.isArray(ledger.balances) || !Array.isArray(actions.actions)) throw new ApiError("INVALID_BACKEND_RESPONSE", "조회한 건물과 데이터 출처를 확인할 수 없습니다.");
  const balances = {} as Balances;
  for (const name of Object.keys(fundNames) as Fund[]) {
    const value=ledger.balances.find(v => object(v).fund === name);
    const balance=object(value);
    if (balance.source !== "chain") throw new ApiError("INVALID_BACKEND_RESPONSE", "잔액 출처를 확인할 수 없습니다.");
    balances[name]=integer(balance.amount,"잔액");
  }
  const chainId=integer(ledger.chain_id,"체인");
  if (chainId !== 91342 || governance.chain_id !== chainId) throw new ApiError("CHAIN_MISMATCH", "조회 네트워크를 확인해 주세요.");
  integer(governance.owner_count,"주민 수"); integer(governance.demo_timestamp,"시연 시각");
  if(governance.total_weight!==undefined)integer(governance.total_weight,"전체 가중치");
  for (const value of [governance.current_proposal,governance.active_policy]) {
    if (value === null) continue;
    const p=object(value);
    if (typeof p.proposal_id !== "string" || !/^[1-9]\d*$/.test(p.proposal_id) || typeof p.voting_open !== "boolean") throw new ApiError("INVALID_BACKEND_RESPONSE", "투표 응답을 확인할 수 없습니다.");
    for (const name of ["votes","yes_count","deadline"]) integer(p[name],"투표");
    if(p.yes_weight!==undefined){integer(p.yes_weight,"찬성 가중치");if(governance.total_weight!==undefined&&(p.yes_weight as number)>(governance.total_weight as number))throw new ApiError("INVALID_BACKEND_RESPONSE","투표 가중치를 확인할 수 없습니다.");}
    // recordAgreement stores yes_count but leaves the individual on-chain vote count at zero.
    const individualVotes=p.decision_method === "onchain_votes" || (p.votes as number)>0;
    if ((p.yes_count as number) > (governance.owner_count as number) || (p.votes as number) > (governance.owner_count as number) || (individualVotes && (p.yes_count as number)>(p.votes as number)) || (!individualVotes && (p.yes_count as number)>0 && p.closed!==true)) throw new ApiError("INVALID_BACKEND_RESPONSE", "투표 집계를 확인할 수 없습니다.");
  }
  const activity=ledger.activity === null || ledger.activity === undefined ? null : object(ledger.activity);
  if (activity && !Array.isArray(activity.entries)) throw new ApiError("INVALID_BACKEND_RESPONSE", "거래 응답을 확인할 수 없습니다.");
  const entries=(activity?.entries ?? []) as Activity[];
  const transactions=entries.filter(entry => ["deposit","issue","payment","return"].includes(entry.effect) || ["execute_payment","issue_claim","convert_settlement","return_expired","hold_claim","reject_claim"].includes(entry.action)).map(transactionFromActivity);
  return {buildingId,balances,chainId,blockNumber:integer(ledger.block_number,"블록"),governance:governance as unknown as Governance,canWrite:actions.chain_writes_enabled === true && actions.actions.some(action => object(action).action === "vote"),transactions,hasMore:activity?.has_more === true};
}
export function decodePurpose(value: string): string {
  if (!/^0x[\da-f]{64}$/i.test(value)) return value;
  const bytes=new Uint8Array(value.slice(2).match(/../g)!.map(byte=>parseInt(byte,16)));
  const name=new TextDecoder().decode(bytes).replace(/\0+$/,"");
  return purposeNames[name] ?? name;
}
export function confirmedBenefits(snapshot:Snapshot):LiveTransaction[] {
  return snapshot.transactions.filter(item=>{
    if(item.direction!=="out"||item.activity.effect!=="payment"||item.amount===null)return false;
    const time=item.timestamp===null?null:new Date((item.timestamp+9*3600)*1000);
    const period=item.activity.period??(time?time.getUTCFullYear()*100+time.getUTCMonth()+1:null);
    return period===snapshot.governance?.demo_period;
  });
}
