"use client";

import { PLATFORM_NAME } from "../../../../../shared/deployment";
import { useState } from "react";
import { amountText } from "@/lib/labels";
import { useApiMode } from "@/lib/use-api-mode";
import { useDeployment } from "@/lib/use-deployment";
import { ChainReference, Empty, FieldError, JobButton, JobLine, Kpi, Pager, Source, Spinner, Tx, WritesOff, usePaged } from "@/components/common";
import { isRunning, type UiJob } from "@/lib/jobs";
import { PROGRAM_LABEL, RECORD_FIELDS, mdhm, pct, periodLabel, shortHash, won } from "@/lib/labels";
import { useMiyuol, type RecordItem, type SettleItem } from "@/lib/miyuol-store";
import { Badge, EvidenceInput, OpenDays, evidenceOk, failed, recordBadge, settleBadge } from "./parts";

const MOCK_OK = "기관 역할 모의 승인";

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

// 상태 칸: 배지. 마지막 시도가 거절됐으면 Job 결과
function StateCell({ badge, job }: { badge: Parameters<typeof Badge>[0]["k"]; job?: UiJob }) {
  return failed(job) ? <JobLine j={job!} /> : <Badge k={badge} />;
}

// ───────── 월말 정산 ─────────
export function SettlementView() {
  const real = useApiMode() === "http";
  const { deployment } = useDeployment();
  const settlementBank = deployment?.banks.find(bank => bank.id === "bankB" && bank.role.includes("정산"));
  const { settles, jobs, writesEnabled, pick, setPick, submitSettle, settlePhase, settleAt, demoPeriod } = useMiyuol();
  const todo = settles.filter((s) => ["todo", "running"].includes(settlePhase(s)));
  // 제출한 정산은 최근 제출이 위
  const sent = settles.filter((s) => ["waiting", "closed"].includes(settlePhase(s))).sort((a, b) => (Date.parse(settleAt(b) ?? "") || 0) - (Date.parse(settleAt(a) ?? "") || 0));
  const [tab, setTab] = useState<"todo" | "sent">(todo.length ? "todo" : "sent");
  const rows = tab === "todo" ? todo : sent;
  const pg = usePaged(rows, 8);
  const sel = settles.find((s) => s.key === pick.settle) ?? todo[0] ?? settles.find(s => s.read?.settlement_evidence) ?? settles[0] ?? null;
  const count = (k: string) => sent.filter((s) => settleBadge(s) === k).length;

  return (
    <>
      <p>이용자 → PG → {PLATFORM_NAME}{settlementBank && ` (${settlementBank.name} 정산)`} → 건물 지갑 → 업체</p>
      {real && <SubmissionForm kind="settlement" />}
      <section className="kpis">
        <Kpi label="제출 대기" value={todo.length} unit="건" />
        <Kpi label="제출 완료" value={sent.length} unit="건">
          <div className="s">
            입금 확인 대기 {count("입금 확인 대기")} · 전환 대기 {count("전환 대기")} · 전환 완료 {count("전환 완료")}
          </div>
        </Kpi>
        <Kpi label="건물 몫 합계" value={won(settles.reduce((a, s) => a + s.src.building_amount, 0))} unit="원">
          <div className="s">{settles.length}건</div>
        </Kpi>
      </section>

      <div className="grid grid-cols-[1.5fr_1fr] items-start gap-4">
        <section className="card">
          <div className="ch">
            <div className="flex items-center gap-3">
              <h2>{periodLabel(sel?.src.period ?? (real ? demoPeriod : 202610))} 정산</h2>
              <Source kind="chain" />
            </div>
            <Tabs
              tabs={[
                { key: "todo", label: "제출 전", n: todo.length },
                { key: "sent", label: "제출 완료", n: sent.length },
              ]}
              value={tab}
              onChange={setTab}
            />
          </div>
          <table className="tight">
            <thead>
              <tr>
                <th>정산 ID</th>
                <th>건물</th>
                <th className="n">총액</th>
                <th className="n">건물 몫</th>
                <th>제출</th>
                <th>상태</th>
              </tr>
            </thead>
            <tbody>
              {pg.slice.map((s) => {
                const at = settleAt(s);
                return (
                  <tr key={s.key} className={`pick ${sel?.key === s.key ? "on" : ""}`} onClick={() => setPick((p) => ({ ...p, settle: s.key }))}>
                    <td>
                      <span className="mono">{s.src.settlement_id}</span>
                    </td>
                    <td>
                      {s.building}
                      <span className="sub">{s.dong}</span>
                    </td>
                    <td className="n">{amountText(s.src.gross_amount)}</td>
                    <td className="n">
                      <b>{won(s.src.building_amount)}원</b>
                    </td>
                    <td>{at ? mdhm(at) : <span className="text-[var(--ink3)]">—</span>}</td>
                    <td>
                      <StateCell badge={settleBadge(s, jobs[s.key])} job={jobs[s.key]} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty>{tab === "todo" ? "처리할 건 없음" : "내역 없음"}</Empty>}
          <Pager {...pg} />
        </section>

        {sel ? (
          <SettlePanel
            key={sel.key}
            s={sel}
            job={jobs[sel.key]}
            writesEnabled={writesEnabled}
            onSubmit={(input) => {
              setPick((p) => ({ ...p, settle: sel.key }));
              submitSettle(sel, input);
            }}
          />
        ) : (
          <section className="card">
            <Empty>내역 없음</Empty>
          </section>
        )}
      </div>
    </>
  );
}

function SettlePanel({
  s,
  job,
  writesEnabled,
  onSubmit,
}: {
  s: SettleItem;
  job?: UiJob;
  writesEnabled: boolean;
  onSubmit: (input: { settlement_id: string; period: number; evidence: string }) => void;
}) {
  const x = s.src;
  const [sid, setSid] = useState(x.settlement_id);
  const [period, setPeriod] = useState(x.period);
  const real = useApiMode() === "http";
  const [evidence, setEvidence] = useState("");
  const badge = settleBadge(s, job);
  const tx = s.read?.submission_event?.tx_hash ?? null;
  const sidOk = sid.length > 0 && new TextEncoder().encode(sid).length <= 32;
  // 제출 확정 뒤에는 제출한 값으로 읽기 전용
  const done = badge !== "제출 전" && badge !== "처리 중";
  const shown = done && s.read ? { sid: s.read.record.settlement_id, period: s.read.record.period, evidence: s.read.record.source_reference ?? "" } : { sid, period, evidence };

  return (
    <section className="card panel">
      <div className="dh">
        <span className="sub" style={{ marginTop: 0 }}>
          {[s.dong, periodLabel(x.period)].filter(Boolean).join(" · ")}
        </span>
        <h3>{s.building}</h3>
        {s.read?.settlement_evidence && s.read.tx_hash && <span className="sub">정산 증빙 · <Tx hash={s.read.tx_hash} /></span>}
      </div>

      <table className="stmt">
        <tbody>
          <tr>
            <td>주차 결제 총액</td>
            <td className="n">{amountText(x.gross_amount)}</td>
          </tr>
          <tr>
            <td>PG 수수료{x.pg_fee != null && !!x.gross_amount ? ` (${pct(x.pg_fee / x.gross_amount)}%)` : ""}</td>
            <td className="n">{x.pg_fee == null ? "—" : `−${amountText(x.pg_fee)}`}</td>
          </tr>
          <tr className="net">
            <td>순액</td>
            <td className="n">{amountText(x.net_amount)}</td>
          </tr>
          <tr className="bld">
            <td>건물 몫{x.net_amount ? ` (${pct(x.building_amount / x.net_amount)}%)` : ""}</td>
            <td className="n">{won(x.building_amount)}원</td>
          </tr>
          <tr>
            <td>플랫폼 몫{x.operator_amount != null && x.net_amount ? ` (${pct(x.operator_amount / x.net_amount)}%)` : ""}</td>
            <td className="n">{amountText(x.operator_amount)}</td>
          </tr>
        </tbody>
      </table>

      <div className="fgrid">
        <span className="req">정산 ID</span>
        <input className={`inp mono ${sidOk || done ? "" : "bad"}`} value={shown.sid} readOnly={done} onChange={(e) => setSid(e.target.value.trim())} spellCheck={false} aria-label="정산 ID" />
        {!sidOk && !done && <FieldError>1~32바이트</FieldError>}
        <span className="req">기간</span>
        <span className="sel full">
          <select value={shown.period ?? ""} disabled={done} onChange={(e) => setPeriod(Number(e.target.value))} aria-label="기간">
            <option value={x.period ?? ""}>{periodLabel(x.period)}</option>
          </select>
          <i>▾</i>
        </span>
        <span className="req">근거 ID</span>
        <EvidenceInput value={shown.evidence} onChange={setEvidence} placeholder={real ? "근거 기록 없음" : "demo-parking-oct"} readOnly={done} />
        {!done && !evidenceOk(evidence) && <FieldError>영문·숫자·_.:- 1~128자</FieldError>}
      </div>

      {done && (
        <div className="pstate">
          <Badge k={badge} />
          {tx && <Tx hash={tx} />}
        </div>
      )}

      <div className="prow">
        <span className="text-[12px] text-[var(--ink3)]">{MOCK_OK}</span>
        <JobButton label={done ? "제출 완료" : "정산 제출"} job={job} writesEnabled={writesEnabled} disabled={done || !period || !sidOk || !evidenceOk(evidence)} onClick={() => period && onSubmit({ settlement_id: sid, period, evidence })} />
      </div>
    </section>
  );
}

// ───────── 실적 제출 ─────────
export function RecordView() {
  const real = useApiMode() === "http";
  const { records, jobs, writesEnabled, pick, setPick, submitRec, submitRecords, bulkRunning, recordPhase, recordAt, demoPeriod } = useMiyuol();
  const todo = records.filter((r) => ["todo", "running"].includes(recordPhase(r)));
  const sent = records.filter((r) => ["waiting", "closed"].includes(recordPhase(r))).sort((a, b) => (Date.parse(recordAt(b) ?? "") || 0) - (Date.parse(recordAt(a) ?? "") || 0));
  const [tab, setTab] = useState<"todo" | "sent">(todo.length ? "todo" : "sent");
  const rows = tab === "todo" ? todo : sent;
  const pg = usePaged(rows, 8);
  const sel = records.find((r) => r.key === pick.record) ?? todo[0] ?? records[0] ?? null;

  // 체크박스: 아직 제출 안 했고 처리 중이 아닌 건만
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const selectable = rows.filter((r) => recordPhase(r) === "todo");
  const chosen = selectable.filter((r) => checked.has(r.key));
  const allOn = selectable.length > 0 && chosen.length === selectable.length;
  const toggle = (key: string) =>
    setChecked((c) => {
      const n = new Set(c);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const by = (xs: RecordItem[], p: "op" | "inc") => xs.filter((r) => r.program === p).length;
  const waiting = sent.filter((r) => recordPhase(r) === "waiting").length;

  return (
    <>
      {real && <SubmissionForm kind="record" />}
      <section className="kpis">
        <Kpi label="제출 대기" value={todo.length} unit="건">
          <div className="s">
            운영보전금 {by(todo, "op")} · 인센티브 {by(todo, "inc")}
          </div>
        </Kpi>
        <Kpi label="심사 대기" value={waiting} unit="건" />
        <Kpi label="제출 완료" value={`${sent.length} / ${records.length}`} unit="건">
          <div className="s">
            운영보전금 {by(sent, "op")} · 인센티브 {by(sent, "inc")}
          </div>
        </Kpi>
      </section>

      <div className="grid grid-cols-[1.5fr_1fr] items-start gap-4">
        <section className="card">
          <div className="ch">
            <div className="flex items-center gap-3">
              <h2>{periodLabel(sel?.src.period ?? (real ? demoPeriod : 202610))} 실적</h2>
              <Source kind="chain" />
            </div>
            <Tabs
              tabs={[
                { key: "todo", label: "제출 전", n: todo.length },
                { key: "sent", label: "제출 완료", n: sent.length },
              ]}
              value={tab}
              onChange={setTab}
            />
          </div>
          <table className="tight">
            <thead>
              <tr>
                <th className="ck">
                  <input type="checkbox" checked={allOn} disabled={!selectable.length} onChange={() => setChecked(allOn ? new Set() : new Set(selectable.map((r) => r.key)))} aria-label="전체 선택" />
                </th>
                <th>건물</th>
                <th>사업</th>
                <th>실적</th>
                <th>상태</th>
                <th className="n">{MOCK_OK}</th>
              </tr>
            </thead>
            <tbody>
              {pg.slice.map((r) => {
                const job = jobs[r.key];
                const can = recordPhase(r) === "todo";
                return (
                  <tr key={r.key} className={`pick ${sel?.key === r.key ? "on" : ""}`} onClick={() => setPick((p) => ({ ...p, record: r.key }))}>
                    <td className="ck" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={can && checked.has(r.key)} disabled={!can} onChange={() => toggle(r.key)} aria-label={`${r.building} ${PROGRAM_LABEL[r.program]} 선택`} />
                    </td>
                    <td>
                      {r.building}
                      <span className="sub">{r.dong}</span>
                    </td>
                    <td>{PROGRAM_LABEL[r.program]}</td>
                    <td>
                      <b>
                        {r.src.first} / {r.src.second}면
                      </b>
                    </td>
                    <td>
                      <StateCell badge={recordBadge(r, job)} job={job} />
                    </td>
                    <td className="n">{can && <JobButton label="제출" job={job} quiet writesEnabled={writesEnabled} onClick={() => submitRec(r, r.src.evidence_reference)} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty>{tab === "todo" ? "처리할 건 없음" : "내역 없음"}</Empty>}
          <div className="flex items-center justify-between border-t border-[var(--line2)] pr-5">
            <Pager {...pg} />
            {tab === "todo" && (
              <span className="flex items-center gap-3">
                <span className="text-[12px] text-[var(--ink3)]">{writesEnabled ? MOCK_OK : <WritesOff />}</span>
                <button
                  className="btn"
                  disabled={!chosen.length || bulkRunning || !writesEnabled}
                  onClick={() => {
                    submitRecords(chosen);
                    setChecked(new Set());
                  }}
                >
                  {bulkRunning && <Spinner />}
                  선택 {chosen.length}건 제출
                </button>
              </span>
            )}
          </div>
        </section>

        {sel ? (
          <RecordPanel
            key={sel.key}
            r={sel}
            job={jobs[sel.key]}
            writesEnabled={writesEnabled}
            onSubmit={(v) => {
              setPick((p) => ({ ...p, record: sel.key }));
              submitRec(sel, v);
            }}
          />
        ) : (
          <section className="card">
            <Empty>내역 없음</Empty>
          </section>
        )}
      </div>
    </>
  );
}

function SubmissionForm({ kind }: { kind: "settlement" | "record" }) {
  const { buildings, demoPeriod, writesEnabled, jobs, submitManual } = useMiyuol();
  const { deployment } = useDeployment();
  const settlement = kind === "settlement";
  const building = settlement
    ? buildings.find(item => item.building_id === deployment?.default_building_id) ?? buildings[0]
    : buildings[0];
  const [open, setOpen] = useState(false);
  const [id, setId] = useState("");
  const [period, setPeriod] = useState(demoPeriod);
  const [evidence, setEvidence] = useState("");
  const [amount, setAmount] = useState("");
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [program, setProgram] = useState<0 | 1>(0);
  if (!building) return null;
  const fields = RECORD_FIELDS[program === 0 ? "op" : "inc"];
  const validCount = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
  const validPeriod = period >= 197002 && period <= demoPeriod && period % 100 >= 1 && period % 100 <= 12;
  const valid = validPeriod && evidenceOk(evidence) && (settlement
    ? id.trim().length > 0 && new TextEncoder().encode(id.trim()).length <= 32 && validCount(amount) && Number(amount) > 0
    : validCount(first) && validCount(second));
  const key = settlement ? `settle:${id.trim()}` : `rec:${building.building_id}:${program}:${period}`;
  const job = jobs[key];
  const pending = isRunning(job);
  const canSubmit = valid && writesEnabled && !pending && job?.status !== "CONFIRMED";
  const title = settlement ? "새 정산 제출" : "새 실적 제출";
  return (
    <details className="card" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="ch"><h2>{title}</h2></summary>
      <form className="px-5 pb-5" onSubmit={event => {
        event.preventDefault();
        if (!canSubmit) return;
        const proof = evidence ? { evidence_reference: evidence } : {};
        void submitManual(key, building.building_id, settlement
          ? { settlement_id: id.trim(), period, gross_amount: Number(amount), ...proof }
          : { building_wallet: building.building_wallet, program, period, first: Number(first), second: Number(second), ...proof });
      }}>
        <p className="sub">{building.name} · 플랫폼 원천 자료의 값과 근거 ID를 입력하세요.</p>
        <fieldset className="flex flex-wrap items-end gap-3 py-3" disabled={pending}>
          <label className="fl">기간 (YYYYMM)<input className="inp" type="number" value={period || ""} onChange={event => setPeriod(Number(event.target.value))} /></label>
          {settlement ? <>
            <label className="fl">정산 ID<input className="inp" value={id} onChange={event => setId(event.target.value)} /></label>
            <label className="fl">주차 결제 총액<input className="inp" inputMode="numeric" value={amount} onChange={event => setAmount(event.target.value)} /></label>
          </> : <>
            <label className="fl">사업<select className="inp" value={program} onChange={event => setProgram(event.target.value === "0" ? 0 : 1)}>
              <option value={0}>{PROGRAM_LABEL.op}</option><option value={1}>{PROGRAM_LABEL.inc}</option>
            </select></label>
            <label className="fl">{fields[0]}<input className="inp" inputMode="numeric" value={first} onChange={event => setFirst(event.target.value)} /></label>
            <label className="fl">{fields[1]}<input className="inp" inputMode="numeric" value={second} onChange={event => setSecond(event.target.value)} /></label>
          </>}
          <label className="fl">근거 ID<EvidenceInput value={evidence} onChange={setEvidence} placeholder="원천 자료 참조" /></label>
        </fieldset>
        <div className="prow">
          {job ? <JobLine j={job} /> : !writesEnabled && <WritesOff />}
          <button className="btn" type="submit" disabled={!canSubmit}>{settlement ? "정산 제출" : title}</button>
        </div>
      </form>
    </details>
  );
}

function RecordPanel({ r, job, writesEnabled, onSubmit }: { r: RecordItem; job?: UiJob; writesEnabled: boolean; onSubmit: (evidence: string) => void }) {
  const [a, b] = RECORD_FIELDS[r.program];
  const [evidence, setEvidence] = useState(r.src.evidence_reference);
  const badge = recordBadge(r, job);
  const submitted = r.claim.status !== "Missing";
  const tx = r.jobs.find((j) => j.action === "submit_record" && j.status === "CONFIRMED")?.tx_hash ?? null;

  return (
    <section className="card panel">
      <div className="dh">
        <span className="sub" style={{ marginTop: 0 }}>
          {r.dong} · {PROGRAM_LABEL[r.program]}
        </span>
        <h3>{r.building}</h3>
      </div>

      <table className="stmt">
        <tbody>
          <tr>
            <td>{a}</td>
            <td className="n">{r.src.first}면</td>
          </tr>
          <tr>
            <td>{b}</td>
            <td className="n">{r.src.second}면</td>
          </tr>
          <tr>
            <td>기간</td>
            <td className="n">{periodLabel(r.src.period)}</td>
          </tr>
          <tr>
            <td>공동 지갑</td>
            <td className="n mono"><ChainReference>{shortHash(r.src.building_wallet)}</ChainReference></td>
          </tr>
        </tbody>
      </table>

      <div className="dsec" style={{ marginBottom: 8 }}>
        일별 개방 기록
      </div>
      {r.days ? <OpenDays days={r.days} period={r.src.period} /> : <span className="text-[var(--ink3)]">—</span>}

      <div className="fgrid">
        <span>근거 ID</span>
        <EvidenceInput value={evidence} onChange={setEvidence} placeholder={r.src.evidence_reference} />
        {!evidenceOk(evidence) && <FieldError>영문·숫자·_.:- 1~128자</FieldError>}
      </div>

      {submitted && badge !== "처리 중" && (
        <div className="pstate">
          <Badge k={badge} />
          {tx && <Tx hash={tx} />}
        </div>
      )}

      <div className="prow">
        <span className="text-[12px] text-[var(--ink3)]">{MOCK_OK}</span>
        <JobButton label="실적 제출" job={job} writesEnabled={writesEnabled} disabled={submitted || !evidenceOk(evidence)} onClick={() => onSubmit(evidence)} />
      </div>
    </section>
  );
}
