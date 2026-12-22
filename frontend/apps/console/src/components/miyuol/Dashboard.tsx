"use client";

import { useState } from "react";
import { amountText } from "@/lib/labels";
import { useApiMode } from "@/lib/use-api-mode";
import { Empty, JobLine, Kpi, Pager, Source, usePaged } from "@/components/common";
import type { UiJob } from "@/lib/jobs";
import { PROGRAM_LABEL, SUBMIT_DEADLINE, periodLabel } from "@/lib/labels";
import { useMiyuol, type Phase } from "@/lib/miyuol-store";
import { Badge, failed, recordBadge, settleBadge, type BadgeKey } from "./parts";

type Row = {
  key: string;
  kind: "settle" | "record";
  phase: Phase;
  title: string;
  sub: string;
  building: string;
  dong: string;
  value: string;
  at: string | null;
  badge: BadgeKey;
  job?: UiJob;
};

const TABS: { key: Exclude<Phase, "closed">; label: string }[] = [
  { key: "todo", label: "제출 전" },
  { key: "running", label: "처리 중" },
  { key: "waiting", label: "제출 완료" },
];

export default function MiyuolDashboard({ open }: { open: (kind: "settle" | "record", key: string) => void }) {
  const m = useMiyuol();
  const [tab, setTab] = useState<Exclude<Phase, "closed">>("todo");

  const rows: Row[] = [
    ...m.settles.map(
      (s): Row => ({
        key: s.key,
        kind: "settle",
        phase: m.settlePhase(s),
        title: "월말 정산",
        sub: s.src.settlement_id,
        building: s.building,
        dong: s.dong,
        value: amountText(s.src.gross_amount),
        at: m.settleAt(s),
        badge: settleBadge(s, m.jobs[s.key]),
        job: m.jobs[s.key],
      }),
    ),
    ...m.records.map(
      (r): Row => ({
        key: r.key,
        kind: "record",
        phase: m.recordPhase(r),
        title: "실적 제출",
        sub: PROGRAM_LABEL[r.program],
        building: r.building,
        dong: r.dong,
        value: `${r.src.first} / ${r.src.second}면`,
        at: m.recordAt(r),
        badge: recordBadge(r, m.jobs[r.key]),
        job: m.jobs[r.key],
      }),
    ),
  ];
  const count = (p: Phase) => rows.filter((r) => r.phase === p).length;
  const shown = rows.filter((r) => r.phase === tab).sort((a, b) => Date.parse(b.at ?? "0") - Date.parse(a.at ?? "0"));
  const pg = usePaged(shown, 8);

  const sentSettle = m.settles.filter((s) => ["waiting", "closed"].includes(m.settlePhase(s)));
  const converted = m.settles.filter((s) => m.settlePhase(s) === "closed").length;
  const sentRecord = m.records.filter((r) => ["waiting", "closed"].includes(m.recordPhase(r)));
  const recBy = (p: "op" | "inc") => `${sentRecord.filter((r) => r.program === p).length}/${m.records.filter((r) => r.program === p).length}`;
  const left = count("todo") + count("running");
  const real = useApiMode() === "http";
  const period = m.settles[0]?.src.period ?? (real ? m.demoPeriod : 202610);

  return (
    <>
      <section className="kpis">
        <Kpi label={`정산 제출 · ${periodLabel(period)}`} value={`${sentSettle.length} / ${m.settles.length}`} unit="건">
          <div className="s">전환 완료 {converted}</div>
        </Kpi>
        <Kpi label={`실적 제출 · ${periodLabel(period)}`} value={`${sentRecord.length} / ${m.records.length}`} unit="건">
          <div className="s">
            운영보전금 {recBy("op")} · 인센티브 {recBy("inc")}
          </div>
        </Kpi>
        {real ? <Kpi label="시연 시계" value={periodLabel(m.demoPeriod)} /> : <Kpi label="제출 마감" value={SUBMIT_DEADLINE} unit="">
          <div className="s">남은 제출 {left}건</div>
        </Kpi>}
      </section>

      <section className="card big">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>할 일</h2>
            <Source kind="chain" />
          </div>
          <div className="t">
            {TABS.map((t) => (
              <button key={t.key} className={`tab ${tab === t.key ? "on" : ""}`} onClick={() => setTab(t.key)}>
                {t.label} {count(t.key)}
              </button>
            ))}
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>업무</th>
              <th>건물</th>
              <th>제출 값</th>
              <th>상태</th>
              <th className="n"></th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((r) => (
              <tr key={r.key}>
                <td>
                  <b>{r.title}</b>
                  <span className="sub">{r.sub}</span>
                </td>
                <td>
                  {r.building}
                  <span className="sub">{r.dong}</span>
                </td>
                <td>{r.value}</td>
                <td>{failed(r.job) ? <JobLine j={r.job!} /> : <Badge k={r.badge} />}</td>
                <td className="n">
                  {r.phase === "todo" && (
                    <button className="btn o" onClick={() => open(r.kind, r.key)}>
                      {r.kind === "settle" ? "정산 제출" : "실적 제출"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <Empty>{tab === "todo" ? "처리할 건 없음" : "내역 없음"}</Empty>}
        <Pager {...pg} />
      </section>
    </>
  );
}
