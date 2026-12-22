/** Local expected scenario only. Never used as fallback for a real API response. */
export const latestScenario = {
  source: "local_expected_scenario",
  gross: 160_000, pgFee: 4_800, net: 155_200, building: 93_120, operator: 62_080,
  issued: { operating_voucher: 100_000, incentive_voucher: 40_000 },
  payments: [
    { purpose: "cleaning", from: "bankD", to: "bankF", fund: "parking_revenue", amount: 80_000 },
    { purpose: "painting", from: "bankA", to: "bankG", fund: "operating_voucher", amount: 100_000 },
    { purpose: "lighting", from: "bankA", to: "bankH", fund: "incentive_voucher", amount: 40_000 },
  ],
  // Building 3 pays the lighting vendor, and building 2 returns its own allocation.
  expiredReturn: { fund: "incentive_voucher", amount: 40_000 },
  remaining: { parking_revenue: 13_120, operating_voucher: 100_000, incentive_voucher: 0 },
} as const;
export function paymentBank(source: "ParkingRevenue" | "Voucher"): "bankD" | "bankA" {
  return source === "ParkingRevenue" ? "bankD" : "bankA";
}
