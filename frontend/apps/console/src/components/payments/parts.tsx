"use client";

// 한국은행 · 은행 B · 업체 화면 공통 조각

import { Badge, Money, Route, Tabs } from "@/components/common";
import type { Interbank } from "@/lib/interbank";
import { sameDay } from "@/lib/interbank";
import { demoMonth, mdhmTs } from "@/lib/labels";

// 결과 배지: 확정 / 확인 중 / 실패 (공통 Badge)
export function Result({ proof }: { proof: Interbank["proof"] }) {
  const ok = proof === "confirmed";
  const bad = proof === "reverted" || proof === "missing_event" || proof === "missing_receipt";
  return <Badge tone={ok ? "ok" : bad ? "no" : "run"}>{ok ? "확정" : bad ? "실패" : "확인 중"}</Badge>;
}

export function Done({ label = "완료" }: { label?: string }) {
  return <Badge tone="ok">{label}</Badge>;
}

// 날짜·시각 형식 하나: 11.10 14:05
export const when = (at: number | null, _today?: number) => (void _today, mdhmTs(at));

export function BankRoute({ row }: {row?: Interbank}) {
  return <Route legs={row ? [row.payerBank,row.recipientBank] : ["지급 은행 확인 필요", "수취 은행 확인 필요"]} />;
}

export { Money, Tabs };

// 오늘 / 이번 달 / 전체 탭으로 거르기
export type Span = "today" | "month" | "all";
export function spanTabs(rows: Interbank[], today: number, month: (at: number | null) => boolean, real: boolean) {
  const m = new Date((today + 9 * 3600) * 1000).getUTCMonth() + 1;
  const pick = (s: Span) => rows.filter((r) => (s === "today" ? sameDay(r.at, today) : s === "month" ? month(r.at) : true));
  return {
    pick,
    tabs: [
      { key: "today" as const, label: real ? "시연일" : "오늘", n: pick("today").length },
      { key: "month" as const, label: real ? demoMonth(today || null) ?? "시연 월" : `${m}월`, n: pick("month").length },
      { key: "all" as const, label: "전체", n: rows.length },
    ],
  };
}
