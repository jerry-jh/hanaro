import type { Role } from "./model";
export const routeInfo: Record<
  string,
  { label: string; role: Role; group: string }
> = {
  console: { label: "전체 흐름", role: "observer", group: "시연 콘솔" },
  representative: {
    label: "건물 대표",
    role: "representative",
    group: "주민 서비스",
  },
  resident: { label: "거주민", role: "resident-101", group: "주민 서비스" },
  vault: { label: "공동금고", role: "observer", group: "주민 서비스" },
  platform: { label: "외부 플랫폼", role: "platform", group: "기관별 화면" },
  "console/bank-a": { label: "은행 A", role: "bank-a", group: "기관별 화면" },
  "console/bank-b": { label: "은행 B", role: "bank-b", group: "기관별 화면" },
  "console/central-bank": {
    label: "한국은행 역할",
    role: "central-bank",
    group: "기관별 화면",
  },
  "console/district": { label: "구청", role: "district", group: "기관별 화면" },
  "console/vendor": { label: "업체", role: "vendor", group: "기관별 화면" },
  "console/operations": {
    label: "시연 운영",
    role: "operator",
    group: "시연 관리",
  },
};
