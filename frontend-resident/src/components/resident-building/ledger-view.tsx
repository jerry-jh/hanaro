import { useState, type ReactNode } from "react";
import { Status } from "../ui";
import {
  fundLabels,
  labels,
  money,
  type DemoState,
  type Entry,
} from "@/domain/model";
import {
  buildingBalance,
  buildingFunds,
  ledgerEntries,
  ledgerTotals,
  monthlySummary,
  netAmount,
} from "@/domain/ledger";
import { subsidyPolicy } from "@/domain/subsidy";
import { shortDate } from "./proposal-parts";
import { BackButton, Divider, Line } from "./screen-kit";

const SOURCE = "시연 데이터 · 체인 미연결";
const PAGE = 5;

/** Evidence numbers with labels (proposal, district approval, settlement). */
function evidenceItems(entry: Entry): string[] {
  const e = entry.evidence;
  if (!e) return entry.refs;
  return [
    e.proposalId && `안건 ${e.proposalId}`,
    ...(e.districtApprovalId?.split(" · ").map((id) => `구청 승인 ${id}`) ?? []),
    e.settlementId && `정산 ${e.settlementId}`,
  ].filter((x): x is string => !!x);
}

/** The most specific evidence for the one-line row. */
function mainEvidence(entry: Entry) {
  const items = evidenceItems(entry);
  return (
    items.find((x) => x.startsWith("구청 승인")) ??
    items.find((x) => x.startsWith("정산")) ??
    items[0]
  );
}

/** "+93,120원" (deposit), "−80,000원" (payment or return), or "거부". */
function amountText(entry: Entry) {
  if (entry.status === "rejected") return "거부";
  const net = netAmount(entry);
  return `${net > 0 ? "+" : "−"}${money(Math.abs(net))}`;
}

function amountClass(entry: Entry) {
  if (entry.status === "rejected") return "text-[var(--muted)]";
  return netAmount(entry) > 0 ? "text-primary" : "";
}

/** "2026-10" → "10월", other years → "2027년 1월". */
function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return y === 2026 ? `${m}월` : `${y}년 ${m}월`;
}

/** One row: title, date · evidence, amount and ›. */
function RecordRow({ entry, onOpen }: { entry: Entry; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center justify-between gap-3 py-3 text-left"
    >
      <span className="min-w-0">
        <span className="block truncate">{entry.title}</span>
        <span className="block truncate text-sm text-[var(--muted)]">
          {shortDate(entry.at)} · {mainEvidence(entry)}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <strong className={`tabular-nums ${amountClass(entry)}`}>
          {amountText(entry)}
        </strong>
        <span aria-hidden="true" className="text-[var(--muted)]">
          ›
        </span>
      </span>
    </button>
  );
}

/** Record detail: kind of money, evidence, ID, rejection code, source. */
function RecordDetail({
  entry,
  header,
  onBack,
}: {
  entry: Entry;
  header: ReactNode;
  onBack: () => void;
}) {
  const rejected = entry.status === "rejected";
  return (
    <section className="panel">
      {header}
      <div className="mt-5" />
      <BackButton onClick={onBack}>‹ 공개장부</BackButton>
      <div className="flex items-start justify-between gap-3">
        <h2>{entry.title}</h2>
        <span className="shrink-0">
          <Status tone={rejected ? "red" : "green"}>
            {rejected ? "거부 · 잔액 불변" : netAmount(entry) > 0 ? "입금" : "지출"}
          </Status>
        </span>
      </div>
      <strong
        className={`mt-2 block text-[32px] font-[750] tracking-[-1px] tabular-nums ${amountClass(entry)}`}
      >
        {rejected ? money(entry.amount) : amountText(entry)}
      </strong>
      <div className="mt-3">
        <Line label="돈의 종류">{fundLabels[entry.fund]}</Line>
        <Line label="근거">
          {evidenceItems(entry).map((item) => (
            <span key={item} className="block whitespace-nowrap">
              {item}
            </span>
          ))}
        </Line>
        <Line label="거래 ID">{entry.txHash ?? entry.id}</Line>
        {rejected && (
          <Line label="거부 사유">
            {entry.code}
            <span className="block">잔액 불변</span>
          </Line>
        )}
        <Line label="시각 · 처리">
          {shortDate(entry.at)} · {labels[entry.actor]}
        </Line>
        <Line label="출처">
          {entry.explorerUrl ? (
            <a className="text-link" href={entry.explorerUrl}>
              탐색기 보기 →
            </a>
          ) : (
            SOURCE
          )}
        </Line>
      </div>
    </section>
  );
}

/**
 * Public ledger in the order of the old resident screen (old-screens/05):
 * balance → one-line totals → fund box → monthly summary → records (newest first).
 * Every number is computed from the state.
 */
export function LedgerView({
  state,
  header,
}: {
  state: DemoState;
  header: ReactNode;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const totals = ledgerTotals(state);
  const months = monthlySummary(state);
  const records = ledgerEntries(state);
  const total = buildingFunds.reduce(
    (sum, fund) => sum + buildingBalance(state.balances, fund),
    0,
  );
  const open = openId && state.entries.find((e) => e.id === openId);
  if (open)
    return (
      <RecordDetail entry={open} header={header} onBack={() => setOpenId(null)} />
    );

  return (
    <section className="panel">
      {header}
      <div className="mt-6 text-[var(--muted)]">공동금고 잔액</div>
      <div className="flex items-baseline gap-1">
        <strong className="text-[44px] leading-tight font-[750] tracking-[-2px] tabular-nums">
          {total.toLocaleString("ko-KR")}
        </strong>
        <span className="text-xl font-bold">원</span>
      </div>
      <div className="text-[var(--muted)]">
        그동안 적립 {money(totals.saved)} · 지원금 {money(totals.subsidy)} · 지출{" "}
        {money(totals.spent)} · 반납 {money(totals.returned)}
      </div>
      <div className="mt-4 rounded-xl bg-[var(--line)]/50 px-4 py-3">
        {buildingFunds.map((fund) => (
          <div key={fund} className="flex justify-between gap-3 py-1">
            <span className="text-[var(--muted)]">
              {fundLabels[fund]}
              {fund === "incentive-voucher" && (
                <span className="block text-sm">재원: {subsidyPolicy.incentiveSource}</span>
              )}
            </span>
            <b className="shrink-0 tabular-nums">
              {money(buildingBalance(state.balances, fund))}
            </b>
          </div>
        ))}
      </div>
      <Divider />
      <h2>월별 요약</h2>
      {months.length ? (
        months.map((m) => (
          <div key={m.month} className="mt-4 flex justify-between gap-4">
            <b className="shrink-0">{monthLabel(m.month)}</b>
            <span className="text-right text-[var(--muted)]">
              적립 {m.saved.toLocaleString("ko-KR")} · 지원금{" "}
              {m.subsidy.toLocaleString("ko-KR")} · 지출{" "}
              {m.spent.toLocaleString("ko-KR")} · 반납{" "}
              {m.returned.toLocaleString("ko-KR")}
            </span>
          </div>
        ))
      ) : (
        <div className="mt-4 text-[var(--muted)]">기록 없음</div>
      )}
      <Divider />
      <h2>기록</h2>
      <div className="text-[var(--muted)]">최신순</div>
      <div className="mt-2">
        {records.slice(0, shown).map((entry) => (
          <RecordRow
            key={entry.id}
            entry={entry}
            onOpen={() => setOpenId(entry.id)}
          />
        ))}
        {!records.length && (
          <div className="py-3 text-[var(--muted)]">기록 없음</div>
        )}
      </div>
      {records.length > shown && (
        <button
          type="button"
          onClick={() => setShown(shown + PAGE)}
          className="mt-2 w-full rounded-lg bg-[var(--line)]/60 py-2.5 font-semibold"
        >
          더 보기 · {records.length - shown}건
        </button>
      )}
    </section>
  );
}
