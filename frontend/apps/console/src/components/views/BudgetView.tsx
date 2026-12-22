"use client";

import SupportOutcomes from "./SupportOutcomes";
import { bankLabel } from "@/lib/api";
import { useState } from "react";
import { fundAmount, voucherReturnTotal } from "@/lib/read-adapters";
import { isRunning } from "@/lib/jobs";
import { AmountInput, Fold, JobLine, Kpi, Spinner, WritesOff } from "@/components/ui";
import { BUDGET_SOURCE, PROGRAM_ID, PROGRAM_LABEL, VOUCHER_RULE, monthOf, won, ymd, type Program } from "@/lib/labels";
import { useDistrict } from "@/lib/store";

const FLOW = [
  { t: "구청 지갑", s: `일반 예금토큰 · ${bankLabel("bankA")} 구금고` },
  { t: "건물 지갑", s: "조건부 운영보전금" },
  { t: "은행 간 결제", s: "기관용 디지털화폐 결제" },
  { t: "업체", s: "수취 은행 일반 예금토큰" },
];

export default function BudgetView() {
  const { claims, entries, budget, balance, voucher, periods, real } = useDistrict();

  // 월별 집행 = 은행 A 발행액 (issued_amount). 승인 후 발행 전은 따로 표시
  const monthIssued = (period: number, p: Program) =>
    claims.filter((c) => c.period === period && c.program === p).reduce((s, c) => s + c.issued, 0);
  const waiting = (p?: Program) =>
    claims.filter((c) => c.status === "Approved" && (!p || c.program === p)).reduce((s, c) => s + c.amount, 0);
  const base = periods.map((period) => {
    const op = monthIssued(period, "op");
    const inc = monthIssued(period, "inc");
    return { period, op, inc, total: op + inc, wait: claims.filter((c) => c.period === period && c.status === "Approved").reduce((s, c) => s + c.amount, 0) };
  });
  const rows = base.map((r, i) => ({ ...r, acc: base.slice(0, i + 1).reduce((s, x) => s + x.total, 0) }));
  const max = Math.max(1, ...rows.map((r) => r.total));
  const ledger = (effect: "issue" | "payment", p: Program) =>
    entries.filter(entry => entry.effect === effect && (real || entry.program === PROGRAM_ID[p])).reduce((sum, entry) => {
      if (!real) return sum + (entry.amount ?? 0);
      return sum + (fundAmount(entry, p === "op" ? "operating_voucher" : "incentive_voucher") ?? 0);
    }, 0);
  const issuedAll = claims.reduce((s, c) => s + c.issued, 0);
  const returned = { op: voucherReturnTotal(entries, "op"), inc: voucherReturnTotal(entries, "inc") };

  return (
    <>
      <SupportOutcomes />
      <section className="kpis four">
        <Kpi label="미배정 예산 · 운영보전금" value={won(budget.op)} unit="원" />
        <Kpi label="미배정 예산 · 과태료 연계 인센티브" value={won(budget.inc)} unit="원" />
        <Kpi label="발행" value={won(issuedAll)} unit="원">
          {waiting() > 0 && <div className="s">발행 대기 {won(waiting())}원</div>}
        </Kpi>
        <Kpi label="반납" value={won(returned.op + returned.inc)} unit="원">
          <div className="s">→ {VOUCHER_RULE.returnTo}</div>
        </Kpi>
      </section>

      {!real && <Fold title="예산 흐름" summary="구청 지갑 → 건물 지갑 → 은행 간 결제 → 업체">
        <div className="flow">
          {FLOW.map((f, i) => (
            <div key={f.t} className="flex items-center gap-3">
              <div className="node">
                <b>{f.t}</b>
                <span>{f.s}</span>
              </div>
              {i < FLOW.length - 1 && <span className="arrow">→</span>}
            </div>
          ))}
          <div className="back">
            ↩ {voucher.expiry ? ymd(voucher.expiry) : "기한"} 이후 → {VOUCHER_RULE.returnTo}
          </div>
        </div>
      </Fold>}

      <div className="grid grid-cols-[1.4fr_1fr] gap-4">
        <section className="card">
          <div className="ch">
            <h2>월별 집행</h2>
            <div className="legend">
              <span>
                <i style={{ background: "var(--hana-green)" }} />
                운영보전금
              </span>
              <span>
                <i style={{ background: "var(--hana-light)" }} />
                인센티브
              </span>
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>심사 월</th>
                <th></th>
                <th className="n">운영보전금</th>
                <th className="n">인센티브</th>
                <th className="n">합계</th>
                <th className="n">누계</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.period}>
                  <td>
                    <b>{monthOf(r.period)}월</b>
                  </td>
                  <td style={{ width: "34%" }}>
                    <div className="hbar">
                      <i style={{ width: `${(r.op / max) * 100}%`, background: "var(--hana-green)" }} />
                      <i style={{ width: `${(r.inc / max) * 100}%`, background: "var(--hana-light)" }} />
                    </div>
                  </td>
                  <td className="n">{won(r.op)}원</td>
                  <td className="n">{won(r.inc)}원</td>
                  <td className="n">
                    <b>{won(r.total)}원</b>
                    {r.wait > 0 && <span className="sub">발행 대기 {won(r.wait)}</span>}
                  </td>
                  <td className="n">{won(r.acc)}원</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="card">
          <div className="ch">
            <h2>사업별 재원</h2>
          </div>
          <div className="flex flex-col">
            {(["op", "inc"] as Program[]).map((p) => {
              const issued = ledger("issue", p);
              const used = ledger("payment", p);
              const left = balance(p);
              const back = returned[p];
              const base = Math.max(1, issued);
              return (
                <div key={p} className="fund">
                  <div className="flex items-baseline justify-between">
                    <b>{PROGRAM_LABEL[p]}</b>
                    <span className="text-[12px] text-[var(--ink3)]">재원: {BUDGET_SOURCE[p]}</span>
                  </div>
                  <Charge program={p} />
                  <div className="text-[12px] text-[var(--ink3)]" style={{ marginTop: 12 }}>
                    발행 {won(issued)}원
                  </div>
                  <div className="stack" style={{ marginTop: 4 }}>
                    <i style={{ width: `${(used / base) * 100}%`, background: "var(--hana-green)" }} />
                    <i style={{ width: `${(left / base) * 100}%`, background: "var(--hana-light)" }} />
                    <i style={{ width: `${(back / base) * 100}%`, background: "#8B95A1" }} />
                  </div>
                  <div className="kv">
                    <span>
                      <i style={{ background: "var(--hana-green)" }} />
                      사용 {won(used)}
                    </span>
                    <span>
                      <i style={{ background: "var(--hana-light)" }} />
                      남음 {won(left)}
                    </span>
                    <span>
                      <i style={{ background: "#8B95A1" }} />
                      반납 {won(back)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </>
  );
}

// 예산 충전: fund_budget_approve(1/2) → CONFIRMED 후 fund_budget(2/2)
function Charge({ program }: { program: Program }) {
  const { budget, fundBudget, jobs, writesEnabled, real } = useDistrict();
  const [amount, setAmount] = useState(real ? 0 : 1_000_000);
  const job = jobs[`budget:${program}`];
  const running = real ? isRunning(job) : !!job && job.status !== "ERROR" && job.status !== "PRECHECK_FAILED" && job.status !== "REVERTED";
  return (
    <>
      <div className="v">
        {won(budget[program])}원<span className="ml-2 text-[12px] font-medium text-[var(--ink3)]">미배정</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] text-[var(--ink3)]">{job ? <JobLine j={job} /> : writesEnabled ? "기관 역할 모의 승인" : <WritesOff />}</span>
        <span className="flex items-center gap-2">
          <span className="flex items-center gap-1">
            <AmountInput value={amount} onChange={setAmount} label={`${PROGRAM_LABEL[program]} 충전 금액`} bad={!amount} className="w-[120px]" />
            원
          </span>
          <button className="btn" disabled={running || !amount || !writesEnabled} onClick={() => fundBudget(program, amount)}>
            {running && <Spinner />}
            {job?.retryable ? "같은 요청 다시 확인" : "예산 충전"}
          </button>
        </span>
      </div>
    </>
  );
}
