import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotFromResponses, transactionFromActivity, confirmedBenefits} from './model.ts';
const balances=['parking_revenue','operating_voucher','incentive_voucher'].map((fund,index)=>({fund,amount:[13120,0,20000][index],unit:'KRW',source:'chain'}));
const ledger={building_id:'building-1',chain_id:91342,block_number:123,source:'chain+database',balances,settlements:[{building_share:999999,state:'DRAFT'}],activity:{entries:[],has_more:false}};
const governance={building_id:'building-1',chain_id:91342,source:'chain',owner_count:8,demo_timestamp:1790812800,demo_period:202610,current_proposal:null,active_policy:null,caller_voting_eligible:false};
const actions={actions:[],chain_writes_enabled:false};
const entry={entry_key:'payment:1',action:'execute_payment',effect:'payment',funds:[{fund:'operating_voucher',amount:100000},{fund:'incentive_voucher',amount:20000}],amount:120000,purpose:'painting',program:null,period:202610,proof_status:'confirmed',receipt:{status:1},tx_hash:'0x123',demo_timestamp:1790812800,events:[],unsupported:[],source:'chain'};
test('balances remain separate; a DB settlement does not mint a balance',()=>{
  const value=snapshotFromResponses('building-1',ledger,governance,actions);
  assert.deepEqual(value.balances,{parking_revenue:13120,operating_voucher:0,incentive_voucher:20000});
  assert.equal(value.canWrite,false);
});
test('a verified mixed voucher payment is counted once, not once per fund',()=>{
  const value=transactionFromActivity(entry);
  assert.equal(value.amount,-120000);assert.equal(value.direction,'out');assert.match(value.fund,/운영보전금.*인센티브/);
});
test('pending/reverted/missing proof never becomes a completed monetary effect',()=>{
  for(const proof_status of ['pending','reverted','missing_event','missing_receipt','database_only'])assert.equal(transactionFromActivity({...entry,proof_status}).amount,null);
  assert.equal(transactionFromActivity({...entry,receipt:{status:0}}).amount,null);
});
test('benefits exclude other months, grant receipts, and pending payments',()=>{
  const transactions=[entry,{...entry,entry_key:'prior',period:202609},{...entry,entry_key:'pending',proof_status:'pending'},{...entry,entry_key:'grant',effect:'issue'}].map(transactionFromActivity);
  const value=snapshotFromResponses('building-1',ledger,governance,actions);
  assert.deepEqual(confirmedBenefits({...value,transactions}).map(item=>item.id),['payment:1']);
});
test('wrong scope, network, absent funds and unsafe integer amounts fail explicitly',()=>{
  assert.throws(()=>snapshotFromResponses('other',ledger,governance,actions));
  assert.throws(()=>snapshotFromResponses('building-1',{...ledger,chain_id:1},governance,actions));
  assert.throws(()=>snapshotFromResponses('building-1',{...ledger,balances:balances.slice(0,2)},governance,actions));
  assert.throws(()=>snapshotFromResponses('building-1',{...ledger,balances:balances.map(b=>({...b,amount:Number.MAX_SAFE_INTEGER+1}))},governance,actions));
});

test('representative agreement preserves a tally with no individual on-chain votes',()=>{
  const proposal={proposal_id:'1',deadline:1790812800,votes:0,yes_count:6,closed:true,passed:true,voting_open:false,decision_method:'representative_reported_agreement',rules:[]};
  const value=snapshotFromResponses('building-1',ledger,{...governance,current_proposal:proposal,active_policy:proposal},actions);
  assert.equal(value.governance.active_policy.yes_count,6);
  assert.equal(value.governance.active_policy.votes,0);
  assert.throws(()=>snapshotFromResponses('building-1',ledger,{...governance,current_proposal:{...proposal,decision_method:'onchain_votes'}},actions));
  assert.throws(()=>snapshotFromResponses('building-1',ledger,{...governance,current_proposal:{...proposal,yes_count:9}},actions));
});

test('a representative tally validates headcount and weight independently',()=>{
  const proposal={proposal_id:'1',deadline:1790812800,votes:0,yes_count:6,yes_weight:6,closed:true,passed:true,voting_open:false,decision_method:'representative_reported_agreement',rules:[]};
  const value=snapshotFromResponses('building-1',ledger,{...governance,total_weight:8,current_proposal:proposal},actions);
  assert.equal(value.governance.current_proposal.yes_weight,6);
  assert.throws(()=>snapshotFromResponses('building-1',ledger,{...governance,total_weight:8,current_proposal:{...proposal,yes_weight:9}},actions));
});
