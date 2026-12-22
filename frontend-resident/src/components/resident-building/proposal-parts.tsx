import { Status } from "../ui";
import { InfoNote, Line } from "./screen-kit";
import {
  fundLabels,
  money,
  voteTally,
  type Proposal,
  type ProposalTerms,
} from "@/domain/model";

/** "2026-11-07T09:00:00+09:00" → "11월 7일 09:00" (stored KST time, no timezone math). */
export function shortDate(at: string) {
  return `${Number(at.slice(5, 7))}월 ${Number(at.slice(8, 10))}일 ${at.slice(11, 16)}`;
}

export function proposalStatus(proposal?: Proposal): {
  label: string;
  tone: "green" | "red" | "neutral";
} {
  if (!proposal) return { label: "등록 전", tone: "neutral" };
  if (proposal.status === "passed") return { label: "가결", tone: "green" };
  if (proposal.status === "rejected") return { label: "부결", tone: "red" };
  return { label: "투표 중", tone: "neutral" };
}

export function ProposalBadge({ proposal }: { proposal?: Proposal }) {
  const s = proposalStatus(proposal);
  // Keep the badge on one line next to a long title.
  return (
    <span className="shrink-0">
      <Status tone={s.tone}>{s.label}</Status>
    </span>
  );
}

/** Proposal terms as label / value rows. */
export function TermsList({ terms }: { terms: ProposalTerms }) {
  const rows: [string, React.ReactNode][] = [
    ["개방 조건", `${terms.openSpaces}면 · ${terms.openHours}`],
    ["월정액", money(terms.monthlyFee)],
    [
      "수익금 사용처",
      `${terms.recipientLabel} · 월 한도 ${money(terms.monthlyLimit)}`,
    ],
    ["지원 방식", fundLabels[terms.supportMethod]],
    ["지원금 사용처", `${terms.subsidyUse}(구청 허용 범위 안)`],
  ];
  return (
    <div>
      {rows.map(([label, value]) => (
        <Line key={label} label={label}>
          <b>{value}</b>
        </Line>
      ))}
    </div>
  );
}

/** Tally, one segment per household, and the demo passing rule. */
export function VoteSummary({ proposal }: { proposal: Proposal }) {
  const tally = voteTally(proposal);
  const segments = Object.values(proposal.votes)
    .map((v) => (v === "for" ? 0 : v === "against" ? 1 : 2))
    .sort();
  return (
    <div>
      <div className="vote-result">
        <b>찬성 {tally.for}</b>
        <span>반대 {tally.against}</span>
        <span>미투표 {tally.notVoted}</span>
      </div>
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${tally.households}, 1fr)` }}
        role="img"
        aria-label={`찬성 ${tally.for}, 반대 ${tally.against}, 미투표 ${tally.notVoted}세대`}
      >
        {segments.map((kind, i) => (
          <span
            key={i}
            className={`h-2 rounded-full ${
              kind === 0 ? "bg-primary" : kind === 1 ? "bg-error" : "bg-mint"
            }`}
          />
        ))}
      </div>
      <InfoNote title="가결 기준·투표 효력">
        가결 기준: {proposal.passRuleLabel}
        <br />
        투표 기간: {shortDate(proposal.opensAt)} ~ {shortDate(proposal.closesAt)}
        <br />
        앱 투표는 법정 결의 대체 불가.
      </InfoNote>
    </div>
  );
}

/** Rules registered when the proposal passed. */
export function RulesList({ proposal }: { proposal: Proposal }) {
  return (
    <ul className="conditions">
      {proposal.rules.map((rule) => (
        <li key={rule.target}>
          <span className="check done" aria-label="등록">
            ✓
          </span>
          <div>
            <b>{rule.target}</b>
            <span>{rule.summary}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
