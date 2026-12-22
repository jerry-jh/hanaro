"use client";
import { getApiMode } from "./api-mode";

// 시연 운영 화면 상태. 읽기는 전부 api.ts
// 권한: 시계 넘기기(advance_clock), 안건 마감(close_proposal)만. 돈을 움직이는 쓰기 없음
// 지표와 최근 거래는 건물별 장부 activity와 청구 조회에서 계산 (숫자를 적어 두지 않음)

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError,
  getActions,
  getClaim,
  getClock,
  getGovernance,
  getLedger,
  getSupport,
  listBuildings,
  listPaymentRequests,
  mockControls,
  type ActivityEntry,
  type BuildingInfo,
  type ClaimResponse,
  type ClockResponse,
  type GovernanceResponse,
  type RequestRef,
} from "./api";
import { isRunning, useJobs } from "./jobs";
import { REVIEW_PERIOD, ymd } from "./labels";
import { MEMO_KEY } from "./store";

export type OpEntry = ActivityEntry & { building_id: string; building: string };
export type SceneClaim = ClaimResponse & { building_id: string; building: string };

// 시연 장면 건물 (교수님 문서: 빌라 1동 주인공, 빌라 2동 보류, 아파트 1동 반려). 실제 API는 설정 건물 하나
const SCENE = ["building-1", "building-2", "building-3"];
const DAY = 86400;
const KST = 9 * 3600;

function useOperatorState() {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [writesEnabled, setWritesEnabled] = useState(false);
  const [clock, setClock] = useState<ClockResponse | null>(null);
  const [gov, setGov] = useState<GovernanceResponse | null>(null);
  const [buildings, setBuildings] = useState<BuildingInfo[]>([]);
  const [entries, setEntries] = useState<OpEntry[]>([]);
  const [refs, setRefs] = useState<RequestRef[]>([]);
  const [claims, setClaims] = useState<SceneClaim[]>([]);
  const [expiry, setExpiry] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const { jobs, setJobs, run } = useJobs();

  const loadAll = useCallback(async () => {
    try {
      const [list, actions, c, g] = await Promise.all([listBuildings(), getActions(), getClock(), getGovernance()]);
      const rs = getApiMode() === "http"
        ? (await Promise.all(list.map(b => listPaymentRequests(b.building_id)))).flat() : await listPaymentRequests();
      const scene = list.filter((b) => SCENE.includes(b.building_id));
      const [support, ledgers, cs] = await Promise.all([
        getSupport(list[0]?.building_id),
        Promise.all(list.map((b) => getLedger(true, b.building_id))),
        Promise.all(scene.flatMap((b) => ([0, 1] as const).map(async (p) => ({ ...(await getClaim(p, REVIEW_PERIOD, b.building_id)), building_id: b.building_id, building: b.name })))),
      ]);
      setWritesEnabled(getApiMode() === "mock" && actions.chain_writes_enabled);
      setClock(c);
      setGov(g);
      setBuildings(list);
      setRefs(rs);
      setEntries(
        ledgers
          .flatMap((l, i) => (l.activity?.entries ?? []).map((e) => ({ ...e, building_id: list[i].building_id, building: list[i].name })))
          .sort((a, b) => (b.demo_timestamp ?? 0) - (a.demo_timestamp ?? 0)),
      );
      setClaims(cs);
      setExpiry(support.programs[0]?.expiry ?? 0);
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

  // 시간 넘기기 (advance_clock, operator). 확정 뒤 시계·장부를 다시 읽음
  const advance = useCallback(
    async (next: number) => {
      const job = await run("clock", "advance_clock", { next_timestamp: next });
      await loadAll();
      if (job?.status === "CONFIRMED") setToast(`시연 시각 ${ymd(next)}`);
    },
    [run, loadAll],
  );
  // 안건 마감 (close_proposal, operator)
  const close = useCallback(async () => {
    const id = gov?.current_proposal?.proposal_id;
    if (!id) return;
    const job = await run("close", "close_proposal", { proposal_id: Number(id) });
    await loadAll();
    if (job?.status === "CONFIRMED") setToast(`안건 #${id} 마감 완료`);
  }, [gov, run, loadAll]);

  // mock 전용: 처리 내용 초기화 (모든 기관 화면이 같은 예시 상태)
  const reset = useCallback(async () => {
    mockControls.reset();
    try {
      localStorage.removeItem(MEMO_KEY);
    } catch {}
    setJobs({});
    await loadAll();
    setToast("처리 내용 초기화 완료");
  }, [loadAll, setJobs]);

  const derived = useMemo(() => {
    const now = clock?.timestamp ?? 0;
    const today = Math.floor((now + KST) / DAY);
    // 다음 시각 후보: +1일, 월말(그달 마지막 날 00:00), 기한 다음 날
    const d = new Date((now + KST) * 1000);
    const monthEnd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0) / 1000 - KST;
    return {
      now,
      today,
      plusDay: now + DAY,
      monthEnd: monthEnd > now ? monthEnd : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0) / 1000 - KST,
      afterExpiry: expiry ? Math.floor((expiry + KST) / DAY + 1) * DAY - KST : 0,
    };
  }, [clock, expiry]);

  return {
    loaded,
    loadError,
    reload: loadAll,
    writesEnabled,
    clock,
    gov,
    buildings,
    entries,
    refs,
    claims,
    expiry,
    toast,
    jobs,
    advance,
    close,
    reset,
    canReset: mockControls.enabled,
    busy: isRunning(jobs.clock) || isRunning(jobs.close),
    ...derived,
  };
}

export type OperatorStore = ReturnType<typeof useOperatorState>;
const Ctx = createContext<OperatorStore | null>(null);

export function OperatorProvider({ children }: { children: ReactNode }) {
  const store = useOperatorState();
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useOperator() {
  const s = useContext(Ctx);
  if (!s) throw new Error("OperatorProvider 밖에서 사용");
  return s;
}
