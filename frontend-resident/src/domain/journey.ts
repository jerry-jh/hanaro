import type { DemoState } from "./model.ts";
import { voucherExpired } from "./disbursement.ts";

const applications = (state: DemoState, program: "operating" | "incentive") =>
  (state.subsidy?.applications ?? []).filter((app) => app.program === program);
const programDone = (state: DemoState, program: "operating" | "incentive") => {
  const rows = applications(state, program);
  return rows.some((app) => app.buildingId === "villa-1" && app.issued) &&
    rows.every((app) => app.status !== "submitted");
};

export function activeScene(state: DemoState): number {
  if (!state.proposal) return 0;
  if (state.proposal.status !== "passed") return 1;
  if (state.request?.status !== "paid") return 2;
  if (!programDone(state, "operating")) return 3;
  if (!programDone(state, "incentive")) return 4;
  if (!(state.disbursements ?? []).some((d) => d.purpose === "parking-painting" && d.status === "paid") ||
      state.balances.operatingVoucher + state.balances.incentiveVoucher > 0) return 5;
  return 6;
}

export function sceneAction(state: DemoState, scene: number): { label: string; href: string } {
  if (scene === 0) return {label: "장면 1 · 안건 등록하기", href: "/representative"};
  if (scene === 1) {
    if (!state.proposal) return {label: "건물 대표 · 안건 등록", href: "/representative"};
    if (state.proposal.status === "passed") return {label: "장면 2 · 정산 제출하기", href: "/platform#parking-settlement"};
    if (!state.proposal.votes["101"] || !state.proposal.votes["102"]) return {label: "거주민 · 안건 투표", href: "/resident"};
    return {label: "건물 대표 · 투표 마감·규칙 등록", href: "/representative"};
  }
  if (scene === 2) {
    if (!state.settlement) return {label: "외부 플랫폼 · 확정 정산 제출", href: "/platform#parking-settlement"};
    if (!state.settlement.converted) return {label: "은행 A · 입금 후 토큰 전환", href: "/console/bank-a#token-conversion"};
    if (!state.request) return {label: "건물 대표 · 청소비 지급 요청", href: "/representative"};
    if (state.request.status === "paid") return {label: "장면 3 · 개방 기록 제출", href: "/platform#opening-records"};
    if (!state.request.serviceComplete || state.request.approvals.length < (state.proposal?.terms.requiredApprovals ?? 2)) return {label: "거주민 · 완료 확인·지급 승인", href: "/resident"};
    return {label: "은행 A · 청소비 결제 실행", href: "/console/bank-a#cleaning-settlement"};
  }
  if (scene === 3 || scene === 4) {
    const program = scene === 3 ? "operating" : "incentive";
    const rows = applications(state, program);
    if (!rows.length) return {label: scene === 3 ? "외부 플랫폼 · 개방 기록 제출" : "외부 플랫폼 · 사용 실적 제출", href: scene === 3 ? "/platform#opening-records" : "/platform#usage-records"};
    if (rows.some((app) => app.status === "submitted")) return {label: "구청 · 지원 신청 심사", href: "/console/district#support-reviews"};
    if (!programDone(state, program)) return {label: "은행 A · 승인 금액 운영보전금 발행", href: "/console/bank-a#voucher-issuance"};
    return scene === 3 ? {label: "장면 4 · 사용 실적 제출", href: "/platform#usage-records"} : {label: "장면 5 · 도색비 지급 요청", href: "/representative"};
  }
  if (scene === 5) {
    const paid = (state.disbursements ?? []).some((d) => d.purpose === "parking-painting" && d.status === "paid");
    if (!paid) {
      const request = (state.disbursements ?? []).find((d) => d.purpose === "parking-painting" && ["requested", "verified"].includes(d.status));
      if (!request) return {label: "건물 대표 · 도색비 지급 요청", href: "/representative"};
      if (!request.serviceComplete || request.approvals.length < (state.proposal?.terms.requiredApprovals ?? 2)) return {label: "거주민 · 도색 완료 확인·지급 승인", href: "/resident"};
      return {label: "은행 A · 도색비 결제 실행", href: "/console/bank-a#voucher-payment"};
    }
    if (state.balances.operatingVoucher + state.balances.incentiveVoucher > 0) return voucherExpired(state.now)
      ? {label: "구청 · 남은 운영보전금 반납", href: "/console/district#voucher-return"}
      : {label: "시연 운영 · 기한 다음 날로 변경", href: "/console/operations#demo-time"};
  }
  return {label: "장면 6 · 공동금고·공개장부 확인", href: "/vault"};
}
