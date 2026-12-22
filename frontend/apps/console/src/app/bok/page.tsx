"use client";

import { BokAccountView, BokDashboard, BokInterbankView } from "@/components/payments/Bok";
import { AppShell, useHashView, type NavGroup } from "@/components/shell";
import { ymd } from "@/lib/labels";
import { PaymentsProvider, usePayments } from "@/lib/payments-store";

type View = "dash" | "interbank" | "account";

const NAV: NavGroup<View>[] = [
  { sec: null, items: [{ key: "dash", label: "대시보드" }] },
  {
    sec: "결제",
    items: [
      { key: "interbank", label: "은행 간 결제" },
      { key: "account", label: "결제 계정" },
    ],
  },
];
const TITLE: Record<View, string> = { dash: "대시보드", interbank: "은행 간 결제", account: "결제 계정" };
const VIEWS = Object.keys(TITLE) as View[];

export default function Page() {
  return (
    <PaymentsProvider audience="centralBank">
      <Shell />
    </PaymentsProvider>
  );
}

function Shell() {
  const p = usePayments();
  const [view, go] = useHashView(VIEWS, "dash");
  return (
    <AppShell
      org="bok"
      nav={NAV}
      view={view}
      onNav={go}
      title={TITLE[view]}
      date={p.demoTimestamp ? ymd(p.demoTimestamp) : ""}
      block={p.blockNumber}
      approval={false}
      officer="결제 담당"
      team="한국은행 · 기관용 디지털화폐"
      writesEnabled
      loaded={p.loaded}
      loadError={p.loadError}
      reload={p.reload}
      toast={p.toast}
    >
      {view === "dash" && <BokDashboard />}
      {view === "interbank" && <BokInterbankView />}
      {view === "account" && <BokAccountView />}
    </AppShell>
  );
}
