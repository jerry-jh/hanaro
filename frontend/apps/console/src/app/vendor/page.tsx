"use client";

import { useEffect, useState } from "react";
import { useApiMode } from "@/lib/use-api-mode";
import { Empty } from "@/components/common";
import { VendorConvert, VendorDeposits } from "@/components/payments/Vendor";
import { AppShell, useHashView, type NavGroup } from "@/components/shell";
import { ymd } from "@/lib/labels";
import { PaymentsProvider, usePayments } from "@/lib/payments-store";

type View = "deposits" | "convert";

const NAV: NavGroup<View>[] = [
  {
    sec: null,
    items: [
      { key: "deposits", label: "입금 내역" },
      { key: "convert", label: "예금 전환" },
    ],
  },
];
const TITLE: Record<View, string> = { deposits: "입금 내역", convert: "예금 전환" };
const VIEWS = Object.keys(TITLE) as View[];
// 상단 전환: 시연 장면 2(청소)·5(도색)의 업체
const PICK = ["청소 업체", "도색 업체"];
const PICK_KEY = "console-vendor";

export default function Page() {
  return (
    <PaymentsProvider audience="vendor">
      <Shell />
    </PaymentsProvider>
  );
}

function Shell() {
  const p = usePayments();
  const real = useApiMode() === "http";
  const [view, go] = useHashView(VIEWS, "deposits");
  const [name, setName] = useState(PICK[0]);
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const k = localStorage.getItem(PICK_KEY);
        if (k && PICK.includes(k)) setName(k);
      } catch {}
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const pick = (n: string) => {
    setName(n);
    try {
      localStorage.setItem(PICK_KEY, n);
    } catch {}
  };
  const options = real ? p.vendors.map(vendor => vendor.vendor) : PICK;
  const current = options.includes(name) ? name : options[0];
  const v = p.vendors.find((x) => x.vendor === current);

  return (
    <AppShell
      org="vendor"
      nav={NAV}
      view={view}
      onNav={go}
      title={TITLE[view]}
      center={!real ? (
        <div className="seg">
          {options.map((n) => (
            <button key={n} className={n === current ? "on" : ""} onClick={() => pick(n)}>
              {n}
            </button>
          ))}
        </div>
      ) : undefined}
      date={p.demoTimestamp ? ymd(p.demoTimestamp) : ""}
      block={p.blockNumber}
      approval={false}
      officer={current ?? "업체"}
      team={v ? `${v.bank} 고객` : "업체"}
      writesEnabled
      loaded={p.loaded}
      loadError={p.loadError}
      reload={p.reload}
      toast={p.toast}
    >
      {real && options.length > 1 && <label className="sel">
        <select aria-label="업체" value={current} onChange={event => pick(event.target.value)}>
          {options.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>}
      {real && view === "convert" ? (
        <section className="card"><Empty>예금 전환은 시연 범위 밖입니다.</Empty></section>
      ) : !v ? (
        <section className="card">
          <Empty>내역 없음</Empty>
        </section>
      ) : view === "deposits" ? (
        <VendorDeposits key={v.vendor} v={v} />
      ) : (
        <VendorConvert key={v.vendor} v={v} />
      )}
    </AppShell>
  );
}
