export type FlowJob = { id: string; status: "CREATED"|"SIGNED"|"SUBMITTED"|"SUBMISSION_UNKNOWN"|"PRECHECK_FAILED"|"REVERTED"|"CONFIRMED"|"NONCE_CONFLICT" };
export type Attempt = { idempotencyKey: string; jobId?: string };
export const jobStatusLabels:Record<FlowJob["status"],string> = {
  CREATED:"요청 접수됨", SIGNED:"서명됨", SUBMITTED:"제출됨 · 확정 대기",
  SUBMISSION_UNKNOWN:"제출 결과 불명 · 같은 요청 확인 필요", PRECHECK_FAILED:"사전 검증 실패",
  REVERTED:"거래 되돌림", CONFIRMED:"거래 확정 · 반영 확인 중",
  NONCE_CONFLICT:"다른 거래가 같은 nonce 사용 · 제출 실패",
};
const submissionBackoffMs = [1_000, 2_000, 4_000];

type Options<T> = {
  maxPolls?: number;
  decideDispatch?: (job: T, defaultDispatch: boolean) => boolean;
  tolerateTransientError?: (reason: unknown) => boolean;
  retryUnknown?: boolean;
  resumeWithDispatch?: boolean;
};

/** Keep the original Job ID through dispatch, polling, and recovery. */
export async function followJob<T extends FlowJob>(attempt: Attempt, transport: {
  create:(key:string)=>Promise<T>; dispatch:(id:string)=>Promise<T>; get:(id:string)=>Promise<T>;
}, save:(attempt:Attempt)=>void, onStatus:(job:T)=>void, wait:(delayMs?:number)=>Promise<void>,
  { maxPolls = 30, decideDispatch, tolerateTransientError, retryUnknown, resumeWithDispatch }: Options<T> = {}):Promise<T> {
  save(attempt);
  const existingId = attempt.jobId;
  const dispatchFirst = Boolean(existingId && resumeWithDispatch);
  let job = existingId
    ? await (dispatchFirst ? transport.dispatch(existingId) : transport.get(existingId))
    : await transport.create(attempt.idempotencyKey);
  const jobId = existingId ?? job.id;
  attempt.jobId = jobId;
  save(attempt);
  onStatus(job);
  if (!dispatchFirst) {
    const defaultDispatch = job.status === "CREATED" || job.status === "SIGNED";
    if (decideDispatch?.(job, defaultDispatch) ?? defaultDispatch) {
      job = await transport.dispatch(jobId);
      onStatus(job);
    }
  }
  let polls = 0;
  let retries = 0;
  while (true) {
    const retrySubmission = job.status === "SUBMISSION_UNKNOWN" && retryUnknown && retries < submissionBackoffMs.length;
    if (retrySubmission) {
      await wait(submissionBackoffMs[retries++]);
    } else if (job.status === "SUBMITTED" && polls < maxPolls) {
      polls++;
      await wait();
    } else {
      break;
    }
    try {
      job = await (retrySubmission ? transport.dispatch(jobId) : transport.get(jobId));
    } catch (reason) {
      if (!tolerateTransientError?.(reason)) throw reason;
      continue;
    }
    onStatus(job);
  }
  return job;
}
