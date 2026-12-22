"use client";
import { getApiMode } from "./api-mode";

// 미유올(platform) 화면 상태. 읽기·쓰기는 전부 api.ts를 거친다.
// 쓰기: submit_settlement(11절) · submit_record(12절). 구청·은행 A와 같은 Job 흐름
// 확정 뒤 정산·청구 이력(getSettlementHistory · getClaimHistory)을 다시 읽어 구청·은행 A의 후속 처리를 표시

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError,
  getActions,
  getClaimHistory,
  getClock,
  getSettlementHistory,
  getSupport,
  getRecordEvidence,
  listBuildings,
  listClaims,
  listMockPlatformRecords,
  listMockPlatformSettlements,
  listSettlements,
  submitRecord,
  submitSettlement,
  type BuildingInfo,
  type ClaimResponse,
  type Job,
  type PlatformRecord,
  type PlatformSettlement,
  type RecordSubmitPayload,
  type SettlementReadResponse,
  type SettlementSubmitPayload,
} from "./api";
import { isRunning, useJobs } from "./jobs";
import { PROGRAM_LABEL, REVIEW_PERIOD, SUBMIT_ERROR_LABEL, programKey, type Dong, type Program } from "./labels";

type Who = { building_id: string; building: string; dong: Dong };

export type SettleItem = Who & {
  key: string; // settle:settlement_id (Job 표시 키)
  src: PlatformSettlement; // 미유올 계산
  read: SettlementReadResponse | null; // null = 제출한 적 없음
  jobs: Job[]; // 제출·전환 Job
};
export type RecordItem = Who & {
  key: string; // rec:building_id:program
  program: Program;
  src: PlatformRecord;
  claim: ClaimResponse;
  jobs: Job[]; // 제출·심사·발행 Job
  days: number[] | null; // 10월 일별 개방 면수 (구청 상세와 같은 예시 데이터)
  tx?: string | null;
  block?: number | null;
  eventTime?: number | null;
};

// 진행 단계: 제출 전 → 제출 중 → 제출 완료(후속 처리 대기) → 끝
export type Phase = "todo" | "running" | "waiting" | "closed";

const submitJob = (jobs: Job[], action: string) => jobs.find((j) => j.action === action && j.status === "CONFIRMED") ?? null;

function useMiyuolState() {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [writesEnabled, setWritesEnabled] = useState(false);
  const [settles, setSettles] = useState<SettleItem[]>([]);
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [buildings, setBuildings] = useState<BuildingInfo[]>([]);
  const [clock, setClock] = useState<{ timestamp: number; period: number; blockNumber: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pick, setPick] = useState<{ settle: string | null; record: string | null }>({ settle: null, record: null });
  const { jobs, track, errorOf } = useJobs();

  const loadAll = useCallback(async () => {
    try {
      if (getApiMode() === "http") {
        const [list, actions, clock] = await Promise.all([listBuildings(), getActions(), getClock()]);
        const [settlementItems, recordItems] = await Promise.all([
          Promise.all(list.map(async b => {
            const refs = await listSettlements(b.building_id);
            return Promise.all(refs.map(async (ref): Promise<SettleItem> => {
              const read = ref.read!;
              const r = read.record;
              const jobs = r.submit_job_id || r.convert_job_id
                ? (await getSettlementHistory(ref.settlement_id, b.building_id)).jobs
                : [];
              return {
                building_id: b.building_id, building: b.name, dong: b.dong as Dong, key: `settle:${ref.settlement_id}`, read, jobs,
                src: { ...r, building_id: b.building_id, sold: null, monthly_fee: null, evidence_reference: r.source_reference ?? "" },
              };
            }));
          })),
          Promise.all(list.map(async b => {
            const rows = await listClaims(b.building_id, await getSupport(b.building_id));
            return Promise.all(rows.map(async ({ state, record, recordTime }): Promise<RecordItem> => {
              const history = await getClaimHistory(state.program, state.period, b.building_id);
              return {
                building_id: b.building_id, building: b.name, dong: b.dong as Dong, key: `rec:${b.building_id}:${state.program}:${state.period}`,
                program: programKey(state.program), claim: state, jobs: history.jobs, days: null,
                tx: record?.tx_hash, block: record?.block_number, eventTime: recordTime,
                src: { building_id: b.building_id, building_wallet: b.building_wallet, program: state.program, period: state.period,
                  first: state.first, second: state.second, evidence_reference: history.state.evidence_reference ?? "" },
              };
            }));
          })),
        ]);
        setSettles(settlementItems.flat());
        setRecords(recordItems.flat());
        setBuildings(list);
        setClock({ timestamp: clock.timestamp, period: clock.period, blockNumber: clock.block_number ?? 0 });
        setWritesEnabled(actions.chain_writes_enabled && actions.actions.length > 0);
        setLoadError(null);
        setLoaded(true);
        return;
      }
      const [list, actions, ss, rs] = await Promise.all([listBuildings(), getActions(), listMockPlatformSettlements(REVIEW_PERIOD), listMockPlatformRecords(REVIEW_PERIOD)]);
      setWritesEnabled(actions.chain_writes_enabled);
      const who = new Map<string, Who>(list.map((b) => [b.building_id, { building_id: b.building_id, building: b.name, dong: b.dong as Dong }]));
      const settleItems = await Promise.all(
        ss.map(async (src): Promise<SettleItem> => {
          const w = who.get(src.building_id)!;
          const key = `settle:${src.settlement_id}`;
          try {
            const h = await getSettlementHistory(src.settlement_id, src.building_id);
            return { ...w, key, src, read: h.state, jobs: h.jobs };
          } catch (e) {
            // 제출한 적 없는 정산은 SETTLEMENT_NOT_FOUND
            if (e instanceof ApiError && e.code === "SETTLEMENT_NOT_FOUND") return { ...w, key, src, read: null, jobs: [] };
            throw e;
          }
        }),
      );
      const recordItems = await Promise.all(
        rs.map(async (src): Promise<RecordItem> => {
          const h = await getClaimHistory(src.program, src.period, src.building_id);
          return {
            ...who.get(src.building_id)!,
            key: `rec:${src.building_id}:${src.program}`,
            program: programKey(src.program),
            src,
            claim: h.state,
            jobs: h.jobs,
            days: getRecordEvidence(src.building_id, 0, src.period),
          };
        }),
      );
      setSettles(settleItems);
      setRecords(recordItems);
      setLoadError(null);
    } catch (e) {
      // 오류를 mock 성공으로 바꾸지 않음 (13절)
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

  const notify = useCallback(
    (key: string, job: Job | null, name: string, done: string) => {
      if (job?.status === "CONFIRMED") setToast(done);
      else if (job?.status === "PRECHECK_FAILED") setToast(`${name} 사전 거절 · ${job.error_code ?? job.error_name}`);
      else if (job?.status === "REVERTED") setToast(`${name} 처리 실패`);
      else if (job?.status === "NONCE_CONFLICT") setToast(`${name} 제출 실패 · ${job.error_code}`);
      else if (job) setToast(`${name} · ${job.status} · 미확정, 같은 요청 유지`);
      else {
        const code = errorOf(key);
        setToast(`${name} 요청 실패 · ${code}${code && SUBMIT_ERROR_LABEL[code] ? ` (${SUBMIT_ERROR_LABEL[code]})` : ""}`);
      }
    },
    [errorOf],
  );

  // ───── 월말 정산 제출 (submit_settlement) ─────
  const submitSettle = useCallback(
    async (s: SettleItem, input: { settlement_id: string; period: number; evidence: string }) => {
      const grossAmount = s.src.gross_amount;
      if (grossAmount === null) return;
      const job = await track(s.key, "submit_settlement", (o) =>
        submitSettlement(
          {
            settlement_id: input.settlement_id,
            period: input.period,
            gross_amount: grossAmount,
            ...(input.evidence ? { evidence_reference: input.evidence } : {}),
          },
          { ...o, buildingId: s.building_id },
        ),
      );
      await loadAll();
      notify(s.key, job, input.settlement_id, `${input.settlement_id} 제출 완료`);
    },
    [track, loadAll, notify],
  );

  // ───── 월 실적 제출 (submit_record) ─────
  const sendRecord = useCallback(
    (r: RecordItem, evidence: string) =>
      track(r.key, "submit_record", (o) =>
        submitRecord(
          {
            building_wallet: r.src.building_wallet,
            program: r.src.program,
            period: r.src.period,
            first: r.src.first,
            second: r.src.second,
            ...(evidence ? { evidence_reference: evidence } : {}),
          },
          { ...o, buildingId: r.building_id },
        ),
      ),
    [track],
  );
  const submitRec = useCallback(
    async (r: RecordItem, evidence: string) => {
      const job = await sendRecord(r, evidence);
      await loadAll();
      const name = `${r.building} ${PROGRAM_LABEL[r.program]}`;
      notify(r.key, job, name, `${name} 제출 완료`);
    },
    [sendRecord, loadAll, notify],
  );

  const submitManual = useCallback(async (key: string, buildingId: string, payload: SettlementSubmitPayload | RecordSubmitPayload) => {
    const settlement = "settlement_id" in payload;
    const action = settlement ? "submit_settlement" : "submit_record";
    const job = await track(key, action, opts => settlement
      ? submitSettlement(payload, { ...opts, buildingId })
      : submitRecord(payload, { ...opts, buildingId }));
    await loadAll();
    const name = settlement ? "월말 정산" : "실적";
    notify(key, job, name, `${name} 제출 완료`);
  }, [track, loadAll, notify]);
  // 남은 실적 일괄 제출 (건마다 같은 흐름, 순서대로)
  const [bulkRunning, setBulkRunning] = useState(false);
  const submitRecords = useCallback(
    async (rs: RecordItem[]) => {
      if (!rs.length) return;
      setBulkRunning(true);
      let ok = 0;
      for (const r of rs) if ((await sendRecord(r, r.src.evidence_reference))?.status === "CONFIRMED") ok += 1;
      setBulkRunning(false);
      await loadAll();
      setToast(`실적 ${ok}건 제출 완료${ok < rs.length ? ` · ${rs.length - ok}건 실패` : ""}`);
    },
    [sendRecord, loadAll],
  );


  // ───── 화면용 파생 값 ─────
  const derived = useMemo(() => {
    const settlePhase = (s: SettleItem): Phase =>
      isRunning(jobs[s.key]) ? "running" : !s.read || s.read.record.state === "DRAFT" ? "todo" : s.read.chain.converted ? "closed" : "waiting";
    const recordPhase = (r: RecordItem): Phase =>
      isRunning(jobs[r.key]) ? "running" : r.claim.status === "Missing" ? "todo" : r.claim.status === "Recorded" ? "waiting" : "closed";
    const first = records[0]?.claim;
    return {
      settlePhase,
      recordPhase,
      settleTx: (s: SettleItem) => s.read?.submission_event?.tx_hash ?? submitJob(s.jobs, "submit_settlement")?.tx_hash ?? (s.read?.record.state === "SUBMITTED" ? s.read.tx_hash : null) ?? null,
      settleAt: (s: SettleItem) => submitJob(s.jobs, "submit_settlement")?.recorded_at ?? null,
      recordTx: (r: RecordItem) => submitJob(r.jobs, "submit_record")?.tx_hash ?? r.tx ?? null,
      recordAt: (r: RecordItem) => submitJob(r.jobs, "submit_record")?.recorded_at ?? (r.eventTime ? new Date(r.eventTime * 1000).toISOString() : null),
      demoTimestamp: clock?.timestamp ?? first?.demo_timestamp ?? 0,
      demoPeriod: clock?.period ?? first?.demo_period ?? REVIEW_PERIOD,
      blockNumber: clock?.blockNumber ?? first?.block_number ?? 0,
    };
  }, [jobs, records, clock]);

  return {
    loaded,
    loadError,
    reload: loadAll,
    writesEnabled,
    settles,
    records,
    buildings,
    jobs,
    toast,
    pick,
    setPick,
    submitSettle,
    submitRec,
    submitManual,
    submitRecords,
    bulkRunning,
    ...derived,
  };
}

export type MiyuolStore = ReturnType<typeof useMiyuolState>;
const Ctx = createContext<MiyuolStore | null>(null);

export function MiyuolProvider({ children }: { children: ReactNode }) {
  const store = useMiyuolState();
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useMiyuol() {
  const s = useContext(Ctx);
  if (!s) throw new Error("MiyuolProvider 밖에서 사용");
  return s;
}
