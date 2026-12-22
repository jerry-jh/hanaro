"use client";

import { useMemo, useState } from "react";
import { fundAmount, voucherReturnTotal } from "@/lib/read-adapters";
import DongBarChart from "@/components/DongBarChart";
import TrendChart from "@/components/TrendChart";
import { Empty, Kpi, Pager, ReviewRow, Source, Spinner, WritesOff, usePaged } from "@/components/ui";
import {
  DONGS,
  INCENTIVE_SOURCE,
  PERIODS,
  PROGRAM_LABEL,
  REVIEW_DEADLINE,
  REVIEW_PERIOD,
  SUBMIT_DEADLINE,
  monthOf,
  periodLabel,
  ymd,
  pct,
  won,
  type Dong,
  type Program,
} from "@/lib/labels";
import { useDistrict, type Review } from "@/lib/store";

export type Tab = "pending" | "met" | "unmet" | "done";

export const TABS: { key: Tab; label: string }[] = [
  { key: "pending", label: "처리 대기" },
  { key: "met", label: "기준 충족" },
  { key: "unmet", label: "기준 미달" },
  { key: "done", label: "처리 완료" },
];

export const isPending = (r: Review) => r.status === "Recorded";
export const inTab = (r: Review, t: Tab) =>
  t === "pending" ? isPending(r) : t === "met" ? isPending(r) && r.met : t === "unmet" ? isPending(r) && !r.met : !isPending(r);
const isApproved = (r: Review) => r.status === "Approved" || r.status === "Issued";

// 동별 6개월 충족률: 지난달은 심사 결과(승인·발행), 이번 달은 실적 기준 판정
export function buildSeries(claims: Review[], program: Program) {
  const series = {} as Record<Dong, number[]>;
  const counts = {} as Record<Dong, { met: number; total: number }>;
  const rows = (d: Dong | null, period: number) => claims.filter((c) => c.program === program && c.period === period && (!d || c.dong === d));
  const metOf = (c: Review) => (c.period === REVIEW_PERIOD ? c.met : isApproved(c));
  const rate = (rs: Review[]) => (rs.length ? Math.round((rs.filter(metOf).length / rs.length) * 100) : 0);
  for (const d of DONGS) {
    series[d] = PERIODS.map((p) => rate(rows(d, p)));
    const oct = rows(d, REVIEW_PERIOD);
    counts[d] = { met: oct.filter(metOf).length, total: oct.length };
  }
  const avg = PERIODS.map((p) => rate(rows(null, p)));
  const oct = rows(null, REVIEW_PERIOD);
  const met = oct.filter(metOf).length;
  return { series, avg, met, unmet: oct.length - met, counts };
}

export default function DashboardView() {
  const { reviews, claims, approveMany, bulkRunning, writesEnabled, budget, entries, rules, periods, reviewPeriod, real } = useDistrict();
  const [pickPeriod, setPeriod] = useState<number | null>(null);
  const period = pickPeriod ?? reviewPeriod;
  const month = monthOf(period);
  const [dong, setDong] = useState<Dong | null>(null);
  const [tab, setTab] = useState<Tab>("pending");
  const [execTab, setExecTab] = useState<"month" | "year">("month");

  const shown = real ? claims.filter(claim => claim.period === period) : period === REVIEW_PERIOD ? reviews : [];
  const inDong = shown.filter((r) => !dong || r.dong === dong);
  const rows = inDong.filter((r) => inTab(r, tab));
  const tabCount = (t: Tab) => inDong.filter((r) => inTab(r, t)).length;
  const chipCount = (d: Dong | null) => shown.filter((r) => (!d || r.dong === d) && inTab(r, tab)).length;
  const bulkTargets = inDong.filter((r) => inTab(r, "met"));
  const pg = usePaged(rows, 5);

  const kpiClaims = real ? shown : reviews;
  const pending = kpiClaims.filter(isPending);
  const pendingBy = (p: Program) => pending.filter((r) => r.program === p);
  const scheduled = pending.filter((r) => r.met);
  const scheduledBy = (p: Program) => scheduled.filter((r) => r.program === p).reduce((s, r) => s + r.amount, 0);
  const approvedSum = kpiClaims.filter(isApproved).reduce((s, r) => s + (r.status === "Issued" ? r.issued : r.amount), 0);

  const op = useMemo(() => buildSeries(claims, "op"), [claims]);
  const inc = useMemo(() => buildSeries(claims, "inc"), [claims]);

  // 사용은 시연 월의 지급액이고 반납은 사용 기한이 끝난 뒤에도 발생한다.
  const voucherFund = (p: Program) => (p === "op" ? "operating_voucher" : "incentive_voucher");
  const paymentTotal = (p: Program) =>
    entries.filter(e => {
      if (e.effect !== "payment" || !e.funds.includes(voucherFund(p))) return false;
      if (!real) return true;
      if (!e.demo_timestamp) return false;
      const eventPeriod = Number(ymd(e.demo_timestamp).slice(0, 7).replace(".", ""));
      return execTab === "month" ? eventPeriod === period : Math.floor(eventPeriod / 100) === Math.floor(period / 100);
    }).reduce((sum, entry) => sum + (real ? fundAmount(entry, voucherFund(p)) ?? 0 : entry.fund_parts?.find(f => f.fund === voucherFund(p))?.amount ?? entry.amount ?? 0), 0);

  const exec = (p: Program) => {
    const rs = (execTab === "month" ? (real ? shown : reviews) : (real ? claims.filter(claim => Math.floor(claim.period / 100) === Math.floor(period / 100)) : claims)).filter((r) => r.program === p);
    return {
      applied: rs.length,
      approved: rs.filter(isApproved).length,
      waitIssue: rs.filter((r) => r.status === "Approved").length,
      held: rs.filter((r) => r.status === "Held" || r.status === "Rejected").length,
      waiting: rs.filter(isPending).length,
      issued: rs.reduce((s, r) => s + r.issued, 0),
      used: paymentTotal(p),
      returned: voucherReturnTotal(entries, p),
    };
  };

  return (
    <>
      <section className="kpis">
        <Kpi label="승인 대기" value={pending.length} unit="건">
          <div className="s">
            운영보전금 {pendingBy("op").length} · 인센티브 {pendingBy("inc").length}
          </div>
          <div className="s" style={{ color: "var(--red)" }}>
            개방 면수 미달 {pendingBy("op").filter((r) => !r.met).length} · 사용 실적 미달{" "}
            {pendingBy("inc").filter((r) => !r.met).length}
          </div>
        </Kpi>
        <Kpi label="기준 충족 · 지급 예정" value={won(scheduledBy("op") + scheduledBy("inc"))} unit="원">
          <div className="s">
            운영보전금 {won(scheduledBy("op"))} · 인센티브 {won(scheduledBy("inc"))}
          </div>
          <div className="s">{monthOf(real ? period : reviewPeriod)}월 승인 {won(approvedSum)}원</div>
        </Kpi>
        <Kpi label="미배정 예산 · 운영보전금" value={won(budget.op)} unit="원">
          <div className="s">과태료 연계 인센티브 {won(budget.inc)}원</div>
        </Kpi>
      </section>

      <section className="card big">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>월별 실적 심사</h2>
            <label className="sel">
              <select value={period} onChange={(e) => setPeriod(Number(e.target.value))} aria-label="심사 월">
                {periods.map(p => (
                  <option key={p} value={p}>
                    {periodLabel(p)}
                  </option>
                ))}
              </select>
              <i>▾</i>
            </label>
            {!real && <span className="text-[12px] text-[var(--ink3)]">
              제출 마감 {SUBMIT_DEADLINE} · 심사 기한 {REVIEW_DEADLINE}
            </span>}
          </div>
          <div className="t">
            {TABS.map((t) => (
              <button key={t.key} className={`tab ${tab === t.key ? "on" : ""}`} onClick={() => setTab(t.key)}>
                {t.label} {tabCount(t.key)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-[var(--line2)] px-5 py-3">
          <button className={`chip ${dong === null ? "on" : ""}`} onClick={() => setDong(null)}>
            전체 {chipCount(null)}
          </button>
          {DONGS.filter(d => !real || claims.some(claim => claim.dong === d)).map((d) => (
            <button key={d} className={`chip ${dong === d ? "on" : ""}`} onClick={() => setDong(dong === d ? null : d)}>
              {d} {chipCount(d)}
            </button>
          ))}
        </div>

        <div>
          <table className="dash">
            <thead>
              <tr>
                <th>법정동</th>
                <th>건물</th>
                <th>사업</th>
                <th>{month}월 실적</th>
                <th>지급 기준</th>
                <th>판정</th>
                <th className="n">지급액</th>
                <th className="n"></th>
              </tr>
            </thead>
            <tbody>
              {pg.slice.map((r) => (
                <ReviewRow key={r.id} r={r} />
              ))}
            </tbody>
          </table>
          {rows.length === 0 && (
            <Empty>{(real || period === REVIEW_PERIOD) && tab !== "done" ? "처리할 건 없음" : "내역 없음"}</Empty>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--line2)] pr-5 text-[12px]">
          <Pager {...pg} />
          <span className="flex items-center gap-3">
            <span className="text-[var(--ink3)]">{writesEnabled ? "기관 역할 모의 승인" : <WritesOff />}</span>
            <button className="btn o" disabled={!bulkTargets.length || bulkRunning || !writesEnabled} onClick={() => approveMany(bulkTargets)}>
              {bulkRunning && <Spinner />}
              기준 충족 {bulkTargets.length}건 일괄 승인
            </button>
          </span>
        </div>
      </section>

      {!real && <section className="grid grid-cols-2 gap-4">
        <ChartCard
          title="운영보전금 · 동별 충족률 추이"
          rule={`기준 개방 ${rules.op.minOpen}면 · 10월 충족 ${op.met} · 미달 ${op.unmet}`}
          data={op}
          dong={dong}
        />
        <BarCard
          title="과태료 연계 인센티브 · 10월 동별 충족률"
          rule={`기준 사용 실적 ${pct(rules.inc.threshold)}% · 10월 충족 ${inc.met} · 미달 ${inc.unmet}`}
          data={inc}
          dong={dong}
        />
      </section>}

      <section className="card">
        <div className="ch">
          <h2>사업별 집행 현황</h2>
          <div className="t">
            <button className={`tab ${execTab === "month" ? "on" : ""}`} onClick={() => setExecTab("month")}>
              {real ? `${month}월` : "10월"}
            </button>
            <button className={`tab ${execTab === "year" ? "on" : ""}`} onClick={() => setExecTab("year")}>
              {real ? `${Math.floor(period / 100)}년 연간` : "2026년 연간"}
            </button>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>사업</th>
              <th className="n">{execTab === "month" ? "신청 건물" : "신청"}</th>
              <th className="n">승인</th>
              <th className="n">보류·반려</th>
              <th className="n">발행액</th>
              <th className="n">운영보전금 사용</th>
              <th className="n">누적 반납</th>
            </tr>
          </thead>
          <tbody>
            {(["op", "inc"] as Program[]).map((p) => {
              const e = exec(p);
              const unit = execTab === "month" ? "곳" : "건";
              return (
                <tr key={p}>
                  <td>
                    {PROGRAM_LABEL[p]}
                    {p === "inc" && <span className="sub">{INCENTIVE_SOURCE}</span>}
                  </td>
                  <td className="n">
                    {e.applied}
                    {unit}
                  </td>
                  <td className="n">
                    {e.approved}
                    {unit}
                    {(e.waiting > 0 || e.waitIssue > 0) && (
                      <span className="sub">
                        {e.waiting > 0 && `대기 ${e.waiting}${unit}`}
                        {e.waiting > 0 && e.waitIssue > 0 && " · "}
                        {e.waitIssue > 0 && `발행 대기 ${e.waitIssue}${unit}`}
                      </span>
                    )}
                  </td>
                  <td className="n">
                    <span className={`st ${p === "op" ? "w" : "no"}`}>{p === "op" ? "보류" : "반려"}</span> {e.held}
                    {unit}
                  </td>
                  <td className="n">{won(e.issued)}원</td>
                  <td className="n">{won(e.used)}원</td>
                  <td className="n">{won(e.returned)}원</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

function BarCard({
  title,
  rule,
  data,
  dong,
}: {
  title: string;
  rule: string;
  data: { series: Record<Dong, number[]>; avg: number[]; counts: Record<Dong, { met: number; total: number }> };
  dong: Dong | null;
}) {
  const last = data.avg.length - 1;
  const rates = Object.fromEntries(DONGS.map((d) => [d, data.series[d][last]])) as Record<Dong, number>;
  return (
    <div className="card">
      <div className="ch">
        <div>
          <div className="flex items-center gap-2 whitespace-nowrap">
            <h2>{title}</h2>
            <Source kind="sample" />
          </div>
          <span className="sub" style={{ marginTop: 4 }}>
            {rule}
          </span>
        </div>
        <div className="legend">
          <span>
            <i style={{ background: "none", borderTop: "2px dashed var(--ink)", height: 0 }} />구 평균
          </span>
          <span>
            <i style={{ background: dong ? "var(--hana-green)" : "var(--hana-red)", height: 8, width: 8, borderRadius: 2 }} />
            {dong ? "선택 동" : "최저 동"}
          </span>
          <span>
            <i style={{ background: "var(--hana-light)", height: 8, width: 8, borderRadius: 2 }} />
            나머지 동
          </span>
        </div>
      </div>
      <div className="px-3 pb-2 pt-4">
        <DongBarChart rates={rates} counts={data.counts} avg={data.avg[last]} selected={dong} />
      </div>
    </div>
  );
}

function ChartCard({
  title,
  rule,
  data,
  dong,
}: {
  title: string;
  rule: string;
  data: { series: Record<Dong, number[]>; avg: number[] };
  dong: Dong | null;
}) {
  return (
    <div className="card">
      <div className="ch">
        <div>
          <div className="flex items-center gap-2 whitespace-nowrap">
            <h2>{title}</h2>
            <Source kind="sample" />
          </div>
          <span className="sub" style={{ marginTop: 4 }}>
            {rule}
          </span>
        </div>
        <div className="legend">
          <span>
            <i style={{ background: "var(--ink)" }} />구 평균
          </span>
          <span>
            <i style={{ background: dong ? "var(--hana-green)" : "var(--hana-red)" }} />
            {dong ? "선택 동" : "최저 동"}
          </span>
          <span>
            <i style={{ background: "var(--line)", height: 2 }} />
            나머지 동
          </span>
        </div>
      </div>
      <div className="px-3 pb-2 pt-4">
        <TrendChart series={data.series} avg={data.avg} selected={dong} />
      </div>
    </div>
  );
}
