import { bankName, mockDeployment } from "../../../../shared/deployment";
import { PAYMENT_PURPOSE_LABEL } from "../lib/labels";
import { latestScenario as s } from "../lib/scenario";
export function LatestScenario() {
  return (
    <section className="card live-state" aria-label="8은행 시연 예시">
      <h2>Demo · 8은행 시나리오</h2>
      <p>로컬 예상값 · GIWA 현재 잔액 아님</p>
      <p>매출 {s.gross.toLocaleString()} / PG {s.pgFee.toLocaleString()} / 순액 {s.net.toLocaleString()}원</p>
      <p>건물 {s.building.toLocaleString()} / 운영사 {s.operator.toLocaleString()}원</p>
      <p>발행: 운영보전금 {s.issued.operating_voucher.toLocaleString()} / 인센티브 {s.issued.incentive_voucher.toLocaleString()}원</p>
      {s.payments.map(p => (
        <p key={p.purpose}>{bankName(p.from, mockDeployment.banks)} → {bankName(p.to, mockDeployment.banks)} · {PAYMENT_PURPOSE_LABEL[p.purpose]}비 · {p.amount.toLocaleString()}원</p>
      ))}
      <p>인센티브 만료 반납 {s.expiredReturn.amount.toLocaleString()}원 / 주차수익 잔여 {s.remaining.parking_revenue.toLocaleString()}원</p>
    </section>
  );
}
