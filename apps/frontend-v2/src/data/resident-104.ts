import { expenseAllocations, feeReduction } from "./resident-103";

// 사용자가 승인한 104호 화면 비교용 예시. 실제 청구·지원금 집행 결과가 아니다.
// 수익금은 관리비, 바우처는 해당 지정 비용에만 적용한다.
export const benefitItems = [
  { label: "관리비", source: "수익금", before: 50_000, transaction: expenseAllocations[0] },
  { label: "청소비", source: "운영보전금 · 디지털바우처", before: 12_500, transaction: expenseAllocations[1] },
  { label: "시설보수비", source: "인센티브 · 디지털바우처", before: 5_000, transaction: expenseAllocations[2] },
].map(item => ({ ...item, reduction: -item.transaction.amount / feeReduction.households, after: item.before + item.transaction.amount / feeReduction.households }));
export const recentBenefitItems = [...benefitItems]
  .sort((a, b) => b.transaction.date.localeCompare(a.transaction.date))
  .slice(0, 3);
export const totalBefore = benefitItems.reduce((sum, item) => sum + item.before, 0);
export const totalBenefit = benefitItems.reduce((sum, item) => sum + item.reduction, 0);
export const totalAfter = totalBefore - totalBenefit;
export const benefitPercent = (100 * totalBenefit / totalBefore).toFixed(1);
