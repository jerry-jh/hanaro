import test from 'node:test';
import assert from 'node:assert/strict';
import {contractResults as r} from './contract-results.ts';
test('saved evidence is explicitly local and records independent passing suites',()=>{
  assert.equal(r.source,'saved_local_evm_verification');assert.equal(r.network,'local Anvil');assert.equal(r.giwaWritesVerified,false);
  assert.equal(r.contractFilesMatched,23);
  assert.deepEqual(r.suites.map(s=>[s.name,s.passed,s.failed]),[['Foundry',200,0],['Contract Python kit',23,0],['Backend Python',196,0],['Local PostgreSQL',26,0]]);
});
test('verified fund movements reconcile to the recorded final building balances',()=>{
  const amount=effect=>r.movements.filter(m=>m.effect===effect).reduce((sum,m)=>sum+m.amount,0);
  const payments=r.movements.filter(m=>m.effect==='payment');
  assert.deepEqual(payments.map(m=>[m.fromBank,m.toBank,m.amount]),[['bankH','bankB',80000],['bankA','bankC',100000],['bankA','bankD',20000]]);
  assert.equal(amount('deposit')-payments[0].amount,r.balances.parking_revenue);
  assert.equal(amount('issue')-payments[1].amount-payments[2].amount-amount('return'),0);
  assert.equal(amount('budget_return'),360000);
  assert.deepEqual(r.balances,{parking_revenue:13120,operating_voucher:0,incentive_voucher:0});
});
test('reverted transaction is not mistaken for paid or a unit-test failure',()=>{
  const reverted=r.failures.find(f=>f.jobStatus==='REVERTED');
  assert.equal(reverted.receiptStatus,0);assert.equal(reverted.businessStatus,'Ready');assert.equal(reverted.assetsUnchanged,true);
  assert.ok(r.failures.every(f=>f.assetsUnchanged));assert.equal(r.jobCounts.REVERTED,1);
  assert.ok(r.movements.every(m=>m.receiptStatus===1&&m.proofStatus==='confirmed'));
});
test('frontend evidence excludes raw private fields, addresses and Anvil transaction links',()=>{
  assert.doesNotMatch(JSON.stringify(r),/0x[0-9a-f]{40}|https?:\/\/|private_key|request_payload|signer_address|tx_hash|evidence_reference/i);
  assert.equal(r.agreement.method,'representative_reported_agreement');assert.equal(r.agreement.yesCount,6);assert.equal(r.agreement.individualVotesRecorded,0);
  assert.equal('voters' in r.agreement,false);assert.equal(r.eventWindow.full_history,false);
});
