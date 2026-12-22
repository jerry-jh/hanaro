"use client";

import { PLATFORM_NAME, PLATFORM_SHORT_NAME } from "../../../../../shared/deployment";
import SupportOutcomes from "./SupportOutcomes";
import { useState } from "react";
import { getRecordEvidence } from "@/lib/api";
import { ChainReference } from "@/components/common";
import { Action, declined, Drawer, Empty, Fold, Kpi, Pager, Perf, Search, Source, Spinner, Status, Tx, WritesOff, amountNote, decidedText, ruleText, usageRate, usePaged } from "@/components/ui";
import { TABS, inTab, isPending, type Tab } from "@/components/views/DashboardView";
import {
  BUDGET_SOURCE,
  CLAIM_STATUS_LABEL,
  DONGS,
  MONEY,
  PROGRAM_ID,
  PROGRAM_LABEL,
  REASON_LABEL,
  REVIEW_DEADLINE,
  REVIEW_PERIOD,
  SCOPE_LABEL,
  SUPPORT_LABEL,
  VOUCHER_RULE,
  monthOf,
  periodLabel,
  pct,
  reasonLabel,
  shortHash,
  won,
  ymd,
  type Dong,
  type Program,
} from "@/lib/labels";
import { useDistrict, type Review } from "@/lib/store";

export default function ProgramView({ program }: { program: Program }) {
  const { reviews, claims, buildings, approveMany, bulkRunning, writesEnabled, rules, voucher, voucherFor, entries, memos, periods, reviewPeriod, real } = useDistrict();
  const [selectedPeriod, setSelectedPeriod] = useState<number | null>(null);
  const period = selectedPeriod ?? reviewPeriod;
  const terms = real ? voucherFor(program) : voucher;
  const [dong, setDong] = useState<Dong | null>(null);
  const [tab, setTab] = useState<Tab>("pending");
  const [picked, setPicked] = useState<string | null>(null);
  const copy =
    program === "op"
      ? { rule: `개방 ${rules.op.minOpen}면 이상 한 달 유지`, formula: `개방 면수 × ${won(rules.op.perSpace)}원`, fail: "보류", failCode: "CAPACITY_REDUCED" }
      : { rule: `사용 실적 ${pct(rules.inc.threshold)}% 이상`, formula: `판매 면수 × ${won(rules.inc.perSold)}원`, fail: "반려", failCode: "USAGE_BELOW_THRESHOLD" };

  const dongs = DONGS.filter(d => !real || buildings.some(building => building.dong === d));
  const all = (real ? claims.filter(r => r.period === period) : reviews).filter((r) => r.program === program);
  // 이 사업 청구가 없는 건물: 운영보전금은 관리비 차감 건물 + 미유올 미제출, 인센티브는 미제출
  const excluded = buildings.filter((b) => !all.some((r) => r.building_id === b.building_id));
  const mgmt = program === "op" ? excluded.filter((b) => b.support.support_mode === "management_fee") : [];
  const notYet = excluded.filter((b) => !mgmt.includes(b));
  const [q, setQ] = useState("");
  const inDong = all.filter((r) => (!dong || r.dong === dong) && (!q || r.building.includes(q.trim())));
  const rows = inDong.filter((r) => inTab(r, tab));
  const bulk = inDong.filter((r) => inTab(r, "met"));
  const sel = all.find((r) => r.id === picked) ?? null;
  const pg = usePaged(rows);

  const approved = all.filter((r) => r.status === "Approved" || r.status === "Issued");
  const pending = all.filter(isPending);
  const history = (r: Review) =>
    periods.map((p) => claims.find((c) => c.building_id === r.building_id && c.program === r.program && c.period === p)).filter((c): c is Review => !!c);
  const metOf = (c: Review) => (c.period === period ? c.met : c.status === "Approved" || c.status === "Issued");

  return (
    <>
      <SupportOutcomes program={PROGRAM_ID[program]} />
      <section className="kpis">
        <Kpi label="처리 대기" value={pending.length} unit="건">
          <div className="s">
            기준 충족 {pending.filter((r) => r.met).length} · 기준 미달 {pending.filter((r) => !r.met).length}
          </div>
        </Kpi>
        <Kpi label={`${monthOf(period)}월 승인`} value={won(approved.reduce((s, r) => s + r.amount, 0))} unit="원">
          <div className="s">{MONEY[program]}</div>
          <div className="s">발행 대기 {all.filter((r) => r.status === "Approved").length}건</div>
        </Kpi>
        <Kpi label={`${monthOf(period)}월 실적 제출`} value={all.length} unit="곳">
          {(mgmt.length > 0 || notYet.length > 0) && (
            <div className="s">
              {[mgmt.length ? `${SUPPORT_LABEL.mgmt} ${mgmt.length}곳` : "", notYet.length ? `미제출 ${notYet.length}곳` : ""].filter(Boolean).join(" · ")}
            </div>
          )}
        </Kpi>
      </section>

      <Fold title="지급 기준" summary={`${copy.rule} · ${copy.formula}`}>
        <div className="rules">
          <div>
            <span>기준 미달</span>
            <b>
              {copy.fail} <em className="mono">{copy.failCode}</em>
            </b>
          </div>
          <div>
            <span>재원</span>
            <b>{BUDGET_SOURCE[program]}</b>
          </div>
          <div>
            <span>지급 방식</span>
            <b>{MONEY[program]}</b>
          </div>
          <div>
            <span>쓸 수 있는 곳</span>
            <b>{SCOPE_LABEL[terms.scope] ?? terms.scope}</b>
          </div>
          <div>
            <span>사용 기한</span>
            <b>{terms.expiry ? ymd(terms.expiry) : "—"}</b>
          </div>
        </div>
      </Fold>

      <section className="card big">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>{monthOf(period)}월 심사</h2>
            {!real && <span className="text-[12px] text-[var(--ink3)]">심사 기한 {REVIEW_DEADLINE}</span>}
            <Source kind="chain" />
          {real && <label className="sel"><select aria-label="심사 월" value={period} onChange={event => { setSelectedPeriod(Number(event.target.value)); setPicked(null); }}>
            {periods.map(p => <option key={p} value={p}>{periodLabel(p)}</option>)}
          </select></label>}
          </div>
          <div className="t">
            {TABS.map((t) => (
              <button key={t.key} className={`tab ${tab === t.key ? "on" : ""}`} onClick={() => setTab(t.key)}>
                {t.label} {inDong.filter((r) => inTab(r, t.key)).length}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-[var(--line2)] px-5 py-3">
          {dongs.length > 0 && (
            <button className={`chip ${dong === null ? "on" : ""}`} onClick={() => setDong(null)}>
              전체 {all.filter((r) => inTab(r, tab)).length}
            </button>
          )}
          {dongs.map((d) => (
            <button key={d} className={`chip ${dong === d ? "on" : ""}`} onClick={() => setDong(dong === d ? null : d)}>
              {d} {all.filter((r) => r.dong === d && inTab(r, tab)).length}
            </button>
          ))}
          <span className="ml-auto">
            <Search value={q} onChange={setQ} />
          </span>
        </div>
        <table className="prog">
          <thead>
            <tr>
              <th>건물</th>
              <th>{monthOf(period)}월 실적</th>
              <th>{real ? "이전 실적" : "5~10월"}</th>
              <th>판정</th>
              <th className="n">지급액</th>
              <th className="n">기관 역할 모의 승인</th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((r) => (
              <tr key={r.id} className={`pick ${picked === r.id ? "on" : ""}`} onClick={() => setPicked(r.id)}>
                <td>
                  {r.building}
                  <span className="sub">{r.dong}</span>
                </td>
                <td>
                  <Perf r={r} />
                </td>
                <td>
                  <Dots items={history(r).map((c) => ({ period: c.period, met: metOf(c) }))} />
                </td>
                <td>
                  <span className={`judge ${r.met ? "ok" : "no"}`}>{r.met ? "기준 충족" : "기준 미달"}</span>
                  {real && r.met && r.status === "Recorded" && <span className="sub">승인 대기</span>}
                </td>
                <td className="n">
                  <b>{won(r.amount)}원</b>
                  <span className="sub">{amountNote(r, rules)}</span>
                </td>
                <td className="n">
                  <Action r={r} short />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>{q ? `'${q}' 검색 결과 없음` : tab === "done" ? "내역 없음" : "처리할 건 없음"}</Empty>}
        <div className="flex items-center justify-between border-t border-[var(--line2)] pr-5">
          <Pager {...pg} left={rows.length ? `총 ${rows.length}건` : " "} />
          <span className="flex items-center gap-3">
            {!writesEnabled && <WritesOff />}
            <button className="btn o" disabled={!bulk.length || bulkRunning || !writesEnabled} onClick={() => approveMany(bulk)}>
              {bulkRunning && <Spinner />}
              기준 충족 {bulk.length}건 일괄 승인
            </button>
          </span>
        </div>
      </section>

      <Drawer open={!!sel} onClose={() => setPicked(null)}>
        {sel && detail(sel)}
      </Drawer>
    </>
  );

  function detail(r: Review) {
    const h = history(r);
    const b = buildings.find((x) => x.building_id === r.building_id);
    const evidence = getRecordEvidence(r.building_id, PROGRAM_ID[r.program], r.period);
    const issueTx = entries.find((e) => e.building_id === r.building_id && e.effect === "issue" && e.program === PROGRAM_ID[r.program] && e.period === r.period)?.tx_hash;
    const memo = memos[r.id];
    return (
      <>
        <div className="dh">
          <span className="sub" style={{ marginTop: 0 }}>
            {r.dong} · {PROGRAM_LABEL[r.program]}
          </span>
          <h3>{r.building}</h3>
        </div>

        <div className="dnum">
          <b>{won(r.amount)}원</b>
          <span className={`judge ${r.met ? "ok" : "no"}`}>{r.met ? "기준 충족" : "기준 미달"}</span>
          <span className="sub">
            {r.met ? `${amountNote(r, rules)} · ${MONEY[r.program]}` : reasonLabel(r.eligibilityError ?? r.autoReason)}
          </span>
        </div>

        <dl className="dl">
          <dt>지원 방식</dt>
          <dd>{real ? SUPPORT_LABEL[b?.support.support_mode ?? ""] ?? "체인 기록 없음" : SUPPORT_LABEL[b?.support.support_mode === "management_fee" ? "mgmt" : "op"]}</dd>
          <dt>제출</dt>
          <dd>{PLATFORM_NAME} · {monthOf(r.period)}월 실적</dd>
          <dt>월초 개방</dt>
          <dd>{r.openStart}면</dd>
          {r.program === "op" ? (
            <>
              <dt>월중 최소 개방</dt>
              <dd style={{ color: r.met ? undefined : "var(--red)" }}>{r.openMin}면</dd>
            </>
          ) : (
            <>
              <dt>판매 면수</dt>
              <dd>{r.sold}면</dd>
              <dt>사용 실적</dt>
              <dd style={{ color: r.met ? undefined : "var(--red)" }}>
                {r.sold} ÷ {r.openStart} = {pct(usageRate(r))}%
              </dd>
            </>
          )}
          <dt>지급 기준</dt>
          <dd>{ruleText(r, rules)}</dd>
        </dl>

        <div className="dsec">{PLATFORM_SHORT_NAME} 증빙</div>
        {evidence ? (
          <>
            <div className="text-[12px] text-[var(--ink2)]">일별 개방 면수 · 기준 {rules.op.minOpen}면</div>
            <Evidence days={evidence} max={Math.max(r.openStart, rules.op.minOpen)} min={rules.op.minOpen} />
          </>
        ) : (
          <div className="text-[12px] text-[var(--ink2)]">
            {r.program === "inc" ? `월정액 판매 ${r.sold}면 · 개방 ${r.openStart}면` : "내역 없음"}
          </div>
        )}
        <dl className="dl" style={{ marginTop: 8 }}>
          <dt>증빙 참조</dt>
          <dd>
            <span className="mono">{r.evidenceRef ?? "—"}</span>
          </dd>
        </dl>

        {(r.status === "Approved" || r.status === "Issued") && (
          <>
            <div className="dsec">운영보전금 발행</div>
            <dl className="dl">
              <dt>상태</dt>
              <dd>{r.status === "Issued" ? `발행 완료 · ${won(r.issued)}원` : "발행 대기"}</dd>
              <dt>청구 참조</dt>
              <dd className="mono">{r.claimId ? <ChainReference>{`${shortHash(r.claimId.split(":")[0])}:${r.claimId.split(":").slice(1).join(":")}`}</ChainReference> : "—"}</dd>
              <dt>허용 범위</dt>
              <dd>{SCOPE_LABEL[terms.scope] ?? terms.scope}</dd>
              <dt>기한</dt>
              <dd>{terms.expiry ? ymd(terms.expiry) : "—"}</dd>
              <dt>반납 지갑</dt>
              <dd>{VOUCHER_RULE.returnTo}</dd>
              <dt>발행 해시</dt>
              <dd>{issueTx ? <Tx hash={issueTx} /> : <span className="text-[var(--ink3)]">—</span>}</dd>
            </dl>
          </>
        )}

        <div className="dsec">월별 이력</div>
        <div className="hist">
          {h.map((c) => {
            const done = c.status === "Approved" || c.status === "Issued";
            return (
              <div key={c.period}>
                <span>{monthOf(c.period)}월</span>
                <span className={c.status === "Recorded" ? "" : done ? "ok" : "no"}>
                  {c.status === "Recorded" ? "대기" : done ? "승인" : c.status === "Held" ? "보류" : "반려"}
                </span>
                <span>{c.reasonCode ? REASON_LABEL[c.reasonCode] : c.status === "Issued" ? CLAIM_STATUS_LABEL.Issued : c.status === "Approved" ? "발행 대기" : ""}</span>
                <b>{won(c.issued || (done ? c.amount : 0))}원</b>
              </div>
            );
          })}
        </div>
        <div className="sub" style={{ marginTop: 8 }}>
          충족 {h.filter(metOf).length} / {h.length}개월
        </div>
        <div className="act">
        {r.status === "Recorded" ? (
          <>
            <span className="text-[12px] text-[var(--ink3)]">기관 역할 모의 승인</span>
            <Action r={r} />
          </>
        ) : (
          <div className="w-full">
            <div>
              <Status status={r.status} />
              <span className="sub mono">
                {r.reasonCode ? REASON_LABEL[r.reasonCode] : r.decided?.tx && <ChainReference>{shortHash(r.decided.tx)}</ChainReference>}
              </span>
              {declined(r) && <span className="sub">예산 잔액 불변</span>}
            </div>
            {memo && <div className="memo">{memo}</div>}
            <div className="sub" style={{ marginTop: 8 }}>
              {decidedText(r)}
            </div>
          </div>
        )}
        </div>

      </>
    );
  }
}

function Evidence({ days, max, min }: { days: number[]; max: number; min: number }) {
  return (
    <>
      <div className="ev">
        <span className="th" style={{ bottom: `${(min / max) * 100}%` }} />
        {days.map((v, i) => (
          <i key={i} className={v < min ? "low" : ""} style={{ height: `${(v / max) * 100}%` }} title={`10.${i + 1} · ${v}면`} />
        ))}
      </div>
      <div className="evx">
        <span>10.1</span>
        <span>10.15</span>
        <span>10.31</span>
      </div>
    </>
  );
}

function Dots({ items }: { items: { period: number; met: boolean }[] }) {
  return (
    <div className="dots">
      {items.map((x) => (
        <i
          key={x.period}
          className={`${x.met ? "ok" : "no"} ${x.period === REVIEW_PERIOD ? "now" : ""}`}
          title={`${monthOf(x.period)}월 ${x.met ? "충족" : "미달"}`}
        />
      ))}
    </div>
  );
}
