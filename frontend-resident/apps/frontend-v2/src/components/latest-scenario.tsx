import { latestScenario as s } from "../lib/hanaro/scenario";
export function LatestScenario() {
  return <section className="card live-state" aria-label="최신 5은행 시연 예상값"><h2>Demo · 최신 5은행 시나리오</h2><p>로컬 예상값 · GIWA 현재 잔액 아님</p><p>매출 {s.gross.toLocaleString()} / PG {s.pgFee.toLocaleString()} / 순액 {s.net.toLocaleString()}원</p><p>건물 {s.building.toLocaleString()} / 운영사 {s.operator.toLocaleString()}원</p><p>발행: 운영보전금 100,000 / 인센티브 40,000원</p>{s.payments.map(p=><p key={p.purpose}>{p.from} → {p.to} · {p.purpose} · {p.amount.toLocaleString()}원</p>)}<p>인센티브 만료 반납 20,000원 / 주차수익 잔여 13,120원</p></section>;
}
