"use client";
import { useApiMode } from "@/lib/use-api-mode";

import { useState } from "react";
import { Card, Empty, Kpi, Pager, Search, Source, TransactionTime, Tx, usePaged } from "@/components/common";
import { mockControls } from "@/lib/api";
import { MONEY, PROOF_LABEL, mdhmTs, won, ymd } from "@/lib/labels";
import { useBank } from "@/lib/bank-store";
import { Route, useTasks, type TaskKind } from "./parts";

const KIND_TABS: { key: TaskKind | "all"; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "issue", label: "지원금 발행" },
  { key: "payment", label: "지급 실행" },
  { key: "settlement", label: "정산 전환" },
];
const STATE_CHIPS = [
  { key: "ready", label: "처리 대기" },
  { key: "running", label: "처리 중" },
  { key: "rejected", label: "사전 거절" },
] as const;

const sameDay = (a: number | null, b: number) => a !== null && ymd(a) === ymd(b);

export default function BankDashboard() {
  const mode = useApiMode();
  const b = useBank();
  const tasks = useTasks();
  const [kind, setKind] = useState<TaskKind | "all">("all");
  const [st, setSt] = useState<"ready" | "running" | "rejected">("ready");
  const [q, setQ] = useState("");

  const byKind = (k: TaskKind | "all") => tasks.filter((t) => k === "all" || t.kind === k);
  const rows = byKind(kind).filter((t) => t.state === st && (!q || t.building.includes(q.trim())));
  const pg = usePaged(rows, 6);

  const real = mode === "http";
  const parking = real ? b.customers.reduce((sum, customer) => sum + customer.balance, 0)
    : b.wallets.reduce((sum, wallet) => sum + wallet.parking, 0);
  const op = b.wallets.reduce((s, w) => s + w.op, 0);
  const inc = b.wallets.reduce((s, w) => s + w.inc, 0);
  const today = b.interbank.filter((x) => sameDay(x.at, b.demoTimestamp));

  return (
    <>
      <section className={real ? "kpis" : "kpis four"}>
        <Kpi label="처리 대기" value={tasks.length} unit="건">
          <div className="s">
            지원금 발행 {byKind("issue").length} · 지급 실행 {byKind("payment").length} · 정산 전환 {byKind("settlement").length}
          </div>
        </Kpi>
        <Kpi label="고객 예금토큰 잔액" value={won(parking)} unit="원">
          <div className="s">
            {MONEY.dt} · {real ? `등록 고객 ${b.customers.length}곳` : `공동 지갑 ${b.wallets.length}곳`}
          </div>
        </Kpi>
        {!real && <Kpi label="운영보전금 잔액" value={won(op + inc)} unit="원">
          <div className="s">
            운영보전금 {won(op)} · 인센티브 {won(inc)}
          </div>
        </Kpi>}
        <Kpi label="결제 계정" value={b.account ? won(b.account.balance) : "—"} unit={b.account ? "원" : undefined}>
          <div className="s">
            {MONEY.cbdc} · 오늘 은행 간 결제 {today.length}건
          </div>
        </Kpi>
      </section>

      <section className="card big">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>처리할 업무</h2>
            <Source kind="chain" />
          </div>
          <div className="t">
            {KIND_TABS.map((t) => (
              <button key={t.key} className={`tab ${kind === t.key ? "on" : ""}`} onClick={() => setKind(t.key)}>
                {t.label} {byKind(t.key).length}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line2)] px-5 py-3">
          {STATE_CHIPS.map((c) => (
            <button key={c.key} className={`chip ${st === c.key ? "on" : ""}`} onClick={() => setSt(c.key)}>
              {c.label} {byKind(kind).filter((t) => t.state === c.key).length}
            </button>
          ))}
          <span className="ml-auto">
            <Search value={q} onChange={setQ} placeholder="고객 검색" />
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>요청 시각</th>
              <th>업무</th>
              <th>고객</th>
              <th>근거</th>
              <th className="n">금액</th>
              <th>상태</th>
              <th className="n"></th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((t) => (
              <tr key={t.key}>
                <td>{t.at ? mdhmTs(t.at) : "—"}</td>
                <td>
                  <b>{t.title}</b>
                  <span className="sub">{t.sub}</span>
                </td>
                <td>
                  {t.building}
                  <span className="sub">{t.buildingSub}</span>
                </td>
                <td>
                  {t.tags.map((x) => (
                    <span key={x} className="tag">
                      {x}
                    </span>
                  ))}
                  {t.tagSub && <span className="sub">{t.tagSub}</span>}
                </td>
                <td className="n">
                  <b style={t.state === "rejected" ? { color: "var(--ink3)", textDecoration: "line-through" } : undefined}>{won(t.amount)}원</b>
                  {t.money}
                </td>
                <td>{t.status}</td>
                <td className="n">{t.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>{q ? `'${q}' 검색 결과 없음` : st === "ready" ? "처리할 건 없음" : "내역 없음"}</Empty>}
        <Pager {...pg} left={`총 ${rows.length}건 · 기관 역할 모의 승인`} />
      </section>

      <div className={real ? undefined : "grid grid-cols-[1.75fr_1fr] items-start gap-4"}>
        <Card
          title="은행 간 결제"
          sub={
            <span className="text-[12px] text-[var(--ink3)]">
              오늘 {today.length}건 · {won(today.reduce((s, x) => s + x.amount, 0))}원
            </span>
          }
          right={<Source kind="chain" />}
        >
          <table className="tight">
            <thead>
              <tr>
                <th>시각</th>
                <th>경로</th>
                <th>받는 곳</th>
                <th className="n">금액</th>
                <th>결과</th>
                <th className="n">거래 해시</th>
              </tr>
            </thead>
            <tbody>
              {b.interbank.slice(0, 3).map((x) => (
                <tr key={x.id ?? x.tx}>
                  <td className="when"><TransactionTime blockAt={x.blockAt} demoAt={x.at} /></td>
                  <td>
                    <Route row={mode === "http" ? x : undefined} />
                  </td>
                  <td>{x.vendor}</td>
                  <td className="n">
                    <b>{won(x.amount)}원</b>
                    <span className="sub">{MONEY.cbdc}</span>
                  </td>
                  <td>
                    <span className="st ok">{mode === "http" ? PROOF_LABEL[x.proof] : "확정"}</span>
                  </td>
                  <td className="n">
                    <Tx hash={x.tx} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!b.interbank.length && <Empty>내역 없음</Empty>}
        </Card>

        {!real && <Card title="공동 지갑 잔액" sub={<span className="text-[12px] text-[var(--ink3)]">{b.wallets.length}곳</span>} right={<Source kind="chain" />}>
          <div className="sysrow">
            <span>{MONEY.dt}</span>
            <b>{won(parking)}원</b>
          </div>
          <div className="sysrow">
            <span>{MONEY.op}</span>
            <b>{won(op)}원</b>
          </div>
          <div className="sysrow">
            <span>{MONEY.inc}</span>
            <b>{won(inc)}원</b>
          </div>
        </Card>}
      </div>

      <Card title="시스템 상태" right={<span className="stt approved"><i />{mode === "mock" ? "예시 데이터" : "연결"}</span>}>
        <div className="sysrow">
          <span>체인 연결</span>
          <b className={mode === "mock" ? "" : "ok"}>{mode === "mock" ? "예시 데이터" : "API 연결"}</b>
        </div>
        <div className="sysrow">
          <span>체인 쓰기</span>
          <b className={b.writesEnabled ? "ok" : "no"}>{b.writesEnabled ? "사용 가능" : "체인 쓰기 꺼짐"}</b>
        </div>
        <div className="sysrow">
          <span>확정 기준</span>
          <b>확인 {b.confirmations}블록</b>
        </div>
        {mode === "mock" && <div className="sysrow">
          <span>서명 대기</span>
          <b>{mockControls.enabled ? mockControls.pendingJobs() : b.signing}건</b>
        </div>}
        <div className="sysrow">
          <span>시연 시계</span>
          <b>
            {b.demoTimestamp ? ymd(b.demoTimestamp) : "—"} · {Math.floor(b.demoPeriod / 100)}년 {b.demoPeriod % 100}월
          </b>
        </div>
        <div className="sysrow">
          <span>데이터 출처</span>
          <b>{mode === "mock" ? "예시 데이터" : "체인 + 서버 DB"}</b>
        </div>
      </Card>
    </>
  );
}
