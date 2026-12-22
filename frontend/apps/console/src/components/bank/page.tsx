"use client";

import { bankRoute, type Bank, type BankRole } from "../../../../../shared/deployment";
import ReadBankPage from "@/components/payments/BankPage";
import { Skeleton } from "@/components/common";
import { useDeployment } from "@/lib/use-deployment";
import type { BankOrg } from "@/lib/orgs";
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
      { key: "issue", label: "지원금 발행" },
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
  issue: "지원금 발행",
  pay: "지급 실행",
  interbank: "은행 간 결제",
  account: "결제 계정",
  wallet: "고객 지갑",
  ledger: "거래 내역",
  audit: "감사 기록",
};
const VIEWS = Object.keys(TITLE) as View[];

export default function BankPage({ bankRole }: { bankRole: BankRole }) {
  const { deployment, failed } = useDeployment();
  const bank = deployment?.banks.find(item => item.id === bankRole);
  if (!deployment) return failed ? <p role="alert">배포 정보를 불러올 수 없습니다.</p> : <Skeleton />;
  if (!bank) return <p role="status">현재 배포에서 이 은행은 사용하지 않습니다.</p>;

  const parking = deployment.parking_bank_role ??
    deployment.buildings.find(item => item.id === deployment.default_building_id)?.bank_role;
  if (bank.id !== "bankA" && bank.id !== parking) return <ReadBankPage bank={bank} />;

  return (
    <BankProvider bankRole={bank.id}>
      <Shell bank={bank} />
    </BankProvider>
  );
}

function Shell({ bank }: { bank: Bank }) {
  const parking = bank.id !== "bankA";
  const b = useBank();
  const tasks = useTasks();
  const [view, go] = useHashView(VIEWS, "dash");
  const count = (k: string) => tasks.filter((t) => t.kind === k).length;
  const badge = (k: View) => (k === "settle" ? count("settlement") : k === "issue" ? count("issue") : k === "pay" ? count("payment") : 0);

  return (
    <AppShell
      org={bankRoute(bank.id) as BankOrg}
      nav={NAV.map(g=>({...g,items:g.items.filter(i=>parking ? i.key !== "issue" : i.key !== "settle")}))}
      view={view}
      onNav={go}
      badge={badge}
      title={TITLE[view]}
      date={b.demoTimestamp ? ymd(b.demoTimestamp) : ""}
      block={b.blockNumber}
      officer={BANK_OFFICER}
      team={`${bank.name} · ${bank.role}`}
      writesEnabled={b.writesEnabled}
      loaded={b.loaded}
      loadError={b.loadError}
      reload={b.reload}
      toast={b.toast}
    >
      {view === "dash" && <BankDashboard />}
      {view === "settle" && (parking ? <SettlementView /> : <p>주차수익 전환은 건물 지갑 은행 업무입니다.</p>)}
      {view === "issue" && (!parking ? <IssueView /> : <p>지원금 발행은 구금고 업무입니다.</p>)}
      {view === "pay" && <PaymentView />}
      {view === "interbank" && <InterbankView />}
      {view === "account" && <AccountView />}
      {view === "wallet" && <WalletView />}
      {view === "ledger" && <LedgerView />}
      {view === "audit" && <AuditView />}
    </AppShell>
  );
}
