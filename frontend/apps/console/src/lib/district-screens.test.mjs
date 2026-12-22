import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === './labels' ? './labels.ts' : specifier, context);
  },
});

const require = createRequire(import.meta.url);
const hide = () => null;
const passthrough = ({ children }) => children;
const ui = {
  Empty: passthrough, Kpi: ({ label, value, children }) => createElement('div', null, label, value, children),
  Card: passthrough, Pager: hide, ReviewRow: hide, Source: hide, Spinner: hide, WritesOff: hide,
  usePaged: rows => ({ slice: rows }), Tx: ({ hash }) => createElement('a', { href: `/tx/${hash}` }, '거래'),
};

function component(name, imports) {
  const source = readFileSync(new URL(`../components/${name}.tsx`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(id => {
    if (id in imports) return imports[id];
    if (id.startsWith('@/lib/')) return require(`./${id.slice('@/lib/'.length)}.ts`);
    if (id === '@/components/ui' || id === '@/components/common') return ui;
    if (id === '@/components/PaymentRetry') return component('PaymentRetry', imports);
    return require(id);
  }, exports);
  return exports;
}

function view(name, imports) {
  return createElement(component(`views/${name}`, imports).default);
}

test('구청 대시보드는 11월 발행 완료분과 기한 경과 반납액을 집계한다', () => {
  const claims = [
    ...Array.from({ length: 2 }, () => ({ program: 'op', amount: 100_000, issued: 100_000 })),
    ...Array.from({ length: 2 }, () => ({ program: 'inc', amount: 40_000, issued: 40_000 })),
  ].map(claim => ({ ...claim, period: 202611, status: 'Issued' }));
  const entries = [{ effect: 'return', funds: ['incentive_voucher'], amount: 40_000,
    demo_timestamp: Date.parse('2026-12-31T15:00:00Z') / 1_000 }];
  const html = renderToStaticMarkup(view('DashboardView', {
    '@/lib/store': { useDistrict: () => ({
      reviews: claims, claims, entries, budget: { op: 0, inc: 0 }, reviewPeriod: 202611, periods: [202611], real: true,
    }) },
    '@/components/DongBarChart': hide, '@/components/TrendChart': hide,
  }));
  assert.match(html, /11월 승인 280,000원/);
  assert.match(html, /누적 반납/);
  assert.match(html, /<td class="n">40,000원<\/td><\/tr>/);
});

function supportOutcomes(items) {
  return renderToStaticMarkup(view('SupportOutcomes', {
    react: { useState: value => [value ?? { items }], useEffect() {} },
    '@/lib/use-api-mode': { useApiMode: () => 'http' },
    '@/lib/use-deployment': { useDeployment: () => ({}) },
    '@/lib/api': {},
    '../../../../../shared/deployment': require('../../../../shared/deployment.ts'),
  }));
}

test('구청 예산에서 배정 및 지급 거부 사유를 한국어로 보여준다', () => {
  const reasons = ['opening-unverified', 'usage-threshold', 'UNREGISTERED_RECIPIENT'];
  const html = supportOutcomes(reasons.map((reason, i) => ({
    building_id: `building-${i + 1}`, program: 1, status: i === 2 ? 'rejected' : 'unallocated',
    reason, first: 2, second: 5, allocated_amount: 0, paid_amount: 0, block: null,
  })));
  assert.match(html, /개방 실적 미확인/);
  assert.match(html, /사용 실적 기준\(80%\) 미달/);
  assert.match(html, /등록되지 않은 수취인/);
  assert.doesNotMatch(html, /opening-unverified|usage-threshold|UNREGISTERED_RECIPIENT/);
});

test('구청 예산의 H은행 지급 결과에 첫 되돌림과 성공 증빙이 있다', () => {
  const failed = { tx_hash: '0xf4c6dc', block: 42_124_678, status: 0 };
  const succeeded = { tx_hash: '0x10c054', block: 42_124_686, status: 1 };
  const html = supportOutcomes([{
    building_id: 'building-3', program: 1, status: 'paid', recipient_bank: 'bankH',
    first: 4, second: 5, allocated_amount: 40_000, paid_amount: 40_000,
    tx_hash: succeeded.tx_hash, block: succeeded.block,
    retry_evidence: { failed, succeeded },
  }]);
  assert.match(html, /1차 실행 실패 · 전액 되돌림/);
  assert.match(html, /재시도 지급 완료/);
  assert.match(html, /42,124,678/);
  assert.match(html, /42,124,686/);
  assert.match(html, /href="\/tx\/0xf4c6dc"/);
  assert.match(html, /href="\/tx\/0x10c054"/);
});
