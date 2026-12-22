"use client";
import { getApiMode } from "./api-mode";

// 화면 전체가 같이 쓰는 상태. 읽기·쓰기는 전부 api.ts를 거친다.
// 쓰기: createAction → dispatchJob → pollJob (Job 상태를 화면에 그대로 보여 줌)

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError,
  bankLabel,
  getActions,
  getClaim,
  getClaimHistory,
  getGrantActivity,
  getLedger,
  getSupport,
  isPendingJob,
  listBuildings,
  listChainPayments,
  listClaims,
  reasonBytes32,
  type ActivityEntry,
  type BuildingInfo,
  type ClaimResponse,
  type ClaimStatus,
  type ProgramId,
  type ReasonCode,
  type SupportResponse,
} from "./api";
import { useJobs, isRunning, type UiJob } from "./jobs";
import { PERIODS, PROGRAM_ID, PROGRAM_LABEL, REVIEW_PERIOD, programKey, won, type Dong, type Program } from "./labels";

export type { UiJob };

export type Review = {
  id: string; // building_id:program:period
  building_id: string;
  building_wallet: string;
  dong: Dong;
  building: string;
  program: Program;
  period: number;
  status: ClaimStatus;
  reasonCode: ReasonCode | null; // 체인에 기록된 사유
  autoReason: ReasonCode; // 자동 판정 사유 (기준 미달일 때 기본값)
  openStart: number;
  openMin: number;
  sold: number;
  met: boolean;
  amount: number;
  issued: number;
  claimId: string | null;
  evidenceRef: string | null;
  decided: { action: string; at: string | null; tx: string | null } | null;
  eligibilityError?: string | null;
};

export type Entry = ActivityEntry & { building: string; dong: Dong; building_id: string; recipientBank?: string };

type Snapshot = { info: BuildingInfo; support: SupportResponse; claims: Review[]; entries: Entry[] };

export const MEMO_KEY = "console-district-memo-v1"; // 처리 내용 초기화 때 같이 지움 (시연 운영)
const DONE: ClaimStatus[] = ["Held", "Rejected", "Approved", "Issued"];

function toReview(info: BuildingInfo, c: ClaimResponse, decided: Review["decided"]): Review {
  const program = programKey(c.program);
  const op = program === "op";
  const met = c.approval_ready ?? c.amount > 0;
  return {
    id: `${info.building_id}:${c.program}:${c.period}`,
    building_id: info.building_id,
    building_wallet: info.building_wallet,
    dong: info.dong as Dong,
    building: info.name,
    program,
    period: c.period,
    status: c.status,
    reasonCode: c.reason_code,
    autoReason: c.approval_error === "MINIMUM_OPEN_SPACES_NOT_MET" ? "CAPACITY_REDUCED"
      : c.approval_error === "USAGE_BELOW_THRESHOLD" ? "USAGE_BELOW_THRESHOLD"
      : c.approval_error ? "MANUAL_REVIEW" : op ? "CAPACITY_REDUCED" : "USAGE_BELOW_THRESHOLD",
    openStart: op ? c.first : c.second,
    openMin: op ? c.second : c.second,
    sold: op ? 0 : c.first,
    met,
    amount: c.expected_amount ?? c.amount,
    issued: c.issued_amount,
    claimId: c.claim_id,
    evidenceRef: c.evidence_reference,
    decided, eligibilityError: c.approval_error,
  };
}

async function loadBuilding(info: BuildingInfo, chainPayments?: ReturnType<typeof listChainPayments>): Promise<Snapshot> {
  if (getApiMode() === "http") {
    const [support, ledger, grantEvents, payments] = await Promise.all([
      getSupport(info.building_id), getLedger(true, info.building_id), getGrantActivity(info.building_id),
      chainPayments ?? listChainPayments(),
    ]);
    const rows = await listClaims(info.building_id, support);
    const claims = rows.map(({ state, decision, decisionTime }) => toReview(info, state, decision ? {
      action: decision.event === "ClaimApproved" ? "approve_claim" : decision.event === "ClaimHeld" ? "hold_claim" : "reject_claim",
      at: decisionTime === null ? null : new Date(decisionTime * 1000).toISOString(), tx: decision.tx_hash,
    } : null));
    const attempts = (ledger.activity?.entries ?? []).filter(entry => entry.effect === "none" && entry.category === "voucher_payment" && entry.reason_code);
    const entries = [...grantEvents, ...attempts].map(entry => {
      const payment = entry.effect === "payment" ? payments.find(payment => payment.tx_hash === entry.tx_hash) : null;
      return { ...entry, building: info.name, dong: info.dong as Dong, building_id: info.building_id,
        recipientBank: payment ? bankLabel(payment.to_bank ?? payment.to_bank_address) : undefined };
    });
    return { info, support, claims, entries };
  }
  const [support, ledger] = await Promise.all([getSupport(info.building_id), getLedger(true, info.building_id)]);
  const claims = await Promise.all(
    PERIODS.flatMap((period) =>
      ([0, 1] as ProgramId[]).map(async (program) => {
        const c = await getClaim(program, period, info.building_id);
        if (!c.exists) return null;
        let decided: Review["decided"] = null;
        if (DONE.includes(c.status)) {
          const h = await getClaimHistory(program, period, info.building_id);
          const j = h.jobs.find((x) => x.status === "CONFIRMED" && ["approve_claim", "hold_claim", "reject_claim"].includes(x.action));
          if (j) decided = { action: j.action, at: j.recorded_at, tx: j.tx_hash };
        }
        return toReview(info, c, decided);
      }),
    ),
  );
  const entries = (ledger.activity?.entries ?? []).map((e) => ({ ...e, building: info.name, dong: info.dong as Dong, building_id: info.building_id }));
  return { info, support, claims: claims.filter((c): c is Review => !!c), entries };
}

function useDistrictState() {
  const [snaps, setSnaps] = useState<Record<string, Snapshot>>({});
  const [order, setOrder] = useState<string[]>([]);
  const [writesEnabled, setWritesEnabled] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const { jobs, run, forgetAttempt } = useJobs();
  const [memos, setMemos] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [asking, setAsking] = useState<Review | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [list, actions] = await Promise.all([listBuildings(), getActions()]);
      setWritesEnabled(actions.chain_writes_enabled && (getApiMode() === "mock" || actions.actions.length > 0));
      const payments = list.length > 0 && getApiMode() === "http" ? listChainPayments() : undefined;
      const all = await Promise.all(list.map(info => loadBuilding(info, payments)));
      setSnaps(Object.fromEntries(all.map((s) => [s.info.building_id, s])));
      setOrder(list.map((b) => b.building_id));
      setLoadError(null);
    } catch (e) {
      // 오류를 mock 성공·고정 잔액으로 바꾸지 않음 (13절)
      setLoadError(e instanceof ApiError ? e.code : "LOAD_FAILED");
    }
    setLoaded(true);
  }, []);

  const refresh = useCallback(async (buildingId: string) => {
    const s = await loadBuilding(snaps[buildingId]?.info ?? (await listBuildings()).find((b) => b.building_id === buildingId)!);
    setSnaps((x) => ({ ...x, [buildingId]: s }));
  }, [snaps]);

  useEffect(() => {
    // 첫 화면: 서버에서 그린 뒤 브라우저에서 읽음. 메모는 이 브라우저에만 저장
    const t = setTimeout(() => {
      try {
        const raw = getApiMode() === "mock" ? localStorage.getItem(MEMO_KEY) : null;
        if (raw) setMemos(JSON.parse(raw));
      } catch {}
      loadAll();
    }, 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const saveMemo = (id: string, memo: string) =>
    setMemos((m) => {
      const next = { ...m, [id]: memo };
      try {
        localStorage.setItem(MEMO_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });

  // ───── 구청 심사: approve_claim / hold_claim / reject_claim ─────
  const review = useCallback(
    async (r: Review, reason?: ReasonCode) => {
      const base = { building_wallet: r.building_wallet, program: PROGRAM_ID[r.program], period: r.period };
      const action = r.met ? "approve_claim" : r.program === "op" ? "hold_claim" : "reject_claim";
      const payload = r.met ? base : { ...base, reason: reasonBytes32(reason ?? r.autoReason) };
      const job = await run(r.id, action, payload, r.building_id);
      if (job?.status === "CONFIRMED") await refresh(r.building_id);
      return job;
    },
    [run, refresh],
  );

  const act = useCallback(
    async (r: Review, opts?: { reason: ReasonCode; memo: string }) => {
      // 보류·반려는 사유를 먼저 받음
      if (!r.met && !opts) {
        setAsking(r);
        return;
      }
      setAsking(null);
      if (opts?.memo && getApiMode() === "mock") saveMemo(r.id, opts.memo);
      const job = await review(r, opts?.reason);
      const name = `${r.building} ${PROGRAM_LABEL[r.program]}`;
      if (job?.status === "CONFIRMED")
        setToast(r.met ? `${name} 승인 완료` : `${name} ${r.program === "op" ? "보류" : "반려"} 완료`);
      else if (job?.status === "NONCE_CONFLICT") setToast(`${name} 제출 실패 · ${job.error_code}`);
      else if (job) setToast(`${name} ${job.status === "PRECHECK_FAILED" ? "사전 거절" : job.status === "REVERTED" ? "처리 실패" : `${job.status} · 미확정, 같은 요청 유지`}`);
      else setToast(`${name} 요청 실패`);
    },
    [review],
  );

  // 일괄 승인도 건마다 같은 흐름 (순서대로)
  const [bulkRunning, setBulkRunning] = useState(false);
  const approveMany = useCallback(
    async (rs: Review[]) => {
      const targets = rs.filter((r) => r.met && r.status === "Recorded" && !jobs[r.id]);
      if (!targets.length) return;
      setBulkRunning(true);
      let ok = 0;
      for (const r of targets) if ((await review(r))?.status === "CONFIRMED") ok += 1;
      setBulkRunning(false);
      setToast(`${ok}건 승인 완료${ok < targets.length ? ` · ${targets.length - ok}건 실패` : ""}`);
    },
    [jobs, review],
  );

  // ───── 예산 충전: fund_budget_approve → (CONFIRMED) → fund_budget ─────
  const fundBudget = useCallback(
    async (program: Program, amount: number) => {
      const key = `budget:${program}`;
      const real = getApiMode() === "http";
      const approvalScope = real ? `${key}:approve:${amount}` : undefined;
      // A funding retry must still be able to recover the confirmed approval Job.
      const first = await run(key, "fund_budget_approve", { amount }, undefined, "1/2 승인", approvalScope, true);
      if (first?.status !== "CONFIRMED") return;
      const second = await run(key, "fund_budget", { program: PROGRAM_ID[program], amount, approval_job_id: first.id }, undefined, "2/2 충전", real ? `${key}:fund:${first.id}` : undefined);
      if (approvalScope && second && !isPendingJob(second.status)) forgetAttempt(approvalScope, first.id);
      if (second?.status === "CONFIRMED") {
        await loadAll();
        setToast(`${PROGRAM_LABEL[program]} 예산 ${won(amount)}원 충전 완료`);
      }
    },
    [forgetAttempt, run, loadAll],
  );

  // ───── 기한 지난 운영보전금 반납: 건물·프로그램마다 return_expired ─────
  const returnTargets = useMemo(
    () =>
      order.flatMap((id) =>
        (snaps[id]?.support.programs ?? [])
          .filter((p) => p.expired && p.voucher_balance > 0)
          .map((p) => ({ building_id: id, building_wallet: snaps[id].support.building_wallet, program: p.program, amount: p.voucher_balance })),
      ),
    [order, snaps],
  );
  const returnExpired = useCallback(async () => {
    const targets = returnTargets;
    if (!targets.length) return;
    let ok = 0;
    let sum = 0;
    for (const [i, t] of targets.entries()) {
      const scope = getApiMode() === "http" ? `return:${t.building_id}:${t.program}` : undefined;
      const job = await run("return", "return_expired", { building_wallet: t.building_wallet, program: t.program }, t.building_id, `${i + 1}/${targets.length}`, scope);
      if (job?.status === "CONFIRMED") {
        ok += 1;
        sum += t.amount;
      } else break;
    }
    await loadAll();
    setToast(ok === targets.length ? `${won(sum)}원 반납 완료` : `${ok}/${targets.length}건 반납 · 나머지 실패`);
  }, [returnTargets, run, loadAll]);


  // ───── 화면용 파생 값 ─────
  const derived = useMemo(() => {
    const list = order.map((id) => snaps[id]).filter(Boolean);
    const claims = list.flatMap((s) => s.claims);
    const entries = list.flatMap((s) => s.entries).sort((a, b) => (b.demo_timestamp ?? 0) - (a.demo_timestamp ?? 0));
    const first = list[0]?.support;
    const real = getApiMode() === "http";
    const observedPeriods = [...new Set(claims.map(claim => claim.period))].sort((a, b) => a - b);
    const reviewPeriod = real ? observedPeriods.at(-1) ?? first?.demo_period ?? 0 : REVIEW_PERIOD;
    const periods = real ? (observedPeriods.length ? observedPeriods : reviewPeriod ? [reviewPeriod] : []) : PERIODS;
    const reviews = claims.filter((c) => c.period === reviewPeriod);
    const prog = (p: Program) => first?.programs.find((x) => x.program === PROGRAM_ID[p]);
    const rules = {
      op: { minOpen: prog("op")?.rule.min_open_spaces ?? 0, perSpace: prog("op")?.rule.amount_per_space ?? 0 },
      inc: { threshold: (prog("inc")?.rule.usage_threshold_bps ?? 0) / 10_000, perSold: prog("inc")?.rule.amount_per_used_space ?? 0 },
    };
    const balance = (p: Program, id?: string) =>
      list.filter((s) => !id || s.info.building_id === id).reduce((a, s) => a + (s.support.programs.find((x) => x.program === PROGRAM_ID[p])?.voucher_balance ?? 0), 0);
    return {
      buildings: list.map((s) => ({ ...s.info, dong: s.info.dong as Dong, support: s.support })),
      claims,
      reviews,
      periods,
      reviewPeriod,
      real,
      entries,
      rules,
      voucher: { scope: prog("op")?.scope ?? "", expiry: prog("op")?.expiry ?? 0, expired: !!prog("op")?.expired },
      voucherFor: (p: Program) => ({ scope: prog(p)?.scope ?? "", expiry: prog(p)?.expiry ?? 0, expired: !!prog(p)?.expired }),
      budget: { op: prog("op")?.unallocated_budget ?? 0, inc: prog("inc")?.unallocated_budget ?? 0 },
      demoTimestamp: first?.demo_timestamp ?? 0,
      blockNumber: first?.block_number ?? 0,
      balance,
      returnable: returnTargets.reduce((a, t) => a + t.amount, 0),
    };
  }, [order, snaps, returnTargets]);

  return {
    loaded,
    loadError,
    writesEnabled,
    jobs,
    memos,
    toast,
    setToast,
    asking,
    setAsking,
    act,
    approveMany,
    bulkRunning,
    fundBudget,
    returnExpired,
    reload: loadAll,
    pendingJob: (key: string) => isRunning(jobs[key]),
    ...derived,
  };
}

export type DistrictStore = ReturnType<typeof useDistrictState>;
const Ctx = createContext<DistrictStore | null>(null);

export function DistrictProvider({ children }: { children: ReactNode }) {
  const store = useDistrictState();
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useDistrict() {
  const s = useContext(Ctx);
  if (!s) throw new Error("DistrictProvider 밖에서 사용");
  return s;
}
