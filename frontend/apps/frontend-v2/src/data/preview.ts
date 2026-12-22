import { PLATFORM_NAME } from "../../../../shared/deployment";

/** Fixed presentation fixtures. No network, signature, storage, or transaction execution. */
export const balances = [
  { label: "일반 예금", amount: 13_120 },
  { label: "운영보전금", amount: 100_000 },
  { label: "인센티브", amount: 40_000 },
] as const;
export const totalBalance = balances.reduce((total, fund) => total + fund.amount, 0);
export const formatAmount = (amount: number) => new Intl.NumberFormat("ko-KR").format(amount);

export type Transaction = {
  id: string; title: string; fund: string; amount: number;
  date: string; counterparty: string; breakdown: [string, string][];
};
export const transactions: Transaction[] = [
  { id: "incentive", title: "인센티브 수령", fund: "인센티브", amount: 40_000, date: "2026.11.12 14:32", counterparty: "구청", breakdown: [["판매 면수", "4면"], ["면당 지급액", "10,000원"], ["계산", "4 × 10,000 = 40,000원"]] },
  { id: "operating", title: "운영보전금 수령", fund: "운영보전금", amount: 100_000, date: "2026.11.12 14:28", counterparty: "구청", breakdown: [["개방 유지 면수", "5칸"], ["면당 지급액", "20,000원"], ["계산", "5 × 20,000 = 100,000원"]] },
  { id: "cleaning", title: "청소비 지급", fund: "일반 예금", amount: -80_000, date: "2026.11.05 11:16", counterparty: "청소 업체", breakdown: [["용역", "공용 공간 청소"], ["지급액", "80,000원"], ["지급 후 잔액", "13,120원"]] },
  { id: "parking", title: "주차 수익 정산", fund: "일반 예금", amount: 93_120, date: "2026.11.05 11:10", counterparty: PLATFORM_NAME, breakdown: [["주차 이용료", "160,000원"], ["PG 수수료", "4,800원"], ["수수료 차감 후", "155,200원"], ["플랫폼 귀속액", "62,080원"], ["건물 귀속액", "93,120원"]] },
];

export type Agenda = {
  id: number; title: string; status: "진행 중" | "가결" | "부결";
  yes: number; no: number; total: number; deadline: string;
  details: [string, string][];
};
export const currentAgenda: Agenda = {
  id: 3, title: "주차장 도색비 지급", status: "진행 중", yes: 3, no: 1, total: 8,
  deadline: "2026.11.20",
  details: [["사용 목적", "주차장 도색"], ["지급 금액", "120,000원"], ["운영보전금", "100,000원"], ["인센티브", "20,000원"], ["받는 곳", "도색 업체"]],
};
export const pastAgendas: Agenda[] = [
  { id: 2, title: "청소비 사용처 등록", status: "가결", yes: 6, no: 1, total: 8, deadline: "2026.11.04", details: [["사용 목적", "공용 공간 청소"], ["월 한도", "80,000원"], ["받는 곳", "청소 업체"]] },
  { id: 1, title: "공유주차 개방", status: "가결", yes: 6, no: 1, total: 8, deadline: "2026.10.28", details: [["개방 면수", "5칸"], ["개방 시간", "매일 24시간"], ["월정액", "40,000원"]] },
];
