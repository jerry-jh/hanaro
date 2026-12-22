"use client";

// 미유올 화면 공통 조각: 상태 배지, 근거 ID 입력, 일별 개방 기록

import { Badge as CommonBadge, type Tone } from "@/components/common";
import { EVIDENCE_PATTERN } from "@/lib/api";
import { isRunning, type UiJob } from "@/lib/jobs";
import type { RecordItem, SettleItem } from "@/lib/miyuol-store";

// 다음 단계는 배지 하나로
export type BadgeKey = "제출 전" | "처리 중" | "입금 확인 대기" | "전환 대기" | "전환 완료" | "심사 대기" | "승인" | "보류" | "반려" | "발행 완료";
const TONE: Record<BadgeKey, Tone> = {
  "제출 전": "wait",
  "처리 중": "run",
  "입금 확인 대기": "wait",
  "전환 대기": "wait",
  "심사 대기": "wait",
  "전환 완료": "ok",
  승인: "ok",
  "발행 완료": "ok",
  보류: "hold",
  반려: "no",
};

export function Badge({ k }: { k: BadgeKey }) {
  return <CommonBadge tone={TONE[k]}>{k}</CommonBadge>;
}

// 정산: 제출 → 은행 A 입금 확인 → 전환
export function settleBadge(s: SettleItem, job?: UiJob): BadgeKey {
  if (isRunning(job)) return "처리 중";
  const r = s.read;
  if (!r || r.record.state === "DRAFT") return "제출 전";
  if (r.chain.converted) return "전환 완료";
  return r.record.deposit_confirmation ? "전환 대기" : "입금 확인 대기";
}

// 실적: 제출 → 구청 심사 → 은행 A 발행
const CLAIM_BADGE: Record<RecordItem["claim"]["status"], BadgeKey> = {
  Missing: "제출 전",
  Recorded: "심사 대기",
  Approved: "승인",
  Issued: "발행 완료",
  Held: "보류",
  Rejected: "반려",
};
export const recordBadge = (r: RecordItem, job?: UiJob): BadgeKey => (isRunning(job) ? "처리 중" : CLAIM_BADGE[r.claim.status]);

// 사전 거절·요청 실패가 남아 있는지 (배지 대신 Job 결과 표시)
export const failed = (job?: UiJob) => !!job && !isRunning(job) && job.status !== "CONFIRMED";

export const evidenceOk = (v: string) => !v || EVIDENCE_PATTERN.test(v);
export function EvidenceInput({ value, onChange, placeholder, readOnly }: { value: string; onChange: (v: string) => void; placeholder?: string; readOnly?: boolean }) {
  return (
    <input
      className={`inp mono ${evidenceOk(value) ? "" : "bad"}`}
      value={value}
      readOnly={readOnly}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value.trim())}
      spellCheck={false}
      aria-label="근거 ID"
    />
  );
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

// 일별 개방 기록: 요약 한 줄 + 7칸 달력
export function OpenDays({ days, period }: { days: number[]; period: number }) {
  const y = Math.floor(period / 100);
  const m = period % 100;
  const top = Math.max(...days);
  const low = Math.min(...days);
  // 줄어든 구간 (이어진 날끼리)
  const spans: [number, number][] = [];
  days.forEach((v, i) => {
    if (v >= top) return;
    const last = spans[spans.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else spans.push([i, i]);
  });
  const md = (i: number) => `${m}.${i + 1}`;
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return (
    <>
      <div className="dsum">
        {spans.length ? (
          <>
            <b>
              {top}면 → {low}면
            </b>
            <span className="text-[var(--ink3)]">·</span>
            <b className="text-[var(--red)]">{spans.map(([a, b]) => (a === b ? md(a) : `${md(a)}~${md(b)}`)).join(", ")}</b>
          </>
        ) : (
          <b>매일 {top}면</b>
        )}
      </div>
      <div className="cal">
        {WEEK.map((w) => (
          <span key={w} className="h">
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`b${i}`} className="blank" />
        ))}
        {days.map((v, i) => (
          <span key={i} className={v < top ? "low" : ""} title={`${md(i)} · ${v}면`}>
            <small>{i + 1}</small>
            <b>{v}</b>
          </span>
        ))}
      </div>
    </>
  );
}
