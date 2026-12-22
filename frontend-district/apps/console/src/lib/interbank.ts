// 은행 간 결제: 지급 1건 = 거래 1건 (은행 A 예금토큰 상환 → 한국은행 기관용 디지털화폐 A→B → 은행 B 예금토큰 발행)
// 장부 activity의 effect=payment 항목을 거래 해시로 묶는다. 은행 A·한국은행·은행 B·업체 화면이 같은 함수를 써서 같은 해시를 본다

import type { ActivityEntry, RequestRef } from "./api";
import { PURPOSE_LABEL, ymd } from "./labels";

export type Interbank = {
  tx: string;
  at: number; // Unix 초 (시연 시계)
  building_id: string;
  building: string;
  vendor: string; // 받는 업체 (은행 B 고객). 이름은 API에 없음, 예시 데이터
  purpose: string | null; // 용도 문구
  amount: number;
  parts: { fund: string; amount: number }[]; // 건물 지갑에서 빠진 재원 (합치지 않음)
  proof: ActivityEntry["proof_status"];
  payerBank: string;
  recipientBank: string;
};

export function groupInterbank(entries: (ActivityEntry & { building_id: string; building: string })[], refs: RequestRef[]): Interbank[] {
  const byTx = new Map<string, Interbank>();
  for (const e of entries) {
    if (e.effect !== "payment" || !e.tx_hash) continue;
    const ref = refs.find((r) => r.building_id === e.building_id && r.request_id === e.request_id);
    const purpose = e.purpose ?? ref?.purpose_code ?? null;
    const payerBank = e.funds.includes("parking_revenue") ? "은행 H" : "은행 A";
    const recipientBank = purpose === "cleaning" ? "은행 B" : purpose === "painting" ? "은행 C" : purpose === "lighting" ? "은행 D" : "수취 은행 미지원";
    const cur = byTx.get(e.tx_hash) ?? {
      tx: e.tx_hash,
      at: e.demo_timestamp ?? 0,
      building_id: e.building_id,
      building: e.building,
      vendor: ref?.recipient_label ?? "수취인 이름 미지원",
      purpose: purpose ? (PURPOSE_LABEL[purpose] ?? purpose) : null,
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
  return [...byTx.values()].sort((a, b) => b.at - a.at);
}

export const sameDay = (a: number, b: number) => ymd(a) === ymd(b);
export const sameMonth = (a: number, b: number) => ymd(a).slice(0, 7) === ymd(b).slice(0, 7);
