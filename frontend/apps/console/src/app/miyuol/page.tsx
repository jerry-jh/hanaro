"use client";

import { PLATFORM_NAME } from "../../../../../shared/deployment";
import MiyuolDashboard from "@/components/miyuol/Dashboard";
import HistoryView from "@/components/miyuol/History";
import { RecordView, SettlementView } from "@/components/miyuol/Work";
import { AppShell, useHashView, type NavGroup } from "@/components/shell";
import { MIYUOL_OFFICER, ymd } from "@/lib/labels";
import { MiyuolProvider, useMiyuol } from "@/lib/miyuol-store";

type View = "dash" | "settle" | "record" | "history";

const NAV: NavGroup<View>[] = [
  { sec: null, items: [{ key: "dash", label: "대시보드" }] },
  {
    sec: "제출",
    items: [
      { key: "settle", label: "월말 정산" },
      { key: "record", label: "실적 제출" },
    ],
  },
  { sec: "조회", items: [{ key: "history", label: "제출 내역" }] },
];

const TITLE: Record<View, string> = {
  dash: "대시보드",
  settle: "월말 정산",
  record: "실적 제출",
  history: "제출 내역",
};
const VIEWS = Object.keys(TITLE) as View[];

export default function Page() {
  return (
    <MiyuolProvider>
      <Shell />
    </MiyuolProvider>
  );
}

function Shell() {
  const m = useMiyuol();
  const [view, go] = useHashView(VIEWS, "dash");
  const left = (k: "settle" | "record") =>
    k === "settle" ? m.settles.filter((s) => m.settlePhase(s) === "todo").length : m.records.filter((r) => m.recordPhase(r) === "todo").length;
  const badge = (k: View) => (k === "settle" || k === "record" ? left(k) : 0);

  return (
    <AppShell
      org="miyuol"
      nav={NAV}
      view={view}
      onNav={go}
      badge={badge}
      title={TITLE[view]}
      date={m.demoTimestamp ? ymd(m.demoTimestamp) : ""}
      block={m.blockNumber}
      officer={MIYUOL_OFFICER}
      team={`${PLATFORM_NAME} · 정산 담당`}
      writesEnabled={m.writesEnabled}
      loaded={m.loaded}
      loadError={m.loadError}
      reload={m.reload}
      toast={m.toast}
    >
      {view === "dash" && (
        <MiyuolDashboard
          open={(kind, key) => {
            m.setPick((p) => ({ ...p, [kind]: key }));
            go(kind);
          }}
        />
      )}
      {view === "settle" && <SettlementView />}
      {view === "record" && <RecordView />}
      {view === "history" && <HistoryView />}
    </AppShell>
  );
}
