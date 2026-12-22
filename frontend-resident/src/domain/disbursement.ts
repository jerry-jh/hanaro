import type { Balances, Movement } from "./model.ts";

/**
 * Scene 5: spending district vouchers. Two layers of conditions apply:
 * the district's voucher conditions (scope, expiry) and the residents' rule
 * (2 approvals + service confirmation). Voucher issuance (scenes 3·4) and the
 * expiry return are out of scope here.
 */

/** 시연 설정값: voucher conditions set by the district. */
export const voucherPolicy = {
  allowedScope: "주차장 유지·관리",
  expiresAt: "2026-12-31T23:59:59+09:00",
  expiresLabel: "2026-12-31",
  /** District approval numbers for each voucher (demo data, issued in scenes 3·4). */
  districtApprovals: {
    "operating-voucher": "DS-2026-10-OP-001",
    "incentive-voucher": "DS-2026-10-IN-001",
  },
} as const;

export type VoucherFund = keyof typeof voucherPolicy.districtApprovals;
/** Use order when both vouchers allow the purpose: operating subsidy first. */
export const voucherOrder: VoucherFund[] = [
  "operating-voucher",
  "incentive-voucher",
];

/** Purposes the representative can pick. Only scope decides if the district allows it. */
export const disbursementPurposes = {
  "parking-painting": {
    label: "주차장 도색",
    scope: "주차장 유지·관리",
    recipient: "vendor-painting",
    demoAmount: 120_000,
  },
  "water-purifier-rental": {
    label: "정수기 렌탈",
    scope: "생활 편의",
    recipient: "vendor-water",
    demoAmount: 20_000,
  },
} as const;
export type DisbursementPurpose = keyof typeof disbursementPurposes;

/** Registered vendor wallets at bank B. */
export const voucherRecipients: Record<string, string> = {
  "vendor-painting": "도색 업체 · 은행 B",
  "vendor-water": "정수기 렌탈 업체 · 은행 B",
};

export const isPurpose = (value: unknown): value is DisbursementPurpose =>
  typeof value === "string" && value in disbursementPurposes;

export const purposeAllowed = (purpose: DisbursementPurpose) =>
  disbursementPurposes[purpose].scope === voucherPolicy.allowedScope;

export const voucherExpired = (now: string) =>
  Date.parse(now) > Date.parse(voucherPolicy.expiresAt);

export const voucherTotal = (b: Balances) =>
  b.operatingVoucher + b.incentiveVoucher;

/** Split a payment across vouchers: operating first, then incentive. */
export function voucherSplit(b: Balances, amount: number) {
  const operating = Math.min(b.operatingVoucher, amount);
  return { operating, incentive: amount - operating };
}

/** Wallet movements for a split. Zero parts are left out. */
export function voucherMovements(split: {
  operating: number;
  incentive: number;
}): Movement[] {
  return [
    { fund: "operating-voucher" as const, kind: "payment" as const, amount: split.operating },
    { fund: "incentive-voucher" as const, kind: "payment" as const, amount: split.incentive },
  ].filter((m) => m.amount > 0);
}

/** Wallet movements when the remaining vouchers return to the district. */
export function returnMovements(split: {
  operating: number;
  incentive: number;
}): Movement[] {
  return voucherMovements(split).map((m) => ({ ...m, kind: "return" as const }));
}

/** District approval numbers for the vouchers a split uses. */
export function approvalsFor(split: { operating: number; incentive: number }) {
  return voucherOrder
    .filter((fund) =>
      fund === "operating-voucher" ? split.operating > 0 : split.incentive > 0,
    )
    .map((fund) => voucherPolicy.districtApprovals[fund])
    .join(" · ");
}
