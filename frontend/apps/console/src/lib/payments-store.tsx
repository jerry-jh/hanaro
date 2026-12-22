"use client";

// 한국은행 · 은행 B · 업체 화면 상태. 읽기는 전부 api.ts
// Real 결제는 체인 이벤트, 업체 잔액과 결제 계정은 체인 상태에서 읽는다.

import type { BankRole } from "../../../../shared/deployment";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError,
  convertVendorDeposit,
  getClock,
  getDeployment,
  getLedger,
  getSettlementAccounts,
  getSupport,
  listBankCustomers,
  listBuildings,
  listChainPayments,
  listPaymentRequests,
  listSettlements,
  listVendors,
  type SettlementAccounts,
  type VendorAccount,
} from "./api";
import { platformSettlements } from "./bank-activity";
import { chainPayments, groupInterbank, sameMonth, type Interbank } from "./interbank";
import { won } from "./labels";
import { getApiMode } from "./api-mode";

export type Vendor = VendorAccount & {
  received: Interbank[]; // 은행 B로 받은 결제 (최근 순)
  balance: number; // 시작 잔액 + 받은 금액 − 예금 전환
  converted: number;
};

type Audience = "bank" | "centralBank" | "vendor";
type Customer = { name: string; address: string; balance: number };

function usePaymentsState(audience: Audience, bankRole?: BankRole) {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [payments, setPayments] = useState<Interbank[]>([]);
  const [platformRows, setPlatformRows] = useState<ReturnType<typeof platformSettlements> | "unavailable" | null>(null);
  const [accounts, setAccounts] = useState<SettlementAccounts | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [vendorRows, setVendorRows] = useState<VendorAccount[]>([]);
  const [chain, setChain] = useState({ demoTimestamp: 0, blockNumber: 0, confirmations: 0 });
  const [toast, setToast] = useState<string | null>(null);
  const [converting, setConverting] = useState<string | null>(null); // 예금 전환 처리 중인 업체

  const loadAll = useCallback(async () => {
    try {
      if (getApiMode() === "http") {
        const deployed = getDeployment();
        const [deployment, buildings, clock, rows, account, vendors, bankCustomers, settlements] = await Promise.all([
          deployed, listBuildings(), getClock(), listChainPayments(),
          audience === "vendor" ? null : getSettlementAccounts(bankRole),
          audience === "centralBank" ? [] : listVendors(),
          bankRole ? listBankCustomers(bankRole) : [],
          bankRole === "bankB" ? deployed.then(info => {
            if (!info.buildings.some(building => building.id === info.default_building_id)) return [];
            return listSettlements(info.default_building_id).then(platformSettlements).catch(() => "unavailable" as const);
          }) : null,
        ]);
        const all = chainPayments(rows, buildings, vendors, [], deployment.banks, deployment);
        setPayments(bankRole ? all.filter(row => row.recipientBank === deployment.banks.find(bank => bank.id === bankRole)?.name)
          : audience === "centralBank" ? all.filter(row => !row.sameBank) : all);
        setPlatformRows(settlements);
        setAccounts(account);
        setVendorRows(bankRole ? vendors.filter(vendor => vendor.bankRole === bankRole) : vendors);
        setCustomers(bankCustomers.map(customer => ({
          name: buildings.find(building => building.building_id === customer.building_id)?.name ??
            vendors.find(vendor => vendor.address?.toLowerCase() === customer.address.toLowerCase())?.vendor ?? "등록 고객",
          address: customer.address,
          balance: customer.balance,
        })));
        setChain({ demoTimestamp: clock.timestamp, blockNumber: clock.block_number ?? 0, confirmations: clock.confirmations ?? 0 });
        setLoadError(null);
        setLoaded(true);
        return;
      }
      const [list, refs, acc, vs] = await Promise.all([listBuildings(), listPaymentRequests(), getSettlementAccounts(bankRole), listVendors()]);
      const [support, ...ledgers] = await Promise.all([getSupport(list[0]?.building_id), ...list.map((b) => getLedger(true, b.building_id))]);
      const entries = ledgers.flatMap((l, i) => (l.activity?.entries ?? []).map((e) => ({ ...e, building_id: list[i].building_id, building: list[i].name })));
      const payments = groupInterbank(entries, refs);
      setPayments(bankRole ? payments.filter(row => row.recipientBank === acc.accounts[0]?.bank) : payments);
      setPlatformRows(null);
      setAccounts(acc);
      setVendorRows(bankRole ? vs.filter(vendor => vendor.bankRole === bankRole) : vs);
      setCustomers(list.flatMap((building, index) => building.bankRole === bankRole ? [{
        name: building.name, address: building.building_wallet,
        balance: ledgers[index].balances.find(balance => balance.fund === "parking_revenue")?.amount ?? 0,
      }] : []));
      setChain({ demoTimestamp: support.demo_timestamp, blockNumber: support.block_number, confirmations: support.confirmations });
      setLoadError(null);
    } catch (e) {
      // 오류를 mock 성공·고정 잔액으로 바꾸지 않음 (13절)
      setLoadError(e instanceof ApiError ? e.code : "LOAD_FAILED");
    }
    setLoaded(true);
  }, [audience, bankRole]);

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
        const received = payments.filter(p => v.address
          ? p.recipientAddress?.toLowerCase() === v.address.toLowerCase() && p.recipientBank === v.bank
          : p.vendor === v.vendor);
        const converted = v.conversions.reduce((s, c) => s + c.amount, 0);
        return { ...v, received, converted, balance: v.balance ?? v.opening_balance + received.reduce((s, p) => s + p.amount, 0) - converted };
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
    platformRows,
    vendors,
    customers,
    convert,
    converting,
    ...chain,
    thisMonth: (at: number | null) => sameMonth(at, today),
  };
}

export type PaymentsStore = ReturnType<typeof usePaymentsState>;
const Ctx = createContext<PaymentsStore | null>(null);

export function PaymentsProvider({ children, audience, bankRole }: { children: ReactNode; audience: Audience; bankRole?: BankRole }) {
  const store = usePaymentsState(audience, bankRole);
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function usePayments() {
  const s = useContext(Ctx);
  if (!s) throw new Error("PaymentsProvider 밖에서 사용");
  return s;
}
