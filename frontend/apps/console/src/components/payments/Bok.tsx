"use client";

import { useDeployment } from "@/lib/use-deployment";
import { useState } from "react";
import { useApiMode } from "@/lib/use-api-mode";
import { Card, Empty, Kpi, Pager, Source, TransactionTime, Tx, usePaged } from "@/components/common";
import { sameDay, type Interbank } from "@/lib/interbank";
import { MONEY, demoMonth, mdhm, won } from "@/lib/labels";
import { usePayments } from "@/lib/payments-store";
import { BankRoute, Money, Result, Tabs, spanTabs, type Span } from "./parts";

function useToday() {
  const p = usePayments();
  const today = p.payments.filter((x) => sameDay(x.at, p.demoTimestamp));
  return { today, todaySum: today.reduce((s, x) => s + x.amount, 0) };
}

// 은행 간 결제 표 (거래 1건 = 상환 · 이전 · 발행)
function InterbankTable({ size, wide }: { size: number; wide?: boolean }) {
  const p = usePayments();
  const real = useApiMode() === "http";
  const { pick, tabs } = spanTabs(p.payments, p.demoTimestamp, p.thisMonth, real);
  const [span, setSpan] = useState<Span>(tabs[0].n ? "today" : real && !tabs[1].n ? "all" : "month");
  const rows = pick(span);
  const pg = usePaged(rows, size);
  return (
    <section className="card">
      <div className="ch">
        <div className="flex items-center gap-3">
          <h2>은행 간 결제</h2>
          <Source kind="chain" />
        </div>
        <Tabs tabs={tabs} value={span} onChange={setSpan} />
      </div>
      <table className="tight">
        <thead>
          <tr>
            <th>시각</th>
            <th>경로</th>
            {wide && <th>보낸 고객</th>}
            {wide && <th>받는 고객</th>}
            <th className="n">금액</th>
            <th>용도</th>
            <th>결과</th>
            <th className="n">거래 해시</th>
          </tr>
        </thead>
        <tbody>
          {pg.slice.map((x: Interbank) => (
            <tr key={x.id ?? x.tx}>
              <td className="when"><TransactionTime blockAt={x.blockAt} demoAt={x.at} /></td>
              <td>
                <BankRoute row={x} />
              </td>
              {wide && (
                <td>
                  {x.building}
                  <span className="sub">{x.payerBank}{x.building_id && " · 공동 지갑"}</span>
                </td>
              )}
              {wide && (
                <td>
                  {x.vendor}
                  <span className="sub">{x.recipientBank}</span>
                </td>
              )}
              <td className="n">
                <Money amount={x.amount} kind={MONEY.cbdc} />
              </td>
              <td>{x.purpose ?? "—"}</td>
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

// 결제 계정 표 (시연 설정값)
function AccountsTable() {
  const p = usePayments();
  const { today } = useToday();
  const { deployment } = useDeployment();
  const real = useApiMode() === "http";
  if (!p.accounts) return <Card title="결제 계정">{<Empty>내역 없음</Empty>}</Card>;
  return (
    <Card title="결제 계정" right={<Source kind={real ? "chain" : "demo"} />}>
      <table>
        <thead>
          <tr>
            <th>기관</th>
            <th className="n">잔액</th>
            <th className="n">오늘 보냄</th>
            <th className="n">오늘 받음</th>
          </tr>
        </thead>
        <tbody>
          {p.accounts.accounts.map((a) => (
            <tr key={a.bankRole} data-deck8-settlement-account={a.bankRole} data-amount={a.balance}>
              <td>
                <b>{a.bank}</b>
                <span className="sub">{deployment?.banks.find(bank => bank.id === a.bankRole)?.role}</span>
              </td>
              <td className="n">
                <b>{won(a.balance)}원</b>
              </td>
              <td className="n">{won(today.filter(row => row.payerBank === a.bank).reduce((sum, row) => sum + row.amount, 0))}원</td>
              <td className="n">{won(today.filter(row => row.recipientBank === a.bank).reduce((sum, row) => sum + row.amount, 0))}원</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Kpis() {
  const p = usePayments();
  const { today, todaySum } = useToday();
  const accounts = p.accounts?.accounts ?? [];
  return (
    <section className="kpis">
      <Kpi label={`${MONEY.cbdc} 발행`} value={p.accounts?.issued != null ? won(p.accounts.issued) : "—"} unit={p.accounts?.issued != null ? "원" : undefined}>
        <div className="s">결제 계정 {accounts.length}곳</div>
      </Kpi>
      <Kpi label="결제 계정 잔액 합계" value={won(accounts.reduce((sum, row) => sum + row.balance, 0))} unit="원" />
      <Kpi label="오늘 은행 간 결제" value={today.length} unit="건">
        <div className="s">
          {won(todaySum)}원 · {MONEY.cbdc}
        </div>
      </Kpi>
    </section>
  );
}

export function BokDashboard() {
  const p = usePayments();
  return (
    <>
      <Kpis />
      <InterbankTable size={5} />
      <div className="grid grid-cols-[1.75fr_1fr] items-start gap-4">
        <AccountsTable />
        <Card title="결제 방식">
          <div className="sysrow">
            <span>처리 단위</span>
            <b>상환 · 이전 · 발행 한 거래</b>
          </div>
          <div className="sysrow">
            <span>실패 시</span>
            <b>세 단계 모두 취소</b>
          </div>
          <div className="sysrow">
            <span>참여 기관</span>
            <b>{p.accounts?.accounts.map(account => account.bank).join(" · ")}</b>
          </div>
          <div className="sysrow">
            <span>확정 기준</span>
            <b>확인 {p.confirmations}블록</b>
          </div>
        </Card>
      </div>
    </>
  );
}

export function BokInterbankView() {
  return (
    <>
      <Kpis />
      <InterbankTable size={10} wide />
    </>
  );
}

const KIND_LABEL: Record<string, string> = { mint: "배정", interbank_out: "보냄", interbank_in: "받음" };

export function BokAccountView() {
  const p = usePayments();
  const real = useApiMode() === "http";
  const [bank, setBank] = useState<string | null>(null);
  const selected = bank ?? p.accounts?.accounts[0]?.bank ?? "";
  const acc = p.accounts?.accounts.find((a) => a.bank === selected);
  const rows = acc?.entries ?? [];
  const pg = usePaged(rows, 10);
  return (
    <>
      <Kpis />
      <AccountsTable />
      <section className="card">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>입출 내역</h2>
            <Source kind={real ? "chain" : "demo"} />
          </div>
          <Tabs
            tabs={(p.accounts?.accounts ?? []).map((a) => ({ key: a.bank, label: a.bank, n: a.entries.length }))}
            value={selected}
            onChange={setBank}
          />
        </div>
        <table>
          <thead>
            <tr>
              <th>시각</th>
              <th>구분</th>
              <th>상대</th>
              <th className="n">금액</th>
              <th className="n">거래 해시</th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((e) => (
              <tr key={`${e.kind}:${e.tx_hash}:${e.log_index ?? 0}`}>
                <td>{mdhm(e.at)}{e.demoAt != null && <span className="sub">{demoMonth(e.demoAt)}</span>}</td>
                <td>
                  <span className={`st ${e.kind === "interbank_out" ? "gr" : "ok"}`}>{KIND_LABEL[e.kind]}</span>
                </td>
                <td>{e.counterparty}</td>
                <td className="n">
                  <Money amount={e.amount} kind={MONEY.cbdc} sign={e.kind === "interbank_out" ? "−" : "+"} />
                </td>
                <td className="n">
                  <Tx hash={e.tx_hash} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>내역 없음</Empty>}
        <Pager {...pg} />
      </section>
    </>
  );
}
