import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePublicLedger } from '../../../../../shared/public-ledger.ts';
import { api, loadSnapshot } from './client.ts';
import { relay } from '../../../../../shared/hanaro-gateway.ts';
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
test('mobile public ledger excludes DB-only entries and projects confirmed proof newest first', () => {
  const data = fixture();
  const hash = `0x${'b'.repeat(64)}`;
  const confirmed = { effect: 'payment', purpose: 'lighting', amount: 20000, proof_status: 'confirmed', source: 'chain' };
  data.activity.entries = [
    { entry_key: 'database', effect: 'none', proof_status: 'database_only', source: 'database' },
    { ...confirmed, entry_key: 'old', block_number: 41904600, receipt: { status: 1 } },
    { ...confirmed, entry_key: 'new', block_number: 41904700, tx_hash: hash, receipt: { status: 1 } },
  ];
  const { entries } = parsePublicLedger(data, 'building-1');
  assert.deepEqual(entries.map(entry => entry.id), ['new', 'old']);
  assert.deepEqual(entries[0], { id: 'new', purpose: '조명비', effect: '지급', amount: 20000, proof: '확정', blockNumber: 41904700, txHash: hash });
  assert.equal(entries[1].txHash, null);
});
test('anonymous snapshot calls only view=public and leaves governance unavailable',async(t)=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});const calls=[];
  globalThis.fetch=async url=>{calls.push(url);return Response.json(fixture());};
  const result=await loadSnapshot('building-1');assert.deepEqual(calls,['/api/hanaro/v1/ledger/building-1?view=public']);assert.equal(result.governance,null);assert.equal(result.canWrite,false);
});
test('older mobile ledger pages use the first page block and the server page size', async (t) => {
  const data = fixture();
  data.activity.has_more = true;
  const paths = [];
  t.mock.method(globalThis, 'fetch', async url => {
    paths.push(url);
    if (paths.length === 2) data.activity.offset = 20;
    return Response.json(data);
  });
  const latest = await loadSnapshot('building-1');
  assert.deepEqual(latest.publicNextPage, { offset: 20, toBlock: 41904799 });
  const older = await loadSnapshot('building-1', undefined, latest.publicNextPage);
  assert.deepEqual(paths, [
    '/api/hanaro/v1/ledger/building-1?view=public',
    '/api/hanaro/v1/ledger/building-1?view=public&offset=20&to_block=41904799',
  ]);
  assert.equal(older.publicPageOffset, 20);
});
test('DB rows beyond the last public transaction do not produce an older page', () => {
  const data = fixture();
  const visible = { action: 'approve_payment', effect: 'none', proof_status: 'confirmed', source: 'chain' };
  data.activity.entries = Array.from({ length: 19 }, (_, i) => ({ ...visible, entry_key: `tx-${i}` }));
  data.activity.entries.push({ ...visible, entry_key: 'db', proof_status: 'database_only', source: 'database' });
  data.activity.has_more = true;
  data.activity.has_more_chain_entries = false;
  const result = parsePublicLedger(data, 'building-1');
  assert.equal(result.entries.length, 19);
  assert.equal(result.nextPage, null);
  data.activity.has_more_chain_entries = true;
  assert.deepEqual(parsePublicLedger(data, 'building-1').nextPage, { offset: 20, toBlock: 41904799 });
});
test('only the public ledger uses a 60-second deadline and remains cancellable', async (t) => {
  const deadlines = [];
  t.mock.method(AbortSignal, 'timeout', ms => {
    deadlines.push(ms);
    return new AbortController().signal;
  });
  const controller = new AbortController();
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    urls.push(url);
    if (url.includes('view=public')) {
      controller.abort();
      assert.equal(signal.aborted, true);
      throw signal.reason;
    }
    return Response.json({});
  });
  await assert.rejects(loadSnapshot('building-1', controller.signal), { name: 'AbortError' });
  await api('v1/actions');
  assert.deepEqual(deadlines, [60_000, 20_000]);
  assert.deepEqual(urls, ['/api/hanaro/v1/ledger/building-1?view=public', '/api/hanaro/v1/actions']);
});
test('public ledger deadlines and proxy timeouts report a delayed read', async (t) => {
  let timer = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => timer.signal);
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    timer.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    throw signal.reason;
  });
  await assert.rejects(loadSnapshot('building-1'), { code: 'PUBLIC_LEDGER_TIMEOUT' });
  timer = new AbortController();
  for (const status of [408, 504]) {
    fetch.mock.mockImplementation(async () => new Response('Gateway timeout', { status }));
    await assert.rejects(loadSnapshot('building-1'), { code: 'PUBLIC_LEDGER_TIMEOUT' });
  }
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
test('remote proxy relays a pinned public ledger page anonymously', async () => {
  const suffix = 'v1/ledger/building-1?view=public&offset=20&to_block=41904799';
  const response = await relay(new Request(`https://mobile.example/api/hanaro/${suffix}`, { headers: { Cookie: 'hanaro_access=fake' } }),
    ['v1', 'ledger', 'building-1'], { baseUrl: 'https://backend.example', buildingId: 'building-1' },
    async (url, init) => {
      assert.equal(url.href, `https://backend.example/${suffix}`);
      assert.equal(init.headers.get('Authorization'), null);
      return Response.json(fixture());
    });
  assert.equal(response.status, 200);
});
test('remote POST, dispatch and mutating Job GET are stopped before upstream',async()=>{
  for(const [method,path] of [['POST','v1/actions/vote'],['POST','v1/jobs/00000000-0000-4000-8000-000000000001/dispatch'],['GET','v1/jobs/00000000-0000-4000-8000-000000000001']]) {
    const response=await relay(new Request('https://mobile.example/api/hanaro/'+path,{method,headers:{origin:'https://mobile.example',cookie:'hanaro_access=secret'}}),path.split('/'),{baseUrl:'https://backend.example',buildingId:'building-1',fixtureWrites:true},()=>{throw new Error('upstream forbidden');});assert.equal(response.status,403);
  }
});
test('mock scenario uses the amounts and bank routes from deck pages 18–20',()=>{
  assert.deepEqual([s.gross, s.pgFee, s.net, s.building, s.operator], [160_000, 4_800, 155_200, 93_120, 62_080]);
  assert.deepEqual(s.issued, { operating_voucher: 100_000, incentive_voucher: 40_000 });
  assert.deepEqual(s.payments.map(p => [p.from, p.to, p.purpose, p.amount]), [
    ['bankD', 'bankF', 'cleaning', 80_000], ['bankA', 'bankG', 'painting', 100_000], ['bankA', 'bankH', 'lighting', 40_000],
  ]);
  assert.equal(s.expiredReturn.amount, 40_000);
  assert.equal(s.building - s.payments[0].amount, s.remaining.parking_revenue);
  assert.deepEqual(s.remaining, { parking_revenue: 13_120, operating_voucher: 100_000, incentive_voucher: 0 });
  assert.equal(paymentBank('ParkingRevenue'),'bankD');assert.equal(paymentBank('Voucher'),'bankA');
});
