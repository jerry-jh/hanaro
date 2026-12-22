"use client";

import { useState } from "react";
import { Card, Empty, Kpi, Pager, Source, Tx, usePaged } from "@/components/common";
import { sameDay } from "@/lib/interbank";
import { MONEY, won } from "@/lib/labels";
import { usePayments } from "@/lib/payments-store";
import { Money, Result, Tabs, spanTabs, when, type Span } from "./parts";

function Kpis() {
  const p = usePayments();
  const today = p.payments.filter((x) => sameDay(x.at, p.demoTimestamp));
  const pending = p.payments.filter((x) => x.proof === "pending");
  return (
    <section className="kpis">
      <Kpi label="오늘 받은 결제" value={won(today.reduce((s, x) => s + x.amount, 0))} unit="원">
        <div className="s">
          {today.length}건 · {MONEY.cbdc}
        </div>
      </Kpi>
      <Kpi label="업체 예금토큰" value={won(p.vendors.reduce((s, v) => s + v.balance, 0))} unit="원">
        <div className="s">
          {MONEY.dt} · 업체 {p.vendors.length}곳
        </div>
      </Kpi>
      <Kpi label="확인 중" value={pending.length} unit="건">
        {pending[0] && (
          <div className="s">
            {pending[0].purpose ?? pending[0].vendor} {won(pending[0].amount)}
          </div>
        )}
      </Kpi>
    </section>
  );
}

// 결제 수신: 받은 기관용 디지털화폐와 고객 지갑 발행(일반 예금토큰)이 같은 거래
function ReceiveTable({ size }: { size: number }) {
  const p = usePayments();
  const { pick, tabs } = spanTabs(p.payments, p.demoTimestamp, p.thisMonth);
  const [span, setSpan] = useState<Span>(tabs[0].n ? "today" : "month");
  const rows = pick(span);
  const pg = usePaged(rows, size);
  return (
    <section className="card">
      <div className="ch">
        <div className="flex items-center gap-3">
          <h2>결제 수신</h2>
          <Source kind="chain" />
        </div>
        <Tabs tabs={tabs} value={span} onChange={setSpan} />
      </div>
      <table className="tight">
        <thead>
          <tr>
            <th>시각</th>
            <th>보낸 은행</th>
            <th>받는 고객</th>
            <th className="n">받음</th>
            <th className="n">고객 지갑 발행</th>
            <th>결과</th>
            <th className="n">거래 해시</th>
          </tr>
        </thead>
        <tbody>
          {pg.slice.map((x) => (
            <tr key={x.tx}>
              <td className="when">{when(x.at, p.demoTimestamp)}</td>
              <td>{x.payerBank}</td>
              <td>
                {x.vendor}
                {x.purpose && <span className="sub">{x.purpose}</span>}
              </td>
              <td className="n">
                <Money amount={x.amount} kind={MONEY.cbdc} />
              </td>
              <td className="n">
                <Money amount={x.amount} kind={MONEY.dt} sign="+" />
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

// 고객 지갑: 업체별 일반 예금토큰 (고객 잔액 API 없음, 시연 설정값)
function WalletTable({ detail }: { detail?: boolean }) {
  const p = usePayments();
  const rows = [...p.vendors].sort((a, b) => b.balance - a.balance);
  return (
    <Card title="고객 지갑" sub={<Source kind="demo" />} right={<span className="text-[12px] text-[var(--ink3)]">업체 {rows.length}곳</span>}>
      <table>
        <thead>
          <tr>
            <th>고객</th>
            <th className="n">잔액</th>
            <th className="n">이번 달 입금</th>
            {detail && <th className="n">예금 전환</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => {
            const month = v.received.filter((x) => p.thisMonth(x.at));
            return (
              <tr key={v.vendor}>
                <td>{v.vendor}</td>
                <td className="n">
                  <b>{won(v.balance)}원</b>
                  {detail && <span className="sub">{MONEY.dt}</span>}
                </td>
                <td className="n">
                  {detail ? `${won(month.reduce((s, x) => s + x.amount, 0))}원 · ` : ""}
                  {month.length}건
                </td>
                {detail && <td className="n">{v.converted ? `${won(v.converted)}원` : <span className="text-[var(--ink3)]">0원</span>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <Empty>내역 없음</Empty>}
    </Card>
  );
}

export function BankBDashboard() {
  const p = usePayments();
  const b = p.accounts?.accounts.find((a) => a.bank === "은행 B");
  const todaySum = p.payments.filter((x) => sameDay(x.at, p.demoTimestamp)).reduce((s, x) => s + x.amount, 0);
  return (
    <>
      <Kpis />
      <ReceiveTable size={5} />
      <div className="grid grid-cols-[1.75fr_1fr] items-start gap-4">
        <WalletTable />
        <Card title="결제 계정" right={<Source kind="demo" />}>
          <div className="sysrow">
            <span>잔액</span>
            <b>{b ? `${won(b.balance)}원` : "—"}</b>
          </div>
          <div className="sysrow">
            <span>돈의 종류</span>
            <b>{MONEY.cbdc}</b>
          </div>
          <div className="sysrow">
            <span>오늘 받음</span>
            <b>+{won(todaySum)}원</b>
          </div>
          <div className="sysrow">
            <span>출처</span>
            <b>한국은행 결제 계정</b>
          </div>
        </Card>
      </div>
    </>
  );
}

export function ReceiveView() {
  return (
    <>
      <Kpis />
      <ReceiveTable size={10} />
    </>
  );
}

export function CustomerWalletView() {
  return (
    <>
      <Kpis />
      <WalletTable detail />
    </>
  );
}
