import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readBarrier,readErrorMessage } from './readonly.ts';
import { parsePublicLedger } from './public-ledger.ts';
import { followJob,jobStatusLabels } from './job-flow.ts';
import { latestScenario as s, paymentBank } from './scenario.ts';
const fixture=()=>JSON.parse(readFileSync(new URL('./public-ledger.fixture.json',import.meta.url),'utf8'));
test('transport guard forbids operational writes, receipt-refresh reads and settlement schema access',()=>{
  assert.equal(readBarrier('GET','/v1/ledger/building-1?view=public'),null);
  for(const [method,path] of [['POST','/v1/actions/issue_claim'],['POST','/v1/jobs/id/dispatch'],['GET','/v1/jobs/id']]) assert.equal(readBarrier(method,path),'READ_ONLY_MODE');
  assert.equal(readBarrier('GET','/v1/buildings/building-1/settlement?settlement_id=demo'),'SCHEMA_NOT_READY');
  for(const code of ['HTTP_401','HTTP_403','HTTP_503','SCHEMA_NOT_READY']) assert.notEqual(readErrorMessage(code),code);
});
test('public ledger projects zero balances and public fields, rejects unsafe data',()=>{
  const data=fixture();assert.deepEqual(parsePublicLedger(data,'building-1').balances,{parking_revenue:0,operating_voucher:0,incentive_voucher:0});
  data.activity.audience='institution';assert.throws(()=>parsePublicLedger(data,'building-1'));
});
test('all seven job states remain distinct; confirmed receipt is not business Paid',async()=>{
  assert.equal(new Set(Object.values(jobStatusLabels)).size,7);
  for(const status of ['CREATED','SIGNED','SUBMITTED','SUBMISSION_UNKNOWN','PRECHECK_FAILED','REVERTED','CONFIRMED']) {
    let count=0;const job={id:'same-job',status};
    const result=await followJob({idempotencyKey:'same-key',jobId:'same-job'},{create:()=>{throw new Error('no recreation');},dispatch:async id=>{assert.equal(id,'same-job');return job;},get:async()=>{count++;return job;}},()=>{},()=>{},async()=>{},2);
    assert.equal(result.status,status);assert.ok(count<=3);assert.equal(result.paid,undefined);
  }
});
test('lost dispatch response resumes saved Job ID and original key',async()=>{
  let saved={idempotencyKey:'original'};let creates=0;const seen=[];
  const transport={create:async key=>{creates++;assert.equal(key,'original');return {id:'one',status:'CREATED'};},dispatch:async()=>{throw new Error('lost response');},get:async id=>{seen.push(id);return {id,status:'SUBMISSION_UNKNOWN'};}};
  await assert.rejects(followJob(saved,transport,x=>{saved={...x};},()=>{},async()=>{}));
  const result=await followJob(saved,transport,x=>{saved={...x};},()=>{},async()=>{});
  assert.equal(creates,1);assert.deepEqual(seen,['one']);assert.equal(result.status,'SUBMISSION_UNKNOWN');
});
test('unknown submission does not dispatch, poll to success or generate another job',async()=>{
  const calls=[];const result=await followJob({idempotencyKey:'key',jobId:'known'},{create:async()=>{throw new Error('forbidden');},dispatch:async()=>{throw new Error('forbidden');},get:async id=>{calls.push(id);return {id,status:'SUBMISSION_UNKNOWN'};}},()=>{},()=>{},async()=>{throw new Error('no poll');});
  assert.equal(result.status,'SUBMISSION_UNKNOWN');assert.deepEqual(calls,['known']);
});
test('latest scenario uses H/B cleaning, A/C painting and A/D lighting',()=>{
  assert.deepEqual(s.payments.map(p=>[p.from,p.to,p.amount]),[['bankH','bankB',80000],['bankA','bankC',100000],['bankA','bankD',20000]]);
  assert.equal(s.building-s.payments[0].amount,13120);assert.equal(s.issued.incentive_voucher-s.payments[2].amount,s.expiredReturn.amount);
  assert.equal(paymentBank('ParkingRevenue'),'bankH');assert.equal(paymentBank('Voucher'),'bankA');
});
