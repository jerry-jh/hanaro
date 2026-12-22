import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === './labels' ? './labels.ts' : specifier, context);
  },
});
const { ledgerView,paymentView,governanceView,supportView,claimView,settlementView,jobView,fundAmount } = await import('./read-adapters.ts');
const ledger=JSON.parse(readFileSync(new URL('./public-ledger.fixture.json',import.meta.url),'utf8'));
const chain={source:'chain',chain_id:91342,building_id:'building-1',block_number:1,block_hash:'fixture',confirmations:1,demo_timestamp:1,demo_period:202610,unit:'KRW',unsupported:[]};
test('wire object funds preserve per-fund amounts and single payment total',()=>{
  const raw=structuredClone(ledger);raw.activity.entries=[{entry_key:'mixed',action:'execute_payment',category:'voucher_payment',effect:'payment',funds:[{fund:'operating_voucher',amount:100000},{fund:'incentive_voucher',amount:20000}],amount:120000,source:'chain',stage:'execution',proof_status:'confirmed',events:[],business_kind:'payment',business_id:'3',receipt:{status:1,block_number:1,confirmations:1,gas_used:null}}];
  const entry=ledgerView(raw).activity.entries[0];assert.equal(entry.amount,120000);assert.deepEqual(entry.fund_parts,[{fund:'operating_voucher',amount:100000},{fund:'incentive_voucher',amount:20000}]);assert.equal(entry.request_id,'3');
});
test('the ledger conversion filter receives settlement deposits only',()=>{
  const raw=structuredClone(ledger);
  const entry={effect:'deposit',funds:[],source:'chain',stage:'execution',proof_status:'confirmed',events:[]};
  raw.activity.entries=[
    {...entry,entry_key:'conversion',action:'convert_settlement',category:'parking_conversion'},
    {...entry,entry_key:'deposit',action:'chain_observation',category:'parking_deposit'},
    {...entry,entry_key:'pending',action:'convert_settlement',category:'parking_conversion',effect:'none'},
  ];
  assert.deepEqual(ledgerView(raw).activity.entries.map(e=>e.effect),['conversion','deposit','none']);
});
test('wire payment source and approval count adapt without confusing approval array',()=>{
  for(const [source,expected] of [['ParkingRevenue',0],['Voucher',1]]) {
    const value=paymentView({...chain,payment_source:source,approval_count:2,approvals:[{address:'private',approved:true}],related_jobs:[],request_event:{event:'PaymentRequested'}});
    assert.equal(value.payment_source,expected);assert.equal(value.approvals,2);assert.equal(value.creation_event.event,'PaymentRequested');
  }
});
test('representative report never generates individual votes, opposition or non-voters',()=>{
  const value=governanceView({...chain,current_proposal_id:'1',owner_count:8,total_weight:8,current_proposal:{proposal_id:'1',decision_method:'representative_reported_agreement',yes_count:6,votes:0,voters:[{address:'ignored',weight:1,voted:false}],closed:true,passed:true,deadline:1,voting_open:false,deadline_passed:true,can_close:false}});
  assert.equal(value.current_proposal.yes_count,6);assert.equal(value.current_proposal.votes,0);assert.deepEqual(value.current_proposal.voters,[]);assert.equal(value.current_proposal.created_at,null);
});
test('support maps real fields and keeps global unallocated budget separate from vault balance',()=>{
  const value=supportView({...chain,building_wallet:'private',active_support_mode:'FacilityImprovement',enrollment:{enrolled:true},balances:ledger.balances,programs:[{program:0,allowed_scopes:['parking-maintenance'],scopes_complete:true,min_spaces:5,rate:20000,expiry:1,expired:false,voucher_balance:0,unallocated_budget:1000000}]});
  assert.equal(value.support_mode,'facility_improvement');assert.equal(value.programs[0].rule.min_open_spaces,5);assert.equal(value.programs[0].voucher_balance,0);assert.equal(value.programs[0].unallocated_budget,1000000);assert.equal(value.balances[1].amount,0);
});
test('bank issuance describes unavailable scope evidence and keeps the confirmed expiry', () => {
  const value = supportView({
    ...chain, building_wallet: 'private', enrollment: { enrolled: true }, balances: [],
    unsupported: ['scope_enumeration_requires_program_creation_events'],
    programs: [{ program: 0, allowed_scopes: null, scopes_complete: false, expiry: 1798729199 }],
  });
  assert.equal(value.programs[0].scope, '체인 조회 범위 밖');
  assert.equal(value.programs[0].expiry, 1798729199);
});
test('support scopes use Korean payment-purpose labels and never show raw bytes32', () => {
  const word = (value) => `0x${Buffer.from(value).toString('hex').padEnd(64, '0')}`;
  const value = supportView({
    ...chain, enrollment: { enrolled: true }, balances: [],
    programs: [
      { program: 0, scopes_complete: true, allowed_scopes: [word('parking-maintenance')] },
      { program: 1, scopes_complete: true, allowed_scopes: [word('parking-lighting')] },
      { program: 1, scopes_complete: true, allowed_scopes: [word('unmapped')] },
      { program: 1, scopes_complete: true, allowed_scopes: [] },
      { program: 1, scopes_complete: false, allowed_scopes: [word('parking-lighting')] },
    ],
  });
  assert.deepEqual(value.programs.map(p => p.scope), [
    '수선·도색', '조명', '등록된 사용 용도', '허용 용도 없음', '체인 조회 범위 밖',
  ]);
});
test('claim adaptation preserves missing evidence and decodes recognized review reasons', () => {
  const value = claimView({...chain,program:1,period:202611,first:4,second:8,amount:0,status:'Rejected',reason_code:'USAGE_BELOW_THRESHOLD',issued_amount:0,unallocated_budget:1000,expiry:0,expired:false});
  assert.equal(value.reason_code, 'USAGE_BELOW_THRESHOLD');
  assert.equal(value.claim_id, null);
  assert.equal(value.evidence_reference, null);
});
test('settlement and job wire fields retain verified shares and recorded timestamps', () => {
  const state = settlementView({record:{record_id:'r',settlement_id:'s',period:202611,building_share:93120,gross_amount:160000,pg_fee_amount:4800,net_amount:155200,operator_share:62080,state:'CONVERTED',offchain_reference:'source-1',submit_job_id:'j',convert_job_id:'c',deposit_confirmation:null},chain,amount_matches:true,submission_event:null,conversion_event:null,conversion_verified:false});
  assert.deepEqual([state.record.building_amount,state.record.pg_fee,state.record.operator_amount,state.record.source_reference],[93120,4800,62080,'source-1']);
  assert.equal(jobView({id:'j',status:'CONFIRMED',created_at:'first',confirmed_at:'last'}).recorded_at,'last');
  assert.equal(jobView({id:'other',status:'CREATED',created_at:'first'}).recorded_at,'first');
});
test('a mixed disbursement attributes only the verified amount to each fund', () => {
  const e = {funds:['operating_voucher','incentive_voucher'],fund_parts:[{fund:'operating_voucher',amount:100000},{fund:'incentive_voucher',amount:20000}],amount:120000};
  assert.equal(fundAmount(e,'operating_voucher'),100000);
  assert.equal(fundAmount(e,'incentive_voucher'),20000);
  assert.equal(fundAmount({...e,fund_parts:undefined},'operating_voucher'),null);
  assert.equal(fundAmount({...e,funds:['operating_voucher'],fund_parts:undefined},'operating_voucher'),120000);
});
