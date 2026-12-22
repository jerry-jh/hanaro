"use client";

import { useState } from "react";
import { Card, Empty, Kpi, Pager, Source, Tx, usePaged } from "@/components/common";
import { sameDay, type Interbank } from "@/lib/interbank";
import { MONEY, mdhm, won } from "@/lib/labels";
import { usePayments } from "@/lib/payments-store";
import { BankRoute, Money, Result, Tabs, spanTabs, when, type Span } from "./parts";

const BANK_ROLE: Record<string, string> = { "은행 A": "건물·구청 거래 은행", "은행 B": "업체 거래 은행" };

function useToday() {
  const p = usePayments();
  const today = p.payments.filter((x) => sameDay(x.at, p.demoTimestamp));
  return { today, todaySum: today.reduce((s, x) => s + x.amount, 0) };
}

// 은행 간 결제 표 (거래 1건 = 상환 · 이전 · 발행)
function InterbankTable({ size, wide }: { size: number; wide?: boolean }) {
  const p = usePayments();
  const { pick, tabs } = spanTabs(p.payments, p.demoTimestamp, p.thisMonth);
  const [span, setSpan] = useState<Span>(tabs[0].n ? "today" : "month");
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
            <tr key={x.tx}>
              <td className="when">{when(x.at, p.demoTimestamp)}</td>
              <td>
                <BankRoute row={x} />
              </td>
              {wide && (
                <td>
                  {x.building}
                  <span className="sub">{x.payerBank} · 공동 지갑</span>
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
  const { todaySum } = useToday();
  if (!p.accounts) return <Card title="결제 계정">{<Empty>내역 없음</Empty>}</Card>;
  return (
    <Card title="결제 계정" right={<Source kind="demo" />}>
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
            <tr key={a.bank}>
              <td>
                <b>{a.bank}</b>
                <span className="sub">{BANK_ROLE[a.bank]}</span>
              </td>
              <td className="n">
                <b>{won(a.balance)}원</b>
              </td>
              <td className="n">{won(a.bank === "은행 A" ? todaySum : 0)}원</td>
              <td className="n">{won(a.bank === "은행 B" ? todaySum : 0)}원</td>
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
  const acc = (bank: string) => p.accounts?.accounts.find((a) => a.bank === bank)?.balance;
  return (
    <section className="kpis four">
      <Kpi label={`${MONEY.cbdc} 발행`} value={p.accounts ? won(p.accounts.issued) : "—"} unit={p.accounts ? "원" : undefined}>
        <div className="s">은행 A · 은행 B 결제 계정</div>
      </Kpi>
      <Kpi label="은행 A 결제 계정" value={acc("은행 A") !== undefined ? won(acc("은행 A")!) : "—"} unit="원">
        <div className="s">
          오늘 −{won(todaySum)} · {MONEY.cbdc}
        </div>
      </Kpi>
      <Kpi label="은행 B 결제 계정" value={acc("은행 B") !== undefined ? won(acc("은행 B")!) : "—"} unit="원">
        <div className="s">
          오늘 +{won(todaySum)} · {MONEY.cbdc}
        </div>
      </Kpi>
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
            <b>은행 A · 은행 B</b>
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
  const [bank, setBank] = useState<"은행 A" | "은행 B">("은행 A");
  const acc = p.accounts?.accounts.find((a) => a.bank === bank);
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
            <Source kind="demo" />
          </div>
          <Tabs
            tabs={(p.accounts?.accounts ?? []).map((a) => ({ key: a.bank, label: a.bank, n: a.entries.length }))}
            value={bank}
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
              <tr key={`${e.kind}:${e.tx_hash}`}>
                <td>{mdhm(e.at)}</td>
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
