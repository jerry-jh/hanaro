"use client";

// 한국은행 · 은행 B · 업체 화면 상태. 읽기는 전부 api.ts
// 은행 간 결제: 건물별 장부 activity(effect=payment)를 거래 해시로 묶음 (실제 API는 쓰기 없음)
// 결제 계정·업체 이름·업체 잔액·예금 전환은 API에 없어 mock 전용 (시연 설정값)

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError,
  convertVendorDeposit,
  getLedger,
  getSettlementAccounts,
  getSupport,
  listBuildings,
  listPaymentRequests,
  listVendors,
  type SettlementAccounts,
  type VendorAccount,
} from "./api";
import { groupInterbank, sameMonth, type Interbank } from "./interbank";
import { won } from "./labels";

export type Vendor = VendorAccount & {
  received: Interbank[]; // 은행 B로 받은 결제 (최근 순)
  balance: number; // 시작 잔액 + 받은 금액 − 예금 전환
  converted: number;
};

function usePaymentsState() {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [payments, setPayments] = useState<Interbank[]>([]);
  const [accounts, setAccounts] = useState<SettlementAccounts | null>(null);
  const [vendorRows, setVendorRows] = useState<VendorAccount[]>([]);
  const [chain, setChain] = useState({ demoTimestamp: 0, blockNumber: 0, confirmations: 0 });
  const [toast, setToast] = useState<string | null>(null);
  const [converting, setConverting] = useState<string | null>(null); // 예금 전환 처리 중인 업체

  const loadAll = useCallback(async () => {
    try {
      const [list, refs, acc, vs] = await Promise.all([listBuildings(), listPaymentRequests(), getSettlementAccounts(), listVendors()]);
      const [support, ...ledgers] = await Promise.all([getSupport(list[0]?.building_id), ...list.map((b) => getLedger(true, b.building_id))]);
      const entries = ledgers.flatMap((l, i) => (l.activity?.entries ?? []).map((e) => ({ ...e, building_id: list[i].building_id, building: list[i].name })));
      setPayments(groupInterbank(entries, refs));
      setAccounts(acc);
      setVendorRows(vs);
      setChain({ demoTimestamp: support.demo_timestamp, blockNumber: support.block_number, confirmations: support.confirmations });
      setLoadError(null);
    } catch (e) {
      // 오류를 mock 성공·고정 잔액으로 바꾸지 않음 (13절)
      setLoadError(e instanceof ApiError ? e.code : "LOAD_FAILED");
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    const t = setTimeout(loadAll, 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  // 업체 예금 전환 (예시 동작: 처리 중 → 완료)
  const convert = useCallback(
    async (vendor: string, amount: number) => {
      setConverting(vendor);
      try {
        await convertVendorDeposit(vendor, amount);
        setToast(`${vendor} ${won(amount)}원 예금 전환 완료`);
      } catch (e) {
        setToast(`예금 전환 실패 · ${e instanceof ApiError ? e.code : "REQUEST_FAILED"}`);
      }
      setConverting(null);
      await loadAll();
    },
    [loadAll],
  );


  const vendors = useMemo<Vendor[]>(
    () =>
      vendorRows.map((v) => {
        const received = payments.filter((p) => p.vendor === v.vendor);
        const converted = v.conversions.reduce((s, c) => s + c.amount, 0);
        return { ...v, received, converted, balance: v.opening_balance + received.reduce((s, p) => s + p.amount, 0) - converted };
      }),
    [vendorRows, payments],
  );

  const today = chain.demoTimestamp;
  return {
    loaded,
    loadError,
    reload: loadAll,
    toast,
    payments,
    accounts,
    vendors,
    convert,
    converting,
    ...chain,
    thisMonth: (at: number) => sameMonth(at, today),
  };
}

export type PaymentsStore = ReturnType<typeof usePaymentsState>;
const Ctx = createContext<PaymentsStore | null>(null);

export function PaymentsProvider({ children }: { children: ReactNode }) {
  const store = usePaymentsState();
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function usePayments() {
  const s = useContext(Ctx);
  if (!s) throw new Error("PaymentsProvider 밖에서 사용");
  return s;
}
