// mock 응답을 만드는 예시 재료. 실제 데이터 아님.
// api.ts의 mock 구현만 이 파일을 읽는다. 화면은 api.ts만 부른다.

export type FixtureBuilding = {
  dong: string;
  name: string;
  openStart: number; // 월초 개방 면수
  openMin: number; // 월중 최소 개방 면수
  sold: number; // 판매 면수 (인센티브 산정)
  support?: "op" | "mgmt"; // 건물 지원 방식 (관리단 결의·위임 확정 후 구청 접수). 없으면 운영보전금
  noIncentive?: boolean; // 사용 실적 미제출
};

// 지급 기준 (시연 설정값). mock의 support 응답 programs[].rule로 나감
export const FIXTURE_RULES = {
  op: { minOpen: 1, perSpace: 20_000 },
  inc: { threshold: 0.8, perSold: 10_000 },
};

// 장표의 주요 건물 3개. 기존 목업 금액과 건물별 예시 기록을 유지한다.
export const BUILDINGS: FixtureBuilding[] = [
  { dong: "용현동", name: "건물 2 · 빌라", openStart: 5, openMin: 5, sold: 4 },
  { dong: "학익동", name: "건물 3 · 주택", openStart: 5, openMin: 3, sold: 0, noIncentive: true },
  { dong: "주안동", name: "건물 1 · 아파트", openStart: 10, openMin: 10, sold: 6, support: "mgmt" },
];

// 운영보전금은 지원 방식이 운영보전금인 건물만, 인센티브는 사용 실적을 낸 건물만
export const fixtureEligible = (b: FixtureBuilding, p: "op" | "inc") =>
  p === "op" ? (b.support ?? "op") === "op" : !b.noIncentive;

export const REVIEW_PERIOD = 202610;
export const PRIOR_PERIODS = [202605, 202606, 202607, 202608, 202609];

// 10월 시작 상태 (시연 시계 11.10)
// 시연 장면 건물: 건물 2(승인), 건물 3(보류), 건물 1(반려). 미유올 실적 제출 전으로 시작
export const DEMO_BUILDINGS = [0, 1, 2];
const p2 = (n: number) => String(n).padStart(2, "0");
export const recordSubmittedAt = (i: number) => `2026-10-31T${p2(9 + (i % 8))}:${p2((i * 7) % 60)}:00+09:00`;
export const reviewedAt = (i: number) => `2026-11-09T${p2(10 + (i % 7))}:${p2((i * 11) % 60)}:00+09:00`;

// 5~9월 동별 충족률(%) — 예시 값. 어느 건물이 충족했는지는 달마다 돌아가며 정함
const PRIOR_RATE: Record<"op" | "inc", Record<string, number[]>> = {
  op: {
    숭의동: [100, 100, 75, 100, 100],
    용현동: [75, 100, 75, 75, 100],
    학익동: [67, 100, 67, 67, 100],
    도화동: [100, 100, 100, 50, 100],
    주안동: [80, 100, 80, 80, 60],
    관교동: [100, 100, 100, 100, 100],
    문학동: [100, 50, 100, 50, 100],
  },
  inc: {
    숭의동: [75, 50, 75, 50, 75],
    용현동: [100, 75, 75, 100, 75],
    학익동: [50, 100, 0, 50, 50],
    도화동: [50, 100, 50, 50, 100],
    주안동: [67, 50, 67, 50, 67],
    관교동: [100, 100, 100, 100, 100],
    문학동: [50, 50, 0, 50, 50],
  },
};

export function priorMet(program: "op" | "inc", bIdx: number, mi: number) {
  const b = BUILDINGS[bIdx];
  const same = BUILDINGS.map((x, i) => (x.dong === b.dong && fixtureEligible(x, program) ? i : -1)).filter((i) => i >= 0);
  const n = same.length;
  const k = Math.round((PRIOR_RATE[program][b.dong][mi] / 100) * n);
  const pos = same.indexOf(bIdx);
  return (pos - (mi % n) + n) % n < k;
}

// 운영보전금 조건 (시연 설정값)
export const VOUCHER_SCOPE = "PARKING_MAINTENANCE"; // 허용 범위 코드
export const VOUCHER_EXPIRY = Date.UTC(2026, 11, 31, 14, 59, 59) / 1000; // 2026.12.31 23:59:59 KST

// 구청 미배정 예산 (프로그램 전체, 건물 잔액과 별도)
export const UNALLOCATED_BUDGET = { op: 4_500_000, inc: 1_570_000 };

// 시연 시계(DemoClock) 시작 값: 2026.11.10 00:00 KST. 시연 운영 화면의 advance_clock으로만 바뀜
export const CLOCK_START = Date.UTC(2026, 10, 9, 15, 0, 0) / 1000;
// 기한 다음 날 2027.01.01 00:00 KST
export const EXPIRY_NEXT_DAY = Date.UTC(2026, 11, 31, 15, 0, 0) / 1000;
// 새로 처리한 거래 사이 간격 (시연 날짜의 미리 넣은 마지막 거래 뒤로 5분씩)
export const TX_STEP = 5 * 60;

// 9월분 운영보전금은 10월에 대부분 씀 (업체 지급). 일부 건물만 조금 남김
export const octoberKeep = (bIdx: number, total: number) => (bIdx % 3 === 2 ? Math.min(total, 20_000 * (1 + (bIdx % 2))) : 0);
export const OCT_VENDORS = ["수선·도색업체", "청소업체", "차단기 업체", "주차면 표시 업체"];

// ───────── 월말 정산 (미유올 → 은행 A 전환) ─────────
// 월정액 4만 원 × 판매 면수 = gross. PG 3% 뺀 순액의 60%가 건물 몫 (건물 2: 160,000 → 93,120)
export const MONTHLY_FEE = 40_000;
export const PG_RATE = 0.03;
export const BUILDING_SHARE = 0.6;
// 10월 정산 상태: 건물 2는 미유올 제출 전, 나머지는 전환 완료
export const SETTLEMENT_STAGE: Record<number, "draft" | "deposited"> = { 0: "draft" };
// 미유올 정산 제출 시각 (11.01 아침, 건물마다 2분씩)
export const settlementSubmittedAt = (i: number) => `2026-11-01T09:${p2(i * 2)}:00+09:00`;
// 10월 정산 전 일반 예금토큰 잔액 (예시 값). 건물 2은 0 → 전환 93,120 → 청소비 80,000 → 13,120
export const parkingBase = (bIdx: number) => (bIdx === 0 ? 0 : Math.round((30_000 + bIdx * 4_100 + BUILDINGS[bIdx].openStart * 12_000) / 10) * 10);

// ───────── 건물 지급 요청 (주민 승인 끝난 요청. 은행 A가 실행) ─────────
export type RequestFixture = {
  building: number;
  id: number; // 건물별 request_id
  purpose: string; // 목적 코드 (bytes32 원문)
  vendor: string;
  amount: number;
  source: 0 | 1; // 0 주차 수익(일반 예금토큰) / 1 운영보전금
  created: string; // ISO (KST)
  paidAt?: string; // 이미 지급된 요청
};
// 요청은 생성 날짜가 시연 시계 날짜 이하일 때만 보임
export const REQUESTS: RequestFixture[] = [
  { building: 0, id: 1, purpose: "CLEANING", vendor: "청소업체", amount: 80_000, source: 0, created: "2026-11-10T14:05:00+09:00" },
  { building: 0, id: 2, purpose: "PARKING_PAINTING", vendor: "수선·도색업체", amount: 120_000, source: 1, created: "2026-11-10T13:20:00+09:00" },
  { building: 0, id: 3, purpose: "WATER_PURIFIER_RENTAL", vendor: "정수기 렌탈 업체", amount: 30_000, source: 1, created: "2026-11-10T11:10:00+09:00" },
];
// 허용 범위 '주차장 유지·관리'에 드는 목적 코드
export const IN_SCOPE = ["CLEANING", "PARKING_PAINTING", "LINE_REPAINT", "GATE_REPAIR", "SPACE_MARKING"];
// 모바일(건물 대표) 쪽 사전 거절 기록 (예시 데이터): 투표로 정하지 않은 업체로 지급 요청 (교수님 문서 장면 2 거부)
export const MOBILE_REJECTS = [
  { building: 0, action: "request_payment", purpose: "CLEANING", vendor: "미등록 업체", amount: 50_000, source: 0 as const, at: "2026-11-10T13:50:00+09:00", code: "RECIPIENT_NOT_ALLOWED" },
];
// 모바일 쪽 안건 #1 (예시 데이터). 주민 8명, 가중치 1. true 찬성 / false 반대 / null 미투표
export const PROPOSAL = {
  id: 1,
  created: "2026-10-08T10:00:00+09:00",
  deadline: "2026-10-15T18:00:00+09:00",
  votes: [true, true, true, true, true, true, false, null] as (boolean | null)[],
};
// 주민 승인 규칙의 월 한도 (주차 수익 지급)
export const MONTHLY_LIMIT: Record<number, number> = { 0: 80_000 };

// ───────── 결제 계정 (기관용 디지털화폐, 시연 설정값). 한국은행 역할이 10.01에 배정 ─────────
export const CBDC_OPENING = { at: "2026-10-01T09:00:00+09:00", amount: 15_000_000 }; // 은행 A
export const CBDC_OPENING_B = { at: "2026-10-01T09:00:00+09:00", amount: 8_000_000 }; // 은행 B

// ───────── 업체 예금토큰 계정의 Mock 시작 잔액 ─────────
export const VENDORS = [
  { name: "청소업체", bank: "bankF", opening: 240_000 },
  { name: "수선·도색업체", bank: "bankG", opening: 380_000 },
  { name: "조명업체", bank: "bankH", opening: 0 },
  { name: "차단기 업체", bank: "bankG", opening: 150_000 },
  { name: "주차면 표시 업체", bank: "bankG", opening: 90_000 },
  { name: "정수기 렌탈 업체", bank: undefined, opening: 60_000 },
] as const;

// 모의 해시 (같은 입력이면 같은 값)
export function fakeHash(seed: string) {
  let h1 = 0x811c9dc5;
  let h2 = 0x1b873593;
  for (const c of seed) {
    h1 = Math.imul(h1 ^ c.charCodeAt(0), 16777619);
    h2 = Math.imul(h2 ^ c.charCodeAt(0), 2246822507);
  }
  const mix = (h: number) => {
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  };
  h1 = mix(h1 ^ h2);
  h2 = mix(h2 + h1);
  let hex = "";
  let a = h1;
  let b = h2;
  for (let i = 0; i < 8; i++) {
    a = mix(a + 0x9e3779b9 + i);
    b = mix(b ^ a);
    hex += (b >>> 0).toString(16).padStart(8, "0");
  }
  return `0x${hex}`;
}

// 미유올 일별 개방 면수 (10월 31일). 최소 개방이 줄어든 건물은 중순에 며칠 줄어듦
export function dailyOpen(b: { openStart: number; openMin: number }, seed: number) {
  const days = Array.from({ length: 31 }, () => b.openStart);
  if (b.openMin < b.openStart) {
    const from = 10 + (seed % 6);
    for (let i = from; i < from + 6; i++) days[i] = b.openMin;
    if (b.openStart - b.openMin > 1) days[from - 1] = days[from + 6] = b.openMin + 1;
  }
  return days;
}
