"use client";

// 은행 A 화면 공통 조각: 처리할 업무 목록, 은행 간 결제 경로, 지급 요청 상태

import type { ReactNode } from "react";
import { PLATFORM_SHORT_NAME } from "../../../../../shared/deployment";
import { Badge, JobButton, JobLine, Route as CommonRoute } from "@/components/common";
import { getApiMode } from "@/lib/api-mode";
import type { Interbank } from "@/lib/interbank";
import { isRunning, type UiJob } from "@/lib/jobs";
import { bankFundLabel } from "@/lib/bank-activity";
import { INCENTIVE_SOURCE, MONEY, PROGRAM_LABEL, SCOPE_LABEL, paymentPurposeLabel, periodLabel, reasonLabel, tsOfIso, won, ymd } from "@/lib/labels";
import { canAttemptWithMissingApprovals, useBank, type Issue, type PayReq, type Settle } from "@/lib/bank-store";

export type TaskKind = "issue" | "payment" | "settlement";
export type Task = {
  key: string;
  kind: TaskKind;
  at: number | null;
  title: string;
  sub: string;
  building: string;
  buildingSub: string;
  tags: string[];
  tagSub?: string;
  amount: number;
  money: ReactNode;
  state: "ready" | "running" | "rejected";
  job?: UiJob;
  status: ReactNode;
  action: ReactNode;
};

type Part = { fund: string; amount: number };

// 돈의 종류 (정식 이름). 두 재원에서 같이 빠지면 줄마다 금액
export function MoneyLines({ parts, estimate, scopes }: { parts: Part[]; estimate?: boolean; scopes?: Record<string, string | undefined> }) {
  const xs = parts.filter((p) => p.amount);
  return (
    <>
      {xs.map((p) => (
        <span key={p.fund} className="sub">
          {bankFundLabel(p.fund)}
          {xs.length > 1 ? ` ${won(p.amount)}` : ""}
          {scopes?.[p.fund] && ` · 허용된 사용처 ${scopes[p.fund]}`}
          {estimate && xs.length > 1 && <em className="est">예상</em>}
        </span>
      ))}
    </>
  );
}
// 실행 전 운영보전금 차감은 지금 잔액으로 본 예상값 (실행 후에는 장부 값)
export const isEstimate = (r: PayReq) => r.read.chain_status !== "Paid" && r.read.payment_source === 1;
export const moneyLine = (label: string) => <span className="sub">{label}</span>;

// 지급 요청의 재원: 지급 완료면 장부의 차감 내역, 아니면 지금 잔액으로 본 차감 (운영보전금 먼저)
export function reqParts(r: PayReq, wallet?: { op: number; inc: number }): Part[] {
  if (r.read.chain_status === "Paid" && r.split.length) return r.split;
  if (r.read.payment_source === 0) return [{ fund: "parking_revenue", amount: r.read.amount }];
  const op = Math.min(r.read.amount, wallet?.op ?? 0);
  const inc = Math.min(r.read.amount - op, wallet?.inc ?? 0);
  return op + inc ? [{ fund: "operating_voucher", amount: op }, { fund: "incentive_voucher", amount: inc }] : [{ fund: "operating_voucher", amount: r.read.amount }];
}
export const purposeOf = (r: PayReq) => paymentPurposeLabel(r.ref.purpose_code);

// 상태 칸 (점 + 문구 + 작은 코드)
export function Stt({ tone, label, note }: { tone: "ok" | "wait" | "no" | "gray"; label: string; note?: string }) {
  return (
    <span className="jobfail" style={{ alignItems: "flex-start" }}>
      <Badge tone={tone === "ok" ? "ok" : tone === "no" ? "no" : "wait"}>{label}</Badge>
      {note && <span className="note">{note}</span>}
    </span>
  );
}

// 지급 요청의 승인 상태와 최근 실행 결과
export function PayStatus({ r, job, showExecutionResult = true }: { r: PayReq; job?: UiJob; showExecutionResult?: boolean }) {
  if (job && (isRunning(job) || job.status === "ERROR")) return <JobLine j={job} />;
  if (r.read.chain_status === "Paid") return <Stt tone="ok" label="지급 완료" />;
  if (job?.status === "PRECHECK_FAILED" && job.error_code) return <Stt tone="no" label="사전 거절" note={`${reasonLabel(job.error_code)} · 잔액 불변`} />;
  const latest = showExecutionResult ? r.read.execution_attempts.at(-1) : undefined;
  if (latest?.result === "reverted") {
    const label = latest.reason_code ? `실행 거부 · ${reasonLabel(latest.reason_code)}` : "실행 거부";
    return <Stt tone="no" label={label} />;
  }
  if (showExecutionResult && job?.status === "REVERTED") return <JobLine j={job} />;
  if (r.rejected) return <Stt tone="no" label="사전 거절" note={`${reasonLabel(r.rejected.code)} · 잔액 불변`} />;
  if (canAttemptWithMissingApprovals(r)) return <Stt tone="wait" label="주민 승인 대기" />;
  return <Stt tone="wait" label="실행 가능" />;
}

// 은행 간 결제 경로: 은행 A 상환 → 한국은행 기관용 디지털화폐 A→B → 은행 B 발행
export function Route({ row }: { row?: Interbank }) {
  return <CommonRoute legs={row ? [row.payerBank, "한국은행", row.recipientBank] : ["보내는 은행", "한국은행", "받는 은행"]} />;
}

// 처리할 업무: 운영보전금 발행 대기 · 실행 가능한 지급 · 전환 전 정산
export function useTasks(): Task[] {
  const { issues, payReqs, settles, jobs, writesEnabled, issue, execute, deposit, convert, busy, voucherFor, wallets } = useBank();
  const tasks: Task[] = [];
  const real = getApiMode() === "http";
  for (const c of issues.filter((x) => x.status === "Approved")) {
    const job = jobs[`issue:${c.id}`];
    const voucher = voucherFor(c.program, c.building_id);
    tasks.push({
      key: `issue:${c.id}`,
      kind: "issue",
      at: c.approvedAt,
      title: `${PROGRAM_LABEL[c.program]} 발행`,
      sub: `${c.period % 100}월`,
      building: c.building,
      buildingSub: "공동 지갑",
      tags: ["구청 승인"],
      tagSub: voucher
        ? `${SCOPE_LABEL[voucher.scope] ?? voucher.scope} · ${ymd(voucher.expiry)}까지`
        : c.program === "inc" ? INCENTIVE_SOURCE : undefined,
      amount: c.amount,
      money: moneyLine(MONEY[c.program]),
      state: isRunning(job) ? "running" : job?.status === "PRECHECK_FAILED" ? "rejected" : "ready",
      job,
      status: job ? <JobLine j={job} /> : <Stt tone="gray" label="발행 대기" />,
      action: <JobButton label="발행" job={job} quiet writesEnabled={writesEnabled} onClick={() => issue(c)} />,
    });
  }
  for (const r of payReqs.filter((x) => x.read.chain_status === "Ready")) {
    const job = jobs[`pay:${r.key}`];
    const rejected = job?.status === "PRECHECK_FAILED" || (!job && !!r.rejected);
    tasks.push({
      key: `pay:${r.key}`,
      kind: "payment",
      at: r.ref.created_at ? tsOfIso(r.ref.created_at) : null,
      title: "지급 실행",
      sub: `${purposeOf(r)} · 요청 #${r.read.request_id}`,
      building: r.building,
      buildingSub: `→ ${r.ref.recipient_label}${r.ref.recipientBank ? ` · ${r.ref.recipientBank}` : ""}`,
      tags: [`주민 승인 ${r.read.approvals}/${r.read.approvals_required}`, ...(r.read.service_confirmed ? ["용역 확인"] : [])],
      amount: r.read.amount,
      money: <MoneyLines parts={reqParts(r, wallets.find((w) => w.building_id === r.building_id))} estimate={isEstimate(r)} />,
      state: isRunning(job) ? "running" : rejected ? "rejected" : "ready",
      job,
      status: <PayStatus r={r} job={job} />,
      action: <JobButton label="지급 실행" job={job} quiet writesEnabled={writesEnabled} onClick={() => execute(r)} />,
    });
  }
  for (const s of settles.filter((x) => !x.read.chain.converted)) {
    const rec = s.read.record;
    const job = jobs[`conv:${rec.settlement_id}`];
    const dep = rec.deposit_confirmation;
    tasks.push({
      key: `conv:${rec.settlement_id}`,
      kind: "settlement",
      at: dep ? tsOfIso(dep.recorded_at) : null,
      title: "정산 전환",
      sub: rec.settlement_id,
      building: s.building,
      buildingSub: `${real ? periodLabel(rec.period) : `${(rec.period ?? 0) % 100}월`} 건물 몫`,
      tags: [`${PLATFORM_SHORT_NAME} 제출`, ...(dep ? ["입금 확인"] : [])],
      amount: rec.building_amount,
      money: moneyLine(MONEY.dt),
      state: isRunning(job) ? "running" : job?.status === "PRECHECK_FAILED" ? "rejected" : "ready",
      job,
      status: job ? <JobLine j={job} /> : dep ? <Stt tone="ok" label="전환 가능" /> : <Stt tone="gray" label="입금 확인 전" />,
      action: dep ? (
        <JobButton label="전환" job={job} quiet writesEnabled={writesEnabled} onClick={() => convert(s)} />
      ) : (
        <button className="btn o" disabled={busy[`dep:${rec.settlement_id}`]} onClick={() => deposit(s)}>
          입금 확인
        </button>
      ),
    });
  }
  return tasks.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

export type { Issue, PayReq, Settle };
