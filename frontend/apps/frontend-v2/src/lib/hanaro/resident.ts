import type { Balances, Fund, Proposal } from "./model.ts";

export type ResidentUnit = "102" | "103" | "104";
export const residentTabs = [
  { id: "home", label: "홈", icon: "home" },
  { id: "funds", label: "자금 내역", icon: "vault" },
  { id: "vote", label: "투표", icon: "vote" },
] as const;
export type ResidentTab = typeof residentTabs[number]["id"];

export function residentDisplayText(value: string): string {
  return value.replace(/GIWA|Sepolia|Anvil|블록체인|블록|체인|해시|서버\s*DB|컨트랙트|탐색기|0x[\da-f]{6,}/gi, "—");
}

type Evidence = { source: "chain" | "database" | "chain+database"; tx_hash: string | null; block: number | null };
export type ResidentBallot = Evidence & { proposal_id: string; resident: ResidentUnit; support: boolean; recorded_at: string };
export type ResidentProposal = Proposal & Evidence & {
  registered_tx_hash: string | null;
  registered_block: number | null;
  my_ballot: ResidentBallot | null;
  ballots: Evidence & { in_favor: number; opposed: number };
  can_vote: boolean;
};
export type PaymentBenefit = Evidence & { request_id: string; purpose: string; amount: number; funds: Partial<Balances> };
type FundBenefit = Evidence & { paid_amount: number; household_share: number | null; unallocated_remainder: number | null };
export type ResidentSnapshot = Evidence & {
  building_id: string;
  resident: ResidentUnit;
  chain_id: number;
  block: number;
  demo_period: number;
  benefit_period?: number;
  balances: Balances;
  benefits: Evidence & {
    owner_count: number;
    complete: boolean;
    total_share: number | null;
    parking_fee_reduction: number | null;
    funds: Record<Fund, FundBenefit>;
    payments: PaymentBenefit[];
    formula: string;
  };
  maintenance_fee: (Evidence & { amount: number; evidence_reference: string }) | null;
  payable_amount: number | null;
  applied_fee_reduction: number | null;
  proposals: ResidentProposal[];
  active_policy_id: string | null;
  total_weight: number;
  has_older_proposals: boolean;
  event_window: { from_block: number; to_block: number };
};
