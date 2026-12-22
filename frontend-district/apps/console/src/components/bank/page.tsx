"use client";

import BankDashboard from "@/components/bank/Dashboard";
import { AccountView, AuditView, InterbankView, LedgerView, WalletView } from "@/components/bank/Lookup";
import { useTasks } from "@/components/bank/parts";
import { IssueView, PaymentView, SettlementView } from "@/components/bank/Work";
import { AppShell, useHashView, type NavGroup } from "@/components/shell";
import { BankProvider, useBank } from "@/lib/bank-store";
import { BANK_OFFICER, ymd } from "@/lib/labels";

type View = "dash" | "settle" | "issue" | "pay" | "interbank" | "account" | "wallet" | "ledger" | "audit";

const NAV: NavGroup<View>[] = [
  { sec: null, items: [{ key: "dash", label: "운영 대시보드" }] },
  {
    sec: "업무",
    items: [
      { key: "settle", label: "정산 전환" },
      { key: "issue", label: "운영보전금 발행" },
      { key: "pay", label: "지급 실행" },
    ],
  },
  {
    sec: "결제",
    items: [
      { key: "interbank", label: "은행 간 결제" },
      { key: "account", label: "결제 계정" },
    ],
  },
  {
    sec: "조회",
    items: [
      { key: "wallet", label: "고객 지갑" },
      { key: "ledger", label: "거래 내역" },
      { key: "audit", label: "감사 기록" },
    ],
  },
];

const TITLE: Record<View, string> = {
  dash: "운영 대시보드",
  settle: "정산 전환",
  issue: "운영보전금 발행",
  pay: "지급 실행",
  interbank: "은행 간 결제",
  account: "결제 계정",
  wallet: "고객 지갑",
  ledger: "거래 내역",
  audit: "감사 기록",
};
const VIEWS = Object.keys(TITLE) as View[];

export default function BankPage({ bank = "bank-a" }: { bank?: "bank-a" | "bank-h" }) {
  return (
    <BankProvider bank={bank}>
      <Shell bank={bank} />
    </BankProvider>
  );
}

function Shell({ bank }: { bank: "bank-a" | "bank-h" }) {
  const b = useBank();
  const tasks = useTasks();
  const [view, go] = useHashView(VIEWS, "dash");
  const count = (k: string) => tasks.filter((t) => t.kind === k).length;
  const badge = (k: View) => (k === "settle" ? count("settlement") : k === "issue" ? count("issue") : k === "pay" ? count("payment") : 0);

  return (
    <AppShell
      org={bank}
      nav={NAV.map(g=>({...g,items:g.items.filter(i=>bank === "bank-h" ? i.key !== "issue" : i.key !== "settle")}))}
      view={view}
      onNav={go}
      badge={badge}
      title={TITLE[view]}
      date={b.demoTimestamp ? ymd(b.demoTimestamp) : ""}
      block={b.blockNumber}
      officer={BANK_OFFICER}
      team={bank === "bank-h" ? "은행 H · 주차수익 전환·지급" : "은행 A · 지원금 발행·지급"}
      writesEnabled={b.writesEnabled}
      loaded={b.loaded}
      loadError={b.loadError}
      reload={b.reload}
      toast={b.toast}
    >
      {view === "dash" && <BankDashboard />}
      {view === "settle" && (bank === "bank-h" ? <SettlementView /> : <p>주차수익 전환은 은행 H 업무입니다.</p>)}
      {view === "issue" && (bank === "bank-a" ? <IssueView /> : <p>지원금 발행은 은행 A 업무입니다.</p>)}
      {view === "pay" && <PaymentView bank={bank} />}
      {view === "interbank" && <InterbankView />}
      {view === "account" && <AccountView />}
      {view === "wallet" && <WalletView />}
      {view === "ledger" && <LedgerView />}
      {view === "audit" && <AuditView />}
    </AppShell>
  );
}
