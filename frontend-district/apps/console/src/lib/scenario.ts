/** Local expected scenario only. Never used as fallback for a real API response. */
export const latestScenario = {
  source: "local_expected_scenario",
  gross: 160_000, pgFee: 4_800, net: 155_200, building: 93_120, operator: 62_080,
  issued: { operating_voucher: 100_000, incentive_voucher: 40_000 },
  payments: [
    { purpose: "cleaning", from: "bankH", to: "bankB", fund: "parking_revenue", amount: 80_000 },
    { purpose: "painting", from: "bankA", to: "bankC", fund: "operating_voucher", amount: 100_000 },
    { purpose: "lighting", from: "bankA", to: "bankD", fund: "incentive_voucher", amount: 20_000 },
  ],
  expiredReturn: { fund: "incentive_voucher", amount: 20_000 },
  remaining: { parking_revenue: 13_120, operating_voucher: 0, incentive_voucher: 0 },
} as const;
export type BankRole = "bankH" | "bankA" | "bankB" | "bankC" | "bankD";
export function paymentBank(source: "ParkingRevenue" | "Voucher"): "bankH" | "bankA" {
  return source === "ParkingRevenue" ? "bankH" : "bankA";
}
