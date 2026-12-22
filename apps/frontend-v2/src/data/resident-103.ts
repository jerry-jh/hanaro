import { currentAgenda, pastAgendas, transactions, formatAmount, type Agenda, type Transaction } from "./preview";

/** 103호 화면용 정책·표시 데이터. 102호 데이터와 상태를 수정하지 않는다. */
export const feeReduction = {
  month: "10월",
  parkingSales: 160_000,
  pgFeeRate: 3,
  pgFee: 4_800,
  netSales: 155_200,
  buildingSharePercent: 60,
  operatorShare: 62_080,
  buildingRevenue: 93_120,
  households: 8,
} as const;
export const householdReduction = feeReduction.buildingRevenue / feeReduction.households;
export const districtFunds = [
  { name: "운영보전금", amount: 100_000 },
  { name: "인센티브", amount: 40_000 },
] as const;
export const asTestKRW = (value: string) => value.replace(/([\d,]+)\s*원/g, "$1 TestKRW");
export const currentAgenda103: Agenda = {
  ...currentAgenda,
  details: [["재원", "구청 지원금 · 디지털바우처"], ...currentAgenda.details.map(([key, value]): [string, string] => [key, asTestKRW(value)])],
};
export const pastAgendas103: Agenda[] = pastAgendas.map((agenda) => agenda.id === 2 ? {
  ...agenda, title: "수익금 관리비 충당",
  details: [["사용처", "관리비"]],
} : {
  ...agenda, details: agenda.details.map(([key, value]): [string, string] => [key, asTestKRW(value)]),
});
type FundTransaction = Transaction & { assetType: string };
const money = (amount: number) => `${formatAmount(amount)} TestKRW`;
// 사용자가 승인한 화면용 지출 예시. 실제 거래를 실행하거나 집계하지 않는다.
export const expenseAllocations = [
  { id: "maintenance-payment", title: "관리비 충당", fund: "수익금", amount: -feeReduction.buildingRevenue, date: "2026.11.13 10:20", counterparty: "관리비 납부처", assetType: "수익금", breakdown: [["사용 목적", "관리비"], ["사용액", money(feeReduction.buildingRevenue)], ["배분 세대", `${feeReduction.households}세대`], ["세대당 감액", money(householdReduction)]] },
  { id: "cleaning-payment", title: "청소비 지급", fund: "운영보전금", amount: -districtFunds[0].amount, date: "2026.11.13 10:25", counterparty: "청소 업체", assetType: "디지털바우처", breakdown: [["사용 목적", "공용 공간 청소"], ["사용액", money(districtFunds[0].amount)], ["배분 세대", `${feeReduction.households}세대`], ["세대당 혜택", money(districtFunds[0].amount / feeReduction.households)]] },
  { id: "repair-payment", title: "시설보수비 지급", fund: "인센티브", amount: -districtFunds[1].amount, date: "2026.11.13 10:30", counterparty: "시설보수 업체", assetType: "디지털바우처", breakdown: [["사용 목적", "시설보수"], ["사용액", money(districtFunds[1].amount)], ["배분 세대", `${feeReduction.households}세대`], ["세대당 혜택", money(districtFunds[1].amount / feeReduction.households)]] },
] satisfies FundTransaction[];
export const transactions103: FundTransaction[] = [...expenseAllocations, ...transactions.filter((transaction) => transaction.id !== "cleaning").map((transaction) => ({
  ...transaction,
  fund: transaction.fund === "일반 예금토큰" ? "수익금" : transaction.fund,
  breakdown: transaction.breakdown.map(([key, value]): [string, string] => [key, asTestKRW(value)]),
  assetType: transaction.id === "parking" ? "수익금" : "디지털바우처",
}))].sort((a, b) => b.date.localeCompare(a.date));
export const revenueRemaining = transactions103.filter(item => item.fund === "수익금").reduce((sum, item) => sum + item.amount, 0);
export const voucherRemaining = transactions103.filter(item => item.assetType === "디지털바우처").reduce((sum, item) => sum + item.amount, 0);
