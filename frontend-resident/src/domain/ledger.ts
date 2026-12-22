import {
  initialState,
  type Balances,
  type BuildingFund,
  type DemoState,
  type Entry,
  type MovementKind,
} from "./model.ts";
import { programFund, programLabel, type SubsidyProgram } from "./subsidy.ts";

/** Scene 6: the building wallet by fund. Read-only views over DemoState. */
export const buildingFunds: BuildingFund[] = [
  "general",
  "operating-voucher",
  "incentive-voucher",
];

const balanceKey: Record<BuildingFund, keyof Balances> = {
  general: "buildingGeneral",
  "operating-voucher": "operatingVoucher",
  "incentive-voucher": "incentiveVoucher",
};

export function buildingBalance(balances: Balances, fund: BuildingFund) {
  return balances[balanceKey[fund]];
}

export interface FundLedger {
  fund: BuildingFund;
  opening: number;
  deposits: number;
  payments: number;
  returns: number;
  /** opening + deposits − payments − returns */
  balance: number;
}

/** Per-fund totals from posted entries. `opening` defaults to the session start. */
export function fundLedger(
  state: DemoState,
  opening: Balances = initialState().balances,
): FundLedger[] {
  const moves = state.entries
    .filter((e) => e.status === "posted")
    .flatMap((e) => e.movements ?? []);
  return buildingFunds.map((fund) => {
    const sum = (kind: MovementKind) =>
      moves
        .filter((m) => m.fund === fund && m.kind === kind)
        .reduce((total, m) => total + m.amount, 0);
    const start = buildingBalance(opening, fund);
    const deposits = sum("deposit");
    const payments = sum("payment");
    const returns = sum("return");
    return {
      fund,
      opening: start,
      deposits,
      payments,
      returns,
      balance: start + deposits - payments - returns,
    };
  });
}

/** Public ledger rows: posted money movements and rejected payment attempts. */
export function ledgerEntries(state: DemoState): Entry[] {
  return state.entries.filter(
    (e) =>
      (e.status === "posted" && !!e.legs?.length) ||
      (e.status === "rejected" && e.amount > 0),
  );
}

/** Signed change to the building wallet: + deposit, − payment or return. */
export function netAmount(entry: Entry): number {
  return (entry.movements ?? []).reduce(
    (total, m) => total + (m.kind === "deposit" ? m.amount : -m.amount),
    0,
  );
}

export interface VendorReceipt {
  /** Vendor name taken from the bank B issue leg, e.g. "청소 업체". */
  vendor: string;
  total: number;
  /** Transaction IDs of the payments, newest first. */
  txIds: string[];
}

/**
 * Deposits per vendor, split from the records. Balances keep one vendor total
 * (vendorGeneral); this reads the bank B issue leg of each posted payment.
 */
export function vendorReceipts(state: DemoState): VendorReceipt[] {
  const byVendor = new Map<string, VendorReceipt>();
  for (const e of state.entries) {
    if (e.status !== "posted") continue;
    for (const leg of e.legs ?? []) {
      if (leg.from !== "은행 B 발행") continue;
      const vendor = leg.to.replace(/ 일반 예금토큰$/, "");
      const row = byVendor.get(vendor) ?? { vendor, total: 0, txIds: [] };
      row.total += leg.amount;
      row.txIds.push(e.txHash ?? e.id);
      byVendor.set(vendor, row);
    }
  }
  return [...byVendor.values()];
}

/**
 * Rejections counted as '지급 거부': a payment broke a payment condition
 * (recipient, monthly limit, purpose scope, expiry). Approval-order and role
 * errors (e.g. SERVICE_INCOMPLETE, FORBIDDEN_ROLE) are not counted.
 */
export const paymentRuleCodes: readonly string[] = [
  "UNREGISTERED_RECIPIENT",
  "MONTHLY_LIMIT",
  "PURPOSE_NOT_ALLOWED",
  "VOUCHER_EXPIRED",
];

/** Scene 6 metrics, counted from the shared records (no fixed numbers). */
export function sceneMetrics(state: DemoState) {
  const rejected = state.entries.filter((e) => e.status === "rejected");
  const posted = state.entries.filter((e) => e.status === "posted");
  const withKind = (kind: MovementKind) =>
    posted.filter((e) => e.movements?.some((m) => m.kind === kind)).length;
  const deposits = withKind("deposit");
  const payments = withKind("payment");
  const returns = withKind("return");
  return {
    paymentRejected: rejected.filter((e) => paymentRuleCodes.includes(e.code))
      .length,
    /** '미지급 처리': subsidy held (minimum open spaces not met). */
    held: rejected.filter((e) => e.code === "MIN_OPEN_NOT_MET").length,
    incentivePaid: posted.filter((e) =>
      e.movements?.some(
        (m) => m.fund === "incentive-voucher" && m.kind === "deposit",
      ),
    ).length,
    subsidyRejected: rejected.filter((e) => e.code === "USAGE_BELOW_THRESHOLD")
      .length,
    deposits,
    payments,
    returns,
    monthly: deposits + payments + returns,
  };
}

/** Building wallet totals by kind: 적립(general deposits), 지원금(voucher deposits), 지출, 반납. */
export interface LedgerTotals {
  saved: number;
  subsidy: number;
  spent: number;
  returned: number;
}

function totalsOf(entries: Entry[]): LedgerTotals {
  const t: LedgerTotals = { saved: 0, subsidy: 0, spent: 0, returned: 0 };
  for (const e of entries) {
    if (e.status !== "posted") continue;
    for (const m of e.movements ?? []) {
      if (m.kind === "deposit") {
        if (m.fund === "general") t.saved += m.amount;
        else t.subsidy += m.amount;
      } else if (m.kind === "payment") t.spent += m.amount;
      else t.returned += m.amount;
    }
  }
  return t;
}

/** Totals over the whole session (the line under the key number). */
export function ledgerTotals(state: DemoState): LedgerTotals {
  return totalsOf(state.entries);
}

/**
 * Per-month totals, newest month first (YYYY-MM).
 * Deposits and payments count in the month they happened. An expiry return
 * counts in the month its voucher was issued (the demo month), even though the
 * return itself runs after the deadline. Record times stay as they are.
 */
export function monthlySummary(
  state: DemoState,
): ({ month: string } & LedgerTotals)[] {
  const months = new Map<string, LedgerTotals>();
  const add = (month: string, kind: keyof LedgerTotals, amount: number) => {
    const t = months.get(month) ?? { saved: 0, subsidy: 0, spent: 0, returned: 0 };
    t[kind] += amount;
    months.set(month, t);
  };
  // Oldest first, so the latest issue of each fund is known when its return comes.
  const issuedMonth = new Map<string, string>();
  for (const e of [...state.entries].reverse()) {
    if (e.status !== "posted") continue;
    const month = e.at.slice(0, 7);
    for (const m of e.movements ?? []) {
      if (m.kind === "deposit") {
        issuedMonth.set(m.fund, month);
        add(month, m.fund === "general" ? "saved" : "subsidy", m.amount);
      } else if (m.kind === "payment") add(month, "spent", m.amount);
      else add(issuedMonth.get(m.fund) ?? month, "returned", m.amount);
    }
  }
  return [...months.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([month, t]) => ({ month, ...t }));
}

export interface ProgramException {
  building: string;
  status: "보류" | "반려";
  code: string;
  amount: number;
}
export interface ProgramSummary {
  program: SubsidyProgram;
  label: string;
  approved: number;
  issued: number;
  used: number;
  returned: number;
  exceptions: ProgramException[];
}

/**
 * District view per program (operating subsidy, fine-linked incentive), from the records:
 * approvals, voucher issues (deposits), use (payments), returns, and held/rejected entries.
 */
export function programSummary(state: DemoState): ProgramSummary[] {
  const apps = state.subsidy?.applications ?? [];
  return (["operating", "incentive"] as const).map((program) => {
    const fund = programFund[program];
    const label = programLabel[program];
    const posted = state.entries.filter((e) => e.status === "posted");
    const moved = (kind: MovementKind) =>
      posted
        .flatMap((e) => e.movements ?? [])
        .filter((m) => m.fund === fund && m.kind === kind)
        .reduce((sum, m) => sum + m.amount, 0);
    const exceptions = state.entries
      .filter(
        (e) =>
          e.status === "rejected" &&
          e.fund === fund &&
          (e.code === "MIN_OPEN_NOT_MET" || e.code === "USAGE_BELOW_THRESHOLD"),
      )
      .map((e) => ({
        building:
          apps.find((a) => e.refs.includes(a.id))?.buildingLabel ?? "건물 미상",
        status: e.code === "MIN_OPEN_NOT_MET" ? ("보류" as const) : ("반려" as const),
        code: e.code,
        amount: e.amount,
      }));
    return {
      program,
      label,
      approved: posted
        .filter((e) => e.fund === fund && e.title === `${label} 지급 승인`)
        .reduce((sum, e) => sum + e.amount, 0),
      issued: moved("deposit"),
      used: moved("payment"),
      returned: moved("return"),
      exceptions,
    };
  });
}
