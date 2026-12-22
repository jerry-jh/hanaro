"use client";

import { useState } from "react";
import { AmountInput, Card, Empty, FieldError, Kpi, Pager, Source, Spinner, TransactionTime, Tx, usePaged } from "@/components/common";
import { MONEY, mdhm, won, ymd } from "@/lib/labels";
import { usePayments, type Vendor } from "@/lib/payments-store";
import { Done, Money, Result, Tabs } from "./parts";

const monthOf = (at: number | null) => at === null ? 0 : Number(ymd(at).slice(5, 7));

function Kpis({ v }: { v: Vendor }) {
  const p = usePayments();
  const month = v.received.filter((x) => p.thisMonth(x.at));
  const convMonth = v.conversions.filter((c) => p.thisMonth(Date.parse(c.requested_at) / 1000));
  return (
    <section className="kpis">
      <Kpi label="예금토큰 잔액" value={won(v.balance)} unit="원">
        <div className="s">{MONEY.dt} · {v.bank}</div>
      </Kpi>
      <Kpi label="이번 달 입금" value={won(month.reduce((s, x) => s + x.amount, 0))} unit="원">
        <div className="s">{month.length}건</div>
      </Kpi>
      {v.source === "demo_setting" && <Kpi label="예금 전환" value={won(convMonth.reduce((s, c) => s + c.amount, 0))} unit="원">
        <div className="s">이번 달 {convMonth.length}건</div>
      </Kpi>}
    </section>
  );
}

// 예금 전환 (API 없음, 시연 설정값): 처리 중 → 완료
function ConvertCard({ v }: { v: Vendor }) {
  const p = usePayments();
  const [amount, setAmount] = useState(v.balance);
  const busy = p.converting === v.vendor;
  const ok = Number.isInteger(amount) && amount > 0 && amount <= v.balance;
  return (
    <Card title="예금 전환" right={<Source kind="demo" />}>
      <div className="px-5 pb-5">
        <div className="fgrid">
          <span className="req">전환 금액</span>
          <AmountInput value={amount} onChange={setAmount} label="전환 금액" bad={!ok && !busy && !!v.balance} />
          {!ok && !busy && !!v.balance && <FieldError>{amount > v.balance ? `잔액 ${won(v.balance)}원 초과` : "1원 이상"}</FieldError>}
          <span>받는 곳</span>
          <input className="inp" value={`${v.bank} 예금 계좌`} readOnly aria-label="받는 곳" />
        </div>
        <div className="prow">
          {busy ? (
            <span className="stt pending">
              <Spinner />
              처리 중
            </span>
          ) : (
            <span className="text-[12px] text-[var(--ink3)]">{MONEY.dt} → 예금</span>
          )}
          <button className="btn" disabled={busy || !ok} onClick={() => p.convert(v.vendor, amount)}>
            {busy && <Spinner />}
            전환
          </button>
        </div>
      </div>
    </Card>
  );
}

function DepositTable({ v }: { v: Vendor }) {
  const months = [...new Set(v.received.map((x) => monthOf(x.at)))].sort((a, b) => b - a);
  const [m, setM] = useState<number>(months[0] ?? 0);
  const rows = v.received.filter((x) => monthOf(x.at) === m);
  const pg = usePaged(rows, 8);
  return (
    <section className="card">
      <div className="ch">
        <div className="flex items-center gap-3">
          <h2>입금 내역</h2>
          <Source kind="chain" />
        </div>
        <Tabs tabs={months.map((x) => ({ key: String(x), label: x ? `${x}월` : "일시 기록 없음", n: v.received.filter((r) => monthOf(r.at) === x).length }))} value={String(m)} onChange={(k) => setM(Number(k))} />
      </div>
      <table className="tight">
        <thead>
          <tr>
            <th>일시</th>
            <th>보낸 곳</th>
            <th>용도</th>
            <th className="n">금액</th>
            <th>결과</th>
            <th className="n">거래 해시</th>
          </tr>
        </thead>
        <tbody>
          {pg.slice.map((x) => (
            <tr key={x.id ?? x.tx}>
              <td className="when"><TransactionTime blockAt={x.blockAt} demoAt={x.at} /></td>
              <td>
                <span className="ell" title={x.building}>
                  {x.building}{v.source === "demo_setting" || x.building_id ? " 공동 지갑" : ""}
                </span>
              </td>
              <td>{x.purpose ?? "—"}</td>
              <td className="n">
                <Money amount={x.amount} kind={MONEY.dt} />
              </td>
              <td>
                <Result proof={x.proof} />
              </td>
              <td className="n">
                <Tx hash={x.tx} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty>내역 없음</Empty>}
      <Pager {...pg} />
    </section>
  );
}

export function VendorDeposits({ v }: { v: Vendor }) {
  return (
    <>
      <Kpis v={v} />
      <div className={v.source === "demo_setting" ? "grid grid-cols-[1.75fr_1fr] items-start gap-4" : ""}>
        <DepositTable v={v} />
        {v.source === "demo_setting" && <ConvertCard key={`${v.vendor}:${v.balance}`} v={v} />}
      </div>
    </>
  );
}

export function VendorConvert({ v }: { v: Vendor }) {
  const rows = [...v.conversions].sort((a, b) => Date.parse(b.requested_at) - Date.parse(a.requested_at));
  const pg = usePaged(rows, 8);
  return (
    <>
      <Kpis v={v} />
      <div className="grid grid-cols-[1.75fr_1fr] items-start gap-4">
        <section className="card">
          <div className="ch">
            <div className="flex items-center gap-3">
              <h2>전환 내역</h2>
              <Source kind="demo" />
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>요청 일시</th>
                <th className="n">금액</th>
                <th>받는 곳</th>
                <th>상태</th>
                <th>완료 일시</th>
              </tr>
            </thead>
            <tbody>
              {pg.slice.map((c) => (
                <tr key={c.id}>
                  <td>{mdhm(c.requested_at)}</td>
                  <td className="n">
                    <Money amount={c.amount} kind={MONEY.dt} sign="−" />
                  </td>
                  <td>{c.destination}</td>
                  <td>
                    {c.status === "DONE" ? (
                      <Done />
                    ) : (
                      <span className="stt pending">
                        <Spinner />
                        처리 중
                      </span>
                    )}
                  </td>
                  <td>{c.done_at ? mdhm(c.done_at) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty>내역 없음</Empty>}
          <Pager {...pg} />
        </section>
        <ConvertCard key={`${v.vendor}:${v.balance}`} v={v} />
      </div>
    </>
  );
}
