export type BankRole = `bank${"A" | "B" | "C" | "D" | "E" | "F" | "G" | "H"}`;
export type Bank = { id: BankRole; letter: string; name: string; role: string };
export type Building = { id: string; name: string; type: string; bank_role: BankRole; wallet: string };
export type Vendor = { id: string; name: string; bank_role: BankRole; address: string };
export type Deployment = {
  default_building_id: string;
  grant_issuer_address?: string | null;
  parking_bank_role?: BankRole;
  banks: Bank[];
  buildings: Building[];
  vendors: Vendor[];
};

export const RESIDENT_BUILDING = "building-2";
export const AGREEMENT_FINALIZED = "관리단 결의·위임으로 확정";
export const PLATFORM_SHORT_NAME = "플랫폼";
export const PLATFORM_NAME = `공유주차 ${PLATFORM_SHORT_NAME}`;

export const mockDeployment: Deployment = {
  default_building_id: RESIDENT_BUILDING,
  parking_bank_role: "bankD",
  banks: [
    { id: "bankA", letter: "A", name: "A은행", role: "미추홀구 구금고" },
    { id: "bankB", letter: "B", name: "B은행", role: `${PLATFORM_SHORT_NAME} 정산은행` },
    { id: "bankC", letter: "C", name: "C은행", role: "건물 1 · 아파트 관리단" },
    { id: "bankD", letter: "D", name: "D은행", role: "건물 2 · 빌라 관리단" },
    { id: "bankE", letter: "E", name: "E은행", role: "건물 3 · 주택 관리단" },
    { id: "bankF", letter: "F", name: "F은행", role: "청소업체 거래은행" },
    { id: "bankG", letter: "G", name: "G은행", role: "수선·도색업체 거래은행" },
    { id: "bankH", letter: "H", name: "H은행", role: "조명업체 거래은행" },
  ],
  buildings: [
    { id: "building-1", name: "건물 1", type: "아파트", bank_role: "bankC", wallet: "" },
    { id: "building-2", name: "건물 2", type: "빌라", bank_role: "bankD", wallet: "" },
    { id: "building-3", name: "건물 3", type: "주택", bank_role: "bankE", wallet: "" },
  ],
  vendors: [
    { id: "cleaningVendor", name: "청소업체", bank_role: "bankF", address: "" },
    { id: "paintingVendor", name: "수선·도색업체", bank_role: "bankG", address: "" },
    { id: "lightingVendor", name: "조명업체", bank_role: "bankH", address: "" },
  ],
};

export const bankRoute = (role: BankRole) => `bank-${role.slice(4).toLowerCase()}` as const;
export const isBankRole = (role: string): role is BankRole => /^bank[A-H]$/.test(role);
export const bankName = (role: string, banks: readonly Pick<Bank, "id" | "name">[]) =>
  banks.find(bank => bank.id === role)?.name ?? (isBankRole(role) ? `${role.slice(4)}은행` : role);
export const buildingLabel = (building: Pick<Building, "name" | "type" | "bank_role">, banks: readonly Pick<Bank, "id" | "name">[]) =>
  [building.name, building.type, bankName(building.bank_role, banks)].filter(Boolean).join(" · ");
