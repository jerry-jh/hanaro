import type { ApiMode } from "./api-mode";

export function isAnonymousLedgerRead(path: string): boolean {
  return /^\/v1\/ledger\/[^/?]+\?view=public(?:&offset=\d+&to_block=\d+)?$/.test(path);
}

export function headerWriteStatus(mode: ApiMode, loaded: boolean, writesEnabled: boolean): string | null {
  if (mode === "http") return loaded ? `Real · ${writesEnabled ? "체인 쓰기 가능" : "읽기 전용"}` : "Real";
  return loaded && !writesEnabled ? "체인 쓰기 꺼짐" : null;
}

const roles = {
  "/district": "district", "/platform": "platform", "/miyuol": "platform",
  "/bok": "centralBank", "/vendor": "vendor", "/operator": "operator",
} as const;

export function institutionRole(path: string): string | undefined {
  const route = path.replace(/\/$/, "");
  const bank = /^\/bank-([a-h])$/.exec(route);
  if (bank) return `bank${bank[1].toUpperCase()}`;
  return Object.hasOwn(roles, route) ? roles[route as keyof typeof roles] : undefined;
}
export function readErrorMessage(code: string): string {
  if (code === "NOT_SUPPORTED") return "대응하는 API가 없어 미지원입니다. 예시 값으로 대체하지 않습니다.";
  return ({ UNAUTHENTICATED: "기관 인증 공급이 준비되지 않았습니다.", HTTP_401: "인증이 필요합니다.", HTTP_403: "역할 또는 건물 조회 권한이 없습니다.", ROLE_FORBIDDEN: "역할 조회 권한이 없습니다.", BUILDING_FORBIDDEN: "건물 조회 권한이 없습니다.", SCHEMA_NOT_READY: "정산 스키마 준비 중 · 운영 migration 0003 인수 전입니다.", READ_ONLY_MODE: "읽기 전용 · 거래 제출 및 요청 조회가 비활성화되어 있습니다.", HTTP_503: "서버 또는 체인 조회를 사용할 수 없습니다.", CHAIN_UNAVAILABLE: "체인 조회를 사용할 수 없습니다.", NETWORK_ERROR: "네트워크 또는 CORS 설정을 확인해 주세요.", INVALID_BACKEND_RESPONSE: "API 응답 형식을 확인해 주세요." } as Record<string,string>)[code] ?? code;
}
