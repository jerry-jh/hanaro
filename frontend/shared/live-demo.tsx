"use client";

import { useEffect, useRef, useState } from "react";
import { bankName, buildingLabel, isBankRole, type Deployment } from "./deployment";
import { followJob, jobStatusLabels } from "./job-flow";
import {
  canRunOperation, DEMO_STEPS, demoSteps, demoPayload, isConfirmed, isRetryableSubmission, needsNextMonth, newDemoRun, nextOperation,
  NEXT_MONTH, REFUSAL, ROLE_LABELS,
  type DemoAttempt, type DemoCapability, type DemoContext, type DemoJob, type DemoOperation, type DemoRole, type DemoRun, type DemoStep,
} from "./live-demo-flow";
import { DEMO_READ_TIMEOUT_MS, DEMO_RESPONSE_DELAYED, DemoSignerBusyError, demoFetch } from "./live-demo-request";
import "./live-demo.css";

const money = (amount: number) => `${amount.toLocaleString("ko-KR")}원`;
const change = (amount: number) => `${amount > 0 ? "+" : ""}${money(amount)}`;
const isKnownRole = (role: string): role is DemoRole => isBankRole(role) || Object.hasOwn(ROLE_LABELS, role);
const terminalFailure = (job?: DemoJob) => job?.status === "PRECHECK_FAILED" || job?.status === "REVERTED" || job?.status === "NONCE_CONFLICT";
const contextPath = "/v1/demo/live-writes";

function errorCode(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  return /^[A-Z0-9_]{1,64}$/.test(code) ? code : "NETWORK_ERROR";
}

function storageKey(context: DemoContext) {
  return `hanaro-live-demo-v1:${context.chain_id}:${context.building_id}:${context.vault_address}`;
}

function storedRun(key: string): DemoRun {
  try {
    const value = sessionStorage.getItem(key);
    if (value) {
      const saved = JSON.parse(value);
      if (/^LW-[0-9a-f]{28}$/.test(saved.id) && saved.jobs && saved.attempts) return saved as DemoRun;
    }
  } catch {}
  return newDemoRun();
}

function JobResult({ job, operation, localChain }: { job: DemoJob; operation: DemoOperation; localChain: boolean }) {
  const hash = job.tx_hash && /^0x[0-9a-fA-F]{64}$/.test(job.tx_hash) ? job.tx_hash : null;
  return <li className="hanaro-live-demo__job" data-demo-operation={operation.id}>
    <span>{operation.label}</span>
    <span data-demo-status={job.status} data-demo-receipt-status={job.receipt_status}>
      {jobStatusLabels[job.status]}{job.error_name || job.error_code ? ` · ${job.error_name ?? job.error_code}` : ""}
      {job.receipt_status === 0 ? " · status 0" : ""}
    </span>
    {hash && (localChain ? <span className="hanaro-live-demo__hash" data-demo-tx title={hash}>{hash}</span> : <a className="hanaro-live-demo__hash" data-demo-tx href={`https://sepolia-explorer.giwa.io/tx/${hash}`} target="_blank" rel="noreferrer">{hash}</a>)}
  </li>;
}

export function LiveDemo({ buildingId, localChain = false }: { buildingId?: string; localChain?: boolean }) {
  const [roles, setRoles] = useState<DemoRole[] | null>(null);
  const [role, setRole] = useState<DemoRole | "">("");
  const [capability, setCapability] = useState<{ role: DemoRole; data: DemoCapability }>();
  const [deployment, setDeployment] = useState<Deployment>();
  const [context, setContext] = useState<DemoContext>();
  const [run, setRun] = useState<DemoRun>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; operations?: readonly DemoOperation[]; signerBusy?: DemoSignerBusyError }>();
  const [revision, setRevision] = useState(0);
  const activeRun = useRef<DemoRun | undefined>(undefined);
  const activeKey = useRef<string | undefined>(undefined);
  const isBusy = useRef(false);

  useEffect(() => {
    if (roles) return;
    const controller = new AbortController();
    demoFetch<{ roles: string[] }>("/demo", "", { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) setRoles(value.roles.filter(isKnownRole));
    }).catch((reason) => {
      if (!controller.signal.aborted) setError({ code: errorCode(reason) });
    });
    return () => controller.abort();
  }, [revision, roles]);

  useEffect(() => {
    if (!role) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([
      demoFetch<DemoCapability>("/v1/actions", role, options),
      demoFetch<DemoContext>(contextPath, role, options),
      demoFetch<Deployment>("/v1/deployment", role, options).catch(() => undefined),
    ]).then(([permissions, data, topology]) => {
      if (controller.signal.aborted) return;
      if (buildingId && buildingId !== data.building_id) throw new Error("BUILDING_CONFIGURATION_MISMATCH");
      setContext(data);
      setDeployment(topology);
      const key = storageKey(data);
      if (activeKey.current !== key) {
        const saved = storedRun(key);
        activeKey.current = key;
        activeRun.current = saved;
        setRun(saved);
      }
      setCapability({ role, data: permissions });
    }).catch((reason) => {
      if (!controller.signal.aborted) setError({ code: errorCode(reason) });
    });
    return () => controller.abort();
  }, [buildingId, revision, role]);

  function save(value: DemoRun) {
    activeRun.current = value;
    setRun(value);
    try {
      if (activeKey.current) sessionStorage.setItem(activeKey.current, JSON.stringify(value));
    } catch {}
  }

  const activeCapability = capability?.role === role ? capability?.data : undefined;
  const banks = deployment?.banks ?? [];
  const nameForBank = (id: string) => bankName(id, banks);
  const liveBuilding = deployment?.buildings.find(building => building.id === context?.building_id);
  const resolvedSteps = context ? demoSteps(context, Object.fromEntries([
    context.payer_bank_role ?? "bankH", context.recipient_bank_role ?? "bankB",
  ].map(role => [role, nameForBank(role)]))) : DEMO_STEPS;
  const currentStep = run && resolvedSteps.find((step) => nextOperation(step, run.jobs));
  const repeatedMonth = !!context && needsNextMonth(context.paid_this_period);
  const needsClock = repeatedMonth && currentStep?.id === "settlement";
  const enable = (operation: DemoOperation) => !!run && !!context?.scenario && !busy && canRunOperation(operation, role, activeCapability) && !terminalFailure(run.jobs[operation.id]);
  const pendingOperations = error?.operations;
  const signerBusy = error?.signerBusy;

  async function perform(operation: DemoOperation, selected: DemoRole, snapshot: DemoContext, recheck: boolean): Promise<DemoJob> {
    const current = activeRun.current!;
    const savedAttempt = current.attempts[operation.id] ?? {
      idempotencyKey: `${current.id}-${operation.id}`, payload: demoPayload(operation, snapshot, current),
    };
    const attempt: DemoAttempt = { ...savedAttempt };
    const hadJobId = Boolean(attempt.jobId);
    const rechecking = recheck || attempt.delayed;
    let readSignal: AbortSignal | undefined;
    let observedAfterDelay = false;
    function saveAttempt(saved: DemoAttempt) {
      const latest = activeRun.current!;
      save({ ...latest, attempts: { ...latest.attempts, [operation.id]: { ...saved } } });
    }
    try {
      if (operation.id === "conversion" && !attempt.jobId) {
        saveAttempt(attempt);
        await demoFetch(`/v1/buildings/${encodeURIComponent(snapshot.building_id)}/settlement/deposit-confirmation`, selected, {
          method: "POST", body: { ...attempt.payload, reference: `deposit-${current.id}`, simulation_only: true },
        });
      }
      const result = await followJob<DemoJob>(attempt, {
        create: (key) => demoFetch<DemoJob>(`/v1/actions/${operation.action}`, selected, {
          method: "POST", body: { building_id: snapshot.building_id, payload: attempt.payload }, idempotencyKey: key,
        }),
        dispatch: async (id) => {
          const job = await demoFetch<DemoJob>(`/v1/jobs/${encodeURIComponent(id)}/dispatch`, selected, {
            method: "POST",
            onSignerBusy: (reason) => setError({ code: reason.message, signerBusy: reason }),
          });
          readSignal = undefined;
          setError((currentError) => currentError?.signerBusy ? undefined : currentError);
          return job;
        },
        get: (id) => demoFetch<DemoJob>(`/v1/jobs/${encodeURIComponent(id)}`, selected, {
          signal: readSignal ??= AbortSignal.timeout(DEMO_READ_TIMEOUT_MS),
        }),
      }, () => saveAttempt(attempt), (job) => {
        const latest = activeRun.current!;
        save({ ...latest, jobs: { ...latest.jobs, [operation.id]: job } });
      }, (delayMs = 1_000) => new Promise((resolve) => setTimeout(resolve, delayMs)), {
        maxPolls: 90,
        retryUnknown: true,
        resumeWithDispatch: current.jobs[operation.id]?.status === "SUBMISSION_UNKNOWN",
        decideDispatch: (job, defaultDispatch) => {
          if (!rechecking) return defaultDispatch || (hadJobId && isRetryableSubmission(job));
          if (job.status === "CREATED") return true;
          observedAfterDelay = true;
          return false;
        },
        tolerateTransientError: (reason) => errorCode(reason) === "CHAIN_UNAVAILABLE",
      });
      if (attempt.delayed) saveAttempt({ ...attempt, delayed: undefined });
      return result;
    } catch (reason) {
      if (errorCode(reason) === DEMO_RESPONSE_DELAYED) {
        // A successful read allows explicit recovery if the same transaction still has no receipt.
        saveAttempt({ ...attempt, delayed: observedAfterDelay ? undefined : true });
      }
      throw reason;
    }
  }

  async function runOperations(operations: readonly DemoOperation[], recheck = false) {
    const first = operations[0];
    if (!first || !enable(first) || !role || !context || !activeRun.current || isBusy.current) return;
    isBusy.current = true;
    setBusy(true);
    setError(undefined);
    let pendingIndex = -1;
    try {
      if (!activeRun.current.openingBalance) save({ ...activeRun.current, openingBalance: { vault: context.vault_balance, recipient: context.recipient_balance } });
      for (const [index, operation] of operations.entries()) {
        if (!canRunOperation(operation, role, activeCapability)) break;
        pendingIndex = index;
        const result = await perform(operation, role, context, recheck && index === 0);
        if (!isConfirmed(result)) break;
      }
      pendingIndex = -1;
      const data = await demoFetch<DemoContext>(contextPath, role);
      setContext(data);
    } catch (reason) {
      const code = errorCode(reason);
      const signerBusy = reason instanceof DemoSignerBusyError ? reason : undefined;
      setError({
        code, signerBusy,
        operations: (signerBusy || code === DEMO_RESPONSE_DELAYED) && pendingIndex >= 0 ? operations.slice(pendingIndex) : undefined,
      });
    } finally {
      isBusy.current = false;
      setBusy(false);
    }
  }

  function runStage(step: DemoStep) {
    if (!run || currentStep?.id !== step.id || needsClock) return;
    const next = nextOperation(step, run.jobs);
    if (!next) return;
    const remaining = (step.operations as readonly DemoOperation[]).slice(step.operations.findIndex((operation) => operation.id === next.id));
    void runOperations(remaining);
  }

  function refreshConnection() {
    setCapability(undefined);
    setError(undefined);
    setRevision((value) => value + 1);
  }

  return <section className="hanaro-live-demo" aria-labelledby="hanaro-live-demo-title">
    <header className="hanaro-live-demo__header">
      <div>
        <span className="hanaro-live-demo__eyebrow">Real · 기관 역할 모의 승인{localChain && " · 로컬 Anvil"}</span>
        <h1 id="hanaro-live-demo-title">실연동 시연</h1>
        <p>{liveBuilding ? buildingLabel(liveBuilding, banks) : "건물"} 주차수익을 예금토큰으로 전환하고 청소비를 지급합니다.
          {context?.payer_bank_role && context.recipient_bank_role && <> {nameForBank(context.payer_bank_role)} → {nameForBank(context.recipient_bank_role)}</>}
          {context?.scenario && <> 시연 설정 금액 {money(context.scenario.payment_amount)}</>}
        </p>
      </div>
    </header>
    <div className="hanaro-live-demo__controls">
      <label>시연 역할 선택
        <select data-demo-role value={role} disabled={busy || !roles?.length} onChange={(event) => {
          const selected = event.target.value;
          setCapability(undefined);
          setError(undefined);
          setRole(isKnownRole(selected) ? selected : "");
        }}>
          <option value="">역할을 선택하세요</option>
          {roles?.map((item) => <option key={item} value={item}>{isBankRole(item) ? nameForBank(item) : ROLE_LABELS[item]}</option>)}
        </select>
      </label>
      {error?.code === DEMO_RESPONSE_DELAYED ? <>
        <span role="status">응답 지연</span>
        <button type="button" disabled={busy} onClick={() => {
          if (pendingOperations) void runOperations(pendingOperations, true);
          else refreshConnection();
        }}>다시 조회</button>
      </> : signerBusy ? <>
        <span role="status">이전 거래 확인 중</span>
        {pendingOperations && <button type="button" disabled={busy} onClick={() => void runOperations(pendingOperations)}>다시 시도</button>}
      </> : role && <button type="button" disabled={busy} onClick={refreshConnection}>연결·잔액 다시 조회</button>}
      {roles?.length === 0 && <span role="status">설정된 시연 역할이 없습니다.</span>}
      {activeCapability?.chain_writes_enabled === false && <span role="status">체인 쓰기 꺼짐</span>}
      {role && !activeCapability && !error && <span role="status">역할 권한 조회 중</span>}
    </div>
    {signerBusy && (signerBusy.activeJobId || signerBusy.txHash) && <p className="hanaro-live-demo__detail">
      {signerBusy.activeJobId && <>요청 {signerBusy.activeJobId}{" "}</>}
      {signerBusy.txHash && <a className="hanaro-live-demo__hash" href={`https://sepolia-explorer.giwa.io/tx/${signerBusy.txHash}`} target="_blank" rel="noreferrer">{signerBusy.txHash}</a>}
    </p>}
    {error && error.code !== DEMO_RESPONSE_DELAYED && !signerBusy && <p className="hanaro-live-demo__error" role="alert">시연 요청 오류 · {error.code}</p>}
    <div className="hanaro-live-demo__summary" aria-live="polite">
      <div>
        <span>건물 주차수익 잔액</span>
        <strong data-demo-balance="vault" data-amount={context?.vault_balance}>{context ? money(context.vault_balance) : "—"}</strong>
        {context && run?.openingBalance && <small>시연 전 대비 {change(context.vault_balance - run.openingBalance.vault)}</small>}
      </div>
      <div>
        <span>{context?.recipient_bank_role && `${nameForBank(context.recipient_bank_role)} · `}청소업체 잔액</span>
        <strong data-demo-balance="recipient" data-amount={context?.recipient_balance}>{context ? money(context.recipient_balance) : "—"}</strong>
        {context && run?.openingBalance && <small>시연 전 대비 {change(context.recipient_balance - run.openingBalance.recipient)}</small>}
      </div>
      <div>
        <span>시연 월 · {isConfirmed(run?.jobs.settlement) ? "확정 정산 ID" : "제출할 정산 ID"}</span>
        <strong>{context?.demo_period ?? "—"}</strong>
        {run && <small data-demo-settlement-id>{run.id}</small>}
      </div>
    </div>
    {needsClock && <div className="hanaro-live-demo__next-month">
      <p>이번 달 청소비 한도를 사용했습니다. 시연 운영자 역할로 다음 달로 이동한 후 정산을 제출하세요.</p>
      <button type="button" data-demo-next-month disabled={!enable(NEXT_MONTH)} onClick={() => void runOperations([NEXT_MONTH])}>{NEXT_MONTH.label}</button>
      {run?.jobs["next-month"] && <ul className="hanaro-live-demo__jobs"><JobResult localChain={localChain} operation={NEXT_MONTH} job={run.jobs["next-month"]} /></ul>}
    </div>}
    <ol className="hanaro-live-demo__steps">
      {resolvedSteps.map((step, index) => {
        const next = run ? nextOperation(step, run.jobs) : step.operations[0];
        const ready = !!next && currentStep?.id === step.id && !needsClock && enable(next);
        const job = next && run?.jobs[next.id];
        const actionLabel = !next ? "완료" : terminalFailure(job) ? "확인 필요" :
          (job?.status === "SIGNED" || (job?.status === "SUBMITTED" && job.receipt_status === null)) && !run?.attempts[next.id]?.delayed ? "같은 요청 제출 상태 복구" :
            run?.attempts[next.id]?.delayed || job ? "같은 요청 다시 확인" : next.label;
        return <li key={step.id} className="hanaro-live-demo__step" data-demo-step={step.id}>
          <div className="hanaro-live-demo__step-head">
            <span className="hanaro-live-demo__number" aria-hidden="true">{index + 1}</span>
            <div>
              <h2>{step.title}</h2>
              <p>{step.actors}{step.id === "settlement" && context?.scenario ? ` · 제출 예정 ${money(context.scenario.settlement_gross)}` : ""}</p>
            </div>
            <button type="button" data-demo-run disabled={!ready} onClick={() => runStage(step)}>
              {actionLabel}
            </button>
          </div>
          {step.id === "conversion" && <p className="hanaro-live-demo__detail">시연용 입금 근거 기록 후 건물 몫을 발행합니다.</p>}
          {step.id === "request" && <button type="button" className="hanaro-live-demo__refusal" data-demo-refusal
            disabled={currentStep?.id !== "request" || !enable(REFUSAL)} onClick={() => void runOperations([REFUSAL])}>
            미등록 업체 요청 거절 확인
          </button>}
          <ul className="hanaro-live-demo__jobs" aria-live="polite">
            {(step.operations as readonly DemoOperation[]).map((operation) => {
              const job = run?.jobs[operation.id];
              return job && <JobResult localChain={localChain} key={operation.id} operation={operation} job={job} />;
            })}
            {step.id === "request" && run?.jobs.refusal && <JobResult localChain={localChain} operation={REFUSAL} job={run.jobs.refusal} />}
          </ul>
        </li>;
      })}
    </ol>
    {run?.jobs["next-month"] && !needsClock && <ul className="hanaro-live-demo__jobs"><JobResult localChain={localChain} operation={NEXT_MONTH} job={run.jobs["next-month"]} /></ul>}
    {run && !currentStep && <button type="button" data-demo-reset disabled={busy} onClick={() => save(newDemoRun())}>새 정산 ID로 다시 시연</button>}
  </section>;
}
