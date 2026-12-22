import { bankName, mockDeployment } from "../../../../shared/deployment";
import { latestScenario as s } from "../lib/hanaro/scenario";
export function LatestScenario() {
  const purposeLabels = { cleaning: "청소비", painting: "수선·도색비", lighting: "조명비" };
  return (
    <section className="card live-state" aria-label="8개 은행 거래 예시">
      <h2>8개 은행 거래 예시</h2>
      <p>매출 {s.gross.toLocaleString()} / PG {s.pgFee.toLocaleString()} / 순액 {s.net.toLocaleString()}원</p>
      <p>건물 {s.building.toLocaleString()} / 운영사 {s.operator.toLocaleString()}원</p>
      <p>발행: 운영보전금 {s.issued.operating_voucher.toLocaleString()} / 인센티브 {s.issued.incentive_voucher.toLocaleString()}원</p>
      {s.payments.map(p => (
        <p key={p.purpose}>{bankName(p.from, mockDeployment.banks)} → {bankName(p.to, mockDeployment.banks)} · {purposeLabels[p.purpose]} · {p.amount.toLocaleString()}원</p>
      ))}
      <p>인센티브 만료 반납 {s.expiredReturn.amount.toLocaleString()}원 / 주차수익 잔여 {s.remaining.parking_revenue.toLocaleString()}원</p>
    </section>
  );
}
