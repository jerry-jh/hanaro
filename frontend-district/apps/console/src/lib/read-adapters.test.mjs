import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ledgerView,paymentView,governanceView,supportView } from './read-adapters.ts';
const ledger=JSON.parse(readFileSync(new URL('./public-ledger.fixture.json',import.meta.url),'utf8'));
const chain={source:'chain',chain_id:91342,building_id:'building-1',block_number:1,block_hash:'fixture',confirmations:1,demo_timestamp:1,demo_period:202610,unit:'KRW',unsupported:[]};
test('wire object funds preserve per-fund amounts and single payment total',()=>{
  const raw=structuredClone(ledger);raw.activity.entries=[{entry_key:'mixed',action:'execute_payment',category:'voucher_payment',effect:'payment',funds:[{fund:'operating_voucher',amount:100000},{fund:'incentive_voucher',amount:20000}],amount:120000,source:'chain',stage:'execution',proof_status:'confirmed',events:[],business_kind:'payment',business_id:'3',receipt:{status:1,block_number:1,confirmations:1,gas_used:null}}];
  const entry=ledgerView(raw).activity.entries[0];assert.equal(entry.amount,120000);assert.deepEqual(entry.fund_parts,[{fund:'operating_voucher',amount:100000},{fund:'incentive_voucher',amount:20000}]);assert.equal(entry.request_id,'3');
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
  const value=supportView({...chain,building_wallet:'private',active_support_mode:'FacilityImprovement',enrollment:{enrolled:true},balances:ledger.balances,programs:[{program:0,allowed_scopes:['parking-maintenance'],min_spaces:5,rate:20000,expiry:1,expired:false,voucher_balance:0,unallocated_budget:1000000}]});
  assert.equal(value.support_mode,'facility_improvement');assert.equal(value.programs[0].rule.min_open_spaces,5);assert.equal(value.programs[0].voucher_balance,0);assert.equal(value.programs[0].unallocated_budget,1000000);assert.equal(value.balances[1].amount,0);
});
