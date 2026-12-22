import { policy, type DemoState } from "./model.ts";
import { voucherExpired, voucherTotal } from "./disbursement.ts";

/** Outstanding actions, independent of which screen has been visited. */
export function roleTasks(state: DemoState): Record<string, string[]> {
  const tasks: Record<string, string[]> = {};
  const add = (route: string, task: string) => {
    (tasks[route] ??= []).push(task);
  };
  const proposal = state.proposal;
  const required = proposal?.terms.requiredApprovals ?? policy.requiredApprovals;
  if (!proposal) add("representative", "개방 안건 등록");
  if (proposal?.status === "voting") {
    const expired = Date.parse(state.now) > Date.parse(proposal.closesAt);
    const pendingVotes = ["101", "102"].some((unit) => !proposal.votes[unit]);
    if (pendingVotes && !expired) add("resident", "개방 안건 투표");
    else add("representative", "투표 마감·결과 확정");
  }
  if (proposal?.status === "passed" && !state.settlement)
    add("platform", "주차 수익 정산 제출");
  if (state.settlement && !state.settlement.converted)
    add("console/bank-a", "정산 입금 확인·토큰 전환");
  if (proposal?.status === "passed" && state.settlement?.converted && !state.request)
    add("representative", "청소비 지급 요청");
  if (state.request && state.request.status !== "paid") {
    if (!state.request.serviceComplete || state.request.approvals.length < required)
      add("resident", "청소 완료 확인·지급 승인");
    else add("console/bank-a", "청소비 결제 실행");
  }

  const applications = state.subsidy?.applications ?? [];
  for (const app of applications) {
    if (app.status === "submitted")
      add("console/district", `${app.buildingLabel} 지원 신청 심사`);
    if (app.status === "approved" && !app.issued)
      add("console/bank-a", `${app.buildingLabel} 승인 운영보전금 발행`);
  }
  const operating = applications.filter((app) => app.program === "operating");
  const incentive = applications.filter((app) => app.program === "incentive");
  const issued = (program: typeof applications) =>
    program.some((app) => app.buildingId === "villa-1" && app.issued);
  if (state.request?.status === "paid" && !operating.length)
    add("platform", "운영보전금 개방 기록 제출");
  if (issued(operating) && operating.every((app) => app.status !== "submitted") && !incentive.length)
    add("platform", "인센티브 사용 실적 제출");

  const disbursements = state.disbursements ?? [];
  const expired = voucherExpired(state.now);
  const balance = voucherTotal(state.balances);
  if (!expired && issued(operating) && issued(incentive) && balance >= 120_000 &&
      !disbursements.some((d) => d.purpose === "parking-painting" && d.status !== "rejected"))
    add("representative", "주차장 도색비 지급 요청");
  for (const request of disbursements) {
    if (request.status === "paid" || request.status === "rejected") continue;
    if (!request.serviceComplete || request.approvals.length < required) {
      if (!expired) add("resident", `${request.purposeLabel} 완료 확인·지급 승인`);
    } else add("console/bank-a", `${request.purposeLabel} 결제 조건 확인·실행`);
  }
  if (balance > 0 && expired)
    add("console/district", "기한이 지난 운영보전금 반납");
  else if (balance > 0 && disbursements.some((d) => d.purpose === "parking-painting" && d.status === "paid"))
    add("console/operations", "운영보전금 반납을 위한 시연 날짜 변경");
  return tasks;
}
