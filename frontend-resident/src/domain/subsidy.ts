import { voucherPolicy } from "./disbursement.ts";

/**
 * Scenes 3·4: district subsidies paid as digital vouchers.
 * The platform submits records, the district reviews them against the rules
 * below, and bank A issues an approved amount as a voucher to the building wallet.
 * Amounts and thresholds follow the scenario's '지급 조건' table.
 */

/** 시연 설정값 unless noted. */
export const subsidyPolicy = {
  /** 지원 기준표: operating subsidy per open space, minimum open spaces. */
  operatingPerSpace: 20_000,
  minOpenSpaces: 5,
  /** Fine-linked incentive: per sold space, usage rate threshold (decided 11/14). */
  incentivePerSoldSpace: 10_000,
  usageThresholdPercent: 80,
  incentiveSource: "불법 주정차 과태료 일부(제안)",
  /** District budget at session start (demo liquidity setting). */
  districtBudget: 1_000_000,
  returnWallet: "구청 지갑",
} as const;

interface BuildingRecord {
  label: string;
  registeredSpaces: number;
  /** Fewest open spaces during the month. */
  minOpenInPeriod: number;
  /** Spaces sold to monthly users. Missing = no usage record. */
  soldSpaces?: number;
}
/** Buildings in the demo data. Only villa 1 has a building wallet in this demo. */
export const subsidyBuildings = {
  "villa-1": {
    label: "가상 빌라 1동",
    registeredSpaces: 5,
    minOpenInPeriod: 5,
    soldSpaces: 4,
  },
  "villa-2": {
    label: "가상 빌라 2동",
    registeredSpaces: 5,
    minOpenInPeriod: 3,
  },
  "apt-1": {
    label: "가상 아파트 1동",
    registeredSpaces: 10,
    minOpenInPeriod: 10,
    soldSpaces: 6,
  },
} satisfies Record<string, BuildingRecord>;
export type SubsidyBuilding = keyof typeof subsidyBuildings;
const building = (id: string): BuildingRecord | undefined =>
  (subsidyBuildings as Record<string, BuildingRecord>)[id];
export const walletBuilding: SubsidyBuilding = "villa-1";

export type SubsidyProgram = "operating" | "incentive";
/** Subsidy status, requirements 6.2: SUBMITTED → APPROVED / HELD / REJECTED. */
export type SubsidyStatus = "submitted" | "approved" | "held" | "rejected";
export type SubsidyCode = "MIN_OPEN_NOT_MET" | "USAGE_BELOW_THRESHOLD";

export interface SubsidyApplication {
  id: string;
  program: SubsidyProgram;
  buildingId: string;
  buildingLabel: string;
  /** Record the district checks, e.g. "10월 최소 3면 개방". */
  basis: string;
  /** Spaces used to compute the amount. */
  spaces: number;
  amount: number;
  status: SubsidyStatus;
  reasonCode?: SubsidyCode;
  approvalId?: string;
  issued: boolean;
}

export interface SubsidyState {
  /** District budget (district's general deposit token, demo setting). */
  districtBudget: number;
  /** Total returned to the district after voucher expiry. */
  returned: number;
  applications: SubsidyApplication[];
}

export function subsidyStateOf(subsidy?: SubsidyState): SubsidyState {
  return subsidy ?? {
    districtBudget: subsidyPolicy.districtBudget,
    returned: 0,
    applications: [],
  };
}

export const programFund = {
  operating: "operating-voucher",
  incentive: "incentive-voucher",
} as const satisfies Record<SubsidyProgram, keyof typeof voucherPolicy.districtApprovals>;

export const programLabel: Record<SubsidyProgram, string> = {
  operating: "운영보전금",
  incentive: "과태료 연계 인센티브",
};

/** Usage rate in percent: sold spaces ÷ open spaces. */
export const usageRate = (b: BuildingRecord) =>
  Math.round(((b.soldSpaces ?? 0) / b.registeredSpaces) * 100);

/** Scene 3 step 1: October open records from the platform. */
export function openRecordApplications(): SubsidyApplication[] {
  return (["villa-1", "villa-2"] as const).map((id) => {
    const b = subsidyBuildings[id];
    return {
      id: `GR-2026-10-OP-${id.toUpperCase()}`,
      program: "operating",
      buildingId: id,
      buildingLabel: b.label,
      basis:
        b.minOpenInPeriod >= b.registeredSpaces
          ? `10월 개방 유지 · ${b.registeredSpaces}면`
          : `10월 최소 ${b.minOpenInPeriod}면 개방 · 등록 ${b.registeredSpaces}면`,
      spaces: b.registeredSpaces,
      amount: b.registeredSpaces * subsidyPolicy.operatingPerSpace,
      status: "submitted",
      issued: false,
    };
  });
}

/** Scene 4 step 1: October usage records (sold ÷ open spaces). */
export function usageRecordApplications(): SubsidyApplication[] {
  return (["villa-1", "apt-1"] as const).map((id) => {
    const b: BuildingRecord = subsidyBuildings[id];
    const sold = b.soldSpaces ?? 0;
    return {
      id: `GR-2026-10-IN-${id.toUpperCase()}`,
      program: "incentive",
      buildingId: id,
      buildingLabel: b.label,
      basis: `10월 사용 실적 ${usageRate(b)}% (판매 ${sold}면 ÷ 개방 ${b.registeredSpaces}면)`,
      spaces: sold,
      amount: sold * subsidyPolicy.incentivePerSoldSpace,
      status: "submitted",
      issued: false,
    };
  });
}

/** District rule check. Returns the hold/reject code and message, or null when it passes. */
export function reviewFailure(
  app: SubsidyApplication,
): { status: "held" | "rejected"; code: SubsidyCode; message: string } | null {
  const b = building(app.buildingId);
  if (!b) return null;
  if (app.program === "incentive") {
    const rate = usageRate(b);
    if (rate < subsidyPolicy.usageThresholdPercent)
      return {
        status: "rejected",
        code: "USAGE_BELOW_THRESHOLD",
        message: `사용 실적 기준(${subsidyPolicy.usageThresholdPercent}%) 미달이에요. 사용 실적 ${rate}%라 대상에서 제외했어요.`,
      };
    return null;
  }
  if (b.minOpenInPeriod < subsidyPolicy.minOpenSpaces)
    return {
      status: "held",
      code: "MIN_OPEN_NOT_MET",
      message: `최소 개방 요건 미달이에요. 10월 중 ${b.minOpenInPeriod}면으로 줄어 기준 ${subsidyPolicy.minOpenSpaces}면에 못 미쳐 지급을 보류했어요.`,
    };
  return null;
}

/** District approval number for an approved application. */
export const approvalIdFor = (program: SubsidyProgram) =>
  voucherPolicy.districtApprovals[programFund[program]];
