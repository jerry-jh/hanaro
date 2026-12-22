import { PLATFORM_NAME, bankRoute, type Bank } from "../../../../shared/deployment";
import { getApiMode, modeHref } from "./api-mode";

export type BankOrg = `bank-${"a" | "b" | "c" | "d" | "e" | "f" | "g" | "h"}`;
export type OrgKey = "district" | BankOrg | "miyuol" | "bok" | "vendor" | "operator";
export type Org = { key: OrgKey; name: string; mark: string; href: string };
const institutions: Org[] = [
  { key: "district", name: "미추홀구청", mark: "구", href: "/district" },
  { key: "miyuol", name: PLATFORM_NAME, mark: "플", href: "/platform" },
  { key: "bok", name: "한국은행", mark: "한", href: "/bok" },
  { key: "vendor", name: "업체", mark: "업", href: "/vendor" },
];
const operator: Org = { key: "operator", name: "시연 운영", mark: "운", href: "/operator" };

export function organizations(banks: Bank[] = []): Org[] {
  return [...institutions, ...banks.map(bank => {
    const key = bankRoute(bank.id) as BankOrg;
    return { key, name: `${bank.name} · ${bank.role}`, mark: bank.letter, href: `/${key}` };
  })];
}

export function orgOf(key: OrgKey, orgs: Org[]): Org {
  return key === "operator" ? operator : orgs.find(org => org.key === key) ??
    { key, name: "은행", mark: key.slice(-1).toUpperCase(), href: `/${key}` };
}

const LAST_ORG_KEY = "console-last-org";
export function saveLastOrg(key: OrgKey) {
  if (key === "operator") return;
  try {
    localStorage.setItem(LAST_ORG_KEY, key);
  } catch {}
}
export function lastOrgHref() {
  try {
    const key = localStorage.getItem(LAST_ORG_KEY);
    const institution = institutions.find(org => org.key === key);
    if (institution) return modeHref(institution.href, getApiMode());
    if (key && /^bank-[a-h]$/.test(key)) {
      return modeHref(`/${key}`, getApiMode());
    }
  } catch {}
  return modeHref("/district", getApiMode());
}
