import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import * as labels from './labels.ts';

const require = createRequire(import.meta.url);
const h = React.createElement;
const hide = () => null;
const deployment = require('../../../../shared/deployment.ts');
const bankActivity = { bankActivityRows: rows => rows, bankAuditRows: rows => rows, bankFundLabel: fund => labels.FUND_LABEL[fund] };
const components = {
  Badge: ({ children }) => h('span', null, children),
  Empty: hide, JobButton: ({ label }) => h('button', null, label), JobLine: hide,
  Kpi: hide, Pager: hide, Search: hide, Source: hide, Tx: hide,
  usePaged: rows => ({ slice: rows }),
};

function load(path, imports) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(id => imports[id] ?? require(id), exports);
  return exports;
}

function payment(source = 1, approvals = 2) {
  return {
    building_id: 'building-2', building: '건물 2', key: 'building-2:7', split: [],
    ref: { purpose_code: 'painting', recipient_label: '도색 업체', created_at: '2026-11-25T00:00:00Z' },
    read: { request_id: '7', amount: 40_000, payment_source: source, approvals, approvals_required: 2,
      service_confirmed: true, chain_status: approvals < 2 ? 'AwaitingApproval' : 'Ready', execution_attempts: [] },
  };
}

const failedTx = `0x${'ab'.repeat(32)}`;

function executionView(request, incentiveBalance) {
  return renderToStaticMarkup(h(paymentView({
    useBank: () => ({ payReqs: [request], requestRefusals: [], jobs: {}, writesEnabled: true, retryOutcomes: [],
      wallets: [{ building_id: request.building_id, op: 0, inc: incentiveBalance }],
      voucherFor: program => ({ scope: program === 'op' ? 'parking-maintenance' : 'parking-lighting' }) }),
    canAttemptWithMissingApprovals: () => false,
  })));
}

function paymentView(bank) {
  const common = { '@/lib/labels': labels, '@/components/common': components };
  const bankImports = {
    ...common, '@/lib/bank-store': bank, '@/lib/jobs': {}, '../../../../../shared/deployment': deployment,
    '@/lib/use-api-mode': {}, '@/lib/api-mode': {}, '@/lib/bank-activity': bankActivity,
  };
  const { PaymentView } = load('../components/bank/Work.tsx', {
    ...bankImports,
    './parts': load('../components/bank/parts.tsx', bankImports),
    '@/components/PaymentRetry': load('../components/PaymentRetry.tsx', common),
  });
  return PaymentView;
}

const refusalAt = 1_795_564_800;
const parkingRefusal = { block: 11, block_timestamp: refusalAt - 30, tx_hash: `0x${'cd'.repeat(32)}`,
  purpose: 'cleaning', amount: 15_000, payment_source: 0, recipient: `0x${'cc'.repeat(20)}`,
  reason_code: 'UNREGISTERED_RECIPIENT' };
const grantRefusal = { ...parkingRefusal, block: 12, block_timestamp: refusalAt, tx_hash: `0x${'ef'.repeat(32)}`,
  purpose: `0x${Buffer.from('lighting').toString('hex').padEnd(64, '0')}`, amount: 40_000, payment_source: 1 };
const succeededTx = `0x${'fa'.repeat(32)}`;

async function bankExecutionView(bankRole) {
  const request = payment();
  request.read.execution_attempts = [
    { block: 11, block_timestamp: refusalAt - 30, tx_hash: failedTx, result: 'reverted', reason_code: 'SCOPE_NOT_ALLOWED',
      approval_count: 2, approvals_required: 2, funded_programs: [1] },
    { block: 13, block_timestamp: refusalAt + 30, tx_hash: succeededTx, result: 'succeeded', reason_code: null,
      approval_count: 2, approvals_required: 2 },
  ];
  const state = [];
  let cursor;
  const page = { requests: [{ ...request.ref, building_id: request.building_id, read: request.read }], refusals: [grantRefusal, parkingRefusal] };
  const empty = async () => [];
  const bank = load('./bank-store.tsx', {
    react: { ...React, useEffect() {}, useState(value) {
      const index = cursor++;
      if (!(index in state)) state[index] = value;
      return [state[index], next => { state[index] = next; }];
    } },
    './api-mode': { getApiMode: () => 'http' },
    './api': {
      listBuildings: async () => [{ building_id: request.building_id, name: '건물 2 · 빌라 · D은행', bankRole: 'bankD' }],
      listPaymentRequests: async () => page.requests, readPaymentRequests: async () => page,
      listSettlements: empty, listBankActivity: empty, listClaims: empty, listChainPayments: empty, listVendors: empty, listBankCustomers: empty,
      getSupport: async () => ({ balances: [], programs: [] }), getAudit: async () => ({ entries: [] }),
      getDeployment: async () => ({ banks: [] }), getActions: async () => ({ actions: [], chain_writes_enabled: false }),
      getSettlementAccount: async () => null, bankLabel: role => role, ApiError: Error,
    },
    './bank-activity': bankActivity,
    './interbank': { chainPayments: () => [], groupInterbank: () => [] },
    './jobs': { isRunning: () => false, useJobs: () => ({ jobs: {} }) },
    './labels': labels,
  });
  const PaymentView = paymentView(bank);
  let store;
  function Probe() {
    store = bank.useBank();
    return h(PaymentView);
  }
  function render() {
    cursor = 0;
    return renderToStaticMarkup(h(bank.BankProvider, { bankRole }, h(Probe)));
  }
  render();
  await store.reload();
  const html = render();
  assert.equal(store.loadError, null);
  return html;
}

test('request refusals are visible only on the bank that would fund the payment', async () => {
  for (const [bank, visible] of [['bankA', grantRefusal], ['bankD', parkingRefusal], ['bankE', null], ['bankH', null]]) {
    const html = await bankExecutionView(bank);
    for (const refusal of [grantRefusal, parkingRefusal]) {
      assert.equal(html.includes(`data-explorer-link="${refusal.tx_hash}"`), refusal === visible, `${bank} ${refusal.payment_source}`);
    }
  }
});

test('a refused request shows its purpose, customer, registered vendor condition, amount and explorer proof', async () => {
  const html = await bankExecutionView('bankA');
  const row = html.match(/<tr[^>]*data-request-refusal[^>]*>.*?<\/tr>/)?.[0];
  assert.ok(row);
  assert.match(row, /background:#FFFBFB/);
  assert.ok(row.includes(labels.mdhmTs(refusalAt)));
  assert.match(row, /<b>조명비<\/b>.*건물 2 · 빌라 · D은행 → 미등록 업체/);
  assert.doesNotMatch(row, /요청 #/);
  assert.match(row, /color:var\(--red\)[^>]*>등록 업체 아님/);
  assert.match(row, /<s[^>]*>40,000원<\/s>.*이동 없음/);
  assert.match(row, /지급 요청 거부 · 미등록 업체/);
  assert.ok(row.includes(`title="${grantRefusal.tx_hash}"`));
  assert.ok(row.includes(`href="${labels.explorerTx(grantRefusal.tx_hash)}"`));
  assert.match(row, /블록체인 탐색기에서 확인/);
});

test('refused requests and execution attempts appear together newest first', async () => {
  const html = await bankExecutionView('bankA');
  assert.equal(html.match(/data-execution-history/g)?.length, 1);
  assert.deepEqual([...html.matchAll(/data-explorer-link="([^"]+)"/g)].map((match) => match[1]), [succeededTx, grantRefusal.tx_hash, failedTx]);
});

async function executePayment(request, job) {
  const calls = [];
  const stateUpdates = [];
  const { BankProvider, useBank } = load('./bank-store.tsx', {
    react: { ...React, useState: value => [value, next => stateUpdates.push(next)], useEffect() {} },
    './api-mode': { getApiMode: () => 'mock' },
    './api': {
      listBuildings: async () => [], listSettlements: async () => [], readPaymentRequests: async () => ({ requests: [], refusals: [] }),
      getDeployment: async () => ({ banks: [] }), getActions: async () => ({ actions: [] }),
      getSettlementAccount: async () => null, isPendingJob: () => false, bankLabel: role => role,
    },
    './bank-activity': bankActivity,
    './interbank': { groupInterbank: () => [] },
    './jobs': { isRunning: () => false, useJobs: () => ({ jobs: {}, run: async (...args) => { calls.push(args); return job; } }) },
    './labels': labels,
  });
  let execute;
  function Probe() {
    ({ execute } = useBank());
    return null;
  }
  renderToStaticMarkup(h(BankProvider, { bankRole: request.read.payment_source ? 'bankA' : 'bankD' }, h(Probe)));
  await execute(request);
  return { calls, toast: stateUpdates.at(-1) };
}

test('only voucher payments send the grant scope refusal flag', async () => {
  const voucher = await executePayment(payment(1), { status: 'CONFIRMED' });
  const parking = await executePayment(payment(0), { status: 'CONFIRMED' });
  assert.deepEqual(parking.calls[0].slice(1, 3), ['execute_payment', { request_id: 7 }]);
  assert.deepEqual(voucher.calls[0].slice(1, 3), ['execute_payment', { request_id: 7, allow_scope_revert: true }]);
});

test('approval-short payments retain the approval flag, attempt key and toast', async () => {
  const { calls, toast } = await executePayment(payment(0, 1), { status: 'REVERTED', error_code: 'APPROVALS_MISSING' });
  assert.deepEqual(calls[0].slice(1, 3), ['execute_payment', { request_id: 7, allow_approval_revert: true }]);
  assert.equal(calls[0][5], 'pay:building-2:7:approval-short');
  assert.match(toast, /실행 거부 · 주민 승인 부족$/);
});

test('a pending grant payment shows the program scope beside its fund name', () => {
  assert.match(executionView(payment(), 40_000), /과태료 연계 인센티브 · 허용된 사용처 조명/);
});

test('a mined scope refusal keeps its funded scope, approval count, unchanged amount and explorer proof', () => {
  const request = payment();
  request.read.execution_attempts = [{
    block: 10, block_timestamp: null, tx_hash: failedTx, result: 'reverted', reason_code: 'SCOPE_NOT_ALLOWED',
    approval_count: 2, approvals_required: 2, funded_programs: [1],
  }];
  // Spending the remaining incentive in a later payment must not rewrite the failed row.
  const html = executionView(request, 0);
  const row = html.match(/<tr[^>]*data-attempt="failed"[^>]*>.*?<\/tr>/)?.[0];
  assert.match(row, /주민 승인 2\/2/);
  assert.match(row, /color:var\(--red\)[^>]*>요청 수선·도색 · 허용 조명/);
  assert.match(row, /<s[^>]*>40,000원<\/s>.*이동 없음/);
  assert.match(row, /실행 거부 · 허용된 사용처 아님/);
  assert.ok(row.includes(`href="${labels.explorerTx(failedTx)}"`));
  assert.match(row, /블록체인 탐색기에서 확인/);
  assert.match(html, /data-payment-request="building-2:7".*<button>지급 실행<\/button>/);
});

test('purpose and scope refusal show the same Korean copy in toasts', async () => {
  for (const reason of ['PURPOSE_NOT_ALLOWED', 'SCOPE_NOT_ALLOWED']) {
    const { toast } = await executePayment(payment(), { status: 'REVERTED', error_code: reason });
    assert.equal(toast, '건물 2 도색 업체 지급 실행 거부 · 허용된 사용처 아님');
  }
});

test('purpose and scope refusal have matching full and short labels', () => {
  for (const reason of ['PURPOSE_NOT_ALLOWED', 'SCOPE_NOT_ALLOWED']) {
    assert.equal(labels.reasonLabel(reason), '허용된 사용처 아님');
    assert.equal(labels.REJECT_SHORT[reason], '사용처 아님');
  }
});
