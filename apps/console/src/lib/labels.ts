// 화면 문구와 표시 규칙. 데이터 아님 (데이터는 api.ts에서만 읽음)

import type { ClaimStatus, JobStatus, ProofStatus, ReasonCode } from "./api";

// 인천 미추홀구 법정동 (칩·그래프 순서)
export const DONGS = ["숭의동", "용현동", "학익동", "도화동", "주안동", "관교동", "문학동"] as const;
export type Dong = (typeof DONGS)[number];

// 화면은 op/inc, API는 program 0/1
export type Program = "op" | "inc";
export const PROGRAM_ID: Record<Program, 0 | 1> = { op: 0, inc: 1 };
export const programKey = (n: number): Program => (n === 0 ? "op" : "inc");

export const PROGRAM_LABEL: Record<Program, string> = {
  op: "운영보전금",
  inc: "과태료 연계 인센티브",
};
export const INCENTIVE_SOURCE = "재원: 불법 주정차 과태료 일부(제안)";
export const BUDGET_SOURCE: Record<Program, string> = {
  op: "구청 공유주차 지원 예산",
  inc: "불법 주정차 과태료 일부(제안)",
};

// 돈의 종류 (교수님 문서: 금액 옆에 표기)
export const MONEY = {
  op: "디지털바우처(운영보전금)",
  inc: "디지털바우처(과태료 연계 인센티브)",
  dt: "일반 예금토큰",
  cbdc: "기관용 디지털화폐",
} as const;
export const FUND_LABEL: Record<string, string> = {
  operating_voucher: MONEY.op,
  incentive_voucher: MONEY.inc,
  parking_revenue: MONEY.dt,
};

export const SUPPORT_LABEL: Record<string, string> = { op: "운영보전금", mgmt: "관리비 차감" };

// 심사 대상 월과 일정
export const REVIEW_PERIOD = 202610;
export const PERIODS = [202605, 202606, 202607, 202608, 202609, 202610];
export const monthOf = (period: number) => period % 100;
export const MONTHS = PERIODS.map((p) => `${monthOf(p)}월`);
export const SUBMIT_DEADLINE = "10.31";
export const REVIEW_DEADLINE = "11.10";

// 청구 상태 (API: Missing/Recorded/Held/Rejected/Approved/Issued)
export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  Missing: "미제출",
  Recorded: "실적 접수",
  Held: "보류",
  Rejected: "반려",
  Approved: "승인 완료",
  Issued: "발행 완료",
};

export const REASON_LABEL: Record<ReasonCode, string> = {
  CAPACITY_REDUCED: "최소 개방 요건 미달",
  USAGE_BELOW_THRESHOLD: "사용 실적 기준(80%) 미달",
  MANUAL_REVIEW: "직접 검토 필요",
};

// Job 상태 (6절)
export const JOB_PENDING: JobStatus[] = ["CREATED", "SIGNED", "SUBMITTED", "SUBMISSION_UNKNOWN"];
export const isJobPending = (s: JobStatus) => JOB_PENDING.includes(s);

export const PROOF_LABEL: Record<ProofStatus, string> = {
  confirmed: "증빙 확인",
  reverted: "실패 거래",
  pending: "확인 중",
  missing_receipt: "영수증 없음",
  missing_event: "이벤트 없음",
  database_only: "DB 기록만",
};

// 바우처 사용 조건 문구
export const SCOPE_LABEL: Record<string, string> = { PARKING_MAINTENANCE: "주차장 유지·관리" };
export const VOUCHER_RULE = {
  returnTo: "구청 지갑",
  order: "운영보전금 → 인센티브",
};

export const OFFICER = "공유주차팀 담당자";

// 숫자·날짜·해시 표시
export const won = (n: number) => n.toLocaleString("ko-KR");
export const pct = (r: number) => Math.round(r * 100);
export const shortHash = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;
// GIWA Sepolia 탐색기 (Blockscout). mock 해시는 실제 거래 없음
export const EXPLORER = "https://sepolia-explorer.giwa.io";
export const explorerTx = (h: string) => `${EXPLORER}/tx/${h}`;

// Unix 초 → "2026.12.31" (KST)
export function ymd(ts: number) {
  const d = new Date((ts + 9 * 3600) * 1000);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")}`;
}
// ISO 시각 → "11.10 14:05" (KST)
export function mdhm(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000);
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

// ───── 은행 A 화면 문구 ─────
export const BANK_OFFICER = "운영 담당자";
// 지급 목적 코드 (bytes32 원문) → 문구
export const PURPOSE_LABEL: Record<string, string> = {
  CLEANING: "청소비",
  PARKING_PAINTING: "주차장 도색",
  WATER_PURIFIER_RENTAL: "정수기 렌탈",
  LINE_REPAINT: "주차선 재도색",
  GATE_REPAIR: "차단기 수리",
  SPACE_MARKING: "주차면 표시 보수",
};
export const ACTION_LABEL: Record<string, string> = {
  approve_claim: "구청 승인",
  hold_claim: "구청 보류",
  reject_claim: "구청 반려",
  issue_claim: "바우처 발행",
  execute_payment: "지급 실행",
  convert_settlement: "정산 전환",
  submit_settlement: "정산 제출",
  submit_record: "실적 제출",
  deposit_confirmation: "입금 확인",
  return_expired: "기한 경과 반납",
  fund_budget_approve: "예산 승인",
  fund_budget: "예산 충전",
  request_payment: "지급 요청",
  close_proposal: "안건 마감",
  advance_clock: "시간 넘기기",
};
export const EFFECT_LABEL: Record<string, string> = {
  none: "기록",
  issue: "발행",
  payment: "지급",
  return: "반납",
  conversion: "전환",
  budget_fund: "예산 충전",
  budget_return: "예산 반납",
};
export const REJECT_LABEL: Record<string, string> = {
  RECIPIENT_NOT_ALLOWED: "등록되지 않은 수취인",
  PURPOSE_NOT_ALLOWED: "허용 범위 밖 사용처",
  VOUCHER_EXPIRED: "기한 경과",
  INSUFFICIENT_BALANCE: "잔액 부족",
  INSUFFICIENT_VOUCHER_BALANCE: "바우처 잔액 부족",
  MONTHLY_LIMIT_EXCEEDED: "월 한도 초과",
  ALREADY_PAID: "이미 지급",
};
export const OUTCOME_LABEL: Record<string, string> = {
  CONFIRMED: "확정",
  PRECHECK_FAILED: "사전 거절",
  REVERTED: "처리 실패",
  RECORDED: "DB 기록",
  DENIED: "권한 거부",
};
// Unix 초 → "11.10 14:05" / "14:05" (KST)
export const mdhmTs = (ts: number) => mdhm(new Date(ts * 1000).toISOString());

// ───── 미유올 화면 문구 ─────
export const MIYUOL_OFFICER = "정산 담당자";
export const periodLabel = (p: number) => `${Math.floor(p / 100)}년 ${p % 100}월`;
// 실적 값 이름 (12절 first/second)
export const RECORD_FIELDS: Record<Program, [string, string]> = {
  op: ["등록 면수", "최소 개방 면수"],
  inc: ["판매 면수", "개방 면수"],
};
export const SUBMIT_ERROR_LABEL: Record<string, string> = {
  SETTLEMENT_EVIDENCE_REQUIRED: "근거 식별자 없음",
  DUPLICATE_SETTLEMENT: "이미 제출한 정산 ID",
  SETTLEMENT_CONTENT_CONFLICT: "같은 ID에 다른 기간·금액",
  CLAIM_ALREADY_RECORDED: "이미 제출한 실적",
  INVALID_ACTION_PAYLOAD: "입력 형식 오류",
};
export const hmTs = (ts: number) => mdhmTs(ts).slice(6);
export const tsOfIso = (iso: string) => new Date(iso).getTime() / 1000;

// ───── 시연 운영 화면 문구 ─────
export const OPERATOR_OFFICER = "시연 진행자";
// 지표용 짧은 거부 사유
export const REJECT_SHORT: Record<string, string> = {
  RECIPIENT_NOT_ALLOWED: "미등록 업체",
  PURPOSE_NOT_ALLOWED: "허용 범위 밖",
  VOUCHER_EXPIRED: "기한 경과",
  MONTHLY_LIMIT_EXCEEDED: "월 한도 초과",
};
// Unix 초 → "2026.11.10 14:05" (KST)
export const ymdhm = (ts: number) => `${ymd(ts)} ${hmTs(ts)}`;
