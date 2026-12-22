import { getApiMode,modeHref } from "./api-mode";
// 기관 화면 목록 (사이드바 맨 위 기관 선택). href가 없으면 아직 없는 화면
// 시연 운영(/operator)은 진행자 전용: 목록에 넣지 않고 주소로만 들어감

export type OrgKey = "district" | "bank-a" | "bank-h" | "bank-c" | "bank-d" | "miyuol" | "bok" | "bank-b" | "vendor" | "operator";
export type Org = { key: OrgKey; name: string; mark: string; href: string | null };

export const ORGS: Org[] = [
  { key: "district", name: "구청", mark: "구", href: "/district" },
  { key: "bank-h", name: "은행 H", mark: "H", href: "/bank-h" },
  { key: "bank-c", name: "은행 C · 도색비 수취", mark: "C", href: null },
  { key: "bank-d", name: "은행 D · 조명비 수취", mark: "D", href: null },
  { key: "bank-a", name: "은행 A", mark: "A", href: "/bank-a" },
  { key: "miyuol", name: "미유올", mark: "미", href: "/miyuol" },
  { key: "bok", name: "한국은행", mark: "한", href: "/bok" },
  { key: "bank-b", name: "은행 B", mark: "B", href: "/bank-b" },
  { key: "vendor", name: "업체", mark: "업", href: "/vendor" },
];
const OPERATOR: Org = { key: "operator", name: "시연 운영", mark: "운", href: "/operator" };

export const orgOf = (key: OrgKey) => (key === "operator" ? OPERATOR : ORGS.find((o) => o.key === key)!);

// 마지막으로 연 기관 (이 브라우저에만 저장). / 로 들어오면 이 화면으로
const LAST_ORG_KEY = "console-last-org";
export function saveLastOrg(key: OrgKey) {
  if (!ORGS.some((o) => o.key === key)) return; // 시연 운영은 기억하지 않음
  try {
    localStorage.setItem(LAST_ORG_KEY, key);
  } catch {}
}
export function lastOrgHref() {
  try {
    const k = localStorage.getItem(LAST_ORG_KEY);
    const o = ORGS.find((x) => x.key === k && x.href);
    if (o) return modeHref(o.href!,getApiMode());
  } catch {}
  return modeHref("/district",getApiMode());
}
