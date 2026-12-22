"use client";

import { AppShell, useHashView, type NavGroup } from "@/components/shell";
import { ReasonDialog } from "@/components/ui";
import BudgetView from "@/components/views/BudgetView";
import DashboardView from "@/components/views/DashboardView";
import HistoryView from "@/components/views/HistoryView";
import ProgramView from "@/components/views/ProgramView";
import VoucherView from "@/components/views/VoucherView";
import { OFFICER, ymd } from "@/lib/labels";
import { DistrictProvider, useDistrict } from "@/lib/store";

type View = "dash" | "op" | "inc" | "voucher" | "history" | "budget";

const NAV: NavGroup<View>[] = [
  { sec: null, items: [{ key: "dash", label: "대시보드" }] },
  {
    sec: "심사",
    items: [
      { key: "op", label: "운영보전금" },
      { key: "inc", label: "과태료 연계 인센티브" },
    ],
  },
  {
    sec: "집행",
    items: [
      { key: "voucher", label: "운영보전금 사용·반납" },
      { key: "history", label: "승인 내역" },
      { key: "budget", label: "예산" },
    ],
  },
];

const TITLE: Record<View, string> = {
  dash: "대시보드",
  op: "운영보전금 심사",
  inc: "과태료 연계 인센티브 심사",
  voucher: "운영보전금 사용·반납",
  history: "승인 내역",
  budget: "예산",
};
const VIEWS = Object.keys(TITLE) as View[];

export default function Page() {
  return (
    <DistrictProvider>
      <Shell />
    </DistrictProvider>
  );
}

function Shell() {
  const s = useDistrict();
  const [view, go] = useHashView(VIEWS, "dash");

  const pending = (p: "op" | "inc") => s.reviews.filter((r) => r.program === p && r.status === "Recorded").length;
  const badge = (k: View) => (k === "op" || k === "inc" ? pending(k) : k === "voucher" && s.returnable > 0 ? "반납" : 0);

  return (
    <AppShell
      org="district"
      nav={NAV}
      view={view}
      onNav={go}
      badge={badge}
      title={TITLE[view]}
      date={s.demoTimestamp ? ymd(s.demoTimestamp) : ""}
      block={s.blockNumber}
      officer={OFFICER}
      team="미추홀구청 · 공유주차 지원 사업"
      writesEnabled={s.writesEnabled}
      loaded={s.loaded}
      loadError={s.loadError}
      reload={s.reload}
      toast={s.toast}
      overlay={<ReasonDialog />}
    >
      {view === "dash" && <DashboardView />}
      {view === "op" && <ProgramView key="op" program="op" />}
      {view === "inc" && <ProgramView key="inc" program="inc" />}
      {view === "voucher" && <VoucherView />}
      {view === "history" && <HistoryView />}
      {view === "budget" && <BudgetView />}
    </AppShell>
  );
}
