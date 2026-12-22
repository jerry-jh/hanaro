"use client";

import { AGREEMENT_FINALIZED, buildingLabel, mockDeployment, RESIDENT_BUILDING } from "../../../../shared/deployment";
import { useCallback, useRef, useState, type UIEvent } from "react";
import { formatAmount, type Agenda } from "../data/preview";
import { feeReduction, householdReduction, districtFunds, currentAgenda103, pastAgendas103, transactions103, revenueRemaining, voucherRemaining } from "../data/resident-103";
import { residentTabs, type ResidentTab } from "../lib/hanaro/resident";
import { RolePicker, type ResidentId } from "./role-picker";
import { Icon } from "./icons";
import { DetailSheet } from "./detail-sheet";
import { useDragScroll } from "./use-drag-scroll";
import { BenefitSummary, BenefitBreakdown, BenefitDetail } from "./benefit-summary";

type Choice = "yes" | "no" | null;
type Detail = { kind: "reduction" } | { kind: "transaction"; value: typeof transactions103[number] } | { kind: "agenda"; value: Agenda } | null;
const money = (amount: number) => `${formatAmount(amount)}원`;

function Amount({ value, className = "" }: { value: number; className?: string }) {
  return <span className={`r103-amount ${className}`}><strong>{formatAmount(value)}</strong><small>원</small></span>;
}

function Rows({ rows }: { rows: [string, string][] }) {
  return <dl className="detail-rows">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function DistrictCard({ onOpen, showRemaining = false }: { onOpen?: () => void; showRemaining?: boolean }) {
  const content = <>
    <span className="r103-card-heading"><span>{showRemaining ? "구청 지원금 수령액" : "구청 지원금"}</span><span className="r103-type">운영보전금</span></span>
    <span className="r103-district-funds">{districtFunds.map((fund) => <span key={fund.name}><span>{fund.name}</span><Amount value={fund.amount} /></span>)}</span>
    <span className="r103-purpose"><span>지정 용도</span><b>청소·시설보수</b></span>
    {showRemaining && <span className="r103-fund-remaining"><span>남은 지원금</span><b>{money(voucherRemaining)}</b></span>}
  </>;
  return onOpen
    ? <button type="button" className="card r103-district-card card-button" onClick={onOpen} aria-label="구청 지원금 내역 보기">{content}</button>
    : <section className="card r103-district-card" aria-label="구청 지원금 운영보전금">{content}</section>;
}

function VoteProgress({ agenda }: { agenda: Agenda }) {
  return <div className="vote-summary">
    <div className="vote-count"><span>찬성 <b>{agenda.yes}</b><span className="quiet"> / {agenda.total}세대</span></span><span>{agenda.status === "가결" ? AGREEMENT_FINALIZED : agenda.status}</span></div>
    <div className="vote-meter" role="img" aria-label={`찬성 ${agenda.yes}, 반대 ${agenda.no}, 미투표 ${agenda.total - agenda.yes - agenda.no}세대`}>
      {Array.from({ length: agenda.total }, (_, index) => <span key={index} className={index < agenda.yes ? "yes" : index < agenda.yes + agenda.no ? "no" : ""} />)}
    </div>
    <div className="vote-legend"><span>찬성 {agenda.yes}</span><span>반대 {agenda.no}</span><span>미투표 {agenda.total - agenda.yes - agenda.no}</span></div>
  </div>;
}

function VoteChoices({ choice, onChange }: { choice: Choice; onChange: (choice: Choice) => void }) {
  return <div className="vote-actions" aria-label="투표 선택">
    <button type="button" aria-pressed={choice === "yes"} className={choice === "yes" ? "is-selected" : ""} onClick={() => onChange(choice === "yes" ? null : "yes")}>찬성</button>
    <button type="button" aria-pressed={choice === "no"} className={choice === "no" ? "is-selected" : ""} onClick={() => onChange(choice === "no" ? null : "no")}>반대</button>
  </div>;
}

export function Resident103({ framed, onRoleChange, resident = "103" }: { framed: boolean; onRoleChange: (resident: ResidentId) => void; resident?: "103" | "104" }) {
  const is104 = resident === "104";
  const [tab, setTab] = useState<ResidentTab>("home");
  const [detail, setDetail] = useState<Detail>(null);
  const [choice, setChoice] = useState<Choice>(null);
  const [navVisible, setNavVisible] = useState(true);
  const scrollRef = useDragScroll();
  const lastScroll = useRef(0);
  const closeDetail = useCallback(() => setDetail(null), []);
  const openTab = (next: ResidentTab) => {
    setTab(next); setDetail(null); setNavVisible(true); lastScroll.current = 0;
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  };
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const top = element.scrollTop;
    if (top < 12 || element.scrollHeight - element.clientHeight - top < 8) { setNavVisible(true); lastScroll.current = top; return; }
    if (Math.abs(top - lastScroll.current) > 8) { setNavVisible(top < lastScroll.current); lastScroll.current = top; }
  };
  const detailTitle = detail?.kind === "reduction" ? (is104 ? "우리 집 혜택" : "관리비 감액 내역") : detail?.value.title ?? "";

  return <div className={`preview-page resident-103${is104 ? " resident-104" : ""}`}>
    <aside className="web-tools" aria-label="역할"><RolePicker resident={resident} onChange={onRoleChange} /></aside>
    <div className={framed ? "phone-frame" : "phone-frame without-frame"}>
      {framed && <div className="phone-earpiece" aria-hidden="true" />}
      <div className="phone-screen">
        <div className="phone-app" inert={detail !== null}>
          <header className="app-header"><span className="service-name">하나로</span><span className="status-pill">예시 데이터</span><button type="button" className="icon-button notification-button" aria-label="알림"><Icon name="bell" /></button></header>
          <div className="phone-scroll" ref={scrollRef} onScroll={onScroll} tabIndex={0} aria-label={`${residentTabs.find((item) => item.id === tab)?.label} 화면`}>
            <main className="screen-content r103-content">
              <p data-resident-building={RESIDENT_BUILDING}>{buildingLabel(mockDeployment.buildings.find(building => building.id === RESIDENT_BUILDING)!, mockDeployment.banks)} · {resident}호</p>
              <h1 className="sr-only">{residentTabs.find((item) => item.id === tab)?.label}</h1>
              {tab === "home" && <>
                {is104 ? <BenefitSummary onOpen={() => setDetail({ kind: "reduction" })} /> : <button type="button" className="card r103-saving-card card-button" onClick={() => setDetail({ kind: "reduction" })} aria-label="관리비 감액 내역 보기">
                  <span className="r103-card-heading"><span>{feeReduction.month} · 103호</span><Icon name="right" size={17} /></span>
                  <span className="r103-saving-title">우리 집 관리비 감액</span>
                  <Amount value={householdReduction} className="r103-saving-amount" />
                  <span className="r103-allocation"><span>주차 수익금<b>{money(feeReduction.buildingRevenue)}</b></span></span>
                </button>}
                {is104 ? <BenefitBreakdown onOpenFunds={() => openTab("funds")} onOpenItem={(transaction) => setDetail({ kind: "transaction", value: transaction })} /> : <DistrictCard onOpen={() => openTab("funds")} />}
                <button type="button" className="card r103-vote-preview card-button" onClick={() => openTab("vote")} aria-label="투표 보기">
                  <span className="r103-card-heading"><span>진행 중인 투표</span><span className="status-pill">진행 중</span></span>
                  <span className="r103-vote-preview-title">{currentAgenda103.title}<Icon name="right" size={17} /></span>
                  <span className="r103-vote-preview-meta">찬성 {currentAgenda103.yes} / {currentAgenda103.total}세대<span>{currentAgenda103.deadline} 마감</span></span>
                </button>
              </>}
              {tab === "funds" && <>
                <button type="button" className="card r103-revenue-card card-button" onClick={() => setDetail({ kind: "reduction" })} aria-label="수익금 배분 내역 보기">
                  <span className="r103-card-heading"><span>수익금 수령액</span><span className="r103-revenue-type">관리비 전용</span></span>
                  <Amount value={feeReduction.buildingRevenue} />
                  <span className="r103-revenue-share">{is104 ? "관리비 감액액" : "우리 집 감액액"}<b>{money(householdReduction)}</b><Icon name="right" size={15} /></span>
                  <span className="r103-fund-remaining"><span>남은 수익금</span><b>{money(revenueRemaining)}</b></span>
                </button>
                <DistrictCard showRemaining />
                <section className="card r103-ledger-card"><div className="r103-card-heading"><h2>자금 내역</h2><span>{transactions103.length}건</span></div>
                  {transactions103.map((transaction) => <button type="button" className="transaction-row" key={transaction.id} onClick={() => setDetail({ kind: "transaction", value: transaction })}>
                    <span className={`transaction-icon ${transaction.amount < 0 ? "outgoing" : "incoming"}`}><Icon name={transaction.amount < 0 ? "outgoing" : "incoming"} size={19} /></span>
                    <span className="transaction-name"><b>{transaction.title}</b><small>{transaction.date}</small></span>
                    <span className={`r103-transaction-amount${transaction.amount < 0 ? " outgoing" : ""}`}>{transaction.amount < 0 ? "−" : "+"}{formatAmount(Math.abs(transaction.amount))}<small>원</small></span>
                  </button>)}
                </section>
              </>}
              {tab === "vote" && <>
                <section className="card current-agenda"><button type="button" className="agenda-card card-button" onClick={() => setDetail({ kind: "agenda", value: currentAgenda103 })} aria-label="주차장 도색비 지급 상세 보기">
                  <span className="r103-card-heading"><span>진행 중인 투표</span><span className="status-pill">진행 중</span></span>
                  <span className="agenda-title">{currentAgenda103.title}</span>
                  <span className="r103-agenda-fund">구청 지원금 · 운영보전금</span>
                  <VoteProgress agenda={currentAgenda103} />
                  <span className="agenda-deadline"><span>마감일</span><b>{currentAgenda103.deadline}</b></span>
                </button><VoteChoices choice={choice} onChange={setChoice} /></section>
                <section className="card past-agendas"><div className="section-heading"><h2>지난 투표</h2><span>{pastAgendas103.length}건</span></div>
                  <div className="past-list">{pastAgendas103.map((agenda) => <button type="button" className="past-agenda" key={agenda.id} onClick={() => setDetail({ kind: "agenda", value: agenda })}>
                    <span><span className="past-meta">제{agenda.id}호 · {agenda.deadline}</span><b>{agenda.title}</b><small>찬성 {agenda.yes} · 반대 {agenda.no} · 미투표 {agenda.total - agenda.yes - agenda.no}</small></span>
                    <span className="past-result"><span className="status-pill">{agenda.status === "가결" ? AGREEMENT_FINALIZED : agenda.status}</span><Icon name="right" size={16} /></span>
                  </button>)}</div>
                </section>
              </>}
            </main>
          </div>
          <nav className={`tab-bar ${navVisible ? "" : "is-hidden"}`} aria-label="주요 메뉴" onFocus={() => setNavVisible(true)}>
            {residentTabs.map((item) => <button type="button" key={item.id} aria-current={tab === item.id ? "page" : undefined} onClick={() => openTab(item.id)}><Icon name={item.icon} size={23} /><span>{item.label}</span></button>)}
          </nav>
        </div>
        {detail && <DetailSheet fixture title={detailTitle} onClose={closeDetail}>
          {detail.kind === "reduction" && (is104 ? <BenefitDetail /> : <>
            <p className="r103-detail-label">103호 관리비 감액</p><Amount value={householdReduction} className="r103-detail-amount" />
            <Rows rows={[["정산 월", feeReduction.month], ["재원", "수익금"], ["주차 매출", money(feeReduction.parkingSales)], ["PG 수수료 3%", money(feeReduction.pgFee)], ["수수료 차감 후", money(feeReduction.netSales)], ["운영사 40%", money(feeReduction.operatorShare)], ["건물 60%", money(feeReduction.buildingRevenue)], ["배분 세대", `${feeReduction.households}세대`], ["세대당 감액", `${formatAmount(feeReduction.buildingRevenue)} ÷ ${feeReduction.households} = ${money(householdReduction)}`]]} />
          </>)}
          {detail.kind === "transaction" && <>
            <Amount value={detail.value.amount} className="r103-detail-amount" />
            <Rows rows={[["거래 구분", detail.value.amount < 0 ? "지출" : "수입"], ["재원", detail.value.fund], ["자금 유형", detail.value.assetType], ["거래 일시", detail.value.date], [detail.value.amount < 0 ? "받는 곳" : "보낸 곳", detail.value.counterparty]]} />
            <h3 className="detail-subtitle">계산 근거</h3><Rows rows={detail.value.breakdown} />
          </>}
          {detail.kind === "agenda" && <>
            <div className="detail-agenda-meta"><span>제{detail.value.id}호 안건</span><span className="status-pill">{detail.value.status}</span></div>
            <VoteProgress agenda={detail.value} /><Rows rows={[["마감일", detail.value.deadline], ...detail.value.details]} />
            {detail.value.status === "진행 중" && <VoteChoices choice={choice} onChange={setChoice} />}
          </>}
        </DetailSheet>}
      </div>
    </div>
  </div>;
}
