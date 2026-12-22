import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('/api.ts')) return nextLoad(url, context);
    const source = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext },
    }).outputText;
    return { format: 'module', source, shortCircuit: true };
  },
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !extname(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});
import * as labels from './labels.ts';

test('audit business IDs decode padded bytes32 or keep the full hash in a tooltip', () => {
  const id = `0x${Buffer.from('LW-feb1-202611').toString('hex').padEnd(64, '0')}`;
  const raw = `0x${'ff'.repeat(32)}`;
  assert.deepEqual(labels.auditTarget(id), { text: 'LW-feb1-202611', title: id });
  assert.deepEqual(labels.auditTarget(raw), { text: '0xffff…ffff', title: raw });
  assert.deepEqual(labels.auditTarget('request-7'), { text: 'request-7' });
});

test('payment purposes localize current and legacy codes and hide unknown codes', () => {
  const word = value => `0x${Buffer.from(value).toString('hex').padEnd(64, '0')}`;
  for (const [code, label] of [
    ['cleaning', '청소비'],
    ['painting', '수선·도색비'],
    ['lighting', '조명비'],
    ['parking-maintenance', '수선·도색비'],
    ['parking-lighting', '조명비'],
    ['PARKING_PAINTING', '주차장 도색'],
    ['constructor', '기타 용도'],
    ['unmapped', '기타 용도'],
  ]) {
    assert.equal(labels.paymentPurposeLabel(code), label);
    assert.equal(labels.paymentPurposeLabel(word(code)), label);
  }
});

test('demo month uses the KST month boundary', () => {
  assert.equal(labels.demoMonth(Date.parse('2026-10-31T15:00:00Z') / 1000), '시연 월 2026-11');
  assert.equal(labels.demoMonth(null), null);
});

test('S4 displays issuance by program and names shared budget and combined voucher funds', async () => {
  const { bankActionLabel, bankFundLabel } = await import('./bank-activity.ts');
  assert.equal(bankActionLabel('issue_claim', 1), '과태료 연계 인센티브 발행');
  assert.equal(bankActionLabel('issue_claim', 0), '운영보전금 발행');
  assert.equal(bankFundLabel('voucher_combined'), '운영보전금·인센티브 합계');
  assert.equal(bankFundLabel('unallocated_budget_0'), '운영보전금 미배정 예산');
  assert.equal(bankFundLabel('unallocated_budget_1'), '과태료 연계 인센티브 미배정 예산');
});

test('S4 counts each shared funding transaction once and shows receipt-backed audit with its source', async () => {
  const { bankActivityRows, bankAuditRows } = await import('./bank-activity.ts');
  const hashes = ['0xd7f226438b6816c5f2567a8a5edf364def2557c8cb98f75c01e79953142105e5', '0xb2630bf1b95d2e542d000addefa73c73de977aa6888ba2dbadd666edbd2ecf1d'];
  const budgetEntries = hashes.flatMap((tx_hash, program) => [1, 2, 3].map(i => ({
    building_id: `building-${i}`, building: `건물 ${i}`, entry_key: tx_hash, tx_hash, action: 'fund_budget', effect: 'budget_fund',
    program, proof_status: 'confirmed', receipt: { status: 1 }, block_timestamp: 1795470000 + program,
  })));
  const failed = { ...budgetEntries[0], entry_key: 'failed', tx_hash: null, receipt: null, proof_status: 'database_only' };
  const entries = bankActivityRows([...budgetEntries, failed]);
  assert.deepEqual(entries.filter(row => row.tx_hash).map(row => [row.tx_hash, row.building]), hashes.map(hash => [hash, '구청 공통 예산']));
  assert.equal(entries.find(row => row.entry_key === 'failed')?.building, '건물 1');
  const audit = bankAuditRows([], entries);
  assert.deepEqual(audit.map(row => [row.tx_hash, row.outcome, row.source]), hashes.toReversed().map(hash => [hash, 'CONFIRMED', 'chain']));
  assert.equal(bankAuditRows([{ id: 'db', tx_hash: hashes[0], recorded_at: '2026-11-24T00:00:00Z' }], entries).length, 2);
});

test('S5 Bank B uses the recorded platform share with a conversion receipt and omits unknown or unverified shares', async () => {
  const { platformSettlements } = await import('./bank-activity.ts');
  const accepted = {
    settlement_id: 'DECK8',
    read: { source: 'chain', settlement_evidence: true, conversion_verified: true, tx_hash: '0xe8f8d2e71c2a068113fa4dc00a0c41a55a841ae4aa87cd3cc62df6082cc9a1fe',
      record: { period: 202611, operator_amount: 62080, net_amount: 155200, building_amount: 93120 } },
  };
  const rows = platformSettlements([
    accepted,
    { ...accepted, settlement_id: 'unconverted', read: { ...accepted.read, conversion_verified: false } },
    { ...accepted, settlement_id: 'chain-only', read: { ...accepted.read, settlement_evidence: false } },
    { ...accepted, settlement_id: 'unknown', read: { ...accepted.read, record: { ...accepted.read.record, operator_amount: null } } },
  ]);
  assert.deepEqual(rows.map(row => row.settlement_id), ['DECK8']);
  assert.equal(labels.won(rows[0].operator_amount), '62,080');
  assert.equal(rows[0].tx_hash, accepted.read.tx_hash);
  assert.equal(rows[0].source, 'chain+evidence');
});

test('S6 resolves the GrantIssuer payer and the recipient from deployment metadata without emitting raw addresses', async () => {
  const { chainPayments } = await import('./interbank.ts');
  const payer = '0x41dA6eebf65d6d5b6b6eb564c464cf92911f2545';
  const payee = '0x1111111111111111111111111111111111111111';
  const metadata = { grant_issuer_address: payer.toLowerCase(), vendors: [{ address: payee, name: '수선·도색업체', bank_role: 'bankG' }] };
  const row = { tx_hash: '0xpayment', block: 42124674, from_bank: 'bankA', to_bank: 'bankG', payer, payee, amount: 100000, log_index: 0 };
  const [payment] = chainPayments([row], [], [], [], [], metadata);
  assert.equal(payment.building, '구청 지원금 지갑');
  assert.equal(payment.vendor, '수선·도색업체');
  assert.equal(chainPayments([{ ...row, payee: payer, payer: payee }], [], [])[0].building, '보낸 지갑');
});
