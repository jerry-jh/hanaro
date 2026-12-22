"use client";

import { AGREEMENT_FINALIZED, buildingLabel, mockDeployment, RESIDENT_BUILDING } from "../../../../shared/deployment";
import { useCallback, useRef, useState, type UIEvent } from "react";
import { balances, totalBalance, currentAgenda, pastAgendas, transactions, formatAmount, type Agenda, type Transaction } from "../data/preview";
import { residentTabs, type ResidentTab } from "../lib/hanaro/resident";
import { DetailSheet } from "./detail-sheet";
import { Icon } from "./icons";
import { useDragScroll } from "./use-drag-scroll";
import { RolePicker, type ResidentId } from "./role-picker";

type Detail = { kind: "transaction"; value: Transaction } | { kind: "agenda"; value: Agenda } | null;
type Choice = "yes" | "no" | null;

function BalanceCard({ onOpen }: { onOpen?: () => void }) {
  const body = <>
    <span className="card-title-row"><span className="card-label">{buildingLabel(mockDeployment.buildings.find(building => building.id === RESIDENT_BUILDING)!, mockDeployment.banks)} · 102호</span>{onOpen && <Icon name="right" size={17} />}</span>
    <span className="primary-balance"><span className="fund-label">공동금고 잔액</span><strong>{formatAmount(totalBalance)}<small>원</small></strong></span>
    <span className="fund-breakdown">{balances.map((fund) => <span key={fund.label}><span className="fund-label">{fund.label}</span><b>{formatAmount(fund.amount)}<small>원</small></b></span>)}</span>
  </>;
  return onOpen ? <button type="button" className="card balance-card card-button" onClick={onOpen} aria-label="공동금고 보기">{body}</button>
    : <section className="card balance-card" aria-label="재원별 잔액">{body}</section>;
}

function VoteSummary({ agenda }: { agenda: Agenda }) {
  return <div className="vote-summary">
    <div className="vote-count"><span>찬성 <b>{agenda.yes}</b><span className="quiet"> / {agenda.total}세대</span></span><span>{agenda.status === "진행 중" ? "투표 중" : "종료"}</span></div>
    <div className="vote-meter" role="img" aria-label={`찬성 ${agenda.yes}, 반대 ${agenda.no}, 미투표 ${agenda.total - agenda.yes - agenda.no}세대`}>
      {Array.from({ length: agenda.total }, (_, i) => <span key={i} className={i < agenda.yes ? "yes" : i < agenda.yes + agenda.no ? "no" : ""} />)}
    </div>
    <div className="vote-legend"><span>찬성 {agenda.yes}</span><span>반대 {agenda.no}</span><span>미투표 {agenda.total - agenda.yes - agenda.no}</span></div>
  </div>;
}

function AgendaSummary({ agenda, heading }: { agenda: Agenda; heading?: string }) {
  return <>
    <span className="card-title-row"><span className="card-label">{heading ?? `제${agenda.id}호 안건`}</span><span className="status-pill">{agenda.status === "가결" ? AGREEMENT_FINALIZED : agenda.status}</span></span>
    <span className="agenda-title">{agenda.title}</span>
    <VoteSummary agenda={agenda} />
    <span className="agenda-deadline"><span>마감일</span><b>{agenda.deadline}</b></span>
  </>;
}

function VoteButtons({ choice, onChoose }: { choice: Choice; onChoose: (value: Choice) => void }) {
  return <div className="vote-actions" aria-label="투표 선택">
    <button type="button" aria-pressed={choice === "yes"} className={choice === "yes" ? "is-selected" : ""} onClick={() => onChoose(choice === "yes" ? null : "yes")}>찬성</button>
    <button type="button" aria-pressed={choice === "no"} className={choice === "no" ? "is-selected" : ""} onClick={() => onChoose(choice === "no" ? null : "no")}>반대</button>
  </div>;
}

function DetailRows({ rows }: { rows: [string, string][] }) {
  return <dl className="detail-rows">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function ResidentApp({ framed = true, onRoleChange }: { framed?: boolean; onRoleChange?: (resident: ResidentId) => void }) {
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
    const element = event.currentTarget; const top = element.scrollTop;
    if (top < 12 || element.scrollHeight - element.clientHeight - top < 8) { setNavVisible(true); lastScroll.current = top; return; }
    if (Math.abs(top - lastScroll.current) > 8) { setNavVisible(top < lastScroll.current); lastScroll.current = top; }
  };

  return <div className="preview-page">
    <aside className="web-tools" aria-label="역할"><RolePicker resident="102" onChange={onRoleChange} /></aside>
    <div className={framed ? "phone-frame" : "phone-frame without-frame"}>
      {framed && <div className="phone-earpiece" aria-hidden="true" />}
      <div className="phone-screen">
        <div className="phone-app" inert={detail !== null}>
          <header className="app-header"><span className="service-name">하나로</span><span className="status-pill">예시 데이터</span><button type="button" className="icon-button notification-button" aria-label="알림"><Icon name="bell" /></button></header>
          <div className="phone-scroll" ref={scrollRef} onScroll={onScroll} tabIndex={0} aria-label={`${residentTabs.find((item) => item.id === tab)?.label} 화면`}>
            <main className={`screen-content screen-${tab}`}>
              {tab === "home" && <>
                <h1 className="sr-only">홈</h1>
                <BalanceCard onOpen={() => openTab("funds")} />
                <section className="home-vote" aria-label="진행 중인 투표">
                  <button type="button" className="card agenda-card card-button" onClick={() => openTab("vote")} aria-label="투표 보기"><AgendaSummary agenda={currentAgenda} heading="진행 중인 투표" /></button>
                </section>
              </>}
              {tab === "funds" && <>
                <h1 className="sr-only">자금 내역</h1>
                <BalanceCard />
                <section className="card ledger-section"><div className="section-heading"><h2>거래 내역</h2><span>{transactions.length}건</span></div>
                  <div className="transaction-list">{transactions.map((transaction) => <button type="button" className="transaction-row" key={transaction.id} onClick={() => setDetail({ kind: "transaction", value: transaction })}>
                    <span className={`transaction-icon ${transaction.amount > 0 ? "incoming" : ""}`}><Icon name={transaction.amount > 0 ? "incoming" : "outgoing"} size={20} /></span>
                    <span className="transaction-name"><b>{transaction.title}</b><small>{transaction.date}</small></span>
                    <span className={`transaction-amount ${transaction.amount > 0 ? "positive" : ""}`}>{transaction.amount > 0 ? "+" : "−"}{formatAmount(Math.abs(transaction.amount))}<small>원</small></span>
                  </button>)}</div>
                </section>
              </>}
              {tab === "vote" && <>
                <h1 className="sr-only">투표</h1>
                <section className="card current-agenda" aria-label="진행 중인 투표">
                  <button type="button" className="agenda-card card-button" aria-label="주차장 도색비 지급 상세 보기" onClick={() => setDetail({ kind: "agenda", value: currentAgenda })}><AgendaSummary agenda={currentAgenda} heading="진행 중인 투표" /></button><VoteButtons choice={choice} onChoose={setChoice} />
                </section>
                <section className="card past-agendas"><div className="section-heading"><h2>지난 투표</h2><span>{pastAgendas.length}건</span></div>
                  <div className="past-list">{pastAgendas.map((agenda) => <button type="button" className="past-agenda" key={agenda.id} onClick={() => setDetail({ kind: "agenda", value: agenda })}>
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
        {detail && <DetailSheet fixture title={detail.value.title} onClose={closeDetail}>
          {detail.kind === "transaction" ? <>
            <p className={`detail-amount ${detail.value.amount > 0 ? "positive" : ""}`}>{detail.value.amount > 0 ? "+" : "−"}{formatAmount(Math.abs(detail.value.amount))}<small>원</small></p>
            <DetailRows rows={[["재원", detail.value.fund], ["거래 일시", detail.value.date], [detail.value.amount > 0 ? "보낸 곳" : "받는 곳", detail.value.counterparty]]} />
            <h3 className="detail-subtitle">계산 근거</h3><DetailRows rows={detail.value.breakdown} />
          </> : <>
            <div className="detail-agenda-meta"><span>제{detail.value.id}호 안건</span><span className="status-pill">{detail.value.status}</span></div>
            <VoteSummary agenda={detail.value} />
            <DetailRows rows={[["마감일", detail.value.deadline], ...detail.value.details]} />
            {detail.value.status === "진행 중" && <VoteButtons choice={choice} onChoose={setChoice} />}
          </>}
        </DetailSheet>}
      </div>
    </div>
  </div>;
}
