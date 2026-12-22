/** An external settlement system's confirmed result, reproduced as an explicit mock fixture. */
export const parkingSettlement = {
  id: "ST-2026-10-001",
  buildingId: "DEMO-BLDG-001",
  proposalId: "AG-2026-10-001",
  period: "2026-10",
  openSpaces: 5,
  soldSpaces: 4,
  pricePerSpace: 40_000,
  grossAmount: 160_000,
  pgFee: 4_800,
  netAmount: 155_200,
  platformShare: 62_080,
  buildingShare: 93_120,
  source: "mock",
} as const;
