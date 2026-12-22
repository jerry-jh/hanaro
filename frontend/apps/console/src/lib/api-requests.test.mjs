import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
import test from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import ts from 'typescript';

// The app bundler resolves extensionless TypeScript imports.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/\.tsx?$/.test(context.parentURL ?? '') && specifier.startsWith('.') && !extname(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!/\/(api\.ts|store\.tsx)$/.test(url)) return nextLoad(url, context);
    const source = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    return { format: 'module', source, shortCircuit: true };
  },
});
const { getActions, listBankTransactions, getClaimHistory, runAction } = await import('./api.ts');
const { demoFetch } = await import('../../../../shared/live-demo-request.ts');
const { DistrictProvider, useDistrict } = await import('./store.tsx');
const { useJobs } = await import('./jobs.ts');

function realScreen(t, pathname) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { pathname, search: '?mode=real' } },
  });
  t.after(() => { delete globalThis.window; });
}

test('institution reads get a 90-second deadline', async (t) => {
  realScreen(t, '/bank-h');
  const signal = new AbortController().signal;
  const timeout = t.mock.method(AbortSignal, 'timeout', () => signal);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ actions: [] }));

  await getActions();

  assert.deepEqual(timeout.mock.calls.map(({ arguments: args }) => args[0]), [90_000]);
  assert.equal(fetch.mock.calls[0].arguments[1].signal, signal);
});

function delayedDispatch(t, delay, response) {
  realScreen(t, '/district');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('deadline exceeded', 'TimeoutError')), ms);
    return controller.signal;
  });

  const started = Promise.withResolvers();
  const states = [];
  t.mock.method(globalThis, 'fetch', async (path, { method, signal }) => {
    assert.equal(method, 'POST');
    if (path === '/api/hanaro/v1/actions/approve_claim') {
      return Response.json({ id: 'claim-job', status: 'CREATED' }, { status: 202 });
    }
    assert.equal(path, '/api/hanaro/v1/jobs/claim-job/dispatch');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(response), delay);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
      started.resolve();
    });
  });

  const action = runAction('approve_claim', {}, {
    idempotencyKey: t.name,
    onStatus: ({ status }) => states.push(status),
  });
  return { action, started: started.promise, states };
}

for (const [delay, status] of [[25_000, 'CONFIRMED'], [40_000, 'PRECHECK_FAILED']]) {
  test(`claim dispatch stays pending and returns ${status} after ${delay / 1_000} seconds`, async (t) => {
    const { action, started, states } = delayedDispatch(t, delay,
      Response.json({ id: 'claim-job', status }, { status: status === 'CONFIRMED' ? 200 : 409 }));
    const result = action.then(job => job, error => ({ errorCode: error.code }));
    await started;
    t.mock.timers.tick(20_000);
    assert.deepEqual(states, ['CREATED']);
    t.mock.timers.tick(delay - 20_000);
    const job = await result;
    assert.equal(job.errorCode, undefined);
    assert.equal(job.status, status);
    assert.deepEqual(states, ['CREATED', status]);
  });
}

test('claim dispatch still reports BACKEND_TIMEOUT beyond the write deadline', async (t) => {
  const { action, started, states } = delayedDispatch(t, 111_000,
    Response.json({ id: 'claim-job', status: 'CONFIRMED' }));
  const result = assert.rejects(action, { code: 'BACKEND_TIMEOUT', status: 504 });
  await started;
  assert.equal(AbortSignal.timeout.mock.calls.at(-1).arguments[0], 110_000);
  t.mock.timers.tick(111_000);
  await result;
  assert.deepEqual(states, ['CREATED']);
});

test('claim dispatch preserves the gateway BACKEND_TIMEOUT', async (t) => {
  const { action, started } = delayedDispatch(t, 25_000,
    Response.json({ error: { code: 'BACKEND_TIMEOUT', message: 'gateway deadline exceeded' } }, { status: 504 }));
  const result = assert.rejects(action, { code: 'BACKEND_TIMEOUT', status: 504, message: 'gateway deadline exceeded' });
  await started;
  t.mock.timers.tick(25_000);
  await result;
});

test('bank and platform history bursts share a maximum of three requests, including the demo panel', async (t) => {
  realScreen(t, '/miyuol');
  let active = 0;
  let peak = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    active += 1;
    peak = Math.max(peak, active);
    return {
      status: 200,
      ok: true,
      json: async () => {
        await new Promise(resolve => setImmediate(resolve));
        active -= 1;
        return { items: [], state: { program: 0 }, jobs: [] };
      },
    };
  });

  await Promise.all([
    demoFetch('/v1/actions', 'platform'),
    ...['bankH', 'bankA', 'bankB', 'bankC', 'bankD'].map(listBankTransactions),
    ...[202610, 202611, 202612].map(period => getClaimHistory(0, period)),
  ]);

  assert.equal(peak, 3);
});

test('budget funding resumes an ambiguous Job, then repeating the same amount creates a new approval and funding', async (t) => {
  realScreen(t, '/district');
  let district;
  function CaptureDistrict() {
    district = useDistrict();
    return null;
  }
  renderToString(createElement(DistrictProvider, null, createElement(CaptureDistrict)));

  const jobs = new Map();
  let loseFundingResponse = true;
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    if (path.endsWith('/buildings') || path.endsWith('/actions')) {
      return Response.json({ items: [], actions: [], chain_writes_enabled: true });
    }
    if (path.includes('/actions/')) {
      const key = init.headers['Idempotency-Key'];
      if (!jobs.has(key)) jobs.set(key, {
        id: `job-${jobs.size + 1}`,
        action: path.split('/').at(-1),
        payload: JSON.parse(init.body).payload,
        status: 'CREATED',
      });
      return Response.json(jobs.get(key));
    }
    const id = path.split('/')[5];
    const job = [...jobs.values()].find(job => job.id === id);
    if (path.endsWith('/dispatch')) {
      job.status = 'CONFIRMED';
      if (job.action === 'fund_budget' && loseFundingResponse) {
        loseFundingResponse = false;
        throw new TypeError('lost dispatch response');
      }
    }
    return Response.json(job);
  });

  await district.fundBudget('op', 1000);
  await district.fundBudget('op', 1000);
  assert.equal(jobs.size, 2, 'retry must use the original approval and funding Jobs');

  await district.fundBudget('op', 1000);
  assert.deepEqual([...jobs.values()].map(({ action, payload, status }) => ({ action, payload, status })), [
    { action: 'fund_budget_approve', payload: { amount: 1000 }, status: 'CONFIRMED' },
    { action: 'fund_budget', payload: { amount: 1000, program: 0, approval_job_id: 'job-1' }, status: 'CONFIRMED' },
    { action: 'fund_budget_approve', payload: { amount: 1000 }, status: 'CONFIRMED' },
    { action: 'fund_budget', payload: { amount: 1000, program: 0, approval_job_id: 'job-3' }, status: 'CONFIRMED' },
  ]);
});

test('a later return for the same building and program creates a distinct Job', async (t) => {
  realScreen(t, '/district');
  let run;
  function CaptureJobs() {
    ({ run } = useJobs());
    return null;
  }
  renderToString(createElement(CaptureJobs));

  const jobs = new Map();
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    if (path.endsWith('/actions/return_expired')) {
      const key = init.headers['Idempotency-Key'];
      if (!jobs.has(key)) jobs.set(key, { id: `job-${jobs.size + 1}`, status: 'CREATED' });
      return Response.json(jobs.get(key));
    }
    const job = [...jobs.values()].find(job => job.id === path.split('/')[5]);
    job.status = 'CONFIRMED';
    return Response.json(job);
  });
  const submitReturn = () => run('return', 'return_expired', { program: 0 }, 'building-1', '1/1', 'return:building-1:0');

  const first = await submitReturn();
  const second = await submitReturn();

  assert.equal(first.status, 'CONFIRMED');
  assert.equal(second.status, 'CONFIRMED');
  assert.notEqual(second.id, first.id);
});
