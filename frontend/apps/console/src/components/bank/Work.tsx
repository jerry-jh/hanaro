"use client";

import { PLATFORM_SHORT_NAME } from "../../../../../shared/deployment";
import { useState } from "react";
import { useApiMode } from "@/lib/use-api-mode";
import { amountText, isScopeRefusal, paymentPurposeLabel, programKey, reasonLabel, shortHash } from "@/lib/labels";
import { Empty, JobButton, JobLine, Kpi, Pager, Search, Source, Tx, usePaged } from "@/components/common";
import { PaymentExplorerLink } from "@/components/PaymentRetry";
import { isRunning } from "@/lib/jobs";
import { FUND_LABEL, INCENTIVE_SOURCE, MONEY, PROGRAM_LABEL, REJECT_SHORT, SCOPE_LABEL, VOUCHER_RULE, mdhm, mdhmTs, won, ymd } from "@/lib/labels";
import { canAttemptWithMissingApprovals, useBank, type PayReq, type PayReqRefusal } from "@/lib/bank-store";
import type { PaymentExecutionAttempt, ProgramId, SupportOutcome } from "@/lib/api";
import { MoneyLines, PayStatus, Stt, isEstimate, purposeOf, reqParts } from "./parts";

function Tabs<K extends string>({ tabs, value, onChange }: { tabs: { key: K; label: string; n: number }[]; value: K; onChange: (k: K) => void }) {
  return (
    <div className="t">
      {tabs.map((t) => (
        <button key={t.key} className={`tab ${value === t.key ? "on" : ""}`} onClick={() => onChange(t.key)}>
          {t.label} {t.n}
        </button>
      ))}
    </div>
  );
}

const footNote = (writes: boolean) => (writes ? "기관 역할 모의 승인" : "체인 쓰기 꺼짐");

// ───────── 정산 전환: 미유올 제출 확인 → 입금 확인(시연 근거) → 전환(convert_settlement) ─────────
export function SettlementView() {
  const real = useApiMode() === "http";
  const { settles, jobs, busy, deposit, convert, writesEnabled } = useBank();
  const [tab, setTab] = useState<"wait" | "done">("wait");
  const [q, setQ] = useState("");
  const wait = settles.filter((s) => !s.read.chain.converted);
  const done = settles.filter((s) => s.read.chain.converted);
  const rows = (tab === "wait" ? wait : done).filter((s) => !q || s.building.includes(q.trim()));
  const pg = usePaged(rows, 8);
  const sum = (xs: typeof settles) => xs.reduce((s, x) => s + x.read.record.building_amount, 0);

  return (
    <>
      <section className="kpis">
        <Kpi label="전환 대기" value={wait.length} unit="건">
          <div className="s">
            건물 몫 {won(sum(wait))}원 · 입금 확인 전 {wait.filter((s) => !s.read.record.deposit_confirmation).length}건
          </div>
        </Kpi>
        <Kpi label={real ? "전환 완료" : "10월 전환 완료"} value={won(sum(done))} unit="원">
          <div className="s">
            {done.length}건 · {MONEY.dt}
          </div>
        </Kpi>
        <Kpi label="정산 산식" value="60 : 40" unit="">
          <div className="s">PG 3% · 건물 60%</div>
        </Kpi>
      </section>

      <section className="card big">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>{real ? "정산 전환" : "10월 정산 전환"}</h2>
            <Source kind="chain" />
          </div>
          <Tabs
            tabs={[
              { key: "wait", label: "전환 대기", n: wait.length },
              { key: "done", label: "전환 완료", n: done.length },
            ]}
            value={tab}
            onChange={setTab}
          />
        </div>
        <div className="flex items-center gap-2 border-b border-[var(--line2)] px-5 py-3 text-[12px] text-[var(--ink3)]">
          <span className="ml-auto">
            <Search value={q} onChange={setQ} placeholder="고객 검색" />
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>정산 ID</th>
              <th>고객</th>
              <th className="n">건물 몫</th>
              <th>① {PLATFORM_SHORT_NAME} 제출 → ② 입금 확인 → ③ 전환</th>
              <th>결과</th>
              <th className="n"></th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((s) => {
              const r = s.read.record;
              const dep = r.deposit_confirmation;
              const conv = s.read.chain.converted;
              const job = jobs[`conv:${r.settlement_id}`];
              return (
                <tr key={r.settlement_id}>
                  <td>
                    <span className="mono">{r.settlement_id}</span>
                    <span className="sub">{r.period ? `${r.period % 100}월` : "기간 기록 없음"}</span>
                  </td>
                  <td>
                    {s.building}
                    <span className="sub">{s.dong}</span>
                  </td>
                  <td className="n">
                    <b>{won(r.building_amount)}원</b>
                    <span className="sub">
                      {r.gross_amount != null && r.pg_fee != null && r.net_amount != null ? `${won(r.gross_amount)} − PG ${won(r.pg_fee)} = ${amountText(r.net_amount)}` : "정산 산식 기록 없음"}
                    </span>
                  </td>
                  <td>
                    <div className="steps">
                      <span className="step ok">
                        <b>✓</b>{PLATFORM_SHORT_NAME} 제출
                      </span>
                      <span className="arrow">→</span>
                      <span className={`step ${dep ? "ok" : ""}`}>
                        <b>{dep ? "✓" : "2"}</b>
                        {dep ? `입금 확인 ${mdhm(dep.recorded_at).slice(0, 5)}` : "입금 확인"}
                      </span>
                      <span className="arrow">→</span>
                      <span className={`step ${conv ? "ok" : ""}`}>
                        <b>{conv ? "✓" : "3"}</b>전환
                      </span>
                    </div>
                    <div style={{ marginTop: 4 }}>
                      <Source kind="db" />
                    </div>
                  </td>
                  <td>
                    {conv ? (
                      <>
                        <Stt tone={s.read.conversion_verified ? "ok" : "wait"} label={s.read.conversion_verified ? "전환 검증" : "검증 안 됨"} />
                        {(s.read.conversion_event?.tx_hash ?? s.read.tx_hash) && (
                          <div style={{ marginTop: 4 }}>
                            <Tx hash={s.read.conversion_event?.tx_hash ?? s.read.tx_hash ?? ""} />
                          </div>
                        )}
                      </>
                    ) : job ? (
                      <JobLine j={job} />
                    ) : (
                      <Stt tone="gray" label={dep ? "전환 가능" : "입금 확인 전"} />
                    )}
                  </td>
                  <td className="n">
                    {conv ? null : dep ? (
                      <JobButton label="전환" job={job} quiet writesEnabled={writesEnabled} onClick={() => convert(s)} />
                    ) : (
                      <button className="btn o" disabled={busy[`dep:${r.settlement_id}`] || isRunning(job)} onClick={() => deposit(s)}>
                        입금 확인
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <Empty>{tab === "wait" ? "처리할 건 없음" : "내역 없음"}</Empty>}
        <Pager {...pg} left={`총 ${rows.length}건 · ${footNote(writesEnabled)}`} />
      </section>
    </>
  );
}

// ───────── 지원금 발행: 구청 승인(Approved) → issue_claim → Issued ─────────
export function IssueView() {
  const real = useApiMode() === "http";
  const { issues, jobs, issue, writesEnabled, voucherFor } = useBank();
  const [tab, setTab] = useState<"wait" | "done">("wait");
  const wait = issues.filter((c) => c.status === "Approved");
  const done = issues.filter((c) => c.status === "Issued");
  const rows = (tab === "wait" ? wait : done).sort((a, b) => (b.approvedAt ?? 0) - (a.approvedAt ?? 0));
  const pg = usePaged(rows, 8);
  const terms = (["op", "inc"] as const).flatMap(program => {
    const voucher = voucherFor(program);
    return voucher ? [{ program, scope: SCOPE_LABEL[voucher.scope] ?? voucher.scope, deadline: ymd(voucher.expiry) }] : [];
  });
  const scopes = [...new Set(terms.map(term => term.scope))].join(" · ") || "—";
  const deadlines = new Set(terms.map(term => term.deadline));
  const deadline = deadlines.size > 1
    ? terms.map(term => `${PROGRAM_LABEL[term.program]} ${term.deadline}`).join(" · ")
    : [...deadlines][0] ?? "—";

  return (
    <>
      <section className="kpis">
        <Kpi label="발행 대기" value={wait.length} unit="건">
          <div className="s">구청 승인 {won(wait.reduce((s, c) => s + c.amount, 0))}원</div>
        </Kpi>
        <Kpi label={real ? "발행 완료" : "10월 발행 완료"} value={won(done.reduce((s, c) => s + c.amount, 0))} unit="원">
          <div className="s">{done.length}건 · 운영보전금·인센티브</div>
        </Kpi>
        <Kpi label="발행 조건" value={scopes} unit="">
          <div className="s">
            기한 {deadline} · 반납 {VOUCHER_RULE.returnTo}
          </div>
          <div className="s">사용 순서 {VOUCHER_RULE.order}</div>
        </Kpi>
      </section>


      <section className="card big">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>지원금 발행</h2>
            <Source kind="chain" />
          </div>
          <Tabs
            tabs={[
              { key: "wait", label: "발행 대기", n: wait.length },
              { key: "done", label: "발행 완료", n: done.length },
            ]}
            value={tab}
            onChange={setTab}
          />
        </div>
        <table>
          <thead>
            <tr>
              <th>구청 승인</th>
              <th>고객</th>
              <th>사업</th>
              <th className="n">금액</th>
              <th>조건</th>
              <th>상태</th>
              <th className="n"></th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((c) => {
              const job = jobs[`issue:${c.id}`];
              const voucher = voucherFor(c.program, c.building_id);
              const scope = voucher ? SCOPE_LABEL[voucher.scope] ?? voucher.scope : "—";
              return (
                <tr key={c.id}>
                  <td>{c.approvedAt ? mdhmTs(c.approvedAt) : "—"}</td>
                  <td>
                    {c.building}
                    <span className="sub">{[c.dong, "공동 지갑"].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td>
                    {PROGRAM_LABEL[c.program]} · {c.period % 100}월
                    {c.program === "inc" && <span className="sub">{INCENTIVE_SOURCE}</span>}
                  </td>
                  <td className="n">
                    <b>{won(c.amount)}원</b>
                    <span className="sub">{MONEY[c.program]}</span>
                  </td>
                  <td>
                    <span className="tag">{scope}</span>
                    <span className="sub">
                      {voucher ? `${ymd(voucher.expiry)}까지` : "—"} · 반납 {VOUCHER_RULE.returnTo}
                    </span>
                  </td>
                  <td>
                    {c.status === "Issued" ? (
                      <>
                        <Stt tone="ok" label="발행 완료" />
                        {c.issueTx && (
                          <div style={{ marginTop: 4 }}>
                            <Tx hash={c.issueTx} />
                          </div>
                        )}
                      </>
                    ) : job ? (
                      <JobLine j={job} />
                    ) : (
                      <Stt tone="gray" label="발행 대기" />
                    )}
                  </td>
                  <td className="n">{c.status === "Approved" && <JobButton label="발행" job={job} quiet writesEnabled={writesEnabled} onClick={() => issue(c)} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <Empty>{tab === "wait" ? "처리할 건 없음" : "내역 없음"}</Empty>}
        <Pager {...pg} left={`총 ${rows.length}건 · ${footNote(writesEnabled)}`} />
      </section>
    </>
  );
}

// ───────── 지급 실행 ─────────
const refusedTagStyle = { color: "var(--red)", background: "var(--red-pale)" };

function ApprovalTag({ approvals, required, warn = false }: { approvals: number; required: number; warn?: boolean }) {
  return (
    <span className="tag" style={warn ? refusedTagStyle : undefined}>
      주민 승인 {approvals}/{required}
    </span>
  );
}

type GrantScope = (program: ProgramId, buildingId: string) => string | undefined;

function PaymentExecutionHistory({ requests, requestRefusals, retryOutcomes, grantScope }: {
  requests: PayReq[]; requestRefusals: PayReqRefusal[]; retryOutcomes: SupportOutcome[]; grantScope: GrantScope;
}) {
  const executions = requests.flatMap(request => {
    const attempts = request.read.execution_attempts;
    const execution = request.read.execution_event;
    const retry = execution && retryOutcomes.find(item => item.building_id === request.building_id &&
      item.retry_evidence?.succeeded.tx_hash === execution.tx_hash)?.retry_evidence;
    // Deck8 recorded its directly submitted transactions outside the job store.
    const legacy = retry ? (["failed", "succeeded"] as const).flatMap((kind): PaymentExecutionAttempt[] => {
      const { tx_hash, block } = retry[kind];
      if (attempts.some(attempt => attempt.tx_hash === tx_hash)) return [];
      return [{
        tx_hash, block, block_timestamp: kind === "failed" ? null : request.read.block_timestamp ?? null,
        result: kind === "failed" ? "reverted" : "succeeded",
        reason_code: kind === "failed" ? "ISSUANCE_HELD" : null,
        approval_count: null, approvals_required: null,
      }];
    }) : [];
    return [...attempts, ...legacy].map(attempt => {
      const failed = attempt.result === "reverted";
      const scopeRefusal = failed && isScopeRefusal(attempt.reason_code);
      const scopes = scopeRefusal
        ? [...new Set(attempt.funded_programs?.map(program => grantScope(program, request.building_id)).filter(Boolean))].join(", ")
        : "";
      return {
        kind: "execution",
        transaction: attempt,
        failed,
        purpose: purposeOf(request),
        detail: `요청 #${request.read.request_id}`,
        conditions: <>
          {attempt.approval_count != null && attempt.approvals_required != null &&
            <ApprovalTag approvals={attempt.approval_count} required={attempt.approvals_required} warn={failed && !scopeRefusal} />}
          {scopeRefusal && <span className="tag" style={refusedTagStyle}>
            {`요청 ${paymentPurposeLabel(request.ref.purpose_code, true)}${scopes ? ` · 허용 ${scopes}` : ""}`}
          </span>}
        </>,
        amount: request.read.amount,
        movement: failed ? "이동 없음" : `→ ${request.ref.recipient_label}${request.ref.recipientBank ? ` · ${request.ref.recipientBank}` : ""}`,
        outcome: failed
          ? `실행 거부${attempt.reason_code ? ` · ${reasonLabel(attempt.reason_code)}` : ""}`
          : "지급 완료",
      };
    });
  });
  const unregisteredVendor = REJECT_SHORT.RECIPIENT_NOT_ALLOWED;
  const refusals = requestRefusals.map(refusal => ({
    kind: "refusal",
    transaction: refusal,
    failed: true,
    purpose: paymentPurposeLabel(refusal.purpose),
    detail: `${refusal.building} → ${unregisteredVendor}`,
    conditions: <span className="tag" style={refusedTagStyle}>등록 업체 아님</span>,
    amount: refusal.amount,
    movement: "이동 없음",
    outcome: `지급 요청 거부 · ${unregisteredVendor}`,
  }));
  const history = [...executions.reverse(), ...refusals].sort(({ transaction: a }, { transaction: b }) => {
    const time = a.block_timestamp != null && b.block_timestamp != null ? b.block_timestamp - a.block_timestamp : 0;
    return time || b.block - a.block;
  });
  if (!history.length) return null;

  return (
    <section data-execution-history aria-labelledby="payment-execution-history-title">
      <div className="flex items-center gap-2 border-y border-[var(--line2)] bg-[var(--line2)] px-5 py-2 text-xs text-[var(--ink2)]">
        <h3 id="payment-execution-history-title" className="font-semibold">실행 기록</h3>
        <span>거래마다 한 줄 · 최신 순</span>
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">시각</th>
            <th scope="col">요청</th>
            <th scope="col">실행 당시 조건</th>
            <th scope="col" className="n">금액</th>
            <th scope="col">결과</th>
            <th scope="col">거래</th>
          </tr>
        </thead>
        <tbody>
          {history.map(({ kind, transaction, failed, purpose, detail, conditions, amount, movement, outcome }, index) => {
            const { tx_hash, block_timestamp } = transaction;
            return (
              <tr key={tx_hash} data-attempt={failed ? "failed" : "succeeded"} data-request-refusal={kind === "refusal" ? true : undefined} style={failed ? { background: "#FFFBFB" } : undefined}>
                <td className="when">{mdhmTs(block_timestamp ?? null)}</td>
                <td>
                  <b>{purpose}</b>
                  <span className="sub">{detail}</span>
                </td>
                <td>{conditions}</td>
                <td className="n">
                  {failed
                    ? <s className="text-[var(--ink3)]">{won(amount)}원</s>
                    : <b>{won(amount)}원</b>}
                  <span className="sub">{movement}</span>
                </td>
                <td><Stt tone={failed ? "no" : "ok"} label={outcome} /></td>
                <td>
                  <div className="grid justify-items-start gap-1">
                    <span className="mono text-[var(--ink2)]" title={tx_hash}>{shortHash(tx_hash)}</span>
                    <PaymentExplorerLink hash={tx_hash} failed={failed} solid={index === 0} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function PaymentView() {
  const { payReqs, requestRefusals, jobs, execute, writesEnabled, wallets, retryOutcomes, voucherFor } = useBank();
  const [tab, setTab] = useState<"ready" | "paid">("ready");
  const [q, setQ] = useState("");
  const ready = payReqs.filter((r) => r.read.chain_status === "Ready" || canAttemptWithMissingApprovals(r));
  const paid = payReqs.filter((r) => r.read.chain_status === "Paid").sort((a, b) => (b.paidAt ?? 0) - (a.paidAt ?? 0));
  const rows = (tab === "ready" ? ready : paid).filter((r) => !q || r.building.includes(q.trim()));
  // 실행 대기 금액을 재원별로 (운영보전금은 지금 잔액으로 본 예상 차감)
  const readyBy = (fund: string) =>
    ready.reduce((s, r) => s + reqParts(r, wallets.find((w) => w.building_id === r.building_id)).filter((p) => p.fund === fund).reduce((a, p) => a + p.amount, 0), 0);
  // 지급 완료를 재원별로 (장부의 차감 내역)
  const paidBy = (fund: string) => paid.reduce((s, r) => s + r.split.filter((p) => p.fund === fund).reduce((a, p) => a + p.amount, 0), 0);
  const pg = usePaged(rows, 8);
  const grantScope: GrantScope = (program, buildingId) => {
    const scope = voucherFor(programKey(program), buildingId)?.scope;
    return scope ? SCOPE_LABEL[scope] ?? scope : undefined;
  };

  return (
    <>
      <section className="kpis">
        <Kpi label="실행 대기" value={ready.length} unit="건">
          <div className="s">사전 거절 {ready.filter((r) => r.rejected).length}건</div>
        </Kpi>
        <Kpi label="지급 완료" value={won(paid.reduce((s, r) => s + r.read.amount, 0))} unit="원">
          <div className="s">{paid.length}건</div>
          {(["parking_revenue", "operating_voucher", "incentive_voucher"] as const).map((f) => (
            <div key={f} className="s">
              {FUND_LABEL[f]} {won(paidBy(f))}
            </div>
          ))}
        </Kpi>
        <Kpi label="실행 대기 금액" value={won(ready.reduce((s, r) => s + r.read.amount, 0))} unit="원">
          {(["parking_revenue", "operating_voucher", "incentive_voucher"] as const).map((f) => (
            <div key={f} className="s">
              {FUND_LABEL[f]} {won(readyBy(f))}
              {f !== "parking_revenue" && readyBy(f) > 0 && <em className="est">예상</em>}
            </div>
          ))}
        </Kpi>
      </section>

      <section className="card big">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>지급 실행</h2>
            <Source kind="chain" />
          </div>
          <Tabs
            tabs={[
              { key: "ready", label: "실행 대기", n: ready.length },
              { key: "paid", label: "지급 완료", n: paid.length },
            ]}
            value={tab}
            onChange={setTab}
          />
        </div>
        <div className="flex items-center gap-2 border-b border-[var(--line2)] px-5 py-3 text-[12px] text-[var(--ink3)]">
          <span className="ml-auto">
            <Search value={q} onChange={setQ} placeholder="고객 검색" />
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>요청</th>
              <th>고객</th>
              <th>근거</th>
              <th className="n">금액</th>
              <th>상태</th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((r) => {
              const job = jobs[`pay:${r.key}`];
              const rejected = !job && !!r.rejected;
              const execution = r.read.execution_event;
              const estimate = isEstimate(r);
              return (
                <tr key={r.key} data-payment-request={r.key} style={rejected ? { background: "#FFFBFB" } : undefined}>
                  <td>
                    <b>{purposeOf(r)}</b>
                    <span className="sub">
                      요청 #{r.read.request_id} · {mdhm(r.ref.created_at)}
                    </span>
                  </td>
                  <td>
                    {r.building}
                    <span className="sub">→ {r.ref.recipient_label}{r.ref.recipientBank ? ` · ${r.ref.recipientBank}` : ""}</span>
                  </td>
                  <td>
                    <ApprovalTag approvals={r.read.approvals} required={r.read.approvals_required} />
                    {r.read.service_confirmed && <span className="tag">용역 확인</span>}
                  </td>
                  <td className="n">
                    <b style={rejected ? { color: "var(--ink3)", textDecoration: "line-through" } : undefined}>{won(r.read.amount)}원</b>
                    <MoneyLines
                      parts={reqParts(r, wallets.find((w) => w.building_id === r.building_id))}
                      estimate={estimate}
                      scopes={estimate ? { operating_voucher: grantScope(0, r.building_id), incentive_voucher: grantScope(1, r.building_id) } : undefined}
                    />
                  </td>
                  <td>
                    <div className="flex items-center justify-between gap-2">
                      <PayStatus r={r} job={tab === "ready" ? job : undefined} showExecutionResult={false} />
                      {tab === "ready" && <JobButton label="지급 실행" job={job} quiet writesEnabled={writesEnabled} onClick={() => execute(r)} />}
                    </div>
                    {tab === "paid" && execution && <div className="mt-1"><Tx hash={execution.tx_hash} /></div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <Empty>{tab === "ready" ? "처리할 건 없음" : "내역 없음"}</Empty>}
        <Pager {...pg} left={`총 ${rows.length}건 · ${footNote(writesEnabled)}`} />
        <PaymentExecutionHistory requests={payReqs} requestRefusals={requestRefusals} retryOutcomes={retryOutcomes} grantScope={grantScope} />
      </section>
    </>
  );
}

