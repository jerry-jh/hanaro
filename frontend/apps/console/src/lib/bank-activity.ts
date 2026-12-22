import type { ActivityEntry, AuditEntry, SettlementRef } from "./api";
import { ACTION_LABEL, BANK_HISTORY_ACTION_LABEL, FUND_LABEL, PROGRAM_LABEL, programKey } from "./labels";

export function bankActionLabel(action: string, program?: ActivityEntry["program"]) {
  if (action === "issue_claim") return program == null ? "지원금 발행" : `${PROGRAM_LABEL[programKey(program)]} 발행`;
  return BANK_HISTORY_ACTION_LABEL[action] ?? ACTION_LABEL[action] ?? "업무 기록";
}

const BANK_FUND_LABEL: Record<string, string> = {
  voucher_combined: "운영보전금·인센티브 합계",
  unallocated_budget_0: "운영보전금 미배정 예산",
  unallocated_budget_1: "과태료 연계 인센티브 미배정 예산",
};

export const bankFundLabel = (fund: string) => BANK_FUND_LABEL[fund] ?? FUND_LABEL[fund] ?? "기타 재원";

const SHARED_BUDGET_ACTIONS = new Set(["fund_budget_approve", "fund_budget", "return_budget_expired"]);

export function bankActivityRows<T extends ActivityEntry & { building: string }>(entries: T[]): T[] {
  const rows: T[] = [];
  const shared = new Map<string, number>();
  for (const row of entries) {
    if (!row.tx_hash || !SHARED_BUDGET_ACTIONS.has(row.action)) {
      rows.push(row);
      continue;
    }
    const key = row.tx_hash.toLowerCase();
    const index = shared.get(key);
    const common = { ...row, building: "구청 공통 예산" };
    if (index === undefined) {
      shared.set(key, rows.length);
      rows.push(common);
    } else if (rows[index].source !== "chain+database" && row.source === "chain+database") {
      rows[index] = common;
    }
  }
  return rows;
}

type AuditRecord = AuditEntry & { building: string };
export type BankAuditRow = Omit<AuditRecord, "actor_role" | "recorded_at"> & {
  actor_role: string | null;
  recorded_at: string | null;
  program?: ActivityEntry["program"];
  source: "chain" | "database";
};

export function bankAuditRows(records: AuditRecord[], entries: (ActivityEntry & { building: string })[]): BankAuditRow[] {
  const activity = new Map(entries.flatMap(row => row.tx_hash ? [[row.tx_hash.toLowerCase(), row] as const] : []));
  const recorded = new Set(records.flatMap(row => row.tx_hash ? [row.tx_hash.toLowerCase()] : []));
  const rows: BankAuditRow[] = records.map(row => {
    const entry = row.tx_hash ? activity.get(row.tx_hash.toLowerCase()) : undefined;
    return { ...row, building: entry?.building ?? row.building, program: entry?.program, source: "database" };
  });
  for (const [hash, entry] of activity) {
    if (recorded.has(hash) || !entry.receipt || !["confirmed", "reverted"].includes(entry.proof_status)) continue;
    rows.push({
      id: `chain:${hash}`,
      job_id: entry.job_id,
      actor_role: null,
      action: entry.action,
      outcome: entry.proof_status === "confirmed" ? "CONFIRMED" : "REVERTED",
      reason_code: entry.reason_code,
      tx_hash: entry.tx_hash,
      recorded_at: entry.block_timestamp == null ? null : new Date(entry.block_timestamp * 1000).toISOString(),
      building: entry.building,
      program: entry.program,
      details: { business_id: entry.request_id ?? entry.settlement_id ?? undefined },
      source: "chain",
    });
  }
  const at = (row: BankAuditRow) => row.recorded_at ? Date.parse(row.recorded_at) : 0;
  return rows.sort((a, b) => at(b) - at(a));
}

export function platformSettlements(settlements: SettlementRef[]) {
  return settlements.flatMap(({ settlement_id, read }) => {
    if (!read?.conversion_verified || !read.tx_hash) return [];
    const { period, operator_amount, net_amount, building_amount } = read.record;
    const source = read.settlement_evidence ? "chain+evidence" : read.source;
    if ((source !== "chain+evidence" && source !== "chain+database") || operator_amount == null) return [];
    return [{ settlement_id, period, operator_amount, net_amount, building_amount, tx_hash: read.tx_hash, source }];
  });
}
