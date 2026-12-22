import test from 'node:test';
import assert from 'node:assert/strict';
import {submitVote,jobOutcome} from './client.ts';
const id='00000000-0000-4000-8000-000000000001';
const job=(status)=>({id,status,receipt_status:status==='CONFIRMED'?1:null,error_code:null,error_name:null,tx_hash:null});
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
  for(const status of ['PRECHECK_FAILED','REVERTED'])assert.equal(jobOutcome(job(status)),'failed');
  for(const status of ['CREATED','SIGNED','SUBMITTED','SUBMISSION_UNKNOWN'])assert.equal(jobOutcome(job(status)),'pending');
});
