"use client";
import { useEffect, useState } from "react";
import { useLocalChain } from "@/lib/chain-environment";
import { ApiError, getPublicLedger } from "@/lib/api";
import { explorerTx, shortHash, won } from "@/lib/labels";
import { readErrorMessage } from "@/lib/readonly";
import { fundLabels, type PublicLedger as Ledger, type PublicLedgerPage } from "../../../../shared/public-ledger";
import { Kpi } from "./common";

export function PublicLedger() {
  const localChain = useLocalChain();
  const [data, setData] = useState<Ledger | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState<{ page?: PublicLedgerPage }>({});
  useEffect(() => {
    const controller = new AbortController();
    getPublicLedger(controller.signal, query.page).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(e => {
      if (!controller.signal.aborted) setError(e instanceof ApiError ? e.code : "INVALID_BACKEND_RESPONSE");
    });
    return () => controller.abort();
  }, [query]);

  function load(page?: PublicLedgerPage) {
    setData(null);
    setError(null);
    setQuery({ page });
  }

  return <section className="card" aria-label="익명 공개장부" aria-busy={!data && !error}>
    <div className="ch">
      <h2>익명 공개장부 · Real · 읽기 전용</h2>
      <button type="button" className="link" onClick={() => load(query.page)}>다시 조회</button>
    </div>
    <div className="p-5">{error ? <p role="alert">{error === "PUBLIC_LEDGER_TIMEOUT"
      ? "공개장부 응답이 지연되고 있습니다. 다시 조회해 주세요."
      : `${readErrorMessage(error)} · ${error}`}</p> : !data ? <p role="status">공개장부 불러오는 중</p> : <>
      <p>{localChain ? "로컬 Anvil" : "GIWA Sepolia"} · 블록 #{data.blockNumber}</p>
      <div className="kpis mt-4">{(Object.keys(fundLabels) as (keyof typeof fundLabels)[]).map(fund =>
        <Kpi key={fund} label={fundLabels[fund]} value={won(data.balances[fund])} unit="원"><div className="s">건물 보유 자금 · 체인 잔액</div></Kpi>
      )}</div>
      {data.window && <p>이벤트 조회 범위 {won(data.window.from)}–{won(data.window.to)}</p>}
      {data.entries.length > 0 ? <div className="overflow-x-auto public-ledger-table"><table>
        <thead><tr><th>목적</th><th>효과</th><th>금액</th><th>증빙 상태</th><th>거래 해시</th><th>블록</th></tr></thead>
        <tbody>{data.entries.map(entry => <tr key={entry.id}>
          <td>{entry.purpose}</td>
          <td>{entry.effect}</td>
          <td>{entry.amount === null ? "—" : `${won(entry.amount)}원`}</td>
          <td>{entry.proof}</td>
          <td>{entry.txHash ? localChain ? <span className="mono" title={entry.txHash} aria-label={`거래 해시 ${entry.txHash}`}>{shortHash(entry.txHash)}</span> : <a className="link" href={explorerTx(entry.txHash)} title={entry.txHash} aria-label={`거래 해시 ${entry.txHash}`} target="_blank" rel="noreferrer">{shortHash(entry.txHash)}</a> : "—"}</td>
          <td>{entry.blockNumber === null ? "—" : `#${won(entry.blockNumber)}`}</td>
        </tr>)}</tbody>
      </table></div> : <p>{data.offset ? "이 페이지에 표시할 공개 거래가 없습니다." : "조회 범위 내 공개 거래가 없습니다."}</p>}
    </>}
    {(query.page || data?.nextPage) && <div className="mt-3 flex gap-4">
      {query.page && <button type="button" className="link" onClick={() => load()}>최신 거래</button>}
      {data?.nextPage && <button type="button" className="link" onClick={() => load(data.nextPage ?? undefined)}>이전 거래</button>}
    </div>}
    </div>
  </section>;
}
