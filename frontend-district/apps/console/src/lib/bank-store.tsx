"use client";
import { getApiMode } from "./api-mode";

// 은행 A 화면 상태. 읽기·쓰기는 전부 api.ts를 거친다.
// 쓰기는 구청과 같은 Job 흐름. CONFIRMED 뒤에는 업무 GET(요청·청구·정산)과 잔액을 다시 읽어 표시한다.
// 입금 확인(confirmDeposit)만 Job 없는 DB 기록 (11절)

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError,
  confirmDeposit,
  getActions,
  getAudit,
  getClaim,
  getLedger,
  getRequest,
  getSettlement,
  getSettlementAccount,
  getSupport,
  listBuildings,
  listPaymentRequests,
  listSettlements,
  type ActivityEntry,
  type AuditEntry,
  type ClaimStatus,
  type PaymentReadResponse,
  type ProgramId,
  type RequestRef,
  type SettlementAccount,
  type SettlementReadResponse,
  type SupportResponse,
} from "./api";
import { groupInterbank, type Interbank } from "./interbank";
import { useJobs, isRunning } from "./jobs";
import { PROGRAM_ID, PROGRAM_LABEL, REVIEW_PERIOD, programKey, won, type Dong, type Program } from "./labels";

export type Entry = ActivityEntry & { building: string; dong: Dong; building_id: string };
type Who = { building_id: string; building: string; dong: Dong };

export type Issue = Who & {
  id: string; // building_id:program
  building_wallet: string;
  program: Program;
  period: number;
  status: ClaimStatus;
  amount: number;
  approvedAt: number | null; // 장부의 구청 심사 기록 (effect=none)
  issueTx: string | null;
  issuedAt: number | null;
};
export type Settle = Who & { read: SettlementReadResponse };
export type PayReq = Who & {
  key: string; // building_id:request_id
  ref: RequestRef;
  read: PaymentReadResponse;
  split: { fund: string; amount: number }[]; // 지급 완료면 장부의 차감 내역
  paidAt: number | null;
  rejected: { code: string; at: number } | null; // 아직 Ready인데 마지막 시도가 사전 거절
};
export type Wallet = Who & { parking: number; op: number; inc: number };
export type { Interbank };
export type AuditRow = AuditEntry & { building: string };

function useBankState(bank: "bank-a"|"bank-h") {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [writesEnabled, setWritesEnabled] = useState(false);
  const [supports, setSupports] = useState<(Who & { support: SupportResponse })[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [settles, setSettles] = useState<Settle[]>([]);
  const [reqs, setReqs] = useState<{ who: Who; ref: RequestRef; read: PaymentReadResponse }[]>([]);
  const [account, setAccount] = useState<SettlementAccount | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({}); // Job 없는 요청 (입금 확인)
  const { jobs, run } = useJobs();

  const loadAll = useCallback(async () => {
    try {
      const [list, actions, settleRefs, reqRefs, acct] = await Promise.all([listBuildings(), getActions(), listSettlements(), listPaymentRequests(), getSettlementAccount()]);
      setWritesEnabled(getApiMode() === "mock" && actions.chain_writes_enabled);
      const who = new Map<string, Who>(list.map((b) => [b.building_id, { building_id: b.building_id, building: b.name, dong: b.dong as Dong }]));
      const per = await Promise.all(
        list.map(async (b) => {
          const w = who.get(b.building_id)!;
          const [support, ledger, auditRes, c0, c1] = await Promise.all([
            getSupport(b.building_id),
            getLedger(true, b.building_id),
            getAudit(b.building_id),
            getClaim(0, REVIEW_PERIOD, b.building_id),
            getClaim(1, REVIEW_PERIOD, b.building_id),
          ]);
          const es: Entry[] = (ledger.activity?.entries ?? []).map((e) => ({ ...e, ...w }));
          const iss: Issue[] = [c0, c1]
            .filter((c) => c.exists && (c.status === "Approved" || c.status === "Issued"))
            .map((c) => {
              const review = es.find((e) => e.action === "approve_claim" && e.program === c.program && e.period === c.period);
              const issue = es.find((e) => e.effect === "issue" && e.program === c.program && e.period === c.period);
              return {
                ...w,
                id: `${b.building_id}:${c.program}`,
                building_wallet: support.building_wallet,
                program: programKey(c.program),
                period: c.period,
                status: c.status,
                amount: c.amount,
                approvedAt: review?.demo_timestamp ?? null,
                issueTx: issue?.tx_hash ?? null,
                issuedAt: issue?.demo_timestamp ?? null,
              };
            });
          return { w, support, es, iss, audit: auditRes.entries.map((a) => ({ ...a, building: w.building })) };
        }),
      );
      const settleReads = await Promise.all(settleRefs.map(async (s) => ({ ...who.get(s.building_id)!, read: await getSettlement(s.settlement_id, s.building_id) })));
      const reqReads = await Promise.all(reqRefs.map(async (r) => ({ who: who.get(r.building_id)!, ref: r, read: await getRequest(r.request_id, r.building_id) })));
      setSupports(per.map((x) => ({ ...x.w, support: x.support })));
      setEntries(per.flatMap((x) => x.es).sort((a, b) => (b.demo_timestamp ?? 0) - (a.demo_timestamp ?? 0)));
      setIssues(per.flatMap((x) => x.iss));
      setAudit(per.flatMap((x) => x.audit).sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at)));
      setSettles(settleReads);
      setReqs(reqReads);
      setAccount(acct);
      setLoadError(null);
    } catch (e) {
      // 오류를 mock 성공·고정 잔액으로 바꾸지 않음 (13절)
      setLoadError(e instanceof ApiError ? e.code : "LOAD_FAILED");
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    const t = setTimeout(loadAll, 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  // 결과 알림: 확정이면 업무 GET·잔액을 다시 읽음
  const finish = useCallback(
    async (job: Awaited<ReturnType<typeof run>>, done: string, name: string) => {
      await loadAll();
      if (job?.status === "CONFIRMED") setToast(done);
      else if (job?.status === "PRECHECK_FAILED") setToast(`${name} 사전 거절 · ${job.error_code ?? job.error_name}`);
      else if (job?.status === "REVERTED") setToast(`${name} 처리 실패`);
      else if (job && isRunning(job)) setToast(`${name} · ${job.status} · 미확정, 동일 Job 유지`);
      else setToast(`${name} 요청 실패`);
    },
    [loadAll],
  );

  // ───── 정산: 입금 확인(시연 근거, Job 없음) → 전환(convert_settlement) ─────
  const deposit = useCallback(
    async (s: Settle) => {
      const key = `dep:${s.read.record.settlement_id}`;
      setBusy((b) => ({ ...b, [key]: true }));
      try {
        await confirmDeposit(
          { settlement_id: s.read.record.settlement_id, amount: s.read.record.building_amount, reference: `demo-deposit-${s.read.record.settlement_id.toLowerCase()}`, simulation_only: true },
          s.building_id,
        );
        await loadAll();
        setToast(`${s.building} 입금 확인 완료`);
      } catch (e) {
        setToast(`입금 확인 실패 · ${e instanceof ApiError ? e.code : "REQUEST_FAILED"}`);
      }
      setBusy((b) => ({ ...b, [key]: false }));
    },
    [loadAll],
  );
  const convert = useCallback(
    async (s: Settle) => {
      const r = s.read.record;
      const job = await run(`conv:${r.settlement_id}`, "convert_settlement", { settlement_id: r.settlement_id, amount: r.building_amount }, s.building_id);
      await finish(job, `${s.building} ${won(r.building_amount)}원 예금토큰 전환 완료`, `${s.building} 전환`);
    },
    [run, finish],
  );

  // ───── 운영보전금 발행: 구청 승인(Approved) → issue_claim → Issued ─────
  const issue = useCallback(
    async (c: Issue) => {
      const job = await run(`issue:${c.id}`, "issue_claim", { building_wallet: c.building_wallet, program: PROGRAM_ID[c.program], period: c.period }, c.building_id);
      await finish(job, `${c.building} ${PROGRAM_LABEL[c.program]} ${won(c.amount)}원 발행 완료`, `${c.building} 발행`);
    },
    [run, finish],
  );

  // ───── 지급 실행: Ready → execute_payment. 실행 때 한도·잔액·허용 범위를 다시 검사 ─────
  const execute = useCallback(
    async (r: PayReq) => {
      const job = await run(`pay:${r.key}`, "execute_payment", { request_id: Number(r.read.request_id) }, r.building_id);
      await finish(job, `${r.building} ${r.ref.recipient_label} ${won(r.read.amount)}원 지급 완료`, `${r.building} ${r.ref.recipient_label} 지급`);
    },
    [run, finish],
  );


  // ───── 화면용 파생 값 ─────
  const derived = useMemo(() => {
    const payReqs: PayReq[] = reqs.map(({ who, ref, read }) => {
      const mine = entries.filter((e) => e.building_id === who.building_id && e.request_id === read.request_id && e.action === "execute_payment");
      const paid = mine.filter((e) => e.effect === "payment");
      const lastReject = mine.filter((e) => e.effect === "none" && e.reason_code).sort((a, b) => (b.demo_timestamp ?? 0) - (a.demo_timestamp ?? 0))[0];
      return {
        ...who,
        key: `${who.building_id}:${read.request_id}`,
        ref,
        read,
        split: paid.flatMap((e) => e.fund_parts ? e.fund_parts.filter(p=>p.amount!==null).map(p=>({fund:p.fund,amount:p.amount!})) : [{ fund: e.funds[0], amount: e.amount ?? 0 }]),
        paidAt: paid[0]?.demo_timestamp ?? null,
        rejected: read.chain_status !== "Paid" && lastReject ? { code: lastReject.reason_code!, at: lastReject.demo_timestamp ?? 0 } : null,
      };
    });
    const wallets: Wallet[] = supports.map((s) => {
      const amt = (f: string) => s.support.balances.find((b) => b.fund === f)?.amount ?? 0;
      return { building_id: s.building_id, building: s.building, dong: s.dong, parking: amt("parking_revenue"), op: amt("operating_voucher"), inc: amt("incentive_voucher") };
    });
    // 지급 1건 = 은행 간 결제 1건. 한국은행·은행 B·업체 화면과 같은 묶음
    const interbank = groupInterbank(entries, reqs.map((r) => r.ref));
    const first = supports[0]?.support;
    return {
      payReqs,
      wallets,
      interbank,
      demoTimestamp: first?.demo_timestamp ?? 0,
      demoPeriod: first?.demo_period ?? 0,
      blockNumber: first?.block_number ?? 0,
      confirmations: first?.confirmations ?? 0,
      voucher: first?.programs.find((p) => p.program === (0 as ProgramId)),
    };
  }, [reqs, entries, supports]);

  return {
    loaded,
    loadError,
    reload: loadAll,
    writesEnabled,
    entries,
    issues: bank === "bank-a" ? issues : [],
    settles: bank === "bank-h" ? settles : [],
    account,
    audit,
    toast,
    jobs,
    busy,
    deposit,
    convert,
    issue,
    execute,
    signing: Object.values(jobs).filter(isRunning).length,
    ...derived,
    payReqs: derived.payReqs.filter(r=>bank === "bank-h" ? r.read.payment_source === 0 : r.read.payment_source === 1),
  };
}

export type BankStore = ReturnType<typeof useBankState>;
const Ctx = createContext<BankStore | null>(null);

export function BankProvider({ children, bank="bank-a" }: { children: ReactNode; bank?:"bank-a"|"bank-h" }) {
  const store = useBankState(bank);
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useBank() {
  const s = useContext(Ctx);
  if (!s) throw new Error("BankProvider 밖에서 사용");
  return s;
}
