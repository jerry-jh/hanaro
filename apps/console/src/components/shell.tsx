"use client";

// 기관 화면 공통 틀: 사이드바, 상단바(담당자 메뉴), 본문(불러오는 중·조회 실패), 하단 고정 표기, 토스트

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { API_MODE, mockControls } from "@/lib/api";
import { won } from "@/lib/labels";
import { ORGS, orgOf, saveLastOrg, type OrgKey } from "@/lib/orgs";
import { Empty, Skeleton, WritesOff, useNotice } from "./common";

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
function OrgSwitcher({ current }: { current: OrgKey }) {
  const [open, setOpen] = useState(false);
  const org = orgOf(current);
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
            {ORGS.map((o) =>
              o.href ? (
                <Link key={o.key} href={o.href} role="menuitem" className={`orgitem ${o.key === current ? "on" : ""}`} onClick={() => setOpen(false)}>
                  <span className="mk">{o.mark}</span>
                  {o.name}
                  {o.key === current && <span className="ck">✓</span>}
                </Link>
              ) : (
                <span key={o.key} role="menuitem" aria-disabled="true" className="orgitem off">
                  <span className="mk">{o.mark}</span>
                  {o.name}
                  <span className="soon">준비 중</span>
                </span>
              ),
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function AppShell<V extends string>(p: Props<V>) {
  const [menu, setMenu] = useState(false);
  const notice = useNotice();
  const toast = notice ?? p.toast;
  // 브라우저 탭 제목: '구청 · 대시보드'
  const orgName = orgOf(p.org).name;
  useEffect(() => {
    document.title = `${orgName} · ${p.title}`;
  }, [orgName, p.title]);
  return (
    <div className="app">
      <aside className="nav">
        <OrgSwitcher current={p.org} />
        {p.nav.map((g, gi) => (
          <div key={gi} className="flex flex-col gap-1">
            {g.sec && <div className="sec">{g.sec}</div>}
            {g.items.map((it) => {
              const b = p.badge?.(it.key);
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
          <h1>{p.title}</h1>
          {p.center && <div className="ctr">{p.center}</div>}
          <div className="r">
            {p.extra}
            {p.block ? (
              <span className="chain-pill">
                <i />
                GIWA Sepolia · 블록 #{won(p.block)}
              </span>
            ) : null}
            <span className="date">{p.date}</span>
            {p.approval !== false && <span className="pill g">기관 역할 모의 승인</span>}
            {p.approval !== false && p.loaded && !p.writesEnabled && <WritesOff />}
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
          {!p.loaded ? (
            <Skeleton />
          ) : p.loadError ? (
            <section className="card">
              <Empty>
                조회 실패 · <span className="mono">{p.loadError}</span>{" "}
                <button className="link" onClick={p.reload}>
                  다시 조회
                </button>
              </Empty>
            </section>
          ) : (
            p.children
          )}
        </div>

        <footer className="foot">
          GIWA Sepolia · 모의 예금토큰(실제 예금 아님) · 프로젝트 한강 구조 모사 · 실제 연동 없음{API_MODE === "mock" ? " · 예시 데이터" : ""}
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
