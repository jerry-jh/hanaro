"use client";

import { useState } from "react";
import { amountText } from "@/lib/labels";
import { Empty, Pager, Search, Source, Tx, usePaged } from "@/components/common";
import { OUTCOME_LABEL, PROGRAM_LABEL, mdhm } from "@/lib/labels";
import { useMiyuol } from "@/lib/miyuol-store";
import type { Job } from "@/lib/api";
import { Badge, recordBadge, settleBadge, type BadgeKey } from "./parts";

type Kind = "settle" | "record";
type Row = { id: string; kind: Kind; job: Job; title: string; building: string; dong: string; value: string; badge: BadgeKey | null };

const KIND_TABS: { key: Kind | "all"; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "settle", label: "월말 정산" },
  { key: "record", label: "실적 제출" },
];

// 제출 Job 기록 (확정·사전 거절·처리 실패) + 구청·은행 A 후속 처리
export default function HistoryView() {
  const { settles, records } = useMiyuol();
  const [kind, setKind] = useState<Kind | "all">("all");
  const [q, setQ] = useState("");

  const all: Row[] = [
    ...settles.flatMap((s) =>
      s.jobs
        .filter((j) => j.action === "submit_settlement")
        .map((j) => ({
          id: j.id,
          kind: "settle" as const,
          job: j,
          title: s.src.settlement_id,
          building: s.building,
          dong: s.dong,
          value: amountText(s.src.gross_amount),
          badge: j.status === "CONFIRMED" ? settleBadge(s) : null,
        })),
    ),
    ...records.flatMap((r) =>
      r.jobs
        .filter((j) => j.action === "submit_record")
        .map((j) => ({
          id: j.id,
          kind: "record" as const,
          job: j,
          title: PROGRAM_LABEL[r.program],
          building: r.building,
          dong: r.dong,
          value: `${r.src.first} / ${r.src.second}면`,
          badge: j.status === "CONFIRMED" ? recordBadge(r) : null,
        })),
    ),
  ].sort((a, b) => Date.parse(b.job.recorded_at) - Date.parse(a.job.recorded_at));

  const base = all.filter((r) => !q || r.building.includes(q.trim()));
  const rows = base.filter((r) => kind === "all" || r.kind === kind);
  const pg = usePaged(rows, 10);

  return (
    <section className="card">
      <div className="ch">
        <div className="flex items-center gap-3">
          <h2>제출 내역</h2>
          <Source kind="chain" />
        </div>
        <div className="flex items-center gap-3">
          <div className="t">
            {KIND_TABS.map((t) => (
              <button key={t.key} className={`tab ${kind === t.key ? "on" : ""}`} onClick={() => setKind(t.key)}>
                {t.label} {base.filter((r) => t.key === "all" || r.kind === t.key).length}
              </button>
            ))}
          </div>
          <Search value={q} onChange={setQ} />
        </div>
      </div>
      <table className="tight">
        <thead>
          <tr>
            <th>제출 시각</th>
            <th>구분</th>
            <th>건물</th>
            <th>제출 값</th>
            <th>결과</th>
            <th>거래 해시</th>
            <th>후속 처리</th>
          </tr>
        </thead>
        <tbody>
          {pg.slice.map((r) => {
            const ok = r.job.status === "CONFIRMED";
            const bad = r.job.status === "PRECHECK_FAILED" || r.job.status === "REVERTED" || r.job.status === "NONCE_CONFLICT";
            return (
              <tr key={r.id}>
                <td>{mdhm(r.job.recorded_at)}</td>
                <td>
                  <b>{r.kind === "settle" ? "월말 정산" : "실적 제출"}</b>
                  <span className="sub">{r.title}</span>
                </td>
                <td>
                  {r.building}
                  <span className="sub">{r.dong}</span>
                </td>
                <td>{r.value}</td>
                <td>
                  <span className={`st ${ok ? "ok" : bad ? "no" : "line"}`}>{OUTCOME_LABEL[r.job.status] ?? "처리 중"}</span>
                  {r.job.error_code && <span className="sub mono">{r.job.error_code}</span>}
                </td>
                <td>{r.job.tx_hash && r.job.status !== "PRECHECK_FAILED" ? <Tx hash={r.job.tx_hash} /> : <span className="text-[var(--ink3)]">—</span>}</td>
                <td>{r.badge ? <Badge k={r.badge} /> : <span className="text-[var(--ink3)]">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <Empty>{q ? `'${q}' 검색 결과 없음` : "내역 없음"}</Empty>}
      <Pager {...pg} />
    </section>
  );
}
