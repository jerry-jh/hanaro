"use client";

import { PLATFORM_NAME } from "../../../../../shared/deployment";
import { useState } from "react";
import { useApiMode } from "@/lib/use-api-mode";
import { Card, Empty, Kpi, Pager, Source, TransactionTime, Tx, usePaged } from "@/components/common";
import { sameDay } from "@/lib/interbank";
import { MONEY, amountText, periodLabel, won } from "@/lib/labels";
import { usePayments } from "@/lib/payments-store";
import { Money, Result, Tabs, spanTabs, type Span } from "./parts";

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
      <Kpi label="고객 예금토큰" value={won((p.customers.length ? p.customers : p.vendors).reduce((s, v) => s + v.balance, 0))} unit="원">
        <div className="s">
          {MONEY.dt} · 고객 {p.customers.length || p.vendors.length}곳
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
  const real = useApiMode() === "http";
  const { pick, tabs } = spanTabs(p.payments, p.demoTimestamp, p.thisMonth, real);
  const [span, setSpan] = useState<Span>(tabs[0].n ? "today" : real && !tabs[1].n ? "all" : "month");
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
            <th className="n">{real ? "고객 지갑 입금" : "고객 지갑 발행"}</th>
            <th>결과</th>
            <th className="n">거래 해시</th>
          </tr>
        </thead>
        <tbody>
          {pg.slice.map((x) => (
            <tr key={x.id ?? x.tx}>
              <td className="when"><TransactionTime blockAt={x.blockAt} demoAt={x.at} /></td>
              <td>{x.payerBank}</td>
              <td>
                {x.vendor}
                {x.purpose && <span className="sub">{x.purpose}</span>}
              </td>
              <td className="n">
                {x.sameBank ? "—" : <Money amount={x.amount} kind={MONEY.cbdc} />}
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
  const mode = useApiMode();
  const vendorAddresses = new Set(p.vendors.map(vendor => vendor.address?.toLowerCase()));
  const otherCustomers = p.customers.filter(customer => !vendorAddresses.has(customer.address.toLowerCase()));
  const rows = [...p.vendors, ...otherCustomers.map(customer => ({
    vendor: customer.name, balance: customer.balance, received: [], converted: 0,
  }))].sort((a, b) => b.balance - a.balance);
  return (
    <Card title="고객 지갑" sub={<Source kind={mode === "http" ? "chain" : "demo"} />} right={<span className="text-[12px] text-[var(--ink3)]">고객 {rows.length}곳</span>}>
      <table>
        <thead>
          <tr>
            <th>고객</th>
            <th className="n">잔액</th>
            <th className="n">이번 달 입금</th>
            {detail && mode === "mock" && <th className="n">예금 전환</th>}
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
                {detail && mode === "mock" && <td className="n">{v.converted ? `${won(v.converted)}원` : <span className="text-[var(--ink3)]">0원</span>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <Empty>내역 없음</Empty>}
    </Card>
  );
}

function PlatformSettlementTable() {
  const { platformRows } = usePayments();
  if (platformRows === null) return null;
  if (platformRows === "unavailable") return <Card title={`${PLATFORM_NAME} 원화 정산`}><Empty>원화 정산을 불러오지 못했습니다.</Empty></Card>;
  return (
    <Card title={`${PLATFORM_NAME} 원화 정산`}>
      <table>
        <thead>
          <tr>
            <th>정산 월</th>
            <th className="n">PG 차감 후</th>
            <th className="n">건물 몫</th>
            <th className="n">플랫폼 몫</th>
            <th>출처</th>
            <th className="n">건물 몫 전환 거래</th>
          </tr>
        </thead>
        <tbody>
          {platformRows.map(row => (
            <tr key={row.settlement_id} data-deck8-platform-share={row.operator_amount}>
              <td>{periodLabel(row.period)}</td>
              <td className="n">{amountText(row.net_amount)}</td>
              <td className="n">{amountText(row.building_amount)}</td>
              <td className="n"><b>{won(row.operator_amount)}원</b></td>
              <td>{row.source === "chain+evidence" ? "시연 정산 증빙" : "서버 정산 기록"}</td>
              <td className="n"><Tx hash={row.tx_hash} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!platformRows.length && <Empty>확인된 원화 정산 내역 없음</Empty>}
    </Card>
  );
}

export function BankDashboard() {
  const p = usePayments();
  const mode = useApiMode();
  const b = p.accounts?.accounts[0];
  const todaySum = p.payments.filter((x) => !x.sameBank && sameDay(x.at, p.demoTimestamp)).reduce((s, x) => s + x.amount, 0);
  return (
    <>
      <Kpis />
      <PlatformSettlementTable />
      <ReceiveTable size={5} />
      <div className="grid grid-cols-[1.75fr_1fr] items-start gap-4">
        <WalletTable />
        <Card title="결제 계정" right={<Source kind={mode === "http" ? "chain" : "demo"} />}>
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
