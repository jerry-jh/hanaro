"use client";

import Link from "next/link";
import { AppShell } from "./app-shell";
import { routeInfo } from "@/domain/routes";

export type MobileRoute = "representative" | "resident" | "vault";
const guide = {
  representative: {
    tag: "BUILDING REPRESENTATIVE",
    title: "우리 주차 수익을\n필요한 곳에.",
    description:
      "정산된 수익으로 청소비 지급을 요청하고, 주민이 함께 확인할 규칙을 살펴보세요.",
    steps: [
      "안건과 사용처 확인",
      "청소 업체와 금액 선택",
      "지급 요청 후 주민 승인",
    ],
  },
  resident: {
    tag: "RESIDENT APPROVAL",
    title: "함께 확인하고,\n함께 승인해요.",
    description:
      "청소가 끝났는지 확인하고 지급을 승인하세요. 주민 2인의 승인이 모여야 다음 단계로 이어져요.",
    steps: [
      "용역 완료 확인",
      "101호·102호 모의 승인",
      "은행 A에서 결제 결과 확인",
    ],
  },
  vault: {
    tag: "COMMUNITY VAULT",
    title: "같은 자금,\n같은 근거.",
    description:
      "주차 수익이 어디서 들어오고 어디로 나갔는지, 거래 ID와 안건·정산 근거를 함께 확인하세요.",
    steps: [
      "재원별 잔액 확인",
      "성공 자금 이동·거부 구분",
      "같은 거래 ID로 기관 기록 추적",
    ],
  },
};

export function MobilePreview({ route }: { route: MobileRoute }) {
  const content = guide[route];
  return (
    <div className="device-mode">
      <AppShell route={route}>
        <main id="main" className="device-stage">
          <section className="device-guide">
            <p className="eyebrow">MOBILE DEMO / {content.tag}</p>
            <h1>{content.title}</h1>
            <p>{content.description}</p>
            <ol>
              {content.steps.map((step, index) => (
                <li key={step}>
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  {step}
                </li>
              ))}
            </ol>
            <Link className="text-link" href="/console">
              전체 자금 흐름으로 돌아가기 ↗
            </Link>
            <p className="device-guide-note">
              화면에서 클릭하거나 휠로 스크롤하세요.
              <br />빈 영역을 누른 채 끌어도 움직여요.
            </p>
          </section>
          <div className="handset-wrap">
            <div className="handset">
              <span className="handset-speaker" aria-hidden="true" />
              <div className="handset-screen">
                <iframe
                  src={`/preview/${route}`}
                  title={`${routeInfo[route].label} 모바일 시연 화면`}
                />
              </div>
              <span className="handset-home" aria-hidden="true" />
            </div>
            <p className="device-caption">
              가상 빌라 1동 · 2026년 10월
              <span>실제 앱이 동작하는 모바일 시연</span>
            </p>
          </div>
          <aside className="device-notes" aria-label="시연 안내">
            <span className="note-rule" />
            <p className="eyebrow">SHARED STATE</p>
            <p>
              역할이 바뀌어도
              <br />
              <b>거래와 잔액은 이어져요.</b>
            </p>
            <div className="device-role-links">
              {(["representative", "resident", "vault"] as const).map(
                (path) => (
                  <Link
                    href={`/${path}`}
                    key={path}
                    aria-current={path === route ? "page" : undefined}
                  >
                    {routeInfo[path].label} <span>→</span>
                  </Link>
                ),
              )}
            </div>
            <p className="small muted">
              목업 데이터·체인 미연결
              <br />
              역할 선택은 실제 인증이 아니에요.
            </p>
            {/* Required notice. Shown here because the phone screen omits its footer. */}
            <p className="small muted">
              GIWA Sepolia · 모의 예금토큰(실제 예금 아님) · 프로젝트 한강 구조
              모사 · 실제 연동 없음
            </p>
          </aside>
        </main>
      </AppShell>
    </div>
  );
}
