"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { routeInfo } from "@/domain/routes";
import { DemoLink as Link } from "./demo-link";
import { useDragScroll } from "./use-drag-scroll";
import { Status } from "./ui";
import { useRoleTasks } from "./use-role-tasks";

const residentRoutes = ["representative", "resident", "vault"];

export function AppShell({
  route,
  embedded = false,
  children,
}: {
  route: string;
  embedded?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const dragRoot = useDragScroll(embedded);
  const info = routeInfo[route];
  const tasks = useRoleTasks(!embedded);
  if (embedded)
    return (
      <div ref={dragRoot} className="embedded-mobile">
        <a className="skip" href="#main">
          본문으로 이동
        </a>
        <header className="phone-app-header">
          <Link href="/console" className="phone-wordmark">
            하나로<span>공유주차</span>
          </Link>
          <Status>모의 토큰</Status>
        </header>
        {children}
        <nav className="phone-bottom-nav" aria-label="모바일 서비스">
          {residentRoutes.map((path) => (
            <Link
              key={path}
              href={`/${path}`}
              aria-current={route === path ? "page" : undefined}
            >
              <span aria-hidden="true">
                {path === "representative"
                  ? "⌂"
                  : path === "resident"
                    ? "◎"
                    : "▣"}
              </span>
              {routeInfo[path].label}
            </Link>
          ))}
        </nav>
      </div>
    );
  return (
    <div className="app-shell">
      <a className="skip" href="#main">
        본문으로 이동
      </a>
      <aside className="sidebar">
        <Link href="/console" className="brand">
          <span className="brand-symbol" aria-hidden="true">
            H
          </span>
          <span>
            하나로<small>SHARED PARKING LAB</small>
          </span>
        </Link>
        <p className="sidebar-label">기관 관점의 자금 흐름 시연</p>
        <nav aria-label="역할별 화면">
          {["시연 콘솔", "주민 서비스", "기관별 화면", "시연 관리"].map(
            (group) => (
              <div className="nav-group" key={group}>
                <p>{group}</p>
                {Object.entries(routeInfo)
                  .filter(([, item]) => item.group === group)
                  .map(([path, item]) => (
                    <Link
                      key={path}
                      href={`/${path}`}
                      className={
                        path === route ? "nav-item active" : "nav-item"
                      }
                      aria-current={path === route ? "page" : undefined}
                    >
                      <span aria-hidden="true">
                        {path === "console"
                          ? "◫"
                          : path === "vault"
                            ? "▣"
                            : path === "resident"
                              ? "◎"
                              : path === "representative"
                                ? "⌂"
                                : "↗"}
                      </span>
                      {item.label}
                      {!!tasks[path]?.length && (
                        <span
                          className="nav-pending-dot"
                          role="img"
                          aria-label={`처리할 일 있음: ${tasks[path].join(", ")}`}
                          title={tasks[path].join(" · ")}
                        />
                      )}
                    </Link>
                  ))}
              </div>
            ),
          )}
        </nav>
        <div className="sidebar-bottom">
          <span className="live-dot" /> 로컬 목업 환경
          <p>
            시연용 역할 전환이에요.
            <br />
            실제 본인 인증·기관 승인과 구분해요.
          </p>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div>
            <span className="crumb">공유주차 시연</span>
            <span className="divider">/</span>
            <b>{info.label}</b>
          </div>
          <div className="topbar-right">
            <Status>목업 데이터·체인 미연결</Status>
            <span className="avatar" aria-hidden="true">
              {info.label.slice(0, 1)}
            </span>
          </div>
        </header>
        <div className="mobile-role">
          <label htmlFor="role-select">시연 역할</label>
          <select
            id="role-select"
            value={route}
            onChange={(event) => router.push(`/${event.target.value}`)}
          >
            {Object.entries(routeInfo).map(([path, item]) => (
              <option key={path} value={path}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        {children}
      </div>
    </div>
  );
}
