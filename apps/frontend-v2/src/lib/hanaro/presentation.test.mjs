import test from 'node:test';
import assert from 'node:assert/strict';
import {reasonMessage, receiptRows, explorerTransactionUrl, scopeName} from './presentation.ts';
import {transactionFromActivity, snapshotFromResponses} from './model.ts';

const hash='0x'+'a'.repeat(64);
const entry={entry_key:'one',action:'execute_payment',effect:'none',funds:[{fund:'voucher_combined',amount:20000}],amount:20000,purpose:'other',program:null,period:202610,proof_status:'database_only',receipt:null,tx_hash:null,demo_timestamp:null,events:[],unsupported:[],source:'database',job_status:'PRECHECK_FAILED',stage:'precheck',reason_code:'SCOPE_NOT_ALLOWED'};

test('precheck rejection has a reason but no fabricated debit, receipt or explorer link',()=>{
  const transaction=transactionFromActivity(entry);
  assert.equal(transaction.status,'사전 점검 거부');
  assert.equal(transaction.amount,null);
  assert.equal(transaction.hash,null);
  assert.equal(explorerTransactionUrl(91342,transaction.hash),null);
  assert.deepEqual(receiptRows(entry),[['처리 사유','지원금의 허용 용도와 맞지 않습니다.'],['처리 단계','사전 점검']]);
});

test('a reverted receipt keeps its real transaction link without a monetary effect',()=>{
  const reverted={...entry,proof_status:'reverted',job_status:'REVERTED',stage:'receipt',tx_hash:hash,receipt:{status:0,block_number:41812609,confirmations:2}};
  const transaction=transactionFromActivity(reverted);
  assert.equal(transaction.status,'실행 실패');
  assert.equal(transaction.amount,null);
  assert.equal(explorerTransactionUrl(91342,transaction.hash),`https://sepolia-explorer.giwa.io/tx/${hash}`);
  assert.ok(receiptRows(reverted).some(([label,value])=>label==='거래 실행'&&value==='실패'));
  assert.equal(explorerTransactionUrl(31337,hash),null);
});

test('hold/reject claim are confirmed decisions, not incoming grants',()=>{
  const ledger={building_id:'building-1',chain_id:91342,block_number:1,source:'chain+database',balances:['parking_revenue','operating_voucher','incentive_voucher'].map(fund=>({fund,amount:0,source:'chain'})),activity:{entries:['hold_claim','reject_claim'].map(action=>({...entry,entry_key:action,action,program:0,proof_status:'confirmed',job_status:'CONFIRMED',receipt:{status:1},tx_hash:hash})),has_more:false}};
  const governance={building_id:'building-1',chain_id:91342,source:'chain',owner_count:8,demo_timestamp:1790812800,demo_period:202610,current_proposal:null,active_policy:null};
  const result=snapshotFromResponses('building-1',ledger,governance,{actions:[]});
  assert.deepEqual(result.transactions.map(item=>item.status),['보류','반려']);
  assert.ok(result.transactions.every(item=>item.amount===null&&item.direction==='none'));
});

test('only nonzero programs are named in a confirmed grant payment',()=>{
  const transaction=transactionFromActivity({...entry,effect:'payment',proof_status:'confirmed',receipt:{status:1},funds:[{fund:'operating_voucher',amount:0},{fund:'incentive_voucher',amount:20000}]});
  assert.equal(transaction.fund,'과태료 인센티브');
  assert.equal(transaction.amount,-20000);
});

test('explorer links use only validated backend hashes; event payload cannot supply a hash',()=>{
  const invalid=transactionFromActivity({...entry,tx_hash:'0x123',events:[{contract:'SettlementVault',event:'PaymentExecuted',values:{transactionHash:hash}}]});
  assert.equal(invalid.hash,null);
  assert.equal(explorerTransactionUrl(91342,'javascript:alert(1)'),null);
});

test('reason translations respect server codes and contract names without guessing unknown errors',()=>{
  assert.equal(reasonMessage('SCOPE_NOT_ALLOWED'),reasonMessage(null,'ScopeNotAllowed'));
  assert.match(reasonMessage('INSUFFICIENT_VOUCHER_BALANCE'),/지원금이 부족/);
  assert.match(reasonMessage('APPROVALS_MISSING'),/승인이 부족/);
  assert.equal(reasonMessage('UNKNOWN_NEW_ERROR'),'처리 사유를 확인해 주세요.');
  assert.equal(scopeName('parking-lighting'),'주차장 조명');
  assert.equal(scopeName('0x'+Buffer.from('parking-maintenance').toString('hex').padEnd(64,'0')),'주차장 유지보수');
});
