"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type UIEvent } from "react";
import { api, jobOutcome, loadSnapshot, submitVote, type Job, type VoteAttempt } from "../lib/hanaro/client";
import { ApiError, confirmedBenefits, decodePurpose, fundNames, type LiveTransaction, type Proposal, type Snapshot } from "../lib/hanaro/model";
import { explorerTransactionUrl, receiptRows, reasonMessage, scopeName } from "../lib/hanaro/presentation";
import { RolePicker, type ResidentId } from "./role-picker";
import { DetailSheet } from "./detail-sheet";
import { Icon } from "./icons";
import { useDragScroll } from "./use-drag-scroll";

const amount = (value:number) => new Intl.NumberFormat("ko-KR").format(value);
const money = (value:number) => `${amount(value)} TestKRW`;
const date = (value:number|null) => value === null ? "—" : new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(value*1000));
const tabs=[{id:"home",label:"혜택",icon:"home"},{id:"funds",label:"자금 내역",icon:"vault"},{id:"vote",label:"투표",icon:"vote"}] as const;
type Tab=typeof tabs[number]["id"];
type Detail={kind:"transaction"; value:LiveTransaction}|{kind:"proposal";value:Proposal}|null;
function Rows({items}:{items:[string,string][]}) {return <dl className="detail-rows">{items.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;}

export function ResidentLive({resident,framed,buildingId,onRoleChange}:{resident:"103"|"104";framed:boolean;buildingId:string;onRoleChange:(resident:ResidentId)=>void}) {
  const visibleTabs=resident==="103"?[{...tabs[0],label:"관리비"},tabs[1],tabs[2]]:tabs;
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [failure,setFailure]=useState<ApiError|null>(null);
  const [loading,setLoading]=useState(true);
  const [tab,setTab]=useState<Tab>("home");
  const [detail,setDetail]=useState<Detail>(null);
  const [navVisible,setNavVisible]=useState(true);
  const [job,setJob]=useState<Job|null>(null);
  const [jobProposalId,setJobProposalId]=useState<string|null>(null);
  const [voting,setVoting]=useState(false);
  const [voteMessage,setVoteMessage]=useState("");
  const [accessCode,setAccessCode]=useState("");
  const [connecting,setConnecting]=useState(false);
  const scroll=useDragScroll();
  const lastScroll=useRef(0);
  const request=useRef<AbortController|null>(null);
  const inFlight=useRef(false);
  const alive=useRef(true);
  const attempt=useRef<VoteAttempt|null>(null);
  const storageKey=`hanaro:vote:${buildingId}`;
  const closeDetail=useCallback(()=>setDetail(null),[]);
  const refresh=useCallback(async()=>{
    request.current?.abort(); const controller=new AbortController(); request.current=controller;
    setLoading(true);inFlight.current=true;
    try {const data=await loadSnapshot(buildingId,controller.signal); if(!controller.signal.aborted){setSnapshot(data);setFailure(null);}}
    catch(error){if(!controller.signal.aborted){setSnapshot(null);setFailure(error instanceof ApiError?error:new ApiError("CONNECTION_FAILED","서버 연결을 확인해 주세요."));}}
    finally {if(!controller.signal.aborted){setLoading(false);inFlight.current=false;}}
  },[buildingId]);
  useEffect(()=>{
    alive.current=true;
    const initial=setTimeout(()=>void refresh(),0);
    const timer=setInterval(()=>{if(document.visibilityState==="visible"&&!inFlight.current)void refresh();},60_000);
    return()=>{alive.current=false;clearTimeout(initial);request.current?.abort();clearInterval(timer);};
  },[refresh]);
  const openTab=(next:Tab)=>{setTab(next);setDetail(null);setNavVisible(true);lastScroll.current=0;scroll.current?.scrollTo({top:0,behavior:"instant"});};
  const onScroll=(event:UIEvent<HTMLDivElement>)=>{const el=event.currentTarget;const top=el.scrollTop;if(top<12||el.scrollHeight-el.clientHeight-top<8)setNavVisible(true);else if(Math.abs(top-lastScroll.current)>8)setNavVisible(top<lastScroll.current);lastScroll.current=top;};
  const connect=async(event:FormEvent)=>{event.preventDefault();setConnecting(true);try{await api("session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:accessCode})});setAccessCode("");await refresh();}catch(error){setFailure(error instanceof ApiError?error:new ApiError("CONNECTION_FAILED","연결을 확인해 주세요."));}finally{setConnecting(false);}};
  const saveAttempt=(value:VoteAttempt)=>{attempt.current=value;sessionStorage.setItem(storageKey,JSON.stringify(value));};
  const vote=async(support:boolean)=>{
    const proposal=snapshot?.governance.current_proposal;
    if(!proposal||!snapshot?.canWrite||voting)return;
    setVoting(true);setVoteMessage("");setJobProposalId(proposal.proposal_id);
    try {
      if(!attempt.current){try{attempt.current=JSON.parse(sessionStorage.getItem(storageKey)??"null");}catch{attempt.current=null;}}
      const current=attempt.current?.proposalId===proposal.proposal_id?attempt.current:{key:crypto.randomUUID(),proposalId:proposal.proposal_id,support};
      let result=await submitVote(buildingId,current,saveAttempt);setJob(result);
      for(let index=0;index<15&&jobOutcome(result)==="pending"&&alive.current;index++){
        await new Promise(resolve=>setTimeout(resolve,2_000));if(!alive.current)return;
        result=await api<Job>(`v1/jobs/${result.id}`);setJob(result);
      }
      if(!alive.current)return;
      if(jobOutcome(result)==="confirmed"){setVoteMessage("투표가 반영되었습니다.");await refresh();}
      else if(jobOutcome(result)==="failed"){setVoteMessage(reasonMessage(result.error_code,result.error_name));attempt.current=null;sessionStorage.removeItem(storageKey);}
      else setVoteMessage("투표 확정을 기다리고 있습니다.");
    } catch(error){if(alive.current)setVoteMessage(error instanceof Error?error.message:"투표 상태를 확인해 주세요.");}
    finally{if(alive.current)setVoting(false);}
  };
  const proposal=snapshot?.governance.current_proposal;
  const past=snapshot?.governance.active_policy;
  const ownerCount=snapshot?.governance.owner_count??0;
  const financial=snapshot?.transactions??[];
  const benefits=snapshot?confirmedBenefits(snapshot):[];
  const benefitTotal=ownerCount>0?benefits.reduce((sum,item)=>sum+Math.abs(item.amount!),0)/ownerCount:null;
  const feeReduction=ownerCount>0?benefits.filter(item=>item.activity.funds.every(fund=>fund.fund==="parking_revenue")).reduce((sum,item)=>sum+Math.abs(item.amount!),0)/ownerCount:null;
  const canVote=!!snapshot?.canWrite&&!!snapshot.governance.caller_voting_eligible&&!!proposal?.voting_open&&!(job&&jobProposalId===proposal.proposal_id&&["confirmed","pending"].includes(jobOutcome(job)));
  const title=detail?.kind==="transaction"?detail.value.title:detail?`제${detail.value.proposal_id}호 운영 정책`:"";
  const explorerUrl=detail?.kind==="transaction"&&snapshot?explorerTransactionUrl(snapshot.chainId,detail.value.hash):null;
  const votingButtons=<div className="vote-actions"><button type="button" disabled={!canVote||voting} onClick={()=>void vote(true)}>찬성</button><button type="button" disabled={!canVote||voting} onClick={()=>void vote(false)}>반대</button></div>;
  const progress=(value:Proposal)=>{
    const individual=value.decision_method==="onchain_votes"||value.votes>0||(!value.closed&&value.yes_count===0);
    return <div className="vote-summary"><div className="vote-count"><span>찬성 <b>{value.yes_count}</b> / {ownerCount}세대</span><span>{value.closed?(value.passed?"가결":"부결"):value.voting_open?"진행 중":"마감"}</span></div>{individual?<><div className="vote-meter" style={{gridTemplateColumns:`repeat(${Math.max(1,ownerCount)},1fr)`}} role="img" aria-label={`찬성 ${value.yes_count}, 반대 ${value.votes-value.yes_count}, 미투표 ${ownerCount-value.votes}`}>{Array.from({length:Math.min(ownerCount,100)},(_,index)=><span key={index} className={index<value.yes_count?"yes":index<value.votes?"no":""}/>)}</div><div className="vote-legend"><span>찬성 {value.yes_count}</span><span>반대 {value.votes-value.yes_count}</span><span>미투표 {ownerCount-value.votes}</span></div></>:<div className="vote-legend"><span>{value.decision_method==="representative_reported_agreement"?"대표 집계":"찬성 집계"}</span></div>}</div>;
  };
  const proposalCard=(value:Proposal)=><button type="button" className="agenda-card card-button" onClick={()=>setDetail({kind:"proposal",value})}><span className="r103-card-heading"><span>{value.decision_method==="representative_reported_agreement"?"주민 합의 결과":"운영 정책 투표"}</span><Icon name="right" size={17}/></span><span className="agenda-title">제{value.proposal_id}호 운영 정책</span>{progress(value)}<span className="agenda-deadline"><span>마감일</span><b>{date(value.deadline)}</b></span></button>;
  const districtCard=snapshot&&<section className="card r103-district-card"><span className="r103-card-heading"><span>구청 지원금 잔액</span><span className="r103-type">지원금</span></span><span className="r103-district-funds">{(["operating_voucher","incentive_voucher"] as const).map(fund=><span key={fund}><span>{fundNames[fund]}</span><span className="r103-amount"><strong>{amount(snapshot.balances[fund])}</strong><small>TestKRW</small></span></span>)}</span></section>;
  return <div className={`preview-page resident-103${resident==="104"?" resident-104":""}`}>
    <aside className="web-tools" aria-label="역할"><RolePicker resident={resident} onChange={onRoleChange}/></aside>
    <div className={`phone-frame${framed?"":" without-frame"}`}>
      {framed&&<div className="phone-earpiece" aria-hidden="true"/>}
      <div className="phone-screen"><div className="phone-app" inert={detail!==null}>
        <header className="app-header"><span className="service-name">하나로</span><button type="button" className="icon-button notification-button" aria-label="알림"><Icon name="bell"/></button></header>
        <div className="phone-scroll" ref={scroll} onScroll={onScroll} tabIndex={0} aria-label={`${visibleTabs.find(item=>item.id===tab)?.label} 화면`}>
          <main className="screen-content r103-content" aria-busy={loading}>
            <h1 className="sr-only">{visibleTabs.find(item=>item.id===tab)?.label}</h1>
            {failure&&<section className="card live-state" role="alert"><h2>{failure.status===401?"서비스 연결":"조회 오류"}</h2><p>{failure.status===401?"접속 코드를 입력해 주세요.":"서버에서 데이터를 불러올 수 없습니다."}</p>{failure.status===401?<form onSubmit={connect}><label htmlFor="access-code">접속 코드</label><input id="access-code" type="password" autoComplete="off" value={accessCode} onChange={e=>setAccessCode(e.target.value)} required/><button type="submit" disabled={connecting}>{connecting?"연결 중":"연결"}</button></form>:<button type="button" onClick={()=>void refresh()}>다시 확인</button>}</section>}
            {!snapshot&&!failure&&<section className="card live-state" role="status">불러오는 중</section>}
            {snapshot&&tab==="home"&&<>
              {resident==="104"?<section className="card r103-saving-card r104-summary"><span className="r103-card-heading"><span>{String(snapshot.governance.demo_period).slice(4)}월 · 104호</span></span><span className="r103-saving-title">이번 달 우리 집 부담액</span><span className="r104-before"><span>기존 부담액</span><span>—</span></span><span className="r104-after"><strong>—</strong><small>TestKRW</small></span><span className="r104-benefit"><span>확인된 혜택</span><b>{benefitTotal===null?"—":money(benefitTotal)}</b></span></section>:<section className="card r103-saving-card"><span className="r103-card-heading"><span>{String(snapshot.governance.demo_period).slice(4)}월 · 103호</span></span><span className="r103-saving-title">우리 집 관리비 감액</span><span className="r103-amount r103-saving-amount"><strong>{feeReduction===null?"—":amount(feeReduction)}</strong><small>TestKRW</small></span></section>}
              {resident==="104"?<section className="card r104-breakdown"><h2 className="r104-heading"><button type="button" className="r103-card-heading" onClick={()=>openTab("funds")}><span>항목별 혜택</span><Icon name="right" size={14}/></button></h2><div className="r104-items">{benefits.slice(0,3).map(item=><button type="button" className="r104-item" key={item.id} onClick={()=>setDetail({kind:"transaction",value:item})}><span className="r104-item-title"><b>{item.title}</b><span>{ownerCount?`−${money(Math.abs(item.amount!)/ownerCount)}`:"—"}</span></span><span className="r104-item-prices"><span>{item.fund}</span><span>{date(item.timestamp)}</span></span></button>)}{!benefits.length&&<p className="live-empty">지급 내역이 없습니다.</p>}</div></section>:districtCard}
              <section className="card">{proposal?proposalCard(proposal):<p className="live-empty">진행 중인 투표가 없습니다.</p>}</section>
            </>}
            {snapshot&&tab==="funds"&&<>
              <section className="card r103-revenue-card"><span className="r103-card-heading"><span>수익금 잔액</span><span className="r103-revenue-type">관리비 전용</span></span><span className="r103-amount"><strong>{amount(snapshot.balances.parking_revenue)}</strong><small>TestKRW</small></span></section>
              {districtCard}
              <section className="card r103-ledger-card"><div className="r103-card-heading"><h2>자금 내역</h2><span>{financial.length}건</span></div>{financial.map(item=><button type="button" className="transaction-row" key={item.id} onClick={()=>setDetail({kind:"transaction",value:item})}><span className={`transaction-icon ${item.direction==="out"?"outgoing":"incoming"}`}><Icon name={item.direction==="out"?"outgoing":"incoming"} size={19}/></span><span className="transaction-name"><b>{item.title}</b><small>{item.fund} · {item.status}</small></span><span className={`r103-transaction-amount${item.direction==="out"?" outgoing":""}`}>{item.amount===null?"—":`${item.amount<0?"−":"+"}${amount(Math.abs(item.amount))}`}<small>TestKRW</small></span></button>)}{!financial.length&&<p className="live-empty">거래 내역이 없습니다.</p>}{snapshot.hasMore&&<p className="live-empty">최근 20개 거래를 표시합니다.</p>}</section>
            </>}
            {snapshot&&tab==="vote"&&<><section className="card current-agenda">{proposal?<>{proposalCard(proposal)}{votingButtons}{!snapshot.canWrite&&<p className="live-empty">조회 전용</p>}</>:<p className="live-empty">진행 중인 투표가 없습니다.</p>}</section><section className="card past-agendas"><div className="section-heading"><h2>현재 운영 정책</h2></div>{past?proposalCard(past):<p className="live-empty">활성화된 정책이 없습니다.</p>}</section></>}
            {voteMessage&&<section className="card live-state" role="status"><p>{voteMessage}</p>{job&&jobOutcome(job)==="pending"&&<button type="button" disabled={voting} onClick={()=>void vote(attempt.current?.support??true)}>상태 확인</button>}</section>}
          </main>
        </div>
        <nav className={`tab-bar${navVisible?"":" is-hidden"}`} aria-label="주요 메뉴" onFocus={()=>setNavVisible(true)}>{visibleTabs.map(item=><button type="button" key={item.id} aria-current={tab===item.id?"page":undefined} onClick={()=>openTab(item.id)}><Icon name={item.icon} size={23}/><span>{item.label}</span></button>)}</nav>
      </div>
      {detail&&<DetailSheet title={title} onClose={closeDetail}>
        {detail.kind==="transaction"?<>
          <span className="r103-amount r103-detail-amount"><strong>{detail.value.amount===null?"—":`${detail.value.amount<0?"−":"+"}${amount(Math.abs(detail.value.amount))}`}</strong><small>TestKRW</small></span>
          <Rows items={[["재원",detail.value.fund],["상태",detail.value.status],["기록 일자",date(detail.value.timestamp)],...receiptRows(detail.value.activity)]}/>
          <h3 className="detail-subtitle">거래 정보</h3>
          <Rows items={[["거래 해시",detail.value.hash??"—"],["거래 번호",detail.value.activity.business_id??"—"],["컨트랙트",[...new Set(detail.value.activity.events.map(event=>event.contract))].join(" · ")||"—"]]}/>
          {detail.value.activity.events.length>0&&<><h3 className="detail-subtitle">확인된 기록</h3><ul className="live-proof-events">{[...new Set(detail.value.activity.events.map(event=>`${event.contract} · ${event.event}`))].map(event=><li key={event}>{event}</li>)}</ul></>}
          {explorerUrl&&<a className="live-explorer" href={explorerUrl} target="_blank" rel="noreferrer">탐색기에서 확인</a>}
        </>:<>
          {progress(detail.value)}
          <Rows items={[["안건 번호",detail.value.proposal_id],["마감일",date(detail.value.deadline)],...(detail.value.yes_weight!==undefined&&snapshot?.governance.total_weight!==undefined?[["찬성 가중치",`${detail.value.yes_weight} / ${snapshot.governance.total_weight}`] as [string,string]]:[])]}/>
          {detail.value.rules?.map((rule,index)=>{
            const rows:[string,string][]=[["용도",decodePurpose(rule.purpose)],["허용 범위",scopeName(rule.scope)],["월 한도",money(rule.monthly_limit)]];
            if(rule.approvals_required!==undefined)rows.push(["필요 승인",`${rule.approvals_required}명`]);
            if(rule.recipients)rows.push(["등록 수취인",rule.recipients.join(" · ")||"—"]);
            return <div key={index} className="live-rule"><Rows items={rows}/></div>;
          })}
          {detail.value.proposal_id===proposal?.proposal_id&&votingButtons}
        </>}
      </DetailSheet>}
      </div>
    </div>
  </div>;
}
