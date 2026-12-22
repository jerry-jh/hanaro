// FE-2 transport policy, also applied before token providers or fetch can run.
export function readBarrier(method: string, path: string): string | null {
  if (method !== "GET" || /^\/v1\/jobs(?:\/|$)/.test(path)) return "READ_ONLY_MODE";
  if (/\/settlement(?:\/|\?|$)/.test(path)) return "SCHEMA_NOT_READY";
  return null;
}
export function readErrorMessage(code: string): string {
  if (code === "NOT_SUPPORTED") return "대응하는 API가 없어 미지원입니다. 예시 값으로 대체하지 않습니다.";
  return ({ UNAUTHENTICATED: "기관 인증 공급이 준비되지 않았습니다.", HTTP_401: "인증이 필요합니다.", HTTP_403: "역할 또는 건물 조회 권한이 없습니다.", ROLE_FORBIDDEN: "역할 조회 권한이 없습니다.", BUILDING_FORBIDDEN: "건물 조회 권한이 없습니다.", SCHEMA_NOT_READY: "정산 스키마 준비 중 · 운영 migration 0003 인수 전입니다.", READ_ONLY_MODE: "읽기 전용 · 거래 제출 및 Job 조회가 비활성화되어 있습니다.", HTTP_503: "서버 또는 체인 조회를 사용할 수 없습니다.", CHAIN_UNAVAILABLE: "체인 조회를 사용할 수 없습니다.", NETWORK_ERROR: "네트워크 또는 CORS 설정을 확인해 주세요.", INVALID_BACKEND_RESPONSE: "API 응답 형식을 확인해 주세요." } as Record<string,string>)[code] ?? code;
}
