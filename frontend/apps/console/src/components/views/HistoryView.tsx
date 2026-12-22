"use client";

import { useState } from "react";
import { Empty, Pager, Search, Source, Status, Tx, declined, usePaged } from "@/components/ui";
import { MONEY, OFFICER, periodLabel, PROGRAM_LABEL, REASON_LABEL, mdhm, monthOf, won, type Program } from "@/lib/labels";
import { useDistrict, type Review } from "@/lib/store";

type Result = "approved" | "held" | "rejected";
const resultOf = (r: Review): Result => (r.status === "Held" ? "held" : r.status === "Rejected" ? "rejected" : "approved");

const RESULT_TABS: { key: Result | "all"; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "approved", label: "승인" },
  { key: "held", label: "보류" },
  { key: "rejected", label: "반려" },
];

export default function HistoryView() {
  const { claims, memos, periods, real } = useDistrict();
  const [month, setMonth] = useState<number | "all">("all");
  const [program, setProgram] = useState<Program | "all">("all");
  const [res, setRes] = useState<Result | "all">("all");

  // 구청이 처리한 청구 (승인·보류·반려). 최근 처리부터
  const all = claims
    .filter((c) => c.status !== "Recorded" && c.status !== "Missing")
    .sort((a, b) => b.period - a.period || (b.decided?.at ?? "").localeCompare(a.decided?.at ?? ""));

  const [q, setQ] = useState("");
  const base = all.filter(
    (r) => (month === "all" || (real ? r.period : monthOf(r.period)) === month) && (program === "all" || r.program === program) && (!q || r.building.includes(q.trim())),
  );
  const rows = base.filter((r) => res === "all" || resultOf(r) === res);
  const count = (d: Result) => base.filter((r) => resultOf(r) === d).length;
  const paid = base.reduce((s, r) => s + r.issued, 0);
  const pg = usePaged(rows, 7);

  return (
    <>
      <section className="card">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>승인 내역</h2>
            <label className="sel">
              <select
                value={month}
                onChange={(e) => setMonth(e.target.value === "all" ? "all" : Number(e.target.value))}
                aria-label="심사 월"
              >
                <option value="all">전체 월</option>
                {[...periods].reverse().map((p) => (
                  <option key={p} value={real ? p : monthOf(p)}>
                    {periodLabel(p)}
                  </option>
                ))}
              </select>
              <i>▾</i>
            </label>
            <Source kind="chain" />
          </div>
          <div className="t">
            {RESULT_TABS.map((t) => (
              <button key={t.key} className={`tab ${res === t.key ? "on" : ""}`} onClick={() => setRes(t.key)}>
                {t.label} {t.key === "all" ? base.length : count(t.key)}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-[var(--line2)] px-5 py-3">
          {(["all", "op", "inc"] as const).map((p) => (
            <button key={p} className={`chip ${program === p ? "on" : ""}`} onClick={() => setProgram(p)}>
              {p === "all" ? "전체 사업" : PROGRAM_LABEL[p]}
            </button>
          ))}
          <span className="ml-auto flex items-center gap-3 text-[12px] text-[var(--ink3)]">
            발행 {won(paid)}원
            <Search value={q} onChange={setQ} />
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>처리</th>
              <th>심사 월</th>
              <th>건물</th>
              <th>사업</th>
              <th>결과</th>
              <th>사유</th>
              <th className="n">지급액</th>
              <th className="n">심사 거래</th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((r) => (
              <tr key={r.id}>
                <td>
                  {r.decided ? mdhm(r.decided.at) : "—"}
                  {!real && <span className="sub">{OFFICER}</span>}
                </td>
                <td>{real ? periodLabel(r.period) : `${monthOf(r.period)}월`}</td>
                <td>
                  {r.building}
                  <span className="sub">{r.dong}</span>
                </td>
                <td>{PROGRAM_LABEL[r.program]}</td>
                <td>
                  <Status status={r.status} />
                  {declined(r) && <span className="sub">예산 잔액 불변</span>}
                </td>
                <td>
                  {r.reasonCode ? (
                    <>
                      {REASON_LABEL[r.reasonCode]}
                      {memos[r.id] && <span className="sub memo-line">{memos[r.id]}</span>}
                    </>
                  ) : (
                    <span className="text-[var(--ink3)]">—</span>
                  )}
                </td>
                <td className="n">
                  <b>{won(r.status === "Issued" ? r.issued : r.status === "Approved" ? r.amount : 0)}원</b>
                  {r.status === "Issued" && <span className="sub">{MONEY[r.program]}</span>}
                  {r.status === "Approved" && <span className="sub">발행 대기</span>}
                </td>
                <td className="n">{r.decided?.tx ? <Tx hash={r.decided.tx} /> : <span className="text-[var(--ink3)]">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>{q ? `'${q}' 검색 결과 없음` : "내역 없음"}</Empty>}
        <Pager {...pg} />
      </section>
    </>
  );
}
