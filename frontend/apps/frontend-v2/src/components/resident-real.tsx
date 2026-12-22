"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type UIEvent } from "react";
import { AGREEMENT_FINALIZED, buildingLabel, type Vendor } from "../../../../shared/deployment";
import type { PublicLedger, PublicLedgerPage } from "../../../../shared/public-ledger";
import { loadPublicLedger, loadResident, loadResidentDeployment, submitResidentBallot } from "../lib/hanaro/client";
import { ApiError, decodePurpose, fundNames, type Fund } from "../lib/hanaro/model";
import { scopeName } from "../lib/hanaro/presentation";
import { residentDisplayText, residentTabs, type PaymentBenefit, type ResidentProposal, type ResidentSnapshot, type ResidentTab } from "../lib/hanaro/resident";
import { DetailSheet } from "./detail-sheet";
import { Icon } from "./icons";
import { RolePicker, type ResidentId } from "./role-picker";
import { useDragScroll } from "./use-drag-scroll";

const formatAmount = new Intl.NumberFormat("ko-KR");
const formatDay = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium" });
const formatTime = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const funds = Object.keys(fundNames) as Fund[];
const deck8Period = 202611;
type PublicEntry = PublicLedger["entries"][number];
type Detail = { kind: "proposal"; id: string } | { kind: "payment"; value: PaymentBenefit } |
  { kind: "ledger"; value: PublicEntry } | { kind: "calculation" };

function money(value: number | null) {
  return value === null ? "—" : `${formatAmount.format(value)}원`;
}

function Measure({ name, value, unit = "원" }: { name: string; value: number | null; unit?: string }) {
  return <span data-resident-value={name} data-amount={value ?? undefined}>{value === null ? "—" : `${formatAmount.format(value)}${unit}`}</span>;
}

function monthLabel(period: number) {
  return `${Math.floor(period / 100)}년 ${period % 100}월`;
}

function Rows({ items }: { items: [string, ReactNode][] }) {
  return <dl className="detail-rows">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function ledgerPurpose(entry: PublicEntry) {
  if (entry.purpose === "체인 이벤트 기록") return "거래 기록";
  if (entry.purpose === "시연 시간 변경") return "기준 시각 변경";
  return entry.purpose;
}

function residentPurpose(purpose: string) {
  return residentDisplayText(decodePurpose(purpose));
}

function ErrorCard({ message, retry }: { message: string; retry: () => void }) {
  return <section className="card live-state" role="alert"><p>{message}</p><button type="button" onClick={retry}>다시 조회</button></section>;
}

function ProposalCard({ proposal, ownerCount, open }: { proposal: ResidentProposal; ownerCount: number; open: () => void }) {
  return <button type="button" className="agenda-card card-button" onClick={open}
    data-resident-proposal={proposal.proposal_id} data-yes-count={proposal.yes_count}>
    <span className="r103-card-heading"><span>{proposal.decision_method === "representative_reported_agreement" ? "주민 합의 결과" : "운영 정책"}</span><Icon name="right" size={17} /></span>
    <span className="agenda-title">제{proposal.proposal_id}호 운영 정책</span>
    <span className="vote-summary">
      <span className="vote-count"><span>찬성 <b>{proposal.yes_count}</b> / {ownerCount}세대</span>
        <span>{proposal.closed ? (proposal.passed ? AGREEMENT_FINALIZED : "부결") : proposal.voting_open ? "진행 중" : "마감"}</span></span>
      {proposal.decision_method === "onchain_votes" && <span className="vote-legend">
        <span>반대 {proposal.votes - proposal.yes_count}</span><span>미투표 {ownerCount - proposal.votes}</span>
      </span>}
    </span>
    <span className="agenda-deadline"><span>마감일</span><b>{formatDay.format(proposal.deadline * 1000)}</b></span>
  </button>;
}

export function ResidentReal({ resident, framed, buildingId, onRoleChange, period, onPeriodChange }: {
  resident: ResidentId; framed: boolean; buildingId: string; onRoleChange: (resident: ResidentId) => void;
  period?: number; onPeriodChange: (period?: number) => void;
}) {
  const [tab, setTab] = useState<ResidentTab>("home");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [household, setHousehold] = useState("");
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [snapshot, setSnapshot] = useState<ResidentSnapshot | null>(null);
  const [ledger, setLedger] = useState<PublicLedger | null>(null);
  const [failure, setFailure] = useState("");
  const [ledgerFailure, setLedgerFailure] = useState("");
  const [loading, setLoading] = useState(true);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [voting, setVoting] = useState(false);
  const [voteMessage, setVoteMessage] = useState("");
  const [navVisible, setNavVisible] = useState(true);
  const householdRequest = useRef<AbortController | null>(null);
  const ledgerRequest = useRef<AbortController | null>(null);
  const ballotRequest = useRef<AbortController | null>(null);
  const requestedPage = useRef<PublicLedgerPage | undefined>(undefined);
  const scroll = useDragScroll();
  const lastScroll = useRef(0);
  const closeDetail = useCallback(() => setDetail(null), []);
  const tabLabel = residentTabs.find(item => item.id === tab)?.label;

  const refresh = useCallback(async () => {
    householdRequest.current?.abort();
    const request = new AbortController();
    householdRequest.current = request;
    setLoading(true);
    setFailure("");
    try {
      const [data, deployment] = await Promise.all([
        loadResident(buildingId, resident, request.signal, period),
        loadResidentDeployment(resident, request.signal).catch(() => null),
      ]);
      if (!request.signal.aborted) {
        setSnapshot(data);
        const building = deployment?.buildings.find(item => item.id === data.building_id);
        setHousehold(residentDisplayText(building && deployment ? buildingLabel(building, deployment.banks) : data.building_id));
        setVendors(deployment?.vendors ?? []);
      }
    } catch (error) {
      if (request.signal.aborted) return;
      let message = "세대 자료를 불러올 수 없습니다.";
      if (error instanceof ApiError) {
        if ([401, 403].includes(error.status)) message = "세대 조회 권한을 확인해 주세요.";
        if (error.code === "INVALID_PERIOD") message = "기준 월 이후의 내역은 조회할 수 없습니다.";
      }
      setFailure(message);
    } finally {
      if (householdRequest.current === request) householdRequest.current = null;
      if (!request.signal.aborted) setLoading(false);
    }
  }, [buildingId, resident, period]);

  const refreshLedger = useCallback(async (page?: PublicLedgerPage) => {
    ledgerRequest.current?.abort();
    const request = new AbortController();
    ledgerRequest.current = request;
    requestedPage.current = page;
    setLedgerFailure("");
    setLedgerLoading(true);
    try {
      const data = await loadPublicLedger(buildingId, request.signal, page);
      if (!request.signal.aborted) setLedger(data);
    } catch (error) {
      if (!request.signal.aborted) {
        setLedgerFailure(error instanceof ApiError && error.code === "PUBLIC_LEDGER_TIMEOUT"
          ? "공개장부 조회가 지연되고 있습니다." : "공개장부를 불러올 수 없습니다.");
      }
    } finally {
      if (!request.signal.aborted) setLedgerLoading(false);
    }
  }, [buildingId]);

  useEffect(() => {
    const initial = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !ballotRequest.current && !householdRequest.current) void refresh();
    }, 60_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      householdRequest.current?.abort();
    };
  }, [refresh]);

  useEffect(() => () => {
    ledgerRequest.current?.abort();
    ballotRequest.current?.abort();
  }, []);

  useEffect(() => {
    if (tab !== "funds" && !failure) return;
    const initial = window.setTimeout(() => {
      if (!ledgerRequest.current) void refreshLedger();
    }, 0);
    return () => window.clearTimeout(initial);
  }, [tab, failure, refreshLedger]);

  const changeTab = (next: ResidentTab) => {
    setTab(next);
    setDetail(null);
    setNavVisible(true);
    lastScroll.current = 0;
    scroll.current?.scrollTo({ top: 0, behavior: "instant" });
  };

  const changePeriod = (value: string) => {
    householdRequest.current?.abort();
    setSnapshot(null);
    setFailure("");
    setLoading(true);
    onPeriodChange(value ? Number(value) : undefined);
  };

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    if (scrollTop < 12 || scrollHeight - clientHeight - scrollTop < 8) setNavVisible(true);
    else if (Math.abs(scrollTop - lastScroll.current) > 8) setNavVisible(scrollTop < lastScroll.current);
    lastScroll.current = scrollTop;
  };

  async function vote(proposal: ResidentProposal, support: boolean) {
    if (!proposal.can_vote || ballotRequest.current) return;
    const request = new AbortController();
    ballotRequest.current = request;
    setVoting(true);
    setVoteMessage("");
    try {
      const ballot = await submitResidentBallot(buildingId, resident, proposal.proposal_id, support, request.signal);
      if (request.signal.aborted) return;
      setSnapshot(current => current && ({
        ...current,
        proposals: current.proposals.map(item => item.proposal_id === ballot.proposal_id
          ? { ...item, my_ballot: ballot, can_vote: false } : item),
      }));
      setVoteMessage("투표를 기록했습니다.");
      await refresh();
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ApiError && error.status === 409) {
        setVoteMessage("안건 또는 기존 투표 상태를 다시 확인했습니다.");
        await refresh();
      } else {
        setVoteMessage("투표 기록을 확인할 수 없습니다. 다시 시도해 주세요.");
      }
    } finally {
      ballotRequest.current = null;
      if (!request.signal.aborted) setVoting(false);
    }
  }

  const balances = snapshot?.balances ?? ledger?.balances;
  const activePolicy = snapshot?.proposals.find(item => item.proposal_id === snapshot.active_policy_id);
  const openProposals = snapshot?.proposals.filter(item => item.voting_open) ?? [];
  const pastProposals = snapshot?.proposals.filter(item => !item.voting_open) ?? [];
  const selectedProposal = detail?.kind === "proposal" ? snapshot?.proposals.find(item => item.proposal_id === detail.id) : undefined;
  const proposalCard = (proposal: ResidentProposal) => <ProposalCard key={proposal.proposal_id} proposal={proposal}
    ownerCount={snapshot!.benefits.owner_count} open={() => setDetail({ kind: "proposal", id: proposal.proposal_id })} />;
  const votingControls = (proposal: ResidentProposal) => <>
    {proposal.my_ballot && <p className="live-empty">내 투표 {proposal.my_ballot.support ? "찬성" : "반대"}</p>}
    {proposal.can_vote && <div className="vote-actions">
      <button type="button" disabled={voting} onClick={() => void vote(proposal, true)}>찬성</button>
      <button type="button" disabled={voting} onClick={() => void vote(proposal, false)}>반대</button>
    </div>}
  </>;
  const balanceCard = balances && <section className="card live-state">
    <h2>현재 공동금고 잔액</h2>
    <Rows items={funds.map(fund => [fundNames[fund], <Measure key={fund} name={fund} value={balances[fund]} />])} />
  </section>;
  const benefitPeriod = snapshot?.benefit_period ?? snapshot?.demo_period;
  const title = detail?.kind === "proposal" ? `제${detail.id}호 운영 정책` :
    detail?.kind === "payment" ? `${residentPurpose(detail.value.purpose)} 지급` :
      detail?.kind === "ledger" ? ledgerPurpose(detail.value) : "세대 혜택 계산";
  const recipientLabel = (address: string) =>
    residentDisplayText(vendors.find(vendor => vendor.address.toLowerCase() === address.toLowerCase())?.name ?? "등록 업체");

  return <div className="preview-page resident-103 resident-104" data-resident-unit={resident}>
    <aside className="web-tools" aria-label="역할"><RolePicker resident={resident} onChange={onRoleChange} /></aside>
    <div className={`phone-frame${framed ? "" : " without-frame"}`}>
      {framed && <div className="phone-earpiece" aria-hidden="true" />}
      <div className="phone-screen">
        <div className="phone-app" inert={detail !== null}>
          <header className="app-header"><span className="service-name">하나로</span></header>
          <div className="phone-scroll" ref={scroll} onScroll={onScroll} tabIndex={0} aria-label={`${tabLabel} 화면`}>
            <main className="screen-content r103-content" aria-busy={loading}>
              <h1 className="sr-only">{tabLabel}</h1>
              <label className="card resident-period">
                <span>혜택 조회 월</span>
                <select value={period ?? ""} onChange={event => changePeriod(event.target.value)} disabled={voting}>
                  <option value="">기준 월</option>
                  <option value={deck8Period}>{monthLabel(deck8Period)}</option>
                </select>
              </label>
              {failure && <ErrorCard message={failure} retry={() => void refresh()} />}
              {loading && !snapshot && <section className="card live-state" role="status">세대 자료를 불러오는 중</section>}
              {snapshot && <section className="card live-state"><h2 data-resident-building={snapshot.building_id}>{household} · {snapshot.resident}호</h2>
                <p data-resident-value="period" data-amount={benefitPeriod}>{monthLabel(benefitPeriod ?? snapshot.demo_period)}</p>
              </section>}
              {tab === "home" && <>
                {resident === "102" && balanceCard}
                {snapshot && <section className="card r103-saving-card r104-summary">
                  <h2 className="r103-saving-title">{resident === "103" ? "우리 집 관리비 감액" : "우리 집 월 부담액"}</h2>
                  <Rows items={[
                    ["기존 관리비", snapshot.maintenance_fee
                      ? <Measure key="maintenance_fee" name="maintenance_fee" value={snapshot.maintenance_fee.amount} />
                      : "세대 관리비 기록 없음"],
                    ["주차수익 배분액", <Measure key="parking_fee_reduction" name="parking_fee_reduction" value={snapshot.benefits.parking_fee_reduction} />],
                    ["관리비 감액", money(snapshot.applied_fee_reduction)],
                    ["감액 후 부담액", <Measure key="payable_amount" name="payable_amount" value={snapshot.payable_amount} />],
                    ["월 재원별 혜택 합계", <Measure key="total_share" name="total_share" value={snapshot.benefits.total_share} />],
                  ]} />
                  <button type="button" className="resident-detail-button" onClick={() => setDetail({ kind: "calculation" })}>혜택 계산 근거 <Icon name="right" size={14} /></button>
                </section>}
                {snapshot && <section className="card live-state">
                  <h2>진행 중인 안건</h2>
                  {openProposals[0] ? proposalCard(openProposals[0]) : <p>진행 중인 투표가 없습니다.</p>}
                </section>}
                {!snapshot && resident !== "102" && balanceCard}
              </>}
              {tab === "funds" && <>
                {balanceCard}
                {snapshot && <section className="card live-state"><h2>선택 월 지급</h2>
                  {snapshot.benefits.payments.map(item => <button type="button" className="transaction-row" key={item.request_id}
                    onClick={() => setDetail({ kind: "payment", value: item })}>
                    <span className="transaction-name"><b>{residentPurpose(item.purpose)} 지급</b></span>
                    <span className="r103-transaction-amount">{money(item.amount)}</span>
                  </button>)}
                  {!snapshot.benefits.payments.length && <p>조회 범위에서 지급 기록이 없습니다.</p>}
                </section>}
                {ledgerFailure && <ErrorCard message={ledgerFailure} retry={() => void refreshLedger(requestedPage.current)} />}
                {ledgerLoading && !ledger && <section className="card live-state" role="status">공개장부를 불러오는 중</section>}
                {ledger && <section className="card r103-ledger-card">
                  <div className="r103-card-heading"><h2>공개 자금 내역</h2><span>{ledger.entries.length}건</span></div>
                  {ledger.entries.map(item => <button type="button" className="transaction-row" key={item.id}
                    onClick={() => setDetail({ kind: "ledger", value: item })}>
                    <span className="transaction-name"><b>{ledgerPurpose(item)}</b>
                      {item.timestamp !== undefined && <small>{formatTime.format(item.timestamp * 1000)}</small>}</span>
                    <span className="r103-transaction-amount">{money(item.amount)}</span>
                  </button>)}
                  {!ledger.entries.length && <p className="live-empty">조회 범위에 거래가 없습니다.</p>}
                  <div className="public-ledger-pages">
                    {ledger.offset > 0 && <button type="button" disabled={ledgerLoading} onClick={() => void refreshLedger()}>최신 거래</button>}
                    {ledger.nextPage && <button type="button" disabled={ledgerLoading} onClick={() => void refreshLedger(ledger.nextPage ?? undefined)}>이전 거래</button>}
                    {!ledger.offset && <button type="button" disabled={ledgerLoading} onClick={() => void refreshLedger()}>새로고침</button>}
                  </div>
                </section>}
              </>}
              {tab === "vote" && snapshot && <>
                <section className="card live-state"><h2>진행 중인 투표</h2>
                  {openProposals.map(item => <div key={item.proposal_id}>{proposalCard(item)}{votingControls(item)}</div>)}
                  {!openProposals.length && <p>진행 중인 투표가 없습니다.</p>}
                </section>
                <section className="card live-state"><h2>현재 운영 정책</h2>{activePolicy ? proposalCard(activePolicy) : <p>활성화된 정책이 없습니다.</p>}</section>
                <section className="card live-state"><h2>지난 안건</h2>
                  {pastProposals.map(proposalCard)}
                  {!pastProposals.length && <p>지난 안건이 없습니다.</p>}
                  {snapshot.has_older_proposals && <p>가장 최근에 등록된 안건을 표시합니다.</p>}
                </section>
              </>}
              {voteMessage && <section className="card live-state" role="status">{voteMessage}</section>}
            </main>
          </div>
          <nav className={`tab-bar${navVisible ? "" : " is-hidden"}`} aria-label="주요 메뉴" onFocus={() => setNavVisible(true)}>
            {residentTabs.map(({ id, icon, label }) =>
              <button type="button" key={id} aria-current={tab === id ? "page" : undefined} onClick={() => changeTab(id)}><Icon name={icon} size={23} /><span>{label}</span></button>)}
          </nav>
        </div>
        {detail && <DetailSheet title={title} onClose={closeDetail}>
          {selectedProposal && snapshot && <>
            <Rows items={[
              ["마감일", formatDay.format(selectedProposal.deadline * 1000)],
              ["찬성", `${selectedProposal.yes_count} / ${snapshot.benefits.owner_count}세대`],
              ["찬성 가중치", `${selectedProposal.yes_weight ?? "—"} / ${snapshot.total_weight}`],
              ["앱 투표 찬성", selectedProposal.ballots.in_favor], ["앱 투표 반대", selectedProposal.ballots.opposed],
            ]} />
            {selectedProposal.rules?.map(rule => <div key={rule.purpose} className="live-rule">
              <Rows items={[["용도", residentPurpose(rule.purpose)], ["허용 범위", residentDisplayText(scopeName(rule.scope))], ["월 한도", money(rule.monthly_limit)],
                ["필요 승인", rule.approvals_required ?? "—"], ["등록 수취인", rule.recipients?.map(recipientLabel).join(" · ") || "—"]]} />
            </div>)}
            {votingControls(selectedProposal)}
            {voteMessage && <p className="live-empty" role="status">{voteMessage}</p>}
          </>}
          {detail.kind === "calculation" && snapshot && <>
            <p>{snapshot.benefits.formula}</p>
            <Rows items={[
              ["등록 세대", <Measure key="owner_count" name="owner_count" value={snapshot.benefits.owner_count} unit="세대" />],
              ...funds.map((fund): [string, ReactNode] => [fundNames[fund], <>
                {money(snapshot.benefits.funds[fund].household_share)} / 건물 지급 {money(snapshot.benefits.funds[fund].paid_amount)}
                {snapshot.benefits.funds[fund].unallocated_remainder ? ` · 배분 잔여 ${money(snapshot.benefits.funds[fund].unallocated_remainder)}` : ""}
              </>]),
            ]} />
            {!snapshot.benefits.complete && <p>선택 월의 전체 이벤트를 확인할 수 없어 세대 혜택을 표시하지 않습니다.</p>}
            {snapshot.maintenance_fee && <Rows items={[["관리비 근거", residentDisplayText(snapshot.maintenance_fee.evidence_reference)]]} />}
          </>}
          {detail.kind === "payment" &&
            <Rows items={[["지급 요청 번호", detail.value.request_id], ["지급 금액", money(detail.value.amount)],
              ...Object.entries(detail.value.funds).map(([fund, value]): [string, string] => [fundNames[fund as Fund], money(value)])]} />
          }
          {detail.kind === "ledger" &&
            <Rows items={[["거래 유형", detail.value.effect], ["상태", detail.value.proof], ["금액", money(detail.value.amount)]]} />
          }
        </DetailSheet>}
      </div>
    </div>
  </div>;
}
