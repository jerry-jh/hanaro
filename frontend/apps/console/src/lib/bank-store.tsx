"use client";
import type { BankRole } from "../../../../shared/deployment";
import { getApiMode } from "./api-mode";

// 은행 A 화면 상태. 읽기·쓰기는 전부 api.ts를 거친다.
// 쓰기는 구청과 같은 Job 흐름. CONFIRMED 뒤에는 업무 GET(요청·청구·정산)과 잔액을 다시 읽어 표시한다.
// 입금 확인(confirmDeposit)만 Job 없는 DB 기록 (11절)

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ApiError,
  bankLabel,
  getDeployment,
  confirmDeposit,
  getActions,
  getAudit,
  getClaim,
  getLedger,
  getRequest,
  getSettlement,
  getSettlementAccount,
  getSupport,
  getSupportOutcomes,
  isPendingJob,
  listBankActivity,
  listBankCustomers,
  listBuildings,
  listChainPayments,
  listClaims,
  listSettlements,
  listVendors,
  readPaymentRequests,
  type ActivityEntry,
  type BankCustomer,
  type ClaimStatus,
  type PaymentReadResponse,
  type PaymentRequestRefusal,
  type RequestRef,
  type SettlementAccount,
  type SettlementReadResponse,
  type SupportResponse,
  type SupportOutcome,
} from "./api";
import { bankActivityRows, bankAuditRows, type BankAuditRow } from "./bank-activity";
import { chainPayments, groupInterbank, type Interbank } from "./interbank";
import { useJobs, isRunning } from "./jobs";
import { PROGRAM_ID, PROGRAM_LABEL, REVIEW_PERIOD, isScopeRefusal, programKey, reasonLabel, won, type Dong, type Program } from "./labels";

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
export type PayReqRefusal = Who & PaymentRequestRefusal;
export type Wallet = Who & { parking: number; op: number; inc: number };
type PaymentPayload = { request_id: number; allow_approval_revert?: true; allow_scope_revert?: true };
export type { Interbank };

export const canAttemptWithMissingApprovals = (r: PayReq) =>
  r.read.chain_status === "AwaitingApproval" && r.read.service_confirmed && r.read.approvals < r.read.approvals_required;

const activityTime = (entry: ActivityEntry | undefined, real: boolean) =>
  (real ? entry?.block_timestamp : entry?.demo_timestamp) ?? null;

function useBankState(bankRole: BankRole) {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [writesEnabled, setWritesEnabled] = useState(false);
  const [supports, setSupports] = useState<(Who & { support: SupportResponse })[]>([]);
  const [customers, setCustomers] = useState<BankCustomer[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [settles, setSettles] = useState<Settle[]>([]);
  const [reqs, setReqs] = useState<{ who: Who; ref: RequestRef; read: PaymentReadResponse }[]>([]);
  const [requestRefusals, setRequestRefusals] = useState<(PayReqRefusal & { payerBankRole?: BankRole })[]>([]);
  const [retryOutcomes, setRetryOutcomes] = useState<SupportOutcome[]>([]);
  const [account, setAccount] = useState<SettlementAccount | null>(null);
  const [realInterbank, setRealInterbank] = useState<Interbank[] | null>(null);
  const [audit, setAudit] = useState<BankAuditRow[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({}); // Job 없는 요청 (입금 확인)
  const paymentPayloads = useRef(new Map<string, PaymentPayload>());
  const { jobs, run } = useJobs();

  const loadAll = useCallback(async () => {
    try {
      const real = getApiMode() === "http";
      const buildings = listBuildings().then(async list => {
        const who = new Map<string, Who>(list.map((b) => [b.building_id, { building_id: b.building_id, building: b.name, dong: b.dong as Dong }]));
        const buildingReads = Promise.all(
          list.map(async (b) => {
            const w = who.get(b.building_id)!;
            const [support, activity, auditRes] = await Promise.all([
              getSupport(b.building_id),
              real ? listBankActivity(bankRole, b.building_id) : getLedger(true, b.building_id).then(ledger => ledger.activity?.entries ?? []),
              getAudit(b.building_id),
            ]);
            const claims = real
              ? bankRole === "bankA" ? await listClaims(b.building_id, support) : []
              : (await Promise.all([getClaim(0, REVIEW_PERIOD, b.building_id), getClaim(1, REVIEW_PERIOD, b.building_id)])).map(state => ({state, tx: null, eventTime: null}));
            const es: Entry[] = activity.map((e) => ({ ...e, ...w }));
            const iss: Issue[] = claims
              .filter(({state: c}) => c.exists && (c.status === "Approved" || c.status === "Issued"))
              .map(({state: c, tx, eventTime}) => {
                const review = es.find((e) => e.action === "approve_claim" && e.program === c.program && e.period === c.period);
                const issue = es.find((e) => e.effect === "issue" && e.program === c.program && e.period === c.period);
                return {
                  ...w,
                  id: `${b.building_id}:${c.program}${real ? `:${c.period}` : ""}`,
                  building_wallet: support.building_wallet,
                  program: programKey(c.program),
                  period: c.period,
                  status: c.status,
                  amount: c.amount,
                  approvedAt: activityTime(review, real) ?? (c.status === "Approved" ? eventTime : null),
                  issueTx: issue?.tx_hash ?? (c.status === "Issued" ? tx : null),
                  issuedAt: activityTime(issue, real) ?? (c.status === "Issued" ? eventTime : null),
                };
              });
            return { w, support, es, iss, audit: auditRes.entries.map((a) => ({ ...a, building: w.building })) };
          }),
        );
        const [settleRefs, requestPages, per] = await Promise.all([
          real ? Promise.all(list.filter(b => b.bankRole === bankRole && bankRole !== "bankA").map(b => listSettlements(b.building_id))).then(items => items.flat()) : listSettlements(),
          real ? Promise.all(list.map(async b => {
            const { requests, refusals } = await readPaymentRequests(b.building_id);
            return { requests, refusals: refusals.map(refusal => ({
              ...refusal, ...who.get(b.building_id)!,
              payerBankRole: refusal.payment_source === 1 ? "bankA" as const : b.bankRole,
            })) };
          })) : readPaymentRequests().then(({ requests }) => [{ requests, refusals: [] }]),
          buildingReads,
        ]);
        return { list, who, per, settleRefs, requestPages };
      });
      const [deployment, actions, acct, bankEvents, vendors, bankCustomers, { list, who, per, settleRefs, requestPages }] = await Promise.all([
        getDeployment(), getActions(), getSettlementAccount(bankRole), real ? listChainPayments() : [],
        real ? listVendors() : [], real ? listBankCustomers(bankRole) : [], buildings,
      ]);
      const bankName = bankLabel(bankRole, deployment.banks);
      setWritesEnabled(actions.chain_writes_enabled && (!real || actions.actions.length > 0));
      const settleReads = await Promise.all(settleRefs.map(async (s) => ({ ...who.get(s.building_id)!, read: s.read ?? await getSettlement(s.settlement_id, s.building_id) })));
      const reqReads = await Promise.all(requestPages.flatMap(page => page.requests).map(async r => {
        const vendor = vendors.find(v => r.recipient?.toLowerCase() === v.address?.toLowerCase() && v.address);
        const ref = vendor ? { ...r, recipient_label: vendor.vendor, recipientBank: vendor.bank } : r;
        return { who: who.get(r.building_id)!, ref, read: r.read ?? await getRequest(r.request_id, r.building_id) };
      }));
      const activity = bankActivityRows(per.flatMap(x => x.es));
      if (real) setRealInterbank(chainPayments(bankEvents, list, vendors, activity, deployment.banks, deployment)
        .filter(row => !row.sameBank && (row.payerBank === bankName || row.recipientBank === bankName)));
      setSupports(per.map((x) => ({ ...x.w, support: x.support })));
      setCustomers(bankCustomers);
      setEntries(activity.sort((a, b) => (activityTime(b, real) ?? 0) - (activityTime(a, real) ?? 0)));
      setIssues(per.flatMap((x) => x.iss));
      setAudit(bankAuditRows(per.flatMap(x => x.audit), real ? activity : []));
      setSettles(real ? settleReads.filter(settlement => settlement.read.chain.exists) : settleReads);
      setReqs(reqReads);
      setRequestRefusals(requestPages.flatMap(page => page.refusals));
      setAccount(acct);
      setLoadError(null);
    } catch (e) {
      // 오류를 mock 성공·고정 잔액으로 바꾸지 않음 (13절)
      setLoadError(e instanceof ApiError ? e.code : "LOAD_FAILED");
    }
    setLoaded(true);
  }, [bankRole]);

  useEffect(() => {
    const t = setTimeout(loadAll, 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  useEffect(() => {
    if (bankRole !== "bankA" || getApiMode() !== "http" || !reqs.some(({ read }) => read.payment_source === 1 && read.chain_status === "Paid")) return;
    let active = true;
    getSupportOutcomes().then(({ items }) => {
      if (active) setRetryOutcomes(items.filter(item => item.retry_evidence));
    }).catch(() => {
      if (active) setRetryOutcomes([]);
    });
    return () => { active = false; };
  }, [bankRole, reqs]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  // 결과 알림: 확정이면 업무 GET·잔액을 다시 읽음
  const finish = useCallback(
    async (job: Awaited<ReturnType<typeof run>>, done: string, name: string) => {
      await loadAll();
      const reason = job?.error_code;
      const scopeRefusal = isScopeRefusal(reason);
      if (job?.status === "CONFIRMED") setToast(done);
      else if (job?.status === "PRECHECK_FAILED") setToast(`${name} 사전 거절 · ${scopeRefusal ? reasonLabel(reason) : reason ?? job.error_name}`);
      else if (job?.status === "REVERTED") setToast(scopeRefusal || reason === "APPROVALS_MISSING" ? `${name} 실행 거부 · ${reasonLabel(reason)}` : `${name} 처리 실패`);
      else if (job?.status === "NONCE_CONFLICT") setToast(`${name} 제출 실패 · ${job.error_code}`);
      else if (job && isRunning(job)) setToast(`${name} · ${job.status} · 미확정, 같은 요청 유지`);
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

  // ───── 지급 실행: 확인 중인 Job은 원래 요청으로 재개 ─────
  const execute = useCallback(
    async (r: PayReq) => {
      const key = `pay:${r.key}`;
      const payload: PaymentPayload = paymentPayloads.current.get(key) ?? {
        request_id: Number(r.read.request_id),
        ...(canAttemptWithMissingApprovals(r) ? { allow_approval_revert: true } : {}),
        ...(r.read.payment_source === 1 ? { allow_scope_revert: true } : {}),
      };
      paymentPayloads.current.set(key, payload);
      const scopeAttempt = payload.allow_scope_revert === true && !payload.allow_approval_revert;
      const attemptScope = payload.allow_approval_revert ? `${key}:approval-short` : scopeAttempt ? `${key}:grant-scope` : undefined;
      const job = await run(key, "execute_payment", payload, r.building_id, undefined, attemptScope, scopeAttempt);
      if (job && !isPendingJob(job.status)) paymentPayloads.current.delete(key);
      await finish(job, `${r.building} ${r.ref.recipient_label} ${won(r.read.amount)}원 지급 완료`, `${r.building} ${r.ref.recipient_label} 지급`);
    },
    [run, finish],
  );


  // ───── 화면용 파생 값 ─────
  const derived = useMemo(() => {
    const real = getApiMode() === "http";
    const payReqs: PayReq[] = reqs.map(({ who, ref, read }) => {
      const mine = entries.filter((e) => e.building_id === who.building_id && e.request_id === read.request_id && e.action === "execute_payment");
      const paid = mine.filter((e) => e.effect === "payment");
      const lastReject = mine.find((entry) => entry.effect === "none" && entry.reason_code && entry.job_status !== "REVERTED");
      return {
        ...who,
        key: `${who.building_id}:${read.request_id}`,
        ref,
        read,
        split: paid.flatMap((e) => e.fund_parts ? e.fund_parts.filter(p=>p.amount!==null).map(p=>({fund:p.fund,amount:p.amount!})) : [{ fund: e.funds[0], amount: e.amount ?? 0 }]),
        paidAt: activityTime(paid[0], real),
        rejected: read.chain_status !== "Paid" && lastReject ? { code: lastReject.reason_code!, at: activityTime(lastReject, real) ?? 0 } : null,
      };
    });
    const wallets: Wallet[] = supports.map((s) => {
      const amt = (f: string) => s.support.balances.find((b) => b.fund === f)?.amount ?? 0;
      return { building_id: s.building_id, building: s.building, dong: s.dong, parking: amt("parking_revenue"), op: amt("operating_voucher"), inc: amt("incentive_voucher") };
    });
    // 지급 1건 = 은행 간 결제 1건. 한국은행·은행 B·업체 화면과 같은 묶음
    const interbank = realInterbank ?? groupInterbank(entries, reqs.map((r) => r.ref));
    const first = supports[0]?.support;
    return {
      payReqs,
      wallets,
      interbank,
      demoTimestamp: first?.demo_timestamp ?? 0,
      demoPeriod: first?.demo_period ?? 0,
      blockNumber: first?.block_number ?? 0,
      confirmations: first?.confirmations ?? 0,
      voucherFor: (program: Program, buildingId?: string) => {
        const support = buildingId ? supports.find(s => s.building_id === buildingId)?.support : first;
        return support?.programs.find(p => p.program === PROGRAM_ID[program]);
      },
    };
  }, [reqs, entries, supports, realInterbank]);

  return {
    loaded,
    loadError,
    reload: loadAll,
    writesEnabled,
    customers,
    bankRole,
    retryOutcomes,
    requestRefusals: requestRefusals.filter(refusal => refusal.payerBankRole === bankRole),
    entries,
    issues: bankRole === "bankA" ? issues : [],
    settles: bankRole !== "bankA" ? settles : [],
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
    payReqs: derived.payReqs.filter(r=>bankRole !== "bankA" ? r.read.payment_source === 0 : r.read.payment_source === 1),
  };
}

export type BankStore = ReturnType<typeof useBankState>;
const Ctx = createContext<BankStore | null>(null);

export function BankProvider({ children, bankRole }: { children: ReactNode; bankRole: BankRole }) {
  const store = useBankState(bankRole);
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useBank() {
  const s = useContext(Ctx);
  if (!s) throw new Error("BankProvider 밖에서 사용");
  return s;
}
