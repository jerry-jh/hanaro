import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { institutionRole, readErrorMessage, headerWriteStatus, isAnonymousLedgerRead } from './readonly.ts';
import { parsePublicLedger } from '../../../../shared/public-ledger.ts';
import { followJob,jobStatusLabels } from '../../../../shared/job-flow.ts';
import { latestScenario as s, paymentBank } from './scenario.ts';
const fixture=()=>JSON.parse(readFileSync(new URL('./public-ledger.fixture.json',import.meta.url),'utf8'));
test('console routes select the configured institution role without bearer credentials',()=>{
  assert.deepEqual(['/district','/platform','/miyuol','/bank-a','/bank-h','/bank-b/','/bok','/vendor','/operator','/constructor'].map(institutionRole), ['district','platform','platform','bankA','bankH','bankB','centralBank','vendor','operator',undefined]);
  for(const code of ['HTTP_401','HTTP_403','HTTP_503','SCHEMA_NOT_READY']) assert.notEqual(readErrorMessage(code),code);
});
test('public ledger projects zero balances and public fields, rejects unsafe data',()=>{
  const data=fixture();assert.deepEqual(parsePublicLedger(data,'building-1').balances,{parking_revenue:0,operating_voucher:0,incentive_voucher:0});
  data.activity.audience='institution';assert.throws(()=>parsePublicLedger(data,'building-1'));
});
test('public ledger keeps confirmed transactions newest first and hides database-only rows', () => {
  const data = fixture();
  const hash = `0x${'a'.repeat(64)}`;
  const confirmed = { effect: 'payment', purpose: 'cleaning', amount: 80000, proof_status: 'confirmed', source: 'chain+database' };
  data.activity.entries = [
    { entry_key: 'database', effect: 'none', amount: 80000, proof_status: 'database_only', source: 'database' },
    { ...confirmed, entry_key: 'old', block_number: 41904600, tx_hash: 'invalid', receipt: { status: 1 } },
    { ...confirmed, entry_key: 'new', block_number: 41904700, tx_hash: hash, receipt: { status: 1 } },
  ];
  const { entries } = parsePublicLedger(data, 'building-1');
  assert.deepEqual(entries.map(entry => entry.id), ['new', 'old']);
  assert.deepEqual(entries[0], { id: 'new', purpose: '청소비', effect: '지급', amount: 80000, proof: '확정', blockNumber: 41904700, txHash: hash });
  assert.equal(entries[1].txHash, null);
});
test('the real console header describes access and the mock header reports its switch', () => {
  assert.equal(headerWriteStatus('http', true, false), 'Real · 읽기 전용');
  assert.equal(headerWriteStatus('http', true, true), 'Real · 체인 쓰기 가능');
  assert.equal(headerWriteStatus('mock', true, false), '체인 쓰기 꺼짐');
  assert.equal(headerWriteStatus('mock', true, true), null);
  assert.equal(headerWriteStatus('mock', false, false), null);
});
test('only public ledger page reads bypass institution authentication', () => {
  assert.equal(isAnonymousLedgerRead('/v1/ledger/building-1?view=public'), true);
  assert.equal(isAnonymousLedgerRead('/v1/ledger/building-1?view=public&offset=20&to_block=41904799'), true);
  assert.equal(isAnonymousLedgerRead('/v1/ledger/building-1?view=member&offset=20&to_block=41904799'), false);
  assert.equal(isAnonymousLedgerRead('/v1/actions?view=public&offset=20&to_block=41904799'), false);
});
test('all eight job states remain distinct; confirmed receipt is not business Paid',async()=>{
  assert.equal(new Set(Object.values(jobStatusLabels)).size,8);
  for(const status of Object.keys(jobStatusLabels)) {
    let count=0;const job={id:'same-job',status};
    const result=await followJob({idempotencyKey:'same-key',jobId:'same-job'},{create:()=>{throw new Error('no recreation');},dispatch:async id=>{assert.equal(id,'same-job');return job;},get:async()=>{count++;return job;}},()=>{},()=>{},async()=>{},{maxPolls:2});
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
test('mock scenario uses the amounts and bank routes from deck pages 18–20',()=>{
  assert.deepEqual([s.gross, s.pgFee, s.net, s.building, s.operator], [160_000, 4_800, 155_200, 93_120, 62_080]);
  assert.deepEqual(s.issued, { operating_voucher: 100_000, incentive_voucher: 40_000 });
  assert.deepEqual(s.payments.map(p => [p.from, p.to, p.amount]), [
    ['bankD', 'bankF', 80_000], ['bankA', 'bankG', 100_000], ['bankA', 'bankH', 40_000],
  ]);
  assert.equal(s.expiredReturn.amount, 40_000);
  assert.equal(s.building - s.payments[0].amount, s.remaining.parking_revenue);
  assert.deepEqual(s.remaining, { parking_revenue: 13_120, operating_voucher: 100_000, incentive_voucher: 0 });
  assert.equal(paymentBank('ParkingRevenue'),'bankD');assert.equal(paymentBank('Voucher'),'bankA');
});

test('all deck banks select their own institution principal', () => {
  for (const letter of 'ABCDEFGH') {
    assert.equal(institutionRole('/bank-' + letter.toLowerCase()), 'bank' + letter);
  }
});
