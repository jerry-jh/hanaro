"use client";

import { useState } from "react";
import { TransactionTime } from "@/components/common";
import { fundAmount } from "@/lib/read-adapters";
import { isRunning } from "@/lib/jobs";
import { Empty, Fold, JobLine, Kpi, Pager, Source, Spinner, Tx, WritesOff, usePaged } from "@/components/ui";
import { DONGS, FUND_LABEL, MONEY, PROOF_LABEL, SCOPE_LABEL, VOUCHER_RULE, pct, reasonLabel, won, ymd, type Dong } from "@/lib/labels";
import { useDistrict, type Entry } from "@/lib/store";

const VOUCHER_FUNDS = ["operating_voucher", "incentive_voucher"];

// 같은 거래(tx_hash)의 운영보전금·인센티브 차감을 한 줄로. 거부 시도는 따로 한 줄
type Row = {
  key: string;
  ts: number;
  blockAt?: number | null;
  building: string;
  effect: "payment" | "return" | "reject";
  amount: number;
  split: { fund: string; amount: number }[];
  proof: Entry["proof_status"];
  tx: string | null;
  source: Entry["source"];
  reason: string | null;
  recipientBank?: string;
};

function group(entries: Entry[], real: boolean): Row[] {
  const map = new Map<string, Row>();
  for (const e of entries) {
    const reject = e.effect === "none" && e.category === "voucher_payment" && !!e.reason_code;
    const moved = (e.effect === "payment" || e.effect === "return") && e.funds.some((f) => VOUCHER_FUNDS.includes(f));
    if (!reject && !moved) continue;
    const effect = reject ? "reject" : (e.effect as "payment" | "return");
    const k = `${effect}:${e.tx_hash ?? e.entry_key}`;
    const row = map.get(k) ?? {
      key: k,
      ts: e.demo_timestamp ?? 0,
      blockAt: real ? e.block_timestamp ?? null : undefined,
      building: e.building,
      effect,
      amount: 0,
      split: [],
      proof: e.proof_status,
      tx: e.tx_hash,
      source: e.source,
      reason: e.reason_code,
      recipientBank: e.recipientBank,
    };
    row.amount += e.amount ?? 0;
    if (!reject) row.split.push(...(e.fund_parts ? e.fund_parts.filter(p=>p.amount!==null).map(p=>({fund:p.fund,amount:p.amount!})) : [{ fund: e.funds[0] ?? "", amount: e.amount ?? 0 }]));
    map.set(k, row);
  }
  return [...map.values()].sort((a, b) => (b.blockAt ?? b.ts) - (a.blockAt ?? a.ts));
}

export default function VoucherView() {
  const { buildings, entries, balance, voucher, voucherFor, returnable, returnExpired, jobs, writesEnabled, real } = useDistrict();
  const [dong, setDong] = useState<Dong | null>(null);
  const [only, setOnly] = useState<"all" | "left">("all");
  const [view, setView] = useState<"tx" | "bld">("tx");

  const sumOf = (effect: Entry["effect"], buildingId?: string) =>
    entries
      .filter((e) => e.effect === effect && e.funds.some((f) => VOUCHER_FUNDS.includes(f)) && (!buildingId || e.building_id === buildingId))
      .reduce((s, e) => s + (real ? VOUCHER_FUNDS.reduce((total, fund) => total + (fundAmount(e, fund) ?? 0), 0) : e.amount ?? 0), 0);
  const issued = sumOf("issue");
  const used = sumOf("payment");
  const back = sumOf("return");
  const leftOp = balance("op");
  const leftInc = balance("inc");
  const left = leftOp + leftInc;
  const expired = real ? voucher.expired || voucherFor("inc").expired : voucher.expired;
  const job = jobs["return"];
  const running = real ? isRunning(job) : !!job && job.status !== "ERROR" && job.status !== "PRECHECK_FAILED" && job.status !== "REVERTED";
  const rows = group(entries, real);
  const rejected = rows.filter((r) => r.effect === "reject").length;

  // 건물별로 묶어서 보기
  const byBuilding = buildings
    .map((b) => {
      const op = balance("op", b.building_id);
      const inc = balance("inc", b.building_id);
      return { b, issued: sumOf("issue", b.building_id), used: sumOf("payment", b.building_id), leftOp: op, leftInc: inc, back: sumOf("return", b.building_id) };
    })
    .filter((x) => (x.issued || x.leftOp + x.leftInc) && (!dong || x.b.dong === dong) && (only === "all" || x.leftOp + x.leftInc > 0));
  const txPg = usePaged(rows);
  const bPg = usePaged(byBuilding);

  return (
    <>
      <section className="kpis">
        <Kpi label="남은 잔액" value={won(left)} unit="원" tone={expired && left ? "red" : undefined}>
          <div className="s">
            운영보전금 {won(leftOp)} · 인센티브 {won(leftInc)}
          </div>
          <div className="s">{expired ? (left ? "반납 대상" : "잔액 없음") : `기한 ${voucher.expiry ? ymd(voucher.expiry) : "—"}`}</div>
        </Kpi>
        <Kpi label="사용" value={won(used)} unit="원">
          <div className="s">
            발행 {won(issued)}원 · {issued ? pct(used / issued) : 0}%
          </div>
        </Kpi>
        <Kpi label="반납" value={won(back)} unit="원">
          <div className="s">→ {VOUCHER_RULE.returnTo}</div>
        </Kpi>
      </section>

      {real ? <Fold title="사용 조건" summary="사업별 범위와 기한">
        <div className="rules">{(["op", "inc"] as const).map(program => {
          const terms = voucherFor(program);
          return <div key={program}><span>{MONEY[program]}</span><b>{SCOPE_LABEL[terms.scope] ?? (terms.scope || "체인 기록 없음")} · {terms.expiry ? ymd(terms.expiry) : "체인 기록 없음"}</b></div>;
        })}</div>
      </Fold> : <Fold title="사용 조건" summary={`${SCOPE_LABEL[voucher.scope] ?? voucher.scope} · ${voucher.expiry ? ymd(voucher.expiry) : "—"}까지`}>
        <div className="rules">
          <div>
            <span>쓸 수 있는 곳</span>
            <b>{SCOPE_LABEL[voucher.scope] ?? voucher.scope}</b>
          </div>
          <div>
            <span>사용 기한</span>
            <b>{voucher.expiry ? ymd(voucher.expiry) : "—"}</b>
          </div>
          <div>
            <span>사용 순서</span>
            <b>{VOUCHER_RULE.order}</b>
          </div>
          <div>
            <span>반납 지갑</span>
            <b>{VOUCHER_RULE.returnTo}</b>
          </div>
          <div>
            <span>지급 조건</span>
            <b>구청 허용 범위 + 주민 승인</b>
          </div>
        </div>
      </Fold>}

      <section className="card cond">
        <div>
          <b className="block text-[13px]">{expired && !returnable && back ? `${won(back)}원 반납 완료` : expired ? `반납 대상 ${won(returnable)}원` : "기한 지난 운영보전금 반납"}</b>
          <span className="sub">
            {!real && `기한 ${voucher.expiry ? ymd(voucher.expiry) : "—"} · `}→ {VOUCHER_RULE.returnTo}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {job ? <JobLine j={job} /> : <span className="text-[12px] text-[var(--ink3)]">{writesEnabled ? "기관 역할 모의 승인" : <WritesOff />}</span>}
          <button className="btn" disabled={!expired || !returnable || running || !writesEnabled} onClick={returnExpired}>
            {running && <Spinner />}
            {job?.retryable ? "같은 요청 다시 확인" : "반납 처리"}
          </button>
        </div>
      </section>

      <section className="card">
        <div className="ch">
          <div className="seg">
            <button className={view === "tx" ? "on" : ""} onClick={() => setView("tx")}>
              사용 내역 {rows.length}
            </button>
            <button className={view === "bld" ? "on" : ""} onClick={() => setView("bld")}>
              건물별 잔액
            </button>
          </div>
          <Source kind="chain" />
        </div>

        {view === "tx" &&
          (rows.length ? (
            <>
              <table>
                <thead>
                  <tr>
                    <th>일자</th>
                    <th>건물</th>
                    <th>구분</th>
                    <th className="n">금액</th>
                    <th className="n">운영보전금 차감</th>
                    <th>증빙</th>
                    <th className="n">거래 해시</th>
                  </tr>
                </thead>
                <tbody>
                  {txPg.slice.map((t) =>
                    t.effect === "reject" ? (
                      <tr key={t.key} style={{ background: "#FFFBFB" }}>
                        <td className="when"><TransactionTime blockAt={t.blockAt} demoAt={t.ts || null} /></td>
                        <td>{t.building}</td>
                        <td>
                          <span className="st no">거부</span>
                        </td>
                        <td className="n">
                          <b style={{ color: "var(--ink3)", textDecoration: "line-through" }}>{won(t.amount)}원</b>
                        </td>
                        <td className="n">
                          <span className="text-[var(--ink3)]">잔액 불변</span>
                        </td>
                        <td>
                          <span className="st no">{t.reason ? reasonLabel(t.reason) : "거부"}</span>
                        </td>
                        <td className="n">{t.tx ? <Tx hash={t.tx} /> : <Source kind={t.source === "database" ? "db" : "chain"} />}</td>
                      </tr>
                    ) : (
                      <tr key={t.key}>
                        <td className="when"><TransactionTime blockAt={t.blockAt} demoAt={t.ts || null} /></td>
                        <td>{t.building}</td>
                        <td>
                          <span className={`st ${t.effect === "payment" ? "ok" : "gr"}`}>{t.effect === "payment" ? "지급" : "반납"}</span>
                          {t.effect === "payment" && <span className="sub">{t.recipientBank ?? "수취 은행 기록 없음"} · {MONEY.dt}</span>}
                        </td>
                        <td className="n">
                          <b>{won(t.amount)}원</b>
                        </td>
                        <td className="n">
                          {t.split.map((s) => (
                            <span key={s.fund} className="block">
                              {won(s.amount)}원
                              <span className="sub">{FUND_LABEL[s.fund] ?? s.fund}</span>
                            </span>
                          ))}
                        </td>
                        <td>
                          <span className={`st ${t.proof === "confirmed" ? "ok" : t.proof === "reverted" ? "no" : "w"}`}>{PROOF_LABEL[t.proof]}</span>
                        </td>
                        <td className="n">{t.tx ? <Tx hash={t.tx} /> : <span className="text-[var(--ink3)]">—</span>}</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
              <Pager {...txPg} left={`총 ${rows.length}건${rejected ? ` · 거부 ${rejected}건` : ""}`} />
            </>
          ) : (
            <Empty>내역 없음</Empty>
          ))}

        {view === "bld" && (
          <>
            <div className="flex flex-wrap gap-2 border-b border-[var(--line2)] px-5 py-3">
              <button className={`chip ${dong === null ? "on" : ""}`} onClick={() => setDong(null)}>
                전체
              </button>
              {DONGS.map((d) => (
                <button key={d} className={`chip ${dong === d ? "on" : ""}`} onClick={() => setDong(dong === d ? null : d)}>
                  {d}
                </button>
              ))}
              <button className={`chip ml-auto ${only === "left" ? "on" : ""}`} onClick={() => setOnly(only === "left" ? "all" : "left")}>
                잔액 있는 건물만
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>건물</th>
                  <th className="n">발행</th>
                  <th className="n">사용</th>
                  <th className="n">
                    잔액
                    <span className="sub">{MONEY.op}</span>
                  </th>
                  <th className="n">
                    잔액
                    <span className="sub">{MONEY.inc}</span>
                  </th>
                  <th className="n">반납</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody>
                {bPg.slice.map((x) => {
                  const rem = x.leftOp + x.leftInc;
                  const st = rem ? (expired ? "반납 대상" : "사용 중") : x.back ? "반납 완료" : "소진";
                  return (
                    <tr key={x.b.building_id}>
                      <td>
                        {x.b.name}
                        <span className="sub">{x.b.dong}</span>
                      </td>
                      <td className="n">{won(x.issued)}원</td>
                      <td className="n">{won(x.used)}원</td>
                      <td className="n">{x.leftOp ? `${won(x.leftOp)}원` : <span className="text-[var(--ink3)]">0원</span>}</td>
                      <td className="n">{x.leftInc ? `${won(x.leftInc)}원` : <span className="text-[var(--ink3)]">0원</span>}</td>
                      <td className="n">{x.back ? `${won(x.back)}원` : <span className="text-[var(--ink3)]">—</span>}</td>
                      <td>
                        <span className={`st ${st === "반납 대상" ? "no" : st === "사용 중" ? "w" : st === "반납 완료" ? "ok" : "gr"}`}>{st}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!byBuilding.length && <Empty>내역 없음</Empty>}
            <Pager {...bPg} left={`총 ${byBuilding.length}곳`} />
          </>
        )}
      </section>
    </>
  );
}
