"use client";

// 구청 화면 전용 조각. 공통 조각은 common.tsx에서 다시 내보냄

import type { ReasonCode } from "@/lib/api";
import { CLAIM_STATUS_LABEL, INCENTIVE_SOURCE, OFFICER, PROGRAM_LABEL, REASON_LABEL, mdhm, monthOf, pct, shortHash, won } from "@/lib/labels";
import { useDistrict, type Review } from "@/lib/store";
import { Badge, ChainReference, JobButton, ReasonModal, type Tone } from "./common";

export { AmountInput, Badge, Card, Drawer, Empty, FieldError, Fold, JobButton, JobLine, Kpi, Money, Pager, ReasonModal, Search, Source, Spinner, Tabs, Tx, WritesOff, usePaged } from "./common";

export const OK = "var(--hana-green)";
export const BAD = "var(--hana-red)";

type Rules = ReturnType<typeof useDistrict>["rules"];

export const usageRate = (r: { openStart: number; sold: number }) => (r.openStart ? r.sold / r.openStart : 0);

export function Perf({ r }: { r: Review }) {
  const { rules } = useDistrict();
  if (r.program === "op") {
    const dipped = r.openMin < r.openStart;
    return (
      <>
        <b>{dipped ? `개방 최소 ${r.openMin}면` : `개방 ${r.openMin}면 · 매일 유지`}</b>
        {dipped && (
          <span className="sub">
            {monthOf(r.period)}월 중 {r.openStart}면 → {r.openMin}면
          </span>
        )}
        <div className="bar">
          <i style={{ width: `${Math.min(100, (r.openMin / (rules.op.minOpen || 1)) * 100)}%`, background: r.met ? OK : BAD }} />
        </div>
      </>
    );
  }
  const rate = usageRate(r);
  return (
    <>
      <b>사용 실적 {pct(rate)}%</b>
      <span className="sub">
        판매 {r.sold}면 ÷ 개방 {r.openStart}면
      </span>
      <div className="bar">
        <i style={{ width: `${pct(rate)}%`, background: r.met ? OK : BAD }} />
        <b />
      </div>
    </>
  );
}

export const amountNote = (r: Review, rules: Rules) =>
  r.met
    ? r.program === "op"
      ? `${r.openMin}면 × ${won(rules.op.perSpace)}`
      : `판매 ${r.sold}면 × ${won(rules.inc.perSold)}`
    : REASON_LABEL[r.autoReason];

export const ruleText = (r: Review, rules: Rules) =>
  r.program === "op" ? `개방 ${rules.op.minOpen}면 이상` : `사용 실적 ${pct(rules.inc.threshold)}% 이상`;

// 보류·반려 메모 기본값 (명사형, 담당자가 고쳐 씀)
export function defaultMemo(r: Review, rules: Rules) {
  return r.program === "op"
    ? `개방 ${r.openStart}면 → ${r.openMin}면 · 기준 ${rules.op.minOpen}면`
    : `사용 실적 ${pct(usageRate(r))}% · 기준 ${pct(rules.inc.threshold)}%`;
}

// 보류·반려: 예산 잔액 불변
export const declined = (r: Review) => r.status === "Held" || r.status === "Rejected";

const verbOf = (r: Review) => (r.met ? "승인" : r.program === "op" ? "보류" : "반려");

// 심사 버튼 칸: 실적 접수 → (처리 중) → 결과
export function Action({ r }: { r: Review; short?: boolean }) {
  const { jobs, act, writesEnabled } = useDistrict();
  if (r.status === "Recorded") return <JobButton label={verbOf(r)} tone={r.met ? "" : "r"} job={jobs[r.id]} writesEnabled={writesEnabled} onClick={() => act(r)} />;
  return (
    <div className="done">
      <span className={`stt ${r.status === "Approved" || r.status === "Issued" ? "approved" : r.status === "Rejected" ? "rejected" : ""}`}>
        <i />
        {r.status === "Held" ? "보류 완료" : r.status === "Rejected" ? "반려 완료" : CLAIM_STATUS_LABEL[r.status]}
      </span>
      <span className="code">{r.reasonCode ? REASON_LABEL[r.reasonCode] : r.decided?.tx && <ChainReference>{shortHash(r.decided.tx)}</ChainReference>}</span>
      {declined(r) && <span className="note">예산 잔액 불변</span>}
    </div>
  );
}

const STATUS_TONE: Record<string, Tone> = { Issued: "ok", Approved: "ok", Held: "hold", Rejected: "no", Recorded: "wait", Missing: "wait" };
export function Status({ status }: { status: Review["status"] }) {
  return <Badge tone={STATUS_TONE[status]}>{CLAIM_STATUS_LABEL[status]}</Badge>;
}

// 대시보드 심사 표의 한 줄
export function ReviewRow({ r }: { r: Review }) {
  const { rules } = useDistrict();
  return (
    <tr style={r.status !== "Recorded" ? { background: "#FCFCFD" } : undefined}>
      <td>{r.dong}</td>
      <td>{r.building}</td>
      <td>
        {PROGRAM_LABEL[r.program]}
        {r.program === "inc" && <span className="sub">{INCENTIVE_SOURCE}</span>}
      </td>
      <td>
        <Perf r={r} />
      </td>
      <td>{ruleText(r, rules)}</td>
      <td>
        <span className={`judge ${r.met ? "ok" : "no"}`}>{r.met ? "기준 충족" : "기준 미달"}</span>
      </td>
      <td className="n">
        <b>{won(r.amount)}원</b>
        <span className="sub">{amountNote(r, rules)}</span>
      </td>
      <td className="n">
        <Action r={r} />
      </td>
    </tr>
  );
}

// 보류·반려 사유 입력
export function ReasonDialog() {
  const { asking, setAsking, act, rules, real } = useDistrict();
  if (!asking) return null;
  const r = asking;
  return (
    <ReasonModal
      key={r.id}
      sub={`${r.dong} · ${PROGRAM_LABEL[r.program]}`}
      title={`${r.building} ${verbOf(r)}`}
      options={[
        { value: r.autoReason, label: `${REASON_LABEL[r.autoReason]} (${r.autoReason})` },
        ...(r.autoReason === "MANUAL_REVIEW" ? [] : [{ value: "MANUAL_REVIEW", label: `${REASON_LABEL.MANUAL_REVIEW} (MANUAL_REVIEW)` }]),
      ]}
      defaultValue={r.autoReason}
      defaultMemo={defaultMemo(r, rules)}
      hideMemo={real}
      verb={verbOf(r)}
      onCancel={() => setAsking(null)}
      onSubmit={(reason, memo) => act(r, { reason: reason as ReasonCode, memo })}
    />
  );
}

// 처리자·처리 시각
export const decidedText = (r: Review) => (r.decided ? `${OFFICER} · ${mdhm(r.decided.at)}` : "");
