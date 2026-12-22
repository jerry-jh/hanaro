import { parkingSettlement } from "./settlement.ts";

/** Scene 1 mock fixture: one proposal for virtual villa 1 (8 households). */
export const households = [
  "101",
  "102",
  "201",
  "202",
  "301",
  "302",
  "401",
  "402",
] as const;
export type Household = (typeof households)[number];
export type VoteChoice = "for" | "against";

/**
 * 시연 설정값 (demo setting, not a confirmed rule).
 * The real passing rule follows the Nov 7 version, which is not confirmed yet.
 * Until then a proposal passes with a majority: 5 or more of 8 households for.
 */
export const governancePolicy = {
  passThreshold: 5,
  passRuleLabel: "과반(5세대 이상) 찬성 · 시연 설정값",
  votingDays: 7,
} as const;

/** Proposal draft the representative registers. Numbers come from the settlement fixture. */
export const proposalDraft = {
  id: parkingSettlement.proposalId,
  title: "공유주차 개방과 수익·지원금 사용처",
  openSpaces: parkingSettlement.openSpaces,
  openHours: "매일 24시간",
  monthlyFee: parkingSettlement.pricePerSpace,
  recipient: "vendor-cleaning",
  recipientLabel: "청소 업체",
  supportMethod: "operating-voucher",
  subsidyUse: "주차장 도색",
} as const;

/**
 * Six households have voted before the live demo (4 for, 1 against, 1 not voted).
 * 101 and 102 vote live, so two more "for" votes give the target 6 / 1 / 1.
 */
export const seededVotes: Record<Household, VoteChoice | null> = {
  "101": null,
  "102": null,
  "201": "for",
  "202": "for",
  "301": "for",
  "302": "for",
  "401": "against",
  "402": null,
};
