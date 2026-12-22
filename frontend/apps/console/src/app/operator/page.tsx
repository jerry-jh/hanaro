"use client";

// 시연 운영 (진행자 전용). 기관 선택 목록에 없음, 주소로만 들어감

import { OperatorDashboard } from "@/components/operator/Dashboard";
import { AppShell, useHashView, type NavGroup } from "@/components/shell";
import { OPERATOR_OFFICER, ymd } from "@/lib/labels";
import { OperatorProvider, useOperator } from "@/lib/operator-store";
import { useLocalChain } from "@/lib/chain-environment";
import { useApiMode } from "@/lib/use-api-mode";
import Link from "next/link";
import { LiveDemo } from "../../../../../shared/live-demo";

type View = "dash";
const NAV: NavGroup<View>[] = [{ sec: null, items: [{ key: "dash", label: "대시보드" }] }];
const VIEWS: View[] = ["dash"];

export default function Page() {
  const localChain = useLocalChain();
  const mode = useApiMode();
  if (mode === "http") {
    return <main className="main">
      <nav className="top" aria-label="콘솔 화면">
        <Link className="btn" href="/district?mode=real">기관 콘솔</Link>
        <Link className="btn o" href="/operator?mode=mock">테스트</Link>
      </nav>
      <div className="body">
        <LiveDemo buildingId={process.env.NEXT_PUBLIC_BUILDING_ID} localChain={localChain} />
      </div>
    </main>;
  }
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
