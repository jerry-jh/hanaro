"use client";
import { useEffect, useState } from "react";
import { ApiError, getPublicLedger } from "@/lib/api";
import { fundLabels, type PublicLedger as Ledger } from "@/lib/public-ledger";
import { readErrorMessage } from "@/lib/readonly";
import { Kpi } from "./common";

export function PublicLedger() {
  const [data, setData] = useState<Ledger|null>(null);
  const [error, setError] = useState<string|null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    getPublicLedger(controller.signal).then(value=>{if (!controller.signal.aborted) {setData(value);setError(null);}}).catch(e=>{if (!controller.signal.aborted) {setData(null);setError(e instanceof ApiError ? e.code : "INVALID_BACKEND_RESPONSE");}});
    return ()=>controller.abort();
  },[revision]);
  return <section className="card" aria-label="익명 공개장부" aria-busy={!data&&!error}>
    <div className="ch"><h2>익명 공개장부 · Real · 읽기 전용</h2><button className="link" onClick={()=>{setData(null);setError(null);setRevision(n=>n+1);}}>다시 조회</button></div>
    <div className="p-5"><p className="sub">기관 업무 인증 준비 중 · 정산 스키마 준비 중 (migration 0003 인수 전)</p>{error?<p role="alert">{readErrorMessage(error)} · {error}</p>:!data?<p role="status">공개장부 불러오는 중</p>:<>
      <p>{data.source} · chain {data.chainId} · block {data.blockNumber}</p>
      <div className="kpis mt-4">{(Object.keys(fundLabels) as (keyof typeof fundLabels)[]).map(fund=><Kpi key={fund} label={fundLabels[fund]} value={data.balances[fund].toLocaleString("ko-KR")} unit="원"><div className="s">source: chain · 건물 보유 자금</div></Kpi>)}</div>
      <p>{data.window?`이벤트 조회창 ${data.window.from}–${data.window.to}`:"이벤트 조회창 정보 없음"} · 전체 이력이 아닙니다. DB 업무 기록은 온체인 잔액과 구분합니다.</p>
      {data.entries.length?<table><thead><tr><th>목적</th><th>효과</th><th>금액</th><th>증빙 상태</th><th>출처</th></tr></thead><tbody>{data.entries.map(e=><tr key={e.id}><td>{e.purpose}</td><td>{e.effect}</td><td>{e.amount===null?"미확정":e.amount.toLocaleString("ko-KR")+"원"}</td><td>{e.proof}</td><td>{e.source}</td></tr>)}</tbody></table>:<p>조회 범위 내 공개 거래가 없습니다.</p>}
      {data.hasMore&&<p>제한된 최근 기록입니다. 추가 이력이 있습니다.</p>}
    </>}</div>
  </section>;
}
