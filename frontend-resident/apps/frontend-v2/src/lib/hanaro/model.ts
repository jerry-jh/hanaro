export type Fund = "parking_revenue" | "operating_voucher" | "incentive_voucher";
export type Balances = Record<Fund, number>;
export type Proposal = { proposal_id: string; deadline: number; votes: number; yes_count: number; decision_method?: "onchain_votes" | "representative_reported_agreement" | "unknown"; closed: boolean; passed: boolean; voting_open: boolean; rules: { purpose: string; scope: string; monthly_limit: number }[] | null };
export type Governance = { chain_id: number; demo_timestamp: number; demo_period: number; owner_count: number; caller_voting_eligible: boolean; current_proposal: Proposal | null; active_policy: Proposal | null };
export type Activity = { entry_key: string; action: string; effect: string; funds: { fund: string; amount: number | null }[]; amount: number | null; purpose: string | null; program: number | null; period:number|null; proof_status: string; tx_hash: string | null; demo_timestamp: number | null; business_id: string | null; business_kind: string | null; receipt: { status: number } | null; events: { contract: string; event: string }[]; unsupported: string[]; source:string };
export type LiveTransaction = { id: string; title: string; amount: number | null; fund: string; direction: "in" | "out" | "none"; status: string; hash: string | null; timestamp: number | null; activity: Activity };
export type Snapshot = { buildingId: string; balances: Balances; chainId: number; blockNumber: number; governance: Governance | null; canWrite: boolean; transactions: LiveTransaction[]; hasMore: boolean; source?: string; window?: {from:number;to:number;fullHistory:false}|null; publicEntries?: import("./public-ledger.ts").PublicLedger["entries"] };
export class ApiError extends Error { code: string; status: number; constructor(code: string, message: string, status = 0) { super(message); this.code=code; this.status=status; } }
export const fundNames: Record<Fund, string> = { parking_revenue:"수익금", operating_voucher:"운영보전금", incentive_voucher:"인센티브" };
export const purposeNames: Record<string,string> = { cleaning:"청소비", painting:"도색비", lighting:"조명비", other:"기타 비용" };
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
  const fund = entry.funds.map(f => fundNames[f.fund as Fund] ?? "기타 재원").join(" · ") || "—";
  const title = entry.effect === "deposit" ? "주차 수익 정산" : entry.effect === "issue" ? `${entry.program === 0 ? "운영보전금" : entry.program === 1 ? "인센티브" : "지원금"} 수령` : entry.effect === "return" ? "지원금 반납" : entry.effect === "payment" ? `${purposeNames[entry.purpose ?? "other"] ?? "기타 비용"} 지급` : "지급 처리";
  const amount = confirmed && entry.amount !== null ? integer(entry.amount, "거래 금액") * (outgoing ? -1 : 1) : null;
  return { id:entry.entry_key,title,amount,fund,direction:amount === null ? "none" : outgoing ? "out" : "in",status:statusNames[entry.proof_status] ?? "확인 필요",hash:entry.tx_hash,timestamp:entry.demo_timestamp,activity:entry };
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
  for (const value of [governance.current_proposal,governance.active_policy]) {
    if (value === null) continue;
    const p=object(value);
    if (typeof p.proposal_id !== "string" || !/^[1-9]\d*$/.test(p.proposal_id) || typeof p.voting_open !== "boolean") throw new ApiError("INVALID_BACKEND_RESPONSE", "투표 응답을 확인할 수 없습니다.");
    for (const name of ["votes","yes_count","deadline"]) integer(p[name],"투표");
    // recordAgreement stores yes_count but leaves the individual on-chain vote count at zero.
    const individualVotes=p.decision_method === "onchain_votes" || (p.votes as number)>0;
    if ((p.yes_count as number) > (governance.owner_count as number) || (p.votes as number) > (governance.owner_count as number) || (individualVotes && (p.yes_count as number)>(p.votes as number)) || (!individualVotes && (p.yes_count as number)>0 && p.closed!==true)) throw new ApiError("INVALID_BACKEND_RESPONSE", "투표 집계를 확인할 수 없습니다.");
  }
  const activity=ledger.activity === null || ledger.activity === undefined ? null : object(ledger.activity);
  if (activity && !Array.isArray(activity.entries)) throw new ApiError("INVALID_BACKEND_RESPONSE", "거래 응답을 확인할 수 없습니다.");
  const entries=(activity?.entries ?? []) as Activity[];
  const transactions=entries.filter(entry => ["deposit","issue","payment","return"].includes(entry.effect) || ["execute_payment","issue_claim","convert_settlement","return_expired"].includes(entry.action)).map(transactionFromActivity);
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
