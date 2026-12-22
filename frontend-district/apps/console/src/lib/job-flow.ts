export type FlowJob = { id: string; status: "CREATED"|"SIGNED"|"SUBMITTED"|"SUBMISSION_UNKNOWN"|"PRECHECK_FAILED"|"REVERTED"|"CONFIRMED" };
export type Attempt = { idempotencyKey: string; jobId?: string };
export const jobStatusLabels:Record<FlowJob["status"],string> = {
  CREATED:"Job 생성됨", SIGNED:"서명됨", SUBMITTED:"제출됨 · 확정 대기",
  SUBMISSION_UNKNOWN:"제출 결과 불명 · 동일 Job 확인 필요", PRECHECK_FAILED:"사전 검증 실패",
  REVERTED:"거래 되돌림", CONFIRMED:"거래 확정 · 업무 상태 재조회 필요",
};
/** Injected transport is used only with local fixtures in FE-2. Unknown is unresolved. */
export async function followJob<T extends FlowJob>(attempt: Attempt, transport: {
  create:(key:string)=>Promise<T>; dispatch:(id:string)=>Promise<T>; get:(id:string)=>Promise<T>;
}, save:(attempt:Attempt)=>void, onStatus:(job:T)=>void, wait:()=>Promise<void>, maxPolls=30):Promise<T> {
  save(attempt);
  let job = attempt.jobId ? await transport.get(attempt.jobId) : await transport.create(attempt.idempotencyKey);
  attempt.jobId = job.id; save(attempt); onStatus(job);
  if (job.status === "CREATED" || job.status === "SIGNED") {
    job = await transport.dispatch(job.id); onStatus(job);
  }
  for (let i=0; i<maxPolls && job.status === "SUBMITTED"; i++) {
    await wait(); job = await transport.get(job.id); onStatus(job);
  }
  return job;
}
