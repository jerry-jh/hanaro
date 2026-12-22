"use client";

// 기관 화면 공통 조각 (7개 기관이 같이 씀): 숫자 카드, 카드, 상태 배지, 출처, 거래 해시(복사·탐색기),
// 금액·돈의 종류, 탭, 경로, 금액 입력, 입력 오류 줄, 페이지 버튼, 오른쪽 패널, 접기, 검색, Job 상태 줄, 사유 창,
// 불러오는 중 뼈대, 전역 토스트

import { useEffect, useState, type ReactNode } from "react";
import { useLocalChain } from "@/lib/chain-environment";
import { isRunning, type UiJob } from "@/lib/jobs";
import { demoMonth, explorerTx, isScopeRefusal, mdhmTs, reasonLabel, shortHash, won } from "@/lib/labels";
import { useApiMode } from "@/lib/use-api-mode";
import { jobStatusLabels } from "../../../../shared/job-flow";

export function TransactionTime({ blockAt, demoAt }: { blockAt?: number | null; demoAt: number | null }) {
  const month = blockAt !== undefined ? demoMonth(demoAt) : null;
  return <>{mdhmTs(blockAt === undefined ? demoAt : blockAt)}{month && <span className="sub">{month}</span>}</>;
}

// ───── 전역 토스트 (복사됨 등). 공통 틀이 듣고 오른쪽 아래에 3초 ─────
const TOAST_EVENT = "console-toast";
export const TOAST_MS = 3000;
export function notify(msg: string) {
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: msg }));
}
export function useNotice() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      setMsg((e as CustomEvent<string>).detail);
      clearTimeout(t);
      t = setTimeout(() => setMsg(null), TOAST_MS);
    };
    window.addEventListener(TOAST_EVENT, on);
    return () => {
      clearTimeout(t);
      window.removeEventListener(TOAST_EVENT, on);
    };
  }, []);
  return msg;
}

// ───── 상태 배지: 색 규칙 하나 (완료·확정 초록 / 대기·보류 회색 / 처리 중 노랑 / 거절·반려 빨강) ─────
export type Tone = "ok" | "wait" | "run" | "no" | "hold";
const TONE_CLASS: Record<Tone, string> = { ok: "ok", wait: "w", run: "run", no: "no", hold: "w" };
export function Badge({ tone = "wait", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`st ${TONE_CLASS[tone]}`}>
      {tone === "run" && <Spinner />}
      {children}
    </span>
  );
}

// 금액 + 아래 작은 돈의 종류
export function Money({ amount, kind, sign = "" }: { amount: number; kind: string; sign?: "" | "+" | "−" }) {
  return (
    <>
      <b>
        {sign}
        {won(amount)}원
      </b>
      <span className="sub">{kind}</span>
    </>
  );
}

// 카드 머리 오른쪽 탭 (이름 + 건수)
export function Tabs<K extends string>({ tabs, value, onChange }: { tabs: { key: K; label: ReactNode; n?: number }[]; value: K; onChange: (k: K) => void }) {
  return (
    <div className="t" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} className={`tab ${value === t.key ? "on" : ""}`} onClick={() => onChange(t.key)}>
          {t.label}
          {t.n !== undefined && <span className="n">{t.n}</span>}
        </button>
      ))}
    </div>
  );
}

// 돈이 지나가는 경로 (은행 A → 한국은행 → 은행 B)
export function Route({ legs }: { legs: string[] }) {
  return (
    <span className="route">
      {legs.map((l, i) => (
        <span key={l} className="flex items-center gap-1">
          {i > 0 && <span aria-hidden>→</span>}
          <span className="leg">{l}</span>
        </span>
      ))}
    </span>
  );
}

// 금액 입력: 천 단위 쉼표 자동, 값은 정수
export function AmountInput({ value, onChange, label, bad, readOnly, className = "" }: { value: number; onChange: (n: number) => void; label: string; bad?: boolean; readOnly?: boolean; className?: string }) {
  return (
    <input
      className={`inp num ${bad ? "bad" : ""} ${className}`}
      inputMode="numeric"
      value={value ? won(value) : ""}
      placeholder="0"
      readOnly={readOnly}
      onChange={(e) => onChange(Number(e.target.value.replace(/[^0-9]/g, "")) || 0)}
      aria-label={label}
      aria-invalid={bad || undefined}
    />
  );
}

// 입력칸 바로 아래 빨간 한 줄
export function FieldError({ children }: { children: ReactNode }) {
  return children ? (
    <span className="err" role="alert">
      {children}
    </span>
  ) : null;
}

// 처음 불러올 때 회색 뼈대
export function Skeleton() {
  return (
    <div className="skel-wrap" aria-busy="true" aria-label="불러오는 중">
      <section className="kpis">
        {[0, 1, 2].map((i) => (
          <div key={i} className="k">
            <i className="skel w-24" />
            <i className="skel mt-3 h-6 w-32" />
            <i className="skel mt-3 w-40" />
          </div>
        ))}
      </section>
      <section className="card">
        <div className="ch">
          <i className="skel w-32" />
        </div>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="skel-row">
            <i className="skel w-20" />
            <i className="skel w-40" />
            <i className="skel ml-auto w-24" />
          </div>
        ))}
      </section>
    </div>
  );
}

export function Kpi({ label, value, unit, children, tone }: { label: string; value: ReactNode; unit?: string; children?: ReactNode; tone?: "red" | "green" }) {
  return (
    <div className="k">
      <div className="l">{label}</div>
      <div className="v" style={{ color: tone === "red" ? "var(--red)" : tone === "green" ? "var(--green)" : undefined }}>
        {value}
        {unit && <small>{unit}</small>}
      </div>
      {children}
    </div>
  );
}

// 제목 줄이 있는 카드
export function Card({ title, sub, right, children, className = "" }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <div className="ch">
          <div className="flex items-center gap-3">
            {title && <h2>{title}</h2>}
            {sub}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

// 데이터 출처 태그. sample: API에 없는 시연용 값 (구청 5~9월 그래프)
const SOURCE_LABEL = { db: "서버 DB", chain: "체인", demo: "시연 설정값", sample: "시연 데이터" } as const;
export function Source({ kind }: { kind: keyof typeof SOURCE_LABEL }) {
  const example = useApiMode() === "mock" && (kind === "db" || kind === "chain");
  return (
    <span className={`src ${example ? "sample" : kind === "demo" ? "cfg" : kind}`}>
      <i />
      {example ? "예시 데이터" : SOURCE_LABEL[kind]}
    </span>
  );
}

export function ChainReference({ children }: { children: string }) {
  const example = useApiMode() === "mock";
  return <>{example && "예시 "}{children}</>;
}

// 거래 해시: 앞뒤만 (0x1e75…327c) + 복사 + 기와 탐색기 링크. 모든 화면 같은 모양
export function Tx({ hash }: { hash: string }) {
  const localChain = useLocalChain();
  const example = useApiMode() === "mock";
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    // 클립보드 API가 막히면 (포커스 없음 등) 예전 방식으로
    let done = false;
    const fallback = () => {
      if (done) return;
      done = true;
      const t = document.createElement("textarea");
      t.value = hash;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand("copy");
      t.remove();
      notify(ok ? "복사됨" : "복사 실패");
    };
    if (!navigator.clipboard?.writeText) return fallback();
    navigator.clipboard.writeText(hash).then(() => {
      if (done) return;
      done = true;
      notify("복사됨");
    }, fallback);
    setTimeout(fallback, 800); // 권한 창 등으로 답이 없으면
  };
  return (
    <span className="txw">
      {example || localChain ? (
        <span className="mono" title={hash}>{example && "예시 "}{shortHash(hash)}</span>
      ) : (
        <a className="tx mono" href={explorerTx(hash)} target="_blank" rel="noreferrer" title={hash} onClick={(e) => e.stopPropagation()}>
          {shortHash(hash)}
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-label="탐색기">
            <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
          </svg>
        </a>
      )}
      <button type="button" className="ic" onClick={copy} aria-label="해시 복사" title="복사">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V5a1 1 0 0 1 1-1h10" />
        </svg>
      </button>
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Spinner() {
  return <span className="spin" aria-hidden />;
}

export function WritesOff() {
  return <span className="code">체인 쓰기 꺼짐</span>;
}

// Job 진행·결과 한 줄: 처리 중 / 사전 거절 / 처리 실패 / 요청 실패
export function JobLine({ j }: { j: UiJob }) {
  if (j.status === "CONFIRMED") return <span className="st ok">{jobStatusLabels.CONFIRMED}</span>;
  if (isRunning(j))
    return (
      <span className="stt pending">
        <Spinner />
        {j.status === "ERROR" ? "요청 오류" : jobStatusLabels[j.status]}{j.step ? ` · ${j.step}` : ""}
      </span>
    );
  const label = j.status === "PRECHECK_FAILED" ? "사전 거절" : j.status === "REVERTED" ? "처리 실패" : j.status === "NONCE_CONFLICT" ? jobStatusLabels.NONCE_CONFLICT : "요청 실패";
  const reason = isScopeRefusal(j.error_code) ? reasonLabel(j.error_code)
    : j.status === "REVERTED" ? j.error_name : j.error_code ?? j.error_name;
  const detail = j.status === "REVERTED" && j.tx_hash ? <ChainReference>{shortHash(j.tx_hash)}</ChainReference> : reason;
  return (
    <span className="jobfail">
      <span className="stt rejected">
        <i />
        {label}
        {j.step ? ` · ${j.step}` : ""}
      </span>
      {detail && <span className="code">{detail}</span>}
      {j.status === "PRECHECK_FAILED" && <span className="note">잔액 불변</span>}
    </span>
  );
}

// 쓰기 버튼: 처리 중이면 꺼지고 스피너, 체인 쓰기가 꺼져 있으면 꺼짐. 아래에 Job 상태
export function JobButton({ label, job, onClick, writesEnabled, tone = "", disabled, quiet }: { label: string; job?: UiJob; onClick: () => void; writesEnabled: boolean; tone?: "" | "r" | "o"; disabled?: boolean; quiet?: boolean }) {
  const running = isRunning(job);
  const why = running ? "처리 중" : !writesEnabled ? "체인 쓰기 꺼짐" : undefined;
  return (
    <div className="done" title={why}>
      <button
        className={`btn ${tone}`}
        title={why}
        disabled={running || !writesEnabled || disabled}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
      >
        {running && <Spinner />}
        {job?.retryable ? "같은 요청 다시 확인" : label}
      </button>
      {job && !quiet ? <JobLine j={job} /> : !writesEnabled && <WritesOff />}
    </div>
  );
}

// 스크롤 대신 버튼으로 넘기는 목록
export function usePaged<T>(rows: T[], size = 8) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(page, pages - 1);
  return { page: p, pages, setPage, slice: rows.slice(p * size, p * size + size), total: rows.length };
}

export function Pager({ page, pages, setPage, total, left }: { page: number; pages: number; setPage: (n: number) => void; total: number; left?: ReactNode }) {
  return (
    <div className="pager">
      <span className="text-[var(--ink2)]">{left ?? `총 ${total}건`}</span>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <button className="pg" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="이전">
            ‹
          </button>
          <span className="px-2 text-[var(--ink2)]">
            {page + 1} / {pages}
          </span>
          <button className="pg" disabled={page === pages - 1} onClick={() => setPage(page + 1)} aria-label="다음">
            ›
          </button>
        </div>
      )}
    </div>
  );
}

// 누르면 열리는 오른쪽 패널
export function Drawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="dim" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <button className="x" onClick={onClose} aria-label="닫기">
          ✕
        </button>
        {children}
      </aside>
    </div>
  );
}

// 접어 두는 칸
export function Fold({ title, summary, children }: { title: string; summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="card fold">
      <button className="fh" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="t">{title}</span>
        <span className="s">{summary}</span>
        <span className="c">{open ? "접기" : "자세히"}</span>
      </button>
      {open && <div className="fb">{children}</div>}
    </section>
  );
}

// 사유 창: 사유 코드 선택 + 메모
export function ReasonModal({
  sub,
  title,
  options,
  defaultValue,
  defaultMemo,
  hideMemo,
  verb,
  onCancel,
  onSubmit,
}: {
  sub: ReactNode;
  title: ReactNode;
  options: { value: string; label: string }[];
  defaultValue: string;
  defaultMemo: string;
  hideMemo?: boolean;
  verb: string;
  onCancel: () => void;
  onSubmit: (value: string, memo: string) => void;
}) {
  const [value, setValue] = useState(defaultValue);
  const [memo, setMemo] = useState(defaultMemo);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onCancel]);
  return (
    <div className="dim center" onClick={onCancel}>
      <form
        className="modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(value, memo.trim());
        }}
      >
        <span className="sub" style={{ marginTop: 0 }}>
          {sub}
        </span>
        <h3>{title}</h3>
        <label className="fl">
          <span>사유 코드</span>
          <span className="sel">
            <select value={value} onChange={(e) => setValue(e.target.value)} aria-label="사유 코드" autoFocus>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <i>▾</i>
          </span>
        </label>
        {!hideMemo && <label className="fl">
          <span>메모 (내부용)</span>
          <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={3} />
        </label>}
        <div className="row">
          <span className="text-[12px] text-[var(--ink3)]">{hideMemo ? "사유 코드가 체인에 기록됩니다." : "기관 역할 모의 승인"}</span>
          <div className="flex gap-2">
            <button type="button" className="btn o" onClick={onCancel}>
              취소
            </button>
            <button type="submit" className="btn r solid">
              {verb} 처리
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

// 건물 검색
export function Search({ value, onChange, placeholder = "건물 검색" }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="search">
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      {value ? (
        <button type="button" onClick={() => onChange("")} aria-label="지우기">
          ✕
        </button>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      )}
    </label>
  );
}
