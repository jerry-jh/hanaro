import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEMO_STEPS, canRunOperation, isConfirmed, isRetryableSubmission, needsNextMonth,
  newDemoRun, nextDemoMonth, nextOperation,
} from '../../../../shared/live-demo-flow.ts';
import { followJob } from '../../../../shared/job-flow.ts';
import { demoFetch } from '../../../../shared/live-demo-request.ts';

const step = DEMO_STEPS[0];
const operation = step.operations[0];
const capability = { chain_writes_enabled: true, actions: [{ action: operation.action, allowed_roles: ['representative'] }] };

test('the demo request treats a browser deadline as recoverable, including a stalled response body', async (t) => {
  const controller = new AbortController();
  const budgets = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    budgets.push(ms);
    return controller.signal;
  });
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => {
      controller.abort(new DOMException('deadline exceeded', 'TimeoutError'));
      throw controller.signal.reason;
    },
  }));
  await assert.rejects(demoFetch('/v1/demo/live-writes'), { message: 'DEMO_RESPONSE_DELAYED' });
  assert.deepEqual(budgets, [90_000]);
});

test('the demo request recognizes gateway timeout responses and preserves other backend errors', async (t) => {
  const replies = [
    new Response('FUNCTION_INVOCATION_TIMEOUT', { status: 504 }),
    Response.json({ error: { code: 'CHAIN_UNAVAILABLE' } }, { status: 503 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => replies.shift());
  await assert.rejects(demoFetch('/v1/jobs/job-id', 'representative'), { message: 'DEMO_RESPONSE_DELAYED' });
  await assert.rejects(demoFetch('/v1/jobs/job-id', 'representative'), { message: 'CHAIN_UNAVAILABLE' });
});

test('a submitted demo Job keeps polling through a temporary receipt lookup outage', async (t) => {
  const timeout = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
  const created = { id: 'same-job', status: 'CREATED', receipt_status: null };
  const submitted = { ...created, status: 'SUBMITTED' };
  const confirmed = { ...submitted, status: 'CONFIRMED', receipt_status: 1 };
  const replies = [
    Response.json(created),
    Response.json(submitted),
    Response.json({ error: { code: 'CHAIN_UNAVAILABLE' } }, { status: 503 }),
    Response.json(confirmed),
  ];
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, { method }) => {
    calls.push([method, path]);
    return replies.shift();
  });
  const statuses = [];
  const result = await followJob({ idempotencyKey: 'demo-key' }, {
    create: () => demoFetch(`/v1/actions/${operation.action}`, 'representative', { method: 'POST' }),
    dispatch: (id) => demoFetch(`/v1/jobs/${id}/dispatch`, 'representative', { method: 'POST' }),
    get: (id) => demoFetch(`/v1/jobs/${id}`, 'representative'),
  }, () => {}, (job) => statuses.push(job.status), async () => {}, {
    maxPolls: 2, tolerateTransientError: (reason) => reason.message === 'CHAIN_UNAVAILABLE',
  });
  assert.equal(isConfirmed(result), true);
  assert.deepEqual(statuses, ['CREATED', 'SUBMITTED', 'CONFIRMED']);
  assert.deepEqual(timeout.mock.calls.map(({ arguments: args }) => args[0]), [110_000, 110_000, 90_000, 90_000]);
  assert.deepEqual(calls, [
    ['POST', '/api/hanaro/v1/actions/propose_policy'],
    ['POST', '/api/hanaro/v1/jobs/same-job/dispatch'],
    ['GET', '/api/hanaro/v1/jobs/same-job'],
    ['GET', '/api/hanaro/v1/jobs/same-job'],
  ]);
});

test('a busy signer retries the same demo Job up to a limit and preserves the blocking transaction', async (t) => {
  const jobId = '00000000-0000-4000-8000-000000000001';
  const blockingId = '00000000-0000-4000-8000-000000000002';
  const txHash = `0x${'a'.repeat(64)}`;
  const calls = [];
  let pending = true;
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push([path, options.method]);
    return pending
      ? Response.json({ error: { code: 'SIGNER_BUSY', details: { active_job_id: blockingId, tx_hash: txHash } } }, { status: 409 })
      : Response.json({ id: jobId, status: 'CONFIRMED', receipt_status: 1 });
  });
  const busy = [];
  const waits = [];
  t.mock.method(globalThis, 'setTimeout', (resume, ms) => {
    waits.push(ms);
    resume();
  });
  const dispatch = () => demoFetch(`/v1/jobs/${jobId}/dispatch`, 'representative', {
    method: 'POST', onSignerBusy: (reason) => busy.push([reason.activeJobId, reason.txHash]),
  });
  await assert.rejects(async () => dispatch(), { message: 'SIGNER_BUSY', activeJobId: blockingId, txHash });
  assert.deepEqual(waits, [1_000, 1_000, 1_000]);
  assert.deepEqual(busy, [[blockingId, txHash], [blockingId, txHash], [blockingId, txHash]]);
  pending = false;
  assert.equal(isConfirmed(await dispatch()), true);
  assert.deepEqual(calls, Array(5).fill([`/api/hanaro/v1/jobs/${jobId}/dispatch`, 'POST']));
});

test('the write button requires the exact role and a live action advertised by the server', () => {
  assert.equal(canRunOperation(operation, 'representative', capability), true);
  assert.equal(canRunOperation(operation, 'platform', capability), false);
  assert.equal(canRunOperation(operation, 'representative', { ...capability, chain_writes_enabled: false }), false);
  assert.equal(canRunOperation(operation, 'representative', { ...capability, actions: [] }), false);
});

test('the same stage waits for distinct owner approvals and for successful receipts', () => {
  const approvals = DEMO_STEPS.find((item) => item.id === 'approvals');
  const [confirmation, first, second] = approvals.operations;
  const confirmed = { status: 'CONFIRMED', receipt_status: 1 };
  const reverted = { status: 'REVERTED', receipt_status: 0 };
  assert.equal(nextOperation(approvals, {}), confirmation);
  assert.equal(nextOperation(approvals, { [confirmation.id]: confirmed }), first);
  assert.equal(nextOperation(approvals, { [confirmation.id]: confirmed, [first.id]: confirmed }), second);
  assert.equal(nextOperation(approvals, { [confirmation.id]: confirmed, [first.id]: confirmed, [second.id]: reverted }), second);
  assert.equal(isConfirmed({ status: 'CONFIRMED', receipt_status: null }), false);
});

test('a new run gets a unique bytes32-compatible settlement ID and can cross the KST month boundary', () => {
  const first = newDemoRun();
  const second = newDemoRun();
  assert.notEqual(first.id, second.id);
  assert.match(first.id, /^LW-[0-9a-f]{28}$/);
  assert.equal(needsNextMonth(0), false);
  assert.equal(needsNextMonth(80000), true);
  assert.equal(nextDemoMonth(Date.UTC(2026, 11, 31, 16) / 1000), Date.UTC(2027, 0, 31, 15) / 1000);
});

test('an active retry dispatches the existing Job once after checking for a receipt', async () => {
  for (const status of ['CREATED', 'SIGNED', 'SUBMISSION_UNKNOWN', 'SUBMITTED']) {
    const calls = [];
    const result = await followJob({ idempotencyKey: 'demo-key', jobId: 'same-job' }, {
      create: async () => assert.fail('no new Job'),
      get: async (id) => {
        calls.push(['get', id]);
        return { id, status, receipt_status: null };
      },
      dispatch: async (id) => {
        calls.push(['dispatch', id]);
        return { id, status: 'CONFIRMED', receipt_status: 1 };
      },
    }, () => {}, () => {}, async () => assert.fail('already confirmed'), {
      decideDispatch: (job, defaultDispatch) => defaultDispatch || isRetryableSubmission(job),
    });
    assert.deepEqual(calls, [['get', 'same-job'], ['dispatch', 'same-job']]);
    assert.equal(isConfirmed(result), true);
  }
  assert.equal(isRetryableSubmission({ status: 'SUBMITTED', receipt_status: 1 }), false);
});

test('rechecking a signed Job after a delayed dispatch only reads the existing Job', async () => {
  const job = { id: 'same-job', status: 'SIGNED' };
  const reads = [];
  const result = await followJob({ idempotencyKey: 'demo-key', jobId: job.id }, {
    create: async () => assert.fail('no new Job'),
    get: async (id) => {
      reads.push(id);
      return job;
    },
    dispatch: async () => assert.fail('no dispatch during the delayed recheck'),
  }, () => {}, () => {}, async () => assert.fail('only SUBMITTED Jobs are polled'), { decideDispatch: () => false });
  assert.equal(result, job);
  assert.deepEqual(reads, [job.id]);
});

test('a demo Job retries unknown submissions with bounded backoff and resumes via dispatch', async () => {
  const calls = [];
  const waits = [];
  const attempt = { idempotencyKey: 'demo-key' };
  let status = 'SUBMISSION_UNKNOWN';
  const transport = {
    create: async (key) => {
      calls.push(['create', key]);
      return { id: 'same-job', status: 'CREATED' };
    },
    dispatch: async (id) => {
      calls.push(['dispatch', id]);
      return { id, status };
    },
    get: async () => assert.fail('recovery should dispatch directly'),
  };
  const wait = async (ms) => { waits.push(ms); };
  const result = await followJob(attempt, transport, () => {}, () => {}, wait, { retryUnknown: true });
  assert.equal(result.status, 'SUBMISSION_UNKNOWN');
  assert.equal(attempt.jobId, 'same-job');
  assert.deepEqual(waits, [1_000, 2_000, 4_000]);
  assert.deepEqual(calls, [['create', 'demo-key'], ...Array(4).fill(['dispatch', 'same-job'])]);

  status = 'CONFIRMED';
  const resumed = await followJob(attempt, transport, () => {}, () => {}, wait, { retryUnknown: true, resumeWithDispatch: true });
  assert.equal(resumed.status, 'CONFIRMED');
  assert.deepEqual(calls.slice(5), [['dispatch', 'same-job']]);
  assert.deepEqual(waits, [1_000, 2_000, 4_000]);
});

test('a demo Job that becomes unknown during polling redispatches through a temporary RPC outage', async () => {
  const calls = [];
  const waits = [];
  const unknown = { id: 'same-job', status: 'SUBMISSION_UNKNOWN', receipt_status: null };
  const result = await followJob({ idempotencyKey: 'demo-key', jobId: unknown.id }, {
    create: async () => assert.fail('no new Job'),
    get: async (id) => {
      calls.push(['get', id]);
      return { ...unknown, status: calls.length === 1 ? 'SUBMITTED' : 'SUBMISSION_UNKNOWN' };
    },
    dispatch: async (id) => {
      calls.push(['dispatch', id]);
      if (calls.length === 3) throw new Error('CHAIN_UNAVAILABLE');
      return { ...unknown, status: 'CONFIRMED', receipt_status: 1 };
    },
  }, () => {}, () => {}, async (ms) => { waits.push(ms); }, {
    retryUnknown: true, tolerateTransientError: (reason) => reason.message === 'CHAIN_UNAVAILABLE',
  });
  assert.equal(isConfirmed(result), true);
  assert.deepEqual(calls, [['get', 'same-job'], ['get', 'same-job'], ['dispatch', 'same-job'], ['dispatch', 'same-job']]);
  assert.deepEqual(waits, [undefined, 1_000, 2_000]);
});

test('live demo selects the deployment payer and payee for conversion and execution', async () => {
  const { demoSteps } = await import('../../../../shared/live-demo-flow.ts');
  const steps = demoSteps({ payer_bank_role: 'bankD', recipient_bank_role: 'bankF' }, { bankD: 'D은행', bankF: 'F은행' });
  assert.equal(steps.find(step => step.id === 'conversion').operations[0].role, 'bankD');
  const execute = steps.find(step => step.id === 'execute').operations[0];
  assert.equal(execute.role, 'bankD');
  assert.match(execute.label, /D은행 → F은행/);
});
