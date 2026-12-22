import test from 'node:test';
import assert from 'node:assert/strict';
import {loadResident,submitVote,jobOutcome} from './client.ts';
const id='00000000-0000-4000-8000-000000000001';
const job=(status)=>({id,status,receipt_status:status==='CONFIRMED'?1:null,error_code:null,error_name:null,tx_hash:null});
test('resident reads get a 90-second deadline and honor caller cancellation', async (t) => {
  const caller = new AbortController();
  const deadline = new AbortController();
  const timeout = t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    building_id: 'building-1', resident: '102', chain_id: 91342, source: 'chain',
  }));

  await loadResident('building-1', '102', caller.signal);

  assert.deepEqual(timeout.mock.calls.map(({ arguments: args }) => args[0]), [90_000]);
  const signal = fetch.mock.calls[0].arguments[1].signal;
  caller.abort();
  assert.equal(signal.reason, caller.signal.reason);
});
test('cancelling a queued resident read releases it without sending a request', async (t) => {
  const caller = new AbortController();
  let release;
  const response = new Promise(resolve => { release = resolve; });
  const fetch = t.mock.method(globalThis, 'fetch', async (_path, { signal }) => {
    await response;
    signal.throwIfAborted();
    return Response.json({ building_id: 'building-1', resident: '102', chain_id: 91342, source: 'chain' });
  });

  const active = Array.from({ length: 3 }, () => loadResident('building-1', '102'));
  const cancelled = loadResident('building-1', '102', caller.signal);
  const waiting = loadResident('building-1', '102');
  caller.abort();
  const startedBeforeRelease = fetch.mock.callCount();
  release();
  await Promise.all([...active, waiting, assert.rejects(cancelled, { name: 'AbortError' })]);
  assert.equal(startedBeforeRelease, 3);
  assert.equal(fetch.mock.callCount(), 4);
});
test('unknown submission resumes the same job without creating another action',async(t)=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  const calls=[];let attempt={key:'same-key',proposalId:'3',support:true};
  globalThis.fetch=async(path,init)=>{calls.push({path,...init});return Response.json(job(path.endsWith('/dispatch')?'SUBMISSION_UNKNOWN':path==='\/api/hanaro/v1/actions/vote'?'CREATED':'SUBMITTED'));};
  const first=await submitVote('building-1',attempt,value=>{attempt=value;});
  assert.equal(first.status,'SUBMISSION_UNKNOWN');assert.equal(attempt.jobId,id);
  await submitVote('building-1',attempt,value=>{attempt=value;});
  assert.equal(calls.filter(call=>call.path.endsWith('/actions/vote')).length,1);
  assert.equal(calls.at(-1).path,`/api/hanaro/v1/jobs/${id}`);
});
test('a lost create response retains the original idempotency key on retry',async(t)=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  const keys=[];let attempt={key:'original-key',proposalId:'7',support:false};let first=true;
  globalThis.fetch=async(path,init)=>{if(path.endsWith('/actions/vote')){keys.push(init.headers['Idempotency-Key']);if(first){first=false;throw new TypeError('network unavailable');}}return Response.json(job(path.endsWith('/dispatch')?'CONFIRMED':'CREATED'));};
  await assert.rejects(submitVote('building-1',attempt,value=>{attempt=value;}));
  assert.equal((await submitVote('building-1',attempt,value=>{attempt=value;})).status,'CONFIRMED');
  assert.deepEqual(keys,['original-key','original-key']);
});
test('a saved but undispatched job is dispatched, never recreated',async(t)=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});const calls=[];
  globalThis.fetch=async(path)=>{calls.push(path);return Response.json(job(path.endsWith('/dispatch')?'SUBMITTED':'CREATED'));};
  await submitVote('building-1',{key:'old-key',proposalId:'1',support:true,jobId:id},()=>{});
  assert.deepEqual(calls,[`/api/hanaro/v1/jobs/${id}`,`/api/hanaro/v1/jobs/${id}/dispatch`]);
});
test('only a confirmed successful receipt is successful',()=>{
  assert.equal(jobOutcome(job('CONFIRMED')),'confirmed');
  assert.equal(jobOutcome({...job('CONFIRMED'),receipt_status:null}),'pending');
  for(const status of ['PRECHECK_FAILED','REVERTED','NONCE_CONFLICT'])assert.equal(jobOutcome(job(status)),'failed');
  for(const status of ['CREATED','SIGNED','SUBMITTED','SUBMISSION_UNKNOWN'])assert.equal(jobOutcome(job(status)),'pending');
});
