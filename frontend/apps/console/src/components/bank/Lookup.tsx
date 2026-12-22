"use client";

import { PLATFORM_NAME, bankName, buildingLabel } from "../../../../../shared/deployment";
import { useDeployment } from "@/lib/use-deployment";
import { useState } from "react";
import { useApiMode } from "@/lib/use-api-mode";
import { Card, Empty, Kpi, Pager, Search, Source, TransactionTime, Tx, usePaged } from "@/components/common";
import { amountText, auditTarget, demoMonth, DONGS, EFFECT_LABEL, MONEY, OUTCOME_LABEL, PROOF_LABEL, mdhm, reasonLabel, shortHash, won, ymd, type Dong } from "@/lib/labels";
import { bankActionLabel, bankFundLabel } from "@/lib/bank-activity";
import { useBank } from "@/lib/bank-store";
import { MoneyLines } from "./parts";

const ROLE_LABEL: Record<string, string> = {
  district: "구청", platform: PLATFORM_NAME, operator: "시연 운영", admin: "관리자", auditor: "감사 담당자",
  representative: "관리단 대표", resident: "주민", viewer: "조회자", centralBank: "한국은행",
};

// ───────── 은행 간 결제: 은행 A 상환 → 한국은행 기관용 디지털화폐 A→B → 은행 B 발행 (거래 하나) ─────────
export function InterbankView() {
  const { interbank, demoTimestamp } = useBank();
  const pg = usePaged(interbank, 8);
  const today = interbank.filter((x) => x.at !== null && ymd(x.at) === ymd(demoTimestamp));
  return (
    <>
      <section className="kpis">
        <Kpi label="은행 간 결제" value={interbank.length} unit="건">
          <div className="s">오늘 {today.length}건 · {won(today.reduce((s, x) => s + x.amount, 0))}원</div>
        </Kpi>
        <Kpi label="수취 은행으로 이전" value={won(interbank.reduce((s, x) => s + x.amount, 0))} unit="원">
          <div className="s">{MONEY.cbdc}</div>
        </Kpi>
        <Kpi label="처리 방식" value="거래 1건" unit="">
          <div className="s">상환 · 이전 · 발행</div>
        </Kpi>
      </section>
      <Card title="은행 간 결제" sub={<Source kind="chain" />}>
        <table>
          <thead>
            <tr>
              <th>시각</th>
              <th>경로</th>
              <th>보낸 곳</th>
              <th>받는 곳</th>
              <th className="n">금액</th>
              <th>세 단계</th>
              <th className="n">거래 해시</th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((x) => (
              <tr key={x.id ?? x.tx}>
                <td><TransactionTime blockAt={x.blockAt} demoAt={x.at} /></td>
                <td>
                  <span>{x.payerBank} → {x.recipientBank}</span>
                </td>
                <td>
                  {x.building}
                  <span className="sub">{x.payerBank} 고객</span>
                </td>
                <td>
                  {x.vendor}
                  <span className="sub">{x.recipientBank} 고객 · {MONEY.dt}</span>
                </td>
                <td className="n">
                  <b>{won(x.amount)}원</b>
                  <MoneyLines parts={x.parts} />
                </td>
                <td>
                  <span className="sub" style={{ marginTop: 0 }}>
                    ① {x.payerBank} 상환 {won(x.amount)}
                  </span>
                  <span className="sub">② {MONEY.cbdc} {x.payerBank} → {x.recipientBank} {won(x.amount)}</span>
                  <span className="sub">③ {x.recipientBank} 발행 {won(x.amount)}</span>
                </td>
                <td className="n">
                  <span className="st ok">{x.proof === "confirmed" ? "확정" : PROOF_LABEL[x.proof]}</span>
                  <div style={{ marginTop: 4 }}>
                    <Tx hash={x.tx} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!interbank.length && <Empty>내역 없음</Empty>}
        <Pager {...pg} left={`총 ${interbank.length}건`} />
      </Card>
    </>
  );
}

// ───────── 결제 계정: 기관용 디지털화폐 잔액과 입출 (조회 API 없음, 시연 설정값) ─────────
export function AccountView() {
  const { account } = useBank();
  const mode = useApiMode();
  const rows = account?.entries ?? [];
  const pg = usePaged(rows, 10);
  if (!account)
    return (
      <Card title="결제 계정">
        <Empty>내역 없음</Empty>
      </Card>
    );
  const real = mode === "http";
  const out = rows.filter((e) => e.kind === "interbank_out");
  return (
    <>
      <section className="kpis">
        <Kpi label="결제 계정 잔액" value={won(account.balance)} unit="원">
          <div className="s">{MONEY.cbdc} · {account.bank}</div>
        </Kpi>
        <Kpi label="한국은행 배정" value={real ? amountText(account.issued) : won(rows.filter((e) => e.kind === "mint").reduce((s, e) => s + e.amount, 0))} unit={real ? undefined : "원"}>
          <div className="s">{MONEY.cbdc}</div>
        </Kpi>
        <Kpi label="은행 간 지급" value={real ? amountText(account.outgoing) : won(out.reduce((s, e) => s + e.amount, 0))} unit={real ? undefined : "원"}>
          <div className="s">은행 간 결제 {out.length}건</div>
        </Kpi>
      </section>
      <Card title="입출 내역" sub={<Source kind={real ? "chain" : "demo"} />}>
        <table>
          <thead>
            <tr>
              <th>시각</th>
              <th>구분</th>
              <th>상대</th>
              <th className="n">금액</th>
              <th className="n">거래 해시</th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((e) => (
              <tr key={`${e.tx_hash}:${e.log_index ?? e.kind}`}>
                <td>{mdhm(e.at)}{e.demoAt != null && <span className="sub">{demoMonth(e.demoAt)}</span>}</td>
                <td>
                  <span className={`st ${e.kind === "mint" ? "ok" : "gr"}`}>{e.kind === "mint" ? "배정" : e.kind === "interbank_in" ? "수신" : "이전"}</span>
                </td>
                <td>{e.counterparty}</td>
                <td className="n">
                  <b>
                    {e.kind === "mint" || e.kind === "interbank_in" ? "+" : "−"}
                    {won(e.amount)}원
                  </b>
                  <span className="sub">{MONEY.cbdc}</span>
                </td>
                <td className="n">
                  <Tx hash={e.tx_hash} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager {...pg} />
      </Card>
    </>
  );
}

const CUSTOMER_LABEL: Record<string, string> = {
  grantIssuer: "지원금 발행기관", district: "구청", vendor: "청소 업체", paintingVendor: "도색 업체",
  rentalVendor: "렌탈 업체", lightingVendor: "조명 업체",
};

function RegisteredWalletView() {
  const { customers } = useBank();
  const { deployment } = useDeployment();
  const [query, setQuery] = useState("");
  const rows = customers.map(customer => {
    const building = deployment?.buildings.find(item => item.id === customer.building_id);
    const vendor = deployment?.vendors.find(item => item.address.toLowerCase() === customer.address.toLowerCase());
    const name = building && deployment ? buildingLabel(building, deployment.banks)
      : vendor?.name ?? CUSTOMER_LABEL[customer.customer_role ?? ""] ?? customer.customer_role ?? shortHash(customer.address);
    return { ...customer, name };
  }).filter(row => [row.name, row.address].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));
  const paged = usePaged(rows, 10);
  return (
    <Card title="등록 고객 지갑" sub={<Source kind="chain" />}
      right={<Search value={query} onChange={setQuery} placeholder="고객 검색" />}>
      <table>
        <thead><tr><th>고객</th><th className="n">{MONEY.dt}</th></tr></thead>
        <tbody>
          {paged.slice.map(row => (
            <tr key={row.address}>
              <td>{row.name}<span className="sub" title={row.address}>{shortHash(row.address)}</span></td>
              <td className="n">{won(row.balance)}원</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty>등록 고객 없음</Empty>}
      <Pager {...paged} left={`총 ${rows.length}곳`} />
    </Card>
  );
}

export function WalletView() {
  const mode = useApiMode();
  return mode === "http" ? <RegisteredWalletView /> : <MockWalletView />;
}

function MockWalletView() {
  const { wallets } = useBank();
  const [dong, setDong] = useState<Dong | null>(null);
  const [q, setQ] = useState("");
  const rows = wallets.filter((w) => (!dong || w.dong === dong) && (!q || w.building.includes(q.trim())));
  const pg = usePaged(rows, 10);
  const sum = (k: "parking" | "op" | "inc") => wallets.reduce((s, w) => s + w[k], 0);
  return (
    <>
      <section className="kpis">
        <Kpi label="주차 수익" value={won(sum("parking"))} unit="원">
          <div className="s">{MONEY.dt}</div>
        </Kpi>
        <Kpi label="운영보전금" value={won(sum("op"))} unit="원">
          <div className="s">{MONEY.op}</div>
        </Kpi>
        <Kpi label="과태료 연계 인센티브" value={won(sum("inc"))} unit="원">
          <div className="s">{MONEY.inc}</div>
        </Kpi>
      </section>
      <section className="card">
        <div className="ch">
          <div className="flex items-center gap-3">
            <h2>건물 공동 지갑</h2>
            <Source kind="chain" />
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-[var(--line2)] px-5 py-3">
          <button className={`chip ${dong === null ? "on" : ""}`} onClick={() => setDong(null)}>
            전체
          </button>
          {DONGS.map((d) => (
            <button key={d} className={`chip ${dong === d ? "on" : ""}`} onClick={() => setDong(dong === d ? null : d)}>
              {d}
            </button>
          ))}
          <span className="ml-auto">
            <Search value={q} onChange={setQ} placeholder="고객 검색" />
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>고객</th>
              <th className="n">{MONEY.dt}</th>
              <th className="n">{MONEY.op}</th>
              <th className="n">{MONEY.inc}</th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((w) => (
              <tr key={w.building_id}>
                <td>
                  {w.building}
                  <span className="sub">
                    {w.dong} · {w.building_id}
                  </span>
                </td>
                <td className="n">{won(w.parking)}원</td>
                <td className="n">{w.op ? `${won(w.op)}원` : <span className="text-[var(--ink3)]">0원</span>}</td>
                <td className="n">{w.inc ? `${won(w.inc)}원` : <span className="text-[var(--ink3)]">0원</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>내역 없음</Empty>}
        <Pager {...pg} left={`총 ${rows.length}곳`} />
      </section>
    </>
  );
}

// ───────── 거래 내역: 장부 activity ─────────
export function LedgerView() {
  const { entries } = useBank();
  const real = useApiMode() === "http";
  const [effect, setEffect] = useState<string>("all");
  const [q, setQ] = useState("");
  const effects = ["all", "conversion", "issue", "payment", "return", "none"];
  const rows = entries.filter((e) => (effect === "all" || e.effect === effect) && (!q || e.building.includes(q.trim())));
  const pg = usePaged(rows, 10);
  return (
    <section className="card">
      <div className="ch">
        <div className="flex items-center gap-3">
          <h2>거래 내역</h2>
        </div>
        <div className="t">
          {effects.map((k) => (
            <button key={k} className={`tab ${effect === k ? "on" : ""}`} onClick={() => setEffect(k)}>
              {k === "all" ? "전체" : EFFECT_LABEL[k]} {entries.filter((e) => k === "all" || e.effect === k).length}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center border-b border-[var(--line2)] px-5 py-3 text-[12px] text-[var(--ink3)]">
        <span className="ml-auto">
          <Search value={q} onChange={setQ} placeholder="고객 검색" />
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>시각</th>
            <th>고객</th>
            <th>업무</th>
            <th>재원</th>
            <th className="n">금액</th>
            <th>증빙</th>
            <th>출처</th>
            <th className="n">거래 해시</th>
          </tr>
        </thead>
        <tbody>
          {pg.slice.map((e) => (
            <tr key={`${e.building_id}:${e.entry_key}`} style={e.effect === "none" && e.reason_code ? { background: "#FFFBFB" } : undefined}>
              <td><TransactionTime blockAt={real ? e.block_timestamp ?? null : undefined} demoAt={e.demo_timestamp || null} /></td>
              <td>{e.building}</td>
              <td>
                {bankActionLabel(e.action, e.program)}
                <span className="sub">
                  {EFFECT_LABEL[e.effect]}
                  {e.reason_code ? ` · ${reasonLabel(e.reason_code)}` : ""}
                </span>
              </td>
              <td>{e.funds.length ? e.funds.map(bankFundLabel).join(", ") : <span className="text-[var(--ink3)]">—</span>}</td>
              <td className="n">
                {e.amount === null ? (
                  "—"
                ) : (
                  <b style={e.effect === "none" && e.reason_code ? { color: "var(--ink3)", textDecoration: "line-through" } : undefined}>{won(e.amount)}원</b>
                )}
                {e.effect === "none" && e.reason_code && !real && <span className="sub">잔액 불변</span>}
              </td>
              <td>
                <span className={`st ${e.proof_status === "confirmed" ? "ok" : e.proof_status === "database_only" ? "gr" : "w"}`}>{real && e.proof_status === "confirmed" ? "체인 확정" : PROOF_LABEL[e.proof_status]}</span>
              </td>
              <td>
                <Source kind={e.source === "database" ? "db" : "chain"} />
              </td>
              <td className="n">{e.tx_hash ? <Tx hash={e.tx_hash} /> : <span className="text-[var(--ink3)]">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty>내역 없음</Empty>}
      <Pager {...pg} />
    </section>
  );
}

// ───────── 감사 기록 ─────────
export function AuditView() {
  const { deployment } = useDeployment();
  const { audit } = useBank();
  const real = useApiMode() === "http";
  const pg = usePaged(audit, 10);
  return (
    <Card title="감사 기록">
      <table>
        <thead>
          <tr>
            <th>시각</th>
            <th>역할</th>
            <th>업무</th>
            <th>고객</th>
            <th>결과</th>
            <th>대상</th>
            <th>출처</th>
            <th className="n">거래 해시</th>
          </tr>
        </thead>
        <tbody>
          {pg.slice.map((a) => {
            const target = real ? auditTarget(a.details.business_id) : { text: a.details.business_id || "—", title: undefined };
            return (
              <tr key={a.id}>
                <td>{mdhm(a.recorded_at)}</td>
                <td>{a.actor_role ? ROLE_LABEL[a.actor_role] ?? (a.actor_role.startsWith("owner") ? "주민" : bankName(a.actor_role, deployment?.banks ?? [])) : "—"}</td>
                <td>{bankActionLabel(a.action, a.program)}</td>
                <td>{a.building}</td>
                <td>
                  <span className={`st ${a.outcome === "CONFIRMED" ? "ok" : a.outcome === "RECORDED" ? "gr" : "no"}`}>{OUTCOME_LABEL[a.outcome] ?? "처리 기록"}</span>
                  {a.reason_code && <span className="sub">{reasonLabel(a.reason_code)}</span>}
                </td>
                <td><span className="mono" title={target.title}>{target.text}</span></td>
                <td><Source kind={a.source === "chain" ? "chain" : "db"} /></td>
                <td className="n">{a.tx_hash ? <Tx hash={a.tx_hash} /> : <span className="text-[var(--ink3)]">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!audit.length && <Empty>내역 없음</Empty>}
      <Pager {...pg} />
    </Card>
  );
}
