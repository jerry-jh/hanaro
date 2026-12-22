import { formatAmount } from "../data/preview";
import { feeReduction } from "../data/resident-103";
import { benefitItems, recentBenefitItems, totalBefore, totalAfter, totalBenefit, benefitPercent } from "../data/resident-104";
import { Icon } from "./icons";

const money = (amount: number) => `${formatAmount(amount)} TestKRW`;

export function BenefitSummary({ onOpen }: { onOpen: () => void }) {
  return <button type="button" className="card r103-saving-card r104-summary card-button" onClick={onOpen} aria-label="우리 집 혜택 상세 보기">
    <span className="r103-card-heading"><span>{feeReduction.month} · 104호</span><Icon name="right" size={17} /></span>
    <span className="r103-saving-title">이번 달 우리 집 부담액</span>
    <span className="r104-before"><span>기존 부담액</span><del>{money(totalBefore)}</del></span>
    <span className="r104-after"><strong>{formatAmount(totalAfter)}</strong><small>TestKRW</small></span>
    <span className="r104-benefit"><span>{benefitPercent}% 감액</span><b>{money(totalBenefit)} 혜택</b></span>
  </button>;
}

export function BenefitBreakdown({ onOpenFunds, onOpenItem }: {
  onOpenFunds: () => void;
  onOpenItem: (transaction: typeof benefitItems[number]["transaction"]) => void;
}) {
  return <section className="card r104-breakdown" aria-label="항목별 혜택">
    <h2 className="r104-heading"><button type="button" className="r103-card-heading" onClick={onOpenFunds} aria-label="항목별 혜택 자금 내역 보기"><span>항목별 혜택</span><Icon name="right" size={14} /></button></h2>
    <div className="r104-items">{recentBenefitItems.map(item => <button type="button" className="r104-item" key={item.transaction.id} onClick={() => onOpenItem(item.transaction)} aria-label={`${item.label} 지출 상세 보기`}>
      <span className="r104-item-title"><b>{item.label}</b><span>−{money(item.reduction)}</span></span>
      <span className="r104-item-prices"><span>{item.source}</span><span><del>{formatAmount(item.before)}</del><span aria-hidden="true"> → </span><b>{money(item.after)}</b></span></span>
    </button>)}</div>
  </section>;
}

export function BenefitDetail() {
  return <>
    <p className="r103-detail-label">104호 · {feeReduction.month} 부담액</p>
    <div className="r104-detail-comparison"><del>{money(totalBefore)}</del><strong>{money(totalAfter)}</strong></div>
    <dl className="detail-rows">{benefitItems.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{money(item.before)} − {money(item.reduction)}<br />= {money(item.after)}</dd></div>)}<div><dt>총 감액</dt><dd>{money(totalBenefit)}</dd></div><div><dt>감액 후 부담액</dt><dd>{money(totalAfter)}</dd></div></dl>
  </>;
}
