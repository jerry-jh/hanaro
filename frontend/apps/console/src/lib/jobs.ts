"use client";

// 기관 화면 공통 Job 흐름: createAction → dispatchJob → pollJob (6절)
// 화면에는 진행 상태만 들고, 결과 확정 뒤 업무 GET을 다시 읽는다

import { useCallback, useRef, useState } from "react";
import { ApiError, forgetActionAttempt, isPendingJob, newIdempotencyKey, runAction, type Job, type JobStatus } from "./api";
import { getApiMode } from "./api-mode";

// 화면에 보이는 Job 진행 상태. ERROR는 HTTP 오류 (Job 미생성 등)
export type UiJob = {
  action: string;
  id?: string;
  status: JobStatus | "ERROR";
  error_code?: string | null;
  error_name?: string | null;
  tx_hash?: string | null;
  step?: string; // 두 단계 이상인 흐름의 현재 단계
  retryable?: boolean;
};

export const isRunning = (j?: UiJob) => !!j && !j.retryable && j.status !== "ERROR" && isPendingJob(j.status);

export function useJobs() {
  const [jobs, setJobs] = useState<Record<string, UiJob>>({});
  const attemptKeys = useRef<Record<string,string>>({});
  const errors = useRef<Record<string, string>>({}); // 마지막 HTTP 오류 코드 (Job 미생성)

  const setJob = useCallback(
    (key: string, j: UiJob | null) =>
      setJobs((s) => {
        const next = { ...s };
        if (j) next[key] = j;
        else delete next[key];
        return next;
      }),
    [],
  );

  // Job 흐름 하나를 화면 상태로 따라감. exec는 api.ts의 쓰기 함수 (runAction, submitSettlement 등)
  // CONFIRMED면 표시를 지움 (결과는 업무 GET으로 다시 읽음)
  const track = useCallback(
    async (key: string, action: string, exec: (opts: { idempotencyKey: string; onStatus: (j: Job) => void }) => Promise<Job>, step?: string, attemptKey = key): Promise<Job | null> => {
      setJob(key, { action, status: "CREATED", step });
      try {
        const job = await exec({
          idempotencyKey: attemptKeys.current[attemptKey] ?? (attemptKeys.current[attemptKey] = newIdempotencyKey()),
          onStatus: (j) => setJob(key, { id: j.id, action, status: j.status, error_code: j.error_code, error_name: j.error_name, tx_hash: j.tx_hash, step }),
        });
        if (getApiMode() === "http" && isPendingJob(job.status)) {
          setJob(key, { id: job.id, action, status: job.status, tx_hash: job.tx_hash, step, retryable: true });
        }
        return job;
      } catch (e) {
        const code = e instanceof ApiError ? e.code : "REQUEST_FAILED";
        errors.current[key] = code;
        setJob(key, { action, status: "ERROR", error_code: code, step });
        return null;
      }
    },
    [setJob],
  );
  const errorOf = useCallback((key: string) => errors.current[key] ?? null, []);

  const forgetAttempt = useCallback((scope: string, jobId: string) => {
    const key = attemptKeys.current[scope];
    if (key && forgetActionAttempt(key, jobId)) delete attemptKeys.current[scope];
  }, []);
  const run = useCallback(
    async (key: string, action: string, payload: Record<string, unknown>, buildingId?: string, step?: string, attemptScope?: string, retainConfirmed = false) => {
      const job = await track(key, action, (o) => runAction(action, payload, { ...o, buildingId }), step, attemptScope);
      if (attemptScope && job && !isPendingJob(job.status) && !(retainConfirmed && job.status === "CONFIRMED")) {
        forgetAttempt(attemptScope, job.id);
      }
      return job;
    },
    [forgetAttempt, track],
  );

  return { jobs, setJobs, setJob, run, track, errorOf, forgetAttempt, pendingJob: (key: string) => isRunning(jobs[key]) };
}
