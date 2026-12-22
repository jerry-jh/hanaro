import type { LedgerResponse } from "./contract.ts";

export const fundLabels = { parking_revenue: "주차수익", operating_voucher: "운영보전금", incentive_voucher: "인센티브" } as const;
export type PublicLedger = {
  buildingId: string; chainId: number; blockNumber: number; source: "chain+database";
  balances: Record<keyof typeof fundLabels, number>;
  window: { from: number; to: number; fullHistory: false } | null;
  entries: { id: string; purpose: string; effect: string; amount: number | null; proof: string; source: string }[];
  hasMore: boolean;
};
const obj = (x: unknown): Record<string, unknown> => {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw new Error("INVALID_BACKEND_RESPONSE");
  return x as Record<string, unknown>;
};
const integer = (x: unknown): number => {
  if (typeof x !== "number" || !Number.isSafeInteger(x) || x < 0) throw new Error("INVALID_BACKEND_RESPONSE");
  return x;
};
/** Pick only public presentation fields; never render raw JSON, addresses or evidence. */
export function parsePublicLedger(raw: unknown, buildingId: string): PublicLedger {
  const value = obj(raw);
  if (value.building_id !== buildingId || value.chain_id !== 91342 || value.source !== "chain+database" || !Array.isArray(value.balances)) throw new Error("INVALID_BACKEND_RESPONSE");
  const balances = {} as PublicLedger["balances"];
  for (const fund of Object.keys(fundLabels) as (keyof typeof fundLabels)[]) {
    const rows = value.balances.map(obj).filter(b => b.fund === fund);
    if (rows.length !== 1 || rows[0].source !== "chain" || rows[0].unit !== "KRW") throw new Error("INVALID_BACKEND_RESPONSE");
    balances[fund] = integer(rows[0].amount);
  }
  const activity = value.activity == null ? null : obj(value.activity);
  if (activity && (activity.audience !== "public" || !Array.isArray(activity.entries) || activity.building_id !== buildingId || activity.chain_id !== 91342 || activity.block_number !== value.block_number || typeof activity.has_more !== "boolean")) throw new Error("INVALID_BACKEND_RESPONSE");
  const window = activity ? obj(activity.event_window) : null;
  if (window && (window.full_history !== false || integer(window.from_block) > integer(window.to_block))) throw new Error("INVALID_BACKEND_RESPONSE");
  const entries = ((activity?.entries ?? []) as unknown[]).map(rawEntry => {
    const e = obj(rawEntry);
    if (typeof e.entry_key !== "string" || !["none","deposit","payment","issue","return","budget_fund","budget_return"].includes(String(e.effect)) || !["confirmed","reverted","pending","missing_receipt","missing_event","database_only"].includes(String(e.proof_status)) || !["chain","database","chain+database"].includes(String(e.source))) throw new Error("INVALID_BACKEND_RESPONSE");
    const receipt = e.receipt == null ? null : obj(e.receipt);
    const amount = e.amount == null ? null : integer(e.amount);
    return { id: e.entry_key, purpose: ["cleaning","painting","lighting","other"].includes(String(e.purpose)) ? String(e.purpose) : "—", effect: String(e.effect), amount: e.proof_status === "confirmed" && receipt?.status === 1 ? amount : null, proof: String(e.proof_status), source: String(e.source) };
  });
  return { buildingId, chainId: 91342, blockNumber: integer(value.block_number), source: "chain+database", balances, entries, window: window ? { from: integer(window.from_block), to: integer(window.to_block), fullHistory: false } : null, hasMore: activity?.has_more === true };
}
export type PublicLedgerWire = LedgerResponse;
