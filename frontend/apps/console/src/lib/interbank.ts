// 은행 간 결제: 지급 1건 = 거래 1건 (은행 A 예금토큰 상환 → 한국은행 기관용 디지털화폐 A→B → 은행 B 예금토큰 발행)
// 장부 activity의 effect=payment 항목을 거래 해시로 묶는다. 은행 A·한국은행·은행 B·업체 화면이 같은 함수를 써서 같은 해시를 본다

import type { Bank, Deployment } from "../../../../shared/deployment";
import { bankLabel, mockRecipientBank, type ActivityEntry, type BuildingInfo, type ChainPayment, type RequestRef, type VendorAccount } from "./api";
import { paymentPurposeLabel, ymd } from "./labels";

export type Interbank = {
  id?: string;
  tx: string;
  at: number | null; // Unix 초 (시연 시계)
  blockAt?: number | null;
  building_id: string;
  building: string;
  vendor: string; // 받는 업체 (은행 B 고객). 이름은 API에 없음, 예시 데이터
  purpose: string | null; // 용도 문구
  amount: number;
  parts: { fund: string; amount: number }[]; // 건물 지갑에서 빠진 재원 (합치지 않음)
  proof: ActivityEntry["proof_status"];
  payerBank: string;
  recipientBank: string;
  recipientAddress?: string;
  block?: number | null;
  sameBank?: boolean;
};

export function chainPayments(
  rows: ChainPayment[], buildings: BuildingInfo[], vendors: VendorAccount[], entries: ActivityEntry[] = [], banks: Bank[] = [],
  metadata?: Pick<Deployment, "grant_issuer_address" | "vendors">,
): Interbank[] {
  return rows.flatMap(row => {
    if (!row.tx_hash) return [];
    const byHash = entries.filter(entry => entry.tx_hash === row.tx_hash && entry.proof_status === "confirmed" && entry.effect === "payment");
    const payer = row.payer.toLowerCase();
    const payee = row.payee.toLowerCase();
    const building = buildings.find(info => info.building_wallet.toLowerCase() === payer);
    const grant = metadata?.grant_issuer_address?.toLowerCase() === payer;
    const recipientBank = row.to_bank ? bankLabel(row.to_bank, banks) : "받는 은행";
    const vendor = vendors.find(info => info.address?.toLowerCase() === payee && info.bank === recipientBank);
    const configuredVendor = metadata?.vendors.find(info => info.address.toLowerCase() === payee && info.bank_role === row.to_bank);
    const recipientBuilding = buildings.find(info => info.building_wallet.toLowerCase() === payee);
    const purpose = byHash.find(entry => entry.purpose)?.purpose;
    const parts = byHash.flatMap(entry => entry.fund_parts?.flatMap(part => part.amount === null ? [] : [{ fund: part.fund, amount: part.amount }]) ?? []);
    return [{
      id: `${row.tx_hash}:${row.log_index}`, tx: row.tx_hash, at: row.timestamp, blockAt: row.block_timestamp ?? null,
      block: row.block, building_id: building?.building_id ?? "",
      building: building?.name ?? (grant ? "구청 지원금 지갑" : "보낸 지갑"),
      vendor: vendor?.vendor ?? configuredVendor?.name ?? recipientBuilding?.name ?? "받는 지갑", recipientAddress: row.payee,
      purpose: purpose ? paymentPurposeLabel(purpose) : null,
      amount: row.amount, proof: "confirmed" as const, payerBank: row.from_bank ? bankLabel(row.from_bank, banks) : "보낸 은행",
      recipientBank, parts, sameBank: row.same_bank,
    }];
  }).sort((a, b) => (b.block ?? 0) - (a.block ?? 0));
}

export function groupInterbank(entries: (ActivityEntry & { building_id: string; building: string })[], refs: RequestRef[]): Interbank[] {
  const byTx = new Map<string, Interbank>();
  for (const e of entries) {
    if (e.effect !== "payment" || !e.tx_hash) continue;
    const ref = refs.find((r) => r.building_id === e.building_id && r.request_id === e.request_id);
    const purpose = e.purpose ?? ref?.purpose_code ?? null;
    const payerBank = ref?.payerBank ?? bankLabel(e.funds.includes("parking_revenue") ? "bankD" : "bankA");
    const role = mockRecipientBank(purpose);
    const recipientBank = ref?.recipientBank ?? (role ? bankLabel(role) : "수취 은행 미지원");
    const cur = byTx.get(e.tx_hash) ?? {
      tx: e.tx_hash,
      at: e.demo_timestamp ?? 0,
      building_id: e.building_id,
      building: e.building,
      vendor: ref?.recipient_label ?? "수취인 이름 미지원",
      purpose: purpose ? paymentPurposeLabel(purpose) : null,
      payerBank,
      recipientBank,
      amount: 0,
      parts: [],
      proof: e.proof_status,
    };
    cur.amount += e.amount ?? 0;
    cur.parts.push(...(e.fund_parts ? e.fund_parts.filter(p=>p.amount!==null).map(p=>({fund:p.fund,amount:p.amount!})) : [{ fund: e.funds[0], amount: e.amount ?? 0 }]));
    byTx.set(e.tx_hash, cur);
  }
  return [...byTx.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

export const sameDay = (a: number | null, b: number) => a !== null && ymd(a) === ymd(b);
export const sameMonth = (a: number | null, b: number) => a !== null && ymd(a).slice(0, 7) === ymd(b).slice(0, 7);
