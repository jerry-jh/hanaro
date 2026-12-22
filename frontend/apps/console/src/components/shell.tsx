"use client";

// 기관 화면 공통 틀: 사이드바, 상단바(담당자 메뉴), 본문(불러오는 중·조회 실패), 하단 고정 표기, 토스트

import Link from "next/link";
import { modeHref } from "@/lib/api-mode";
import { useApiMode } from "@/lib/use-api-mode";
import { LatestScenario } from "./latest-scenario";
import { PublicLedger } from "./public-ledger";
import { ContractResults } from "./contract-results";
import { contractResults } from "@/lib/contract-results";
import { headerWriteStatus, readErrorMessage } from "@/lib/readonly";
import { useEffect, useState, type ReactNode } from "react";
import { mockControls } from "@/lib/api";
import { won } from "@/lib/labels";
import { organizations, orgOf, saveLastOrg, type Org, type OrgKey } from "@/lib/orgs";
import { useLocalChain } from "@/lib/chain-environment";
import { useDeployment } from "@/lib/use-deployment";
import { Empty, Skeleton, useNotice } from "./common";

export type NavGroup<V extends string> = { sec: string | null; items: { key: V; label: string }[] };

// 주소 뒤 #op 같은 값으로 화면 기억 (새로고침해도 같은 메뉴)
export function useHashView<V extends string>(views: readonly V[], home: V) {
  const [view, setView] = useState<V>(home);
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as V;
      setView(views.includes(h) ? h : home);
    };
    read();
    window.addEventListener("popstate", read);
    window.addEventListener("hashchange", read);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("hashchange", read);
    };
  }, [views, home]);
  const go = (v: V) => {
    try {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`#${v === home ? "" : v}`);
    } catch {}
    setView(v);
    window.scrollTo({ top: 0 });
  };
  return [view, go] as const;
}

type Props<V extends string> = {
  org: OrgKey; // 지금 기관 (로고 네모 글자·이름)
  nav: NavGroup<V>[];
  view: V;
  onNav: (v: V) => void;
  badge?: (v: V) => ReactNode;
  title: string;
  date: string; // 시연 시계 날짜 (2026.11.10)
  block?: number; // 체인 상태 (GIWA Sepolia · 블록 번호). 모든 기관 같은 자리
  extra?: ReactNode; // 상단바 체인 상태 앞
  center?: ReactNode; // 상단바 가운데 (업체 전환 등)
  approval?: boolean; // 승인 버튼이 있는 기관 화면만 true (기본). 조회 화면은 '기관 역할 모의 승인'·쓰기 꺼짐 표시 없음
  officer: string;
  team: string; // 담당자 메뉴 소속
  writesEnabled: boolean;
  loaded: boolean;
  loadError: string | null;
  reload: () => void;
  toast: string | null;
  overlay?: ReactNode; // 사유 창 등
  children: ReactNode;
};

// 사이드바 맨 위 기관 선택: 로고 영역을 누르면 기관 목록. 아직 없는 화면은 흐리게
function OrgSwitcher({ current, orgs }: { current: OrgKey; orgs: Org[] }) {
  const mode = useApiMode();
  const [open, setOpen] = useState(false);
  const org = orgOf(current, orgs);
  useEffect(() => saveLastOrg(current), [current]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  return (
    <div className="orgs">
      <button className="logo" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" title="기관 바꾸기">
        <div className="mk">{org.mark}</div>
        <b>{org.name}</b>
        <svg className="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m7 9 5-5 5 5M7 15l5 5 5-5" />
        </svg>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="orgmenu" role="menu">
            <div className="cap">기관 화면</div>
            {orgs.map(o => (
              <Link key={o.key} href={modeHref(o.href, mode)} prefetch={false} role="menuitem" className={`orgitem ${o.key === current ? "on" : ""}`} onClick={() => setOpen(false)}>
                <span className="mk">{o.mark}</span>
                {o.name}
                {o.key === current && <span className="ck">✓</span>}
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function AppShell<V extends string>(p: Props<V>) {
  const chain = useLocalChain() ? "로컬 Anvil" : "GIWA Sepolia";
  const mode = useApiMode();
  const [menu, setMenu] = useState(false);
  const [latest, setLatest] = useState(false);
  const [savedResults, setSavedResults] = useState(false);
  useEffect(()=>{const timer=setTimeout(()=>setSavedResults(new URLSearchParams(window.location.search).get("results")==="contract"),0);return()=>clearTimeout(timer);},[]);
  const resultView = mode === "mock" && savedResults;
  const writeStatus = p.approval === false ? null : headerWriteStatus(mode, p.loaded, p.writesEnabled);
  useEffect(()=>{const timer=setTimeout(()=>setLatest(new URLSearchParams(window.location.search).get("scenario") === "latest"),0);return()=>clearTimeout(timer);},[]);
  const notice = useNotice();
  const toast = notice ?? p.toast;
  // 브라우저 탭 제목: '구청 · 대시보드'
  const { deployment } = useDeployment();
  const orgs = organizations(deployment?.banks);
  const orgName = orgOf(p.org, orgs).name;
  useEffect(() => {
    document.title = `${orgName} · ${p.title}`;
  }, [orgName, p.title]);
  return (
    <div className="app">
      <aside className="nav">
        <OrgSwitcher current={p.org} orgs={orgs} />
        {p.nav.map((g, gi) => (
          <div key={gi} className="flex flex-col gap-1">
            {g.sec && <div className="sec">{g.sec}</div>}
            {g.items.map((it) => {
              const b = resultView ? null : p.badge?.(it.key);
              return (
                <button key={it.key} className={`nv ${p.view === it.key ? "on" : ""}`} onClick={() => p.onNav(it.key)}>
                  {it.label}
                  {b ? <span className="cnt">{b}</span> : null}
                </button>
              );
            })}
          </div>
        ))}
      </aside>

      <div className="main">
        <header className="top">
          <h1>{resultView ? "컨트랙트 검증 결과" : p.title}</h1>
          {!resultView && p.center && <div className="ctr">{p.center}</div>}
          <div className="r">
            {mode === "http" && <Link className="btn o" href="/operator?mode=real" prefetch={false}>실연동 시연</Link>}
            {mode === "mock" && <button type="button" className="btn o" onClick={()=>{
              const url=new URL(window.location.href);
              if(resultView)url.searchParams.delete("results");else url.searchParams.set("results","contract");
              url.searchParams.delete("scenario");
              window.location.assign(url.pathname+url.search+url.hash);
            }}>{resultView?"기존 목업 화면":"컨트랙트 검증 결과"}</button>}
            <button type="button" className="btn o" onClick={()=>{
              window.location.assign(modeHref(window.location.href,mode === "mock" ? "http" : "mock"));
            }}>{mode === "mock" ? "실연동으로 돌아가기" : "테스트"}</button>
            {!resultView && p.extra}
            {resultView ? <span className="chain-pill">Anvil · 검증 블록 #{contractResults.blockNumber}</span> : mode === "mock" ? (
              <span className="chain-pill">예시 데이터</span>
            ) : p.block ? (
              <span className="chain-pill">
                <i />
                {chain} · 블록 #{won(p.block)}
              </span>
            ) : null}
            <span className="date">{resultView?contractResults.verifiedAt:p.date}</span>
            {p.approval !== false && mode === "mock" && <span className="pill g">{resultView ? "Demo · 저장된 검증 결과" : "Demo · 기관 역할 모의 승인"}</span>}
            {writeStatus && <span className={mode === "http" ? "pill g" : "code"}>{writeStatus}</span>}
            <div className="me">
              <button onClick={() => setMenu(!menu)} aria-expanded={menu}>
                {p.officer} <span className="text-[12px]">▾</span>
              </button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div className="menu">
                    <div className="who">
                      <b>{p.officer}</b>
                      <span className="sub">{p.team}</span>
                    </div>
                    <div className="cap">{mockControls.enabled ? "예시 데이터" : "API 연결"}</div>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <div className="body">
          {mode === "mock" && latest && !resultView && <LatestScenario />}
          {resultView ? <ContractResults/> : !p.loaded ? (
            <Skeleton />
          ) : p.loadError ? (
            <section className="card">
              <Empty>
                {readErrorMessage(p.loadError)} · <span className="mono">{p.loadError}</span>{" "}
                <button className="link" onClick={p.reload}>
                  다시 조회
                </button>
              </Empty>
            </section>
          ) : (
            mode === "mock" && latest ? <p>최신 시나리오 예상값 보기 · 업무 실행은 기존 Demo 화면에서 별도로 검증합니다.</p> : p.children
          )}
          {mode === "http" && <PublicLedger />}
        </div>

        <footer className="foot">
          {resultView ? `Anvil · 저장된 컨트랙트 검증 결과 · ${contractResults.verifiedAt}` : <>{mode === "mock" ? "Demo · 예시 데이터" : `${chain} · Real · 기관 API 실연동`} · 모의 예금토큰(실제 예금 아님)</>}
        </footer>
      </div>

      {p.overlay}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
