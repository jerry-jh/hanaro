import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePublicLedger } from './public-ledger.ts';
import { loadSnapshot } from './client.ts';
import { relay } from './gateway.ts';
import { latestScenario as s, paymentBank } from './scenario.ts';
const fixture=()=>JSON.parse(readFileSync(new URL('./public-ledger.fixture.json',import.meta.url),'utf8'));

test('deployed public fixture: zero stays zero, source and bounded window survive',()=>{
  const result=parsePublicLedger(fixture(),'building-1');
  assert.deepEqual(result.balances,{parking_revenue:0,operating_voucher:0,incentive_voucher:0});
  assert.equal(result.window.fullHistory,false);assert.equal(result.blockNumber,41904799);assert.deepEqual(result.entries,[]);
});
test('unsafe integers, missing funds, wrong audience/network/scope are errors',()=>{
  for(const mutate of [x=>x.balances.pop(),x=>x.balances[0].amount=-1,x=>x.balances[0].amount=Number.MAX_SAFE_INTEGER+1,x=>x.activity.audience='institution',x=>x.chain_id=1,x=>x.building_id='other',x=>x.activity.event_window.full_history=true]) {
    const x=fixture();mutate(x);assert.throws(()=>parsePublicLedger(x,'building-1'));
  }
});
test('public projection drops wallet, evidence, audit, raw events and unsettled amounts',()=>{
  const x=fixture();x.wallet='private-wallet';x.activity.entries=[{entry_key:'safe-id',effect:'payment',purpose:'painting',amount:100000,proof_status:'pending',receipt:null,source:'database',recipient:'private-wallet',audit:{secret:'private-evidence'},events:[{raw:'private-evidence'}]}];
  const result=parsePublicLedger(x,'building-1');assert.equal(result.entries[0].amount,null);assert.doesNotMatch(JSON.stringify(result),/private-/);
});
test('anonymous snapshot calls only view=public and leaves governance unavailable',async(t)=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});const calls=[];
  globalThis.fetch=async url=>{calls.push(url);return Response.json(fixture());};
  const result=await loadSnapshot('building-1');assert.deepEqual(calls,['/api/hanaro/v1/ledger/building-1?view=public']);assert.equal(result.governance,null);assert.equal(result.canWrite,false);
});
test('401/403/503 and malformed success never become mock or zero balances',async(t)=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  for(const status of [401,403,503]) {globalThis.fetch=async()=>Response.json({error:{code:'HTTP_'+status}},{status});await assert.rejects(loadSnapshot('building-1'),e=>e.status===status);}
  globalThis.fetch=async()=>Response.json({});await assert.rejects(loadSnapshot('building-1'));
});
test('remote proxy allows anonymous public reads without forwarding cookies or bearer',async()=>{
  let sent;const response=await relay(new Request('https://mobile.example/api/hanaro/v1/ledger/building-1?view=public',{headers:{cookie:'hanaro_access=secret',Authorization:'Bearer secret'}}),['v1','ledger','building-1'],{baseUrl:'https://backend.example',buildingId:'building-1'},async(url,init)=>{sent={url:String(url),init};return Response.json(fixture());});
  assert.equal(response.status,200);assert.equal(sent.url,'https://backend.example/v1/ledger/building-1?view=public');assert.equal(sent.init.headers.get('Authorization'),null);assert.equal(sent.init.headers.get('Cookie'),null);
});
test('remote POST, dispatch and mutating Job GET are stopped before upstream',async()=>{
  for(const [method,path] of [['POST','v1/actions/vote'],['POST','v1/jobs/00000000-0000-4000-8000-000000000001/dispatch'],['GET','v1/jobs/00000000-0000-4000-8000-000000000001']]) {
    const response=await relay(new Request('https://mobile.example/api/hanaro/'+path,{method,headers:{origin:'https://mobile.example',cookie:'hanaro_access=secret'}}),path.split('/'),{baseUrl:'https://backend.example',buildingId:'building-1',fixtureWrites:true},()=>{throw new Error('upstream forbidden');});assert.equal(response.status,403);
  }
});
test('five bank expected scenario balances and split purposes reconcile locally',()=>{
  assert.equal(s.gross-s.pgFee,s.net);assert.equal(s.building+s.operator,s.net);
  assert.equal(s.building-s.payments[0].amount,s.remaining.parking_revenue);
  assert.equal(s.issued.operating_voucher-s.payments[1].amount,0);
  assert.equal(s.issued.incentive_voucher-s.payments[2].amount-s.expiredReturn.amount,0);
  assert.deepEqual(s.payments.map(p=>[p.from,p.to,p.purpose]),[['bankH','bankB','cleaning'],['bankA','bankC','painting'],['bankA','bankD','lighting']]);
  assert.equal(paymentBank('ParkingRevenue'),'bankH');assert.equal(paymentBank('Voucher'),'bankA');
});
