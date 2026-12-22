"use client";

import { bankRoute, type Bank } from "../../../../../shared/deployment";
import type { BankOrg } from "@/lib/orgs";
import { BankDashboard, CustomerWalletView, ReceiveView } from "@/components/payments/BankB";
import { AppShell, useHashView, type NavGroup } from "@/components/shell";
import { ymd } from "@/lib/labels";
import { PaymentsProvider, usePayments } from "@/lib/payments-store";

type View = "dash" | "receive" | "wallet";

const NAV: NavGroup<View>[] = [
  { sec: null, items: [{ key: "dash", label: "대시보드" }] },
  { sec: "결제", items: [{ key: "receive", label: "결제 수신" }] },
  { sec: "조회", items: [{ key: "wallet", label: "고객 지갑" }] },
];
const TITLE: Record<View, string> = { dash: "대시보드", receive: "결제 수신", wallet: "고객 지갑" };
const VIEWS = Object.keys(TITLE) as View[];

export default function ReadBankPage({ bank }: { bank: Bank }) {
  return (
    <PaymentsProvider audience="bank" bankRole={bank.id}>
      <Shell bank={bank} />
    </PaymentsProvider>
  );
}

function Shell({ bank }: { bank: Bank }) {
  const p = usePayments();
  const [view, go] = useHashView(VIEWS, "dash");
  return (
    <AppShell
      org={bankRoute(bank.id) as BankOrg}
      nav={NAV}
      view={view}
      onNav={go}
      title={TITLE[view]}
      date={p.demoTimestamp ? ymd(p.demoTimestamp) : ""}
      block={p.blockNumber}
      approval={false}
      officer="결제 담당"
      team={`${bank.name} · ${bank.role}`}
      writesEnabled
      loaded={p.loaded}
      loadError={p.loadError}
      reload={p.reload}
      toast={p.toast}
    >
      {view === "dash" && <BankDashboard />}
      {view === "receive" && <ReceiveView />}
      {view === "wallet" && <CustomerWalletView />}
    </AppShell>
  );
}
