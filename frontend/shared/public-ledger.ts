export const fundLabels = { parking_revenue: "주차수익", operating_voucher: "운영보전금", incentive_voucher: "인센티브" } as const;

export type PublicLedgerPage = { offset: number; toBlock: number };
export type PublicLedger = {
  buildingId: string;
  chainId: number;
  blockNumber: number;
  source: "chain+database";
  balances: Record<keyof typeof fundLabels, number>;
  window: { from: number; to: number; fullHistory: false } | null;
  entries: PublicLedgerEntry[];
  offset: number;
  nextPage: PublicLedgerPage | null;
  hasMore: boolean;
};

type PublicLedgerEntry = {
  id: string;
  purpose: string;
  effect: string;
  amount: number | null;
  proof: string;
  blockNumber: number | null;
  txHash: string | null;
  timestamp?: number;
};

export const publicLedgerPurposeLabels = { cleaning: "청소비", painting: "도색비", lighting: "조명비", other: "기타 비용" };
const effectLabels = { none: "기록", deposit: "입금", payment: "지급", issue: "발행", return: "반납", budget_fund: "예산 충전", budget_return: "예산 반납" };
const proofLabels = { confirmed: "확정", reverted: "실패", pending: "처리 중", missing_receipt: "영수증 확인 필요", missing_event: "거래 증빙 확인 필요", database_only: "체인 기록 없음" };
const actionLabels = {
  approve_claim: "청구 승인",
  hold_claim: "청구 보류",
  reject_claim: "청구 반려",
  issue_claim: "지원금 수령",
  execute_payment: "비용 지급",
  convert_settlement: "주차수익 정산 전환",
  submit_settlement: "주차수익 정산 제출",
  submit_record: "운영 실적 제출",
  return_expired: "기한 경과 지원금 반납",
  return_budget_expired: "기한 경과 예산 반납",
  fund_budget_approve: "예산 지출 승인",
  fund_budget: "지원금 예산 충전",
  request_payment: "지급 요청",
  confirm_service: "용역 완료 확인",
  approve_payment: "지급 승인",
  propose_policy: "안건 등록",
  vote: "주민 투표",
  record_agreement: "주민 합의 기록",
  close_proposal: "안건 마감",
  apply_for_support: "지원 신청",
  enroll: "지원 사업 등록",
  advance_clock: "시연 시간 변경",
  chain_observation: "체인 이벤트 기록",
};

export function publicLedgerPath(buildingId: string, page?: PublicLedgerPage): string {
  const query = new URLSearchParams({ view: "public" });
  if (page) {
    query.set("offset", String(page.offset));
    query.set("to_block", String(page.toBlock));
  }
  return `v1/ledger/${encodeURIComponent(buildingId)}?${query}`;
}

const label = (labels: Record<string, string>, value: unknown) =>
  typeof value === "string" && Object.hasOwn(labels, value) ? labels[value] : undefined;

function object(x: unknown): Record<string, unknown> {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw new Error("INVALID_BACKEND_RESPONSE");
  return x as Record<string, unknown>;
}

function integer(x: unknown): number {
  if (typeof x !== "number" || !Number.isSafeInteger(x) || x < 0) throw new Error("INVALID_BACKEND_RESPONSE");
  return x;
}

function epochSeconds(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000
    ? value : undefined;
}

/** Project the anonymous response onto the fields shown by both public ledgers. */
export function parsePublicLedger(raw: unknown, buildingId: string, page?: PublicLedgerPage): PublicLedger {
  const value = object(raw);
  if (value.building_id !== buildingId || value.chain_id !== 91342 || value.source !== "chain+database" || !Array.isArray(value.balances)) throw new Error("INVALID_BACKEND_RESPONSE");
  const blockNumber = integer(value.block_number);
  const balances = {} as PublicLedger["balances"];
  for (const fund of Object.keys(fundLabels) as (keyof typeof fundLabels)[]) {
    const rows = value.balances.map(object).filter(b => b.fund === fund);
    if (rows.length !== 1 || rows[0].source !== "chain" || rows[0].unit !== "KRW") throw new Error("INVALID_BACKEND_RESPONSE");
    balances[fund] = integer(rows[0].amount);
  }
  const activity = value.activity == null ? null : object(value.activity);
  if (activity && (activity.audience !== "public" || !Array.isArray(activity.entries) || activity.building_id !== buildingId || activity.chain_id !== 91342 || activity.block_number !== blockNumber || typeof activity.has_more !== "boolean")) throw new Error("INVALID_BACKEND_RESPONSE");
  const window = activity ? object(activity.event_window) : null;
  if (window && (window.full_history !== false || integer(window.from_block) > integer(window.to_block))) throw new Error("INVALID_BACKEND_RESPONSE");
  const offset = activity ? integer(activity.offset) : 0;
  if (offset !== (page?.offset ?? 0) || (page && blockNumber !== page.toBlock)) throw new Error("INVALID_BACKEND_RESPONSE");
  const hasMore = (activity?.has_more_chain_entries ?? activity?.has_more) === true;
  const limit = activity ? integer(activity.limit) : 0;
  if (activity && limit === 0) throw new Error("INVALID_BACKEND_RESPONSE");
  const nextOffset = offset + limit;

  const entries: PublicLedgerEntry[] = [];
  for (const rawEntry of (activity?.entries ?? []) as unknown[]) {
    const e = object(rawEntry);
    const effect = label(effectLabels, e.effect);
    const proof = label(proofLabels, e.proof_status);
    if (typeof e.entry_key !== "string" || !effect || !proof || !["chain", "database", "chain+database"].some(source => source === e.source)) throw new Error("INVALID_BACKEND_RESPONSE");
    if (e.proof_status === "database_only") continue;
    const receipt = e.receipt == null ? null : object(e.receipt);
    const amount = e.amount == null ? null : integer(e.amount);
    const block = e.block_number ?? receipt?.block_number;
    const timestamp = epochSeconds(e.demo_timestamp) ?? epochSeconds(e.block_timestamp);
    entries.push({
      id: e.entry_key,
      purpose: label(publicLedgerPurposeLabels, e.purpose) ?? label(actionLabels, e.action) ?? "—",
      effect,
      amount: e.proof_status === "confirmed" && receipt?.status === 1 ? amount : null,
      proof,
      blockNumber: block == null ? null : integer(block),
      txHash: typeof e.tx_hash === "string" && /^0x[\da-f]{64}$/i.test(e.tx_hash) ? e.tx_hash : null,
      ...(timestamp === undefined ? {} : { timestamp }),
    });
  }
  entries.sort((left, right) => (right.blockNumber ?? -1) - (left.blockNumber ?? -1));

  return {
    buildingId, chainId: 91342, blockNumber, source: "chain+database", balances, entries, offset, hasMore,
    window: window ? { from: integer(window.from_block), to: integer(window.to_block), fullHistory: false } : null,
    nextPage: hasMore && nextOffset <= 1000 ? { offset: nextOffset, toBlock: blockNumber } : null,
  };
}
