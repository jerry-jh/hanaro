"use client";

// 시연 운영 (진행자 전용). 기관 선택 목록에 없음, 주소로만 들어감

import { OperatorDashboard } from "@/components/operator/Dashboard";
import { AppShell, useHashView, type NavGroup } from "@/components/shell";
import { OPERATOR_OFFICER, ymd } from "@/lib/labels";
import { OperatorProvider, useOperator } from "@/lib/operator-store";

type View = "dash";
const NAV: NavGroup<View>[] = [{ sec: null, items: [{ key: "dash", label: "대시보드" }] }];
const VIEWS: View[] = ["dash"];

export default function Page() {
  return (
    <OperatorProvider>
      <Shell />
    </OperatorProvider>
  );
}

function Shell() {
  const o = useOperator();
  const [view, go] = useHashView(VIEWS, "dash");
  const block = o.gov?.block_number ?? 0;
  return (
    <AppShell
      org="operator"
      nav={NAV}
      view={view}
      onNav={go}
      title="대시보드"
      date={o.now ? ymd(o.now) : ""}
      block={block}
      officer={OPERATOR_OFFICER}
      team="시연 운영 · 시간·마감"
      writesEnabled={o.writesEnabled}
      loaded={o.loaded}
      loadError={o.loadError}
      reload={o.reload}
      toast={o.toast}
    >
      <OperatorDashboard />
    </AppShell>
  );
}
