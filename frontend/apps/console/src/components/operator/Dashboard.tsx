"use client";

// 시연 운영 대시보드: 시연 시간, 안건 #1, 장면 6 지표, 최근 거래 (모든 기관 장부 activity, 최신이 위)

import { AGREEMENT_FINALIZED, PLATFORM_NAME, RESIDENT_BUILDING } from "../../../../../shared/deployment";
import { useMemo, useState, type ReactNode } from "react";
import { Badge, Card, Empty, FieldError, JobButton, Kpi, Pager, Source, Tx, usePaged } from "@/components/common";
import { Money, when } from "@/components/payments/parts";
import { useOperator, type OpEntry } from "@/lib/operator-store";
import {
  ACTION_LABEL,
  FUND_LABEL,
  INCENTIVE_SOURCE,
  MONEY,
  PROGRAM_LABEL,
  REJECT_SHORT,
  REVIEW_PERIOD,
  paymentPurposeLabel,
  periodLabel,
  programKey,
  won,
  ymd,
  ymdhm,
} from "@/lib/labels";

// 업무를 처리한 기관
const ORG_OF: Record<string, string> = {
  submit_settlement: PLATFORM_NAME,
  submit_record: PLATFORM_NAME,
  approve_claim: "구청",
  hold_claim: "구청",
  reject_claim: "구청",
  return_expired: "구청",
  fund_budget_approve: "구청",
  fund_budget: "구청",
  convert_settlement: "건물 지갑 은행",
  issue_claim: "구금고",
  execute_payment: "지급 은행",
  request_payment: "건물 대표",
  close_proposal: "시연 운영",
  advance_clock: "시연 운영",
};

// 기관 칸과 겹치는 업무 이름은 짧게
const TASK_LABEL: Record<string, string> = { approve_claim: "심사 승인", hold_claim: "심사 보류", reject_claim: "심사 반려" };

// "2027.01.01 00:00" ↔ Unix 초 (KST)
const KST = 9 * 3600;
function parseInput(v: string) {
  const m = v.trim().match(/^(\d{4})\.(\d{2})\.(\d{2}) (\d{2}):(\d{2})$/);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const ts = Date.UTC(y, mo - 1, d, h, mi) / 1000 - KST;
  return Number.isFinite(ts) && ymdhm(ts) === v.trim() ? ts : null;
}

// ───────── 최근 거래 한 줄 ─────────
type Row = {
  key: string;
  at: number;
  org: string;
  task: string;
  building: string | null;
  incentive: boolean;
  amount: number | null;
  kinds: { kind: string; amount: number }[];
  result: "ok" | "pending" | "fail" | "precheck";
  code: string | null;
  tx: string | null;
  db: boolean;
};

function kindsOf(e: OpEntry): string {
  if (e.funds[0]) return FUND_LABEL[e.funds[0]] ?? e.funds[0];
  if (e.program === 0) return MONEY.op;
  if (e.program === 1) return MONEY.inc;
  if (e.category === "parking_payment") return MONEY.dt;
  if (e.category === "voucher_payment") return "운영보전금";
  if (e.category === "settlement") return "정산 건물 몫";
  return "";
}

function rowsOf(entries: OpEntry[], purposeOf: (e: OpEntry) => string | null, proposalId: string | null): Row[] {
  const map = new Map<string, Row>();
  for (const e of entries) {
    const at = e.demo_timestamp ?? 0;
    const pre = e.job_status === "PRECHECK_FAILED";
    const key = e.effect === "payment" && e.tx_hash ? `pay:${e.tx_hash}` : `${e.building_id}:${e.entry_key}`;
    const detail =
      e.action === "execute_payment"
        ? purposeOf(e)
        : e.action === "close_proposal"
          ? proposalId && `안건 #${proposalId}`
          : e.program !== null
            ? PROGRAM_LABEL[programKey(e.program)]
            : e.period
              ? periodLabel(e.period)
              : null;
    const row = map.get(key) ?? {
      key,
      at,
      org: ORG_OF[e.action] ?? "—",
      task: `${TASK_LABEL[e.action] ?? ACTION_LABEL[e.action] ?? e.action}${detail ? ` · ${detail}` : ""}`,
      building: e.action === "advance_clock" ? null : e.building,
      incentive: false,
      amount: null,
      kinds: [],
      result: pre ? "precheck" : e.proof_status === "confirmed" || e.proof_status === "database_only" ? "ok" : e.proof_status === "pending" ? "pending" : "fail",
      code: e.reason_code,
      tx: e.tx_hash,
      db: e.source === "database",
    };
    // 보류·반려 심사는 금액 0 (지급 없음) → "—"
    if (e.amount !== null && !(e.amount === 0 && e.effect === "none")) {
      row.amount = (row.amount ?? 0) + e.amount;
      row.kinds.push({ kind: kindsOf(e), amount: e.amount });
    }
    if (e.program === 1 || e.funds.includes("incentive_voucher")) row.incentive = true;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => b.at - a.at);
}

function ResultCell({ r }: { r: Row }) {
  if (r.result === "precheck")
    return (
      <span className="jobfail" style={{ alignItems: "flex-start" }}>
        <Badge tone="no">사전 거절</Badge>
        {r.code && <span className="code">{r.code}</span>}
        <span className="note">잔액 불변</span>
      </span>
    );
  const ok = r.result === "ok";
  return <Badge tone={ok ? "ok" : r.result === "fail" ? "no" : "run"}>{ok ? "확정" : r.result === "fail" ? "처리 실패" : "확인 중"}</Badge>;
}

function AmountCell({ r }: { r: Row }) {
  if (r.amount === null) return <span className="text-[var(--ink3)]">—</span>;
  if (r.result === "precheck")
    return (
      <>
        <b style={{ color: "var(--ink3)", textDecoration: "line-through" }}>{won(r.amount)}원</b>
        <span className="sub">{r.kinds[0]?.kind}</span>
      </>
    );
  if (r.kinds.length < 2) return <Money amount={r.amount} kind={r.kinds[0]?.kind ?? ""} />;
  return (
    <>
      <b>{won(r.amount)}원</b>
      {r.kinds.map((k) => (
        <span key={k.kind} className="sub">
          {k.kind} {won(k.amount)}
        </span>
      ))}
    </>
  );
}

// ───────── 시연 시간 ─────────
function ClockCard() {
  const o = useOperator();
  const [next, setNext] = useState(() => ymdhm(o.afterExpiry > o.now ? o.afterExpiry : o.plusDay));
  const ts = parseInput(next);
  const forward = ts !== null && ts > o.now;
  const deadline = o.gov?.current_proposal?.deadline ?? 0;
  return (
    <Card title="시연 시간" right={<Badge>자금 권한 없음</Badge>}>
      <div className="px-5 pb-2 pt-4">
        <label className="req text-[12px] text-[var(--ink3)]" htmlFor="next-time">
          다음 시각
        </label>
        <div className="mt-2 flex flex-wrap items-start gap-2">
          <input id="next-time" className={`inp min-w-[200px] flex-1 ${forward ? "" : "bad"}`} value={next} onChange={(e) => setNext(e.target.value)} placeholder="2027.01.01 00:00" aria-label="다음 시각" aria-invalid={!forward || undefined} />
          <button className="btn o" onClick={() => setNext(ymdhm(o.plusDay))}>
            +1일
          </button>
          <button className="btn o" onClick={() => setNext(ymdhm(o.monthEnd))}>
            월말로
          </button>
          <button className="btn o" onClick={() => setNext(ymdhm(o.afterExpiry))} disabled={!o.afterExpiry}>
            기한 다음 날
          </button>
          <JobButton label="시간 넘기기" job={o.jobs.clock} onClick={() => ts !== null && o.advance(ts)} writesEnabled={o.writesEnabled} disabled={!forward || o.busy} />
        </div>
        <FieldError>{ts === null ? "형식 YYYY.MM.DD HH:MM" : !forward ? "현재 시각 이후만" : null}</FieldError>
      </div>
      <div className="sysrow">
        <span>현재 시연 시각</span>
        <b>{ymdhm(o.now)}</b>
      </div>
      <div className="sysrow">
        <span>운영보전금 기한</span>
        <b className={o.expiry && o.now > o.expiry ? "no" : undefined}>
          {o.expiry ? ymd(o.expiry) : "—"}
          {o.expiry && o.now > o.expiry ? " · 지남" : ""}
        </b>
      </div>
      <div className="sysrow">
        <span>안건 마감</span>
        <b>
          {deadline ? ymd(deadline) : "—"}
          {deadline && o.now >= deadline ? " · 지남" : ""}
        </b>
      </div>
      {o.canReset && (
        <div className="sysrow">
          <span>예시 데이터</span>
          <button className="btn o r" onClick={o.reset} disabled={o.busy}>
            처리 내용 초기화
          </button>
        </div>
      )}
    </Card>
  );
}

// ───────── 안건 #1 (모바일 쪽 예시 데이터) ─────────
function ProposalCard() {
  const o = useOperator();
  const p = o.gov?.current_proposal;
  if (!p)
    return (
      <Card title="안건">
        <Empty>안건 없음</Empty>
      </Card>
    );
  if (p.decision_method === "representative_reported_agreement") return <Card title={AGREEMENT_FINALIZED}><p>대표 보고 찬성 집계 {p.yes_count ?? "미제공"} / {o.gov?.owner_count}세대</p><p>개별 투표·반대·미투표 내역은 제공되지 않습니다.</p></Card>;
  if (p.decision_method === "unknown") return <Card title="주민 합의"><p>집계 방식 확인이 필요합니다.</p></Card>;
  const yes = p.voters.filter((v) => v.voted && v.support === true);
  const no = p.voters.filter((v) => v.voted && v.support === false);
  const unknown = p.voters.filter((v) => v.voted && v.support === null);
  const none = p.voters.filter((v) => !v.voted);
  const total = p.voters.reduce((s, v) => s + v.weight, 0) || 1;
  const w = (xs: typeof yes) => xs.reduce((s, v) => s + v.weight, 0);
  // 가결: 전체 인원·가중치 각각 과반 초과 (9절)
  const meets = yes.length * 2 > p.voters.length && w(yes) * 2 > total;
  const badge =
    p.state === "Passed" ? (
      <Badge tone="ok">{AGREEMENT_FINALIZED}</Badge>
    ) : p.state === "Failed" ? (
      <Badge tone="no">부결</Badge>
    ) : meets ? (
      <Badge tone="ok">가결 기준 충족</Badge>
    ) : (
      <Badge tone="no">가결 기준 미달</Badge>
    );
  return (
    <Card
      title={`안건 #${p.proposal_id}`}
      sub={<Source kind="chain" />}
      right={badge}
    >
      <div className="px-5 pb-5 pt-4">
        <div className="flex items-center justify-between text-[13px]">
          <span>
            찬성 <b>{yes.length}</b> · 반대 <b>{no.length}</b> · 미투표 <b>{none.length}</b>
            {unknown.length ? ` · 확인 불가 ${unknown.length}` : ""}
          </span>
          <span className="text-[12px] text-[var(--ink3)]">{p.voters.length}명 중</span>
        </div>
        <div className="hbar mt-3">
          <i style={{ width: `${(w(yes) / total) * 100}%`, background: "var(--hana-green)" }} />
          <i style={{ width: `${(w(no) / total) * 100}%`, background: "var(--hana-red)" }} />
        </div>
        <div className="mt-4">
          <JobButton
            label={p.state === "Open" ? "안건 마감" : "마감 완료"}
            job={o.jobs.close}
            onClick={o.close}
            writesEnabled={o.writesEnabled}
            disabled={!p.can_close || o.busy}
          />
        </div>
        {p.close_event && (
          <div className="mt-3 flex items-center gap-2 text-[12px] text-[var(--ink3)]">
            마감 거래 <Tx hash={p.close_event.tx_hash} />
          </div>
        )}
      </div>
    </Card>
  );
}

// ───────── 장면 6 지표 (기록에서 계산) ─────────
function Metric({ label, n, children }: { label: string; n: number; children?: ReactNode }) {
  return (
    <Kpi label={label} value={won(n)} unit="건">
      {children}
    </Kpi>
  );
}

function Metrics() {
  const o = useOperator();
  const m = useMemo(() => {
    const scene = new Set(o.claims.map((c) => c.building_id));
    const rejects = o.entries.filter((e) => scene.has(e.building_id) && e.effect === "none" && e.job_status === "PRECHECK_FAILED" && (e.action === "execute_payment" || e.action === "request_payment"));
    const held = o.claims.filter((c) => c.status === "Held");
    const rejected = o.claims.filter((c) => c.status === "Rejected");
    const incentive = o.claims.filter((c) => c.program === 1 && c.status === "Issued");
    // 주인공 건물(빌라 1동)의 10월분 거래: 정산 전환·운영보전금 발행(입금), 지급, 반납. 같은 거래 해시는 1건
    const hero = o.buildings.find((b) => b.building_id === RESIDENT_BUILDING) ?? o.buildings[0];
    const mine = o.entries.filter((e) => e.building_id === hero?.building_id && e.tx_hash);
    const uniq = (xs: OpEntry[]) => new Set(xs.map((e) => e.tx_hash)).size;
    const after = (e: OpEntry) => (e.demo_timestamp ?? 0) >= Date.UTC(2026, 9, 31, 15) / 1000; // 11.01 00:00 KST부터
    const deposit = uniq(mine.filter((e) => (e.effect === "conversion" || e.effect === "issue") && e.period === REVIEW_PERIOD));
    const paid = uniq(mine.filter((e) => e.effect === "payment" && after(e)));
    const back = uniq(mine.filter((e) => e.effect === "return"));
    return { rejects, held, rejected, incentive, hero, deposit, paid, back };
  }, [o.claims, o.entries, o.buildings]);
  const reasons = [...new Set(m.rejects.map((e) => REJECT_SHORT[e.reason_code ?? ""] ?? e.reason_code ?? ""))];
  return (
    <Card
      title="시연 결과 지표"
      right={<Source kind="chain" />}
    >
      <div className="grid grid-cols-5 gap-4 px-5 pb-5 pt-4">
        <Metric label="지급 거부" n={m.rejects.length}>
          <div className="s">{reasons.join(" · ") || "—"}</div>
          {m.rejects.length > 0 && <div className="s">잔액 불변</div>}
        </Metric>
        <Metric label="미지급 처리" n={m.held.length}>
          <div className="s">{m.held.map((c) => `${c.building} 보류`).join(" · ") || "—"}</div>
        </Metric>
        <Metric label="인센티브 지급" n={m.incentive.length}>
          <div className="s">{m.incentive.map((c) => `${c.building} ${won(c.amount)}`).join(" · ") || "—"}</div>
          <div className="s">{INCENTIVE_SOURCE}</div>
        </Metric>
        <Metric label="반려" n={m.rejected.length}>
          <div className="s">{m.rejected.map((c) => c.building).join(" · ") || "—"}</div>
        </Metric>
        <Metric label={`${m.hero?.name ?? "건물 2 · 빌라"} 월 거래`} n={m.deposit + m.paid + m.back}>
          <div className="s">
            입금 {m.deposit} · 지급 {m.paid} · 반납 {m.back}
          </div>
        </Metric>
      </div>
    </Card>
  );
}

// ───────── 최근 거래 ─────────
function Recent() {
  const o = useOperator();
  const rows = useMemo(() => {
    const purposeOf = (e: OpEntry) => {
      const ref = o.refs.find((r) => r.building_id === e.building_id && r.request_id === e.request_id);
      const purpose = ref?.purpose_code ?? e.purpose;
      return purpose ? paymentPurposeLabel(purpose) : null;
    };
    return rowsOf(o.entries, purposeOf, o.gov?.current_proposal?.proposal_id ?? null);
  }, [o.entries, o.refs, o.gov]);
  const pg = usePaged(rows, 8);
  return (
    <section className="card">
      <div className="ch">
        <div className="flex items-center gap-3">
          <h2>최근 거래</h2>
          <Source kind="chain" />
        </div>
      </div>
      <table className="tight">
        <thead>
          <tr>
            <th>시각</th>
            <th>기관</th>
            <th>업무</th>
            <th className="n">금액</th>
            <th>결과</th>
            <th className="n">거래 해시</th>
          </tr>
        </thead>
        <tbody>
          {pg.slice.map((r) => (
            <tr key={r.key}>
              <td className="when">{when(r.at, o.now)}</td>
              <td>{r.org}</td>
              <td>
                <span className="ell" title={r.task}>
                  {r.task}
                </span>
                {r.building && <span className="sub">{r.building}</span>}
                {r.incentive && <span className="sub">{INCENTIVE_SOURCE}</span>}
              </td>
              <td className="n">
                <AmountCell r={r} />
              </td>
              <td>
                <ResultCell r={r} />
              </td>
              <td className="n">{r.tx ? <Tx hash={r.tx} /> : <Source kind="db" />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty>내역 없음</Empty>}
      <Pager {...pg} />
    </section>
  );
}

export function OperatorDashboard() {
  const o = useOperator();
  const today = useMemo(() => {
    const day = (t: number) => Math.floor((t + KST) / 86400);
    const xs = rowsOf(o.entries, () => null, null).filter((r) => day(r.at) === o.today);
    return { all: xs.length, ok: xs.filter((r) => r.result === "ok").length, pre: xs.filter((r) => r.result === "precheck").length, pending: xs.filter((r) => r.result === "pending").length };
  }, [o.entries, o.today]);
  const period = o.clock?.period ?? 0;
  return (
    <>
      <section className="kpis">
        <Kpi label="시연 시각" value={o.now ? ymd(o.now) : "—"}>
          <div className="s">{period ? `${periodLabel(period)} · 시연 시계` : "—"}</div>
        </Kpi>
        <Kpi label="권한" value="시간 · 마감">
          <div className="s">자금 권한 없음</div>
        </Kpi>
        <Kpi label="오늘 거래" value={won(today.all)} unit="건">
          <div className="s">
            확정 {today.ok} · 사전 거절 {today.pre}
            {today.pending ? ` · 확인 중 ${today.pending}` : ""}
          </div>
        </Kpi>
      </section>
      <div className="grid grid-cols-[1.75fr_1fr] items-start gap-4">
        <ClockCard key={o.now} />
        <ProposalCard />
      </div>
      <Metrics />
      <Recent />
    </>
  );
}
