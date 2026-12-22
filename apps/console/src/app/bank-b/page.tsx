"use client";

import { BankBDashboard, CustomerWalletView, ReceiveView } from "@/components/payments/BankB";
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

export default function Page() {
  return (
    <PaymentsProvider>
      <Shell />
    </PaymentsProvider>
  );
}

function Shell() {
  const p = usePayments();
  const [view, go] = useHashView(VIEWS, "dash");
  return (
    <AppShell
      org="bank-b"
      nav={NAV}
      view={view}
      onNav={go}
      title={TITLE[view]}
      date={p.demoTimestamp ? ymd(p.demoTimestamp) : ""}
      block={p.blockNumber}
      approval={false}
      officer="결제 담당"
      team="은행 B · 업체 거래 은행"
      writesEnabled
      loaded={p.loaded}
      loadError={p.loadError}
      reload={p.reload}
      toast={p.toast}
    >
      {view === "dash" && <BankBDashboard />}
      {view === "receive" && <ReceiveView />}
      {view === "wallet" && <CustomerWalletView />}
    </AppShell>
  );
}
