import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import {relay} from '../../../../../shared/hanaro-gateway.ts';
const config={baseUrl:'http://127.0.0.1:8000',buildingId:'building-1',localToken:'local-secret',fixtureWrites:true};
const response=()=>Response.json({actions:[],chain_writes_enabled:false});
const post=(path,body,headers={})=>new Request('http://127.0.0.1:3010/api/hanaro/'+path,{method:'POST',headers:{origin:'http://127.0.0.1:3010','content-type':'application/json',...headers},body:JSON.stringify(body)});
const originalLocalMode = process.env.HANARO_LOCAL_MODE;
const enableLocalMode = () => { process.env.HANARO_LOCAL_MODE = '1'; };
before(enableLocalMode);
after(() => {
  if (originalLocalMode === undefined) delete process.env.HANARO_LOCAL_MODE;
  else process.env.HANARO_LOCAL_MODE = originalLocalMode;
});

test('a loopback Host cannot enable the local token or fixture writes', async (t) => {
  delete process.env.HANARO_LOCAL_MODE;
  t.after(enableLocalMode);
  const forwarded = { host: '127.0.0.1:3010', 'x-forwarded-host': '127.0.0.1', 'x-forwarded-proto': 'http' };
  const request = new Request('https://public.example/api/hanaro/v1/actions', { headers: forwarded });
  const calls = [];
  const send = async (url) => { calls.push(url.pathname); return response(); };
  const result = await relay(request, ['v1', 'actions'], config, send);
  const vote = post('v1/actions/vote', { building_id: 'building-1', payload: { proposal_id: 1, support: true } },
    { ...forwarded, 'Idempotency-Key': 'fixture' });
  const write = await relay(vote, ['v1', 'actions', 'vote'], config, send);
  assert.deepEqual([result.status, write.status, calls], [401, 403, []]);
});

test('the explicitly enabled loopback fallback never exposes its token in a response',async()=>{
  let auth;
  const request = new Request('https://public.example/api/hanaro/v1/actions', { headers: { host: 'public.example' } });
  const result=await relay(request,['v1','actions'],config,async(url,init)=>{auth=init.headers.get('Authorization');return response();});
  assert.equal(auth,'Bearer local-secret');assert.equal(result.status,200);assert.doesNotMatch(await result.text(),/local-secret/);
});
test('local mode cannot authenticate to a remote backend',async()=>{
  const request = new Request('http://127.0.0.1:3010/api/hanaro/v1/actions');
  const result=await relay(request,['v1','actions'],{...config,baseUrl:'https://backend.example'},async()=>{throw new Error('must not contact backend');});assert.equal(result.status,401);
});
test('other buildings, signing actions and traversal are not proxy capabilities',async()=>{
  for(const path of [['v1','ledger','other'],['v1','actions','execute_payment'],['..','health']])assert.equal((await relay(new Request('http://127.0.0.1:3010/api/hanaro/test'),path,config,response)).status,404);
});
test('vote request preserves idempotency key, integer ID and boolean choice',async()=>{
  let sent;
  const result=await relay(post('v1/actions/vote',{building_id:'building-1',payload:{proposal_id:12,support:false}},{'Idempotency-Key':'same-attempt'}),['v1','actions','vote'],config,async(url,init)=>{sent=init;return Response.json({id:'job'}, {status:202});});
  assert.equal(result.status,202);assert.equal(sent.headers.get('Idempotency-Key'),'same-attempt');assert.equal(JSON.parse(sent.body).payload.support,false);
});
test('CSRF, extra payload fields and cookie attribute injection are rejected',async()=>{
  const csrf=post('session',{token:'valid-token'},{origin:'https://evil.example'});
  assert.equal((await relay(csrf,['session'],config,response)).status,403);
  assert.equal((await relay(post('session',{token:'abc; Path=/'}),['session'],config,response)).status,422);
  assert.equal((await relay(post('v1/actions/vote',{building_id:'building-1',payload:{proposal_id:1,support:true,signer:'owner1'}},{'Idempotency-Key':'one'}),['v1','actions','vote'],config,response)).status,422);
});
test('a verified HTTPS browser origin still receives a Secure session cookie', async () => {
  const request = post('session', { token: 'valid-token' }, {
    host: 'demo.example', 'x-forwarded-proto': 'https', origin: 'https://demo.example',
  });
  const result = await relay(request, ['session'], config, response);
  assert.equal(result.status, 200);
  assert.match(result.headers.get('set-cookie'), /; HttpOnly; SameSite=Strict; Max-Age=3600; Secure$/);
});
test('backend errors remain errors; no fabricated successful fixture',async()=>{
  const result=await relay(new Request('http://127.0.0.1:3010/api/hanaro/v1/actions'),['v1','actions'],config,async()=>Response.json({error:{code:'CHAIN_UNAVAILABLE'}},{status:503}));assert.equal(result.status,503);assert.equal((await result.json()).error.code,'CHAIN_UNAVAILABLE');
});

const demoToken='test-representative-token';
const demoConfig={...config,fixtureWrites:false,demoTokens:{representative:demoToken}};
const demoHeaders={'X-Hanaro-Demo-Role':'representative','Idempotency-Key':'attempt-one'};
const actionPath=['v1','actions','record_agreement'];
const agreement={building_id:'building-1',payload:{proposal_id:1}};
const enabled=()=>Response.json({actions:[],chain_writes_enabled:true});

test('demo capability and Job dispatch share a 120-second relay budget', async (t) => {
  const controller = new AbortController();
  const budgets = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    budgets.push(ms);
    return controller.signal;
  });
  const path = ['v1', 'jobs', '00000000-0000-4000-8000-000000000001', 'dispatch'];
  const paths = [];
  const result = await relay(post(path.join('/'), {}, demoHeaders), path, demoConfig, async (url, init) => {
    paths.push(url.pathname);
    assert.equal(init.signal, controller.signal);
    if (init.method === 'GET') return enabled();
    controller.abort(new DOMException('deadline exceeded', 'TimeoutError'));
    throw controller.signal.reason;
  });
  assert.equal(result.status, 504);
  assert.equal((await result.json()).error.code, 'BACKEND_TIMEOUT');
  assert.deepEqual(budgets, [120_000]);
  assert.deepEqual(paths, ['/v1/actions', '/' + path.join('/')]);
});

test('a demo upstream platform timeout remains recoverable even without a JSON response', async () => {
  const path = ['v1', 'demo', 'live-writes'];
  const request = new Request('http://127.0.0.1:3010/api/hanaro/' + path.join('/'), { headers: demoHeaders });
  const result = await relay(request, path, demoConfig, async () => new Response('FUNCTION_INVOCATION_TIMEOUT', { status: 504 }));
  assert.equal(result.status, 504);
  assert.equal((await result.json()).error.code, 'BACKEND_TIMEOUT');
});

test('public ledger preserves the 60-second relay budget and reports delayed upstream reads', async (t) => {
  const path = ['v1', 'ledger', 'building-1'];
  const request = new Request('http://127.0.0.1:3010/api/hanaro/' + path.join('/') + '?view=public');
  const controller = new AbortController();
  const budgets = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    budgets.push(ms);
    return controller.signal;
  });
  const upstreamTimeout = await relay(request, path, config, async () => new Response('Gateway timeout', { status: 504 }));
  const localTimeout = await relay(request, path, config, async (_url, { signal }) => {
    controller.abort(new DOMException('deadline exceeded', 'TimeoutError'));
    throw signal.reason;
  });
  for (const result of [upstreamTimeout, localTimeout]) {
    assert.equal(result.status, 504);
    assert.equal((await result.json()).error.code, 'BACKEND_TIMEOUT');
  }
  assert.deepEqual(budgets, [60_000, 60_000]);
});

test('demo advertises role names and relays with server credentials only',async()=>{
  const timer=new Request('http://127.0.0.1:3010/api/hanaro/demo');
  const catalog=await relay(timer,['demo'],demoConfig,async()=>assert.fail('role listing contacted backend'));
  assert.deepEqual(await catalog.json(),{roles:['representative']});
  const calls=[];
  const result=await relay(post(actionPath.join('/'),agreement,{...demoHeaders,Authorization:'Bearer caller-value'}),actionPath,demoConfig,async(url,init)=>{
    calls.push([url.pathname,init.method,init.headers.get('Authorization'),init.headers.get('Idempotency-Key')]);
    assert.equal(init.headers.has('X-Hanaro-Demo-Role'),false);
    return init.method==='GET' ? enabled() : Response.json({id:'created'}, {status:202,headers:{'Set-Cookie':`token=${demoToken}`}});
  });
  assert.deepEqual(calls,[['/v1/actions','GET',`Bearer ${demoToken}`,null],['/v1/actions/record_agreement','POST',`Bearer ${demoToken}`,'attempt-one']]);
  assert.equal(result.status,202);
  assert.equal(result.headers.has('Set-Cookie'),false);
  assert.doesNotMatch(await result.text(),new RegExp(demoToken));
});

test('demo capability and action requests preserve the configured backend origin', async () => {
  const baseUrl = 'https://backend.example//service/';
  const calls = [];
  const result = await relay(
    post(actionPath.join('/'), agreement, demoHeaders),
    actionPath,
    { ...demoConfig, baseUrl },
    async (url, init) => {
      calls.push([url.href, init.method]);
      return init.method === 'GET' ? enabled() : Response.json({ id: 'created' }, { status: 202 });
    },
  );
  assert.deepEqual(calls, [
    ['https://backend.example//service/v1/actions', 'GET'],
    ['https://backend.example//service/v1/actions/record_agreement', 'POST'],
  ]);
  assert.equal(result.status, 202);
});

test('demo proxy drops an upstream credential echo and suppresses fetch error details',async()=>{
  const request=()=>new Request('http://127.0.0.1:3010/api/hanaro/v1/actions',{headers:demoHeaders});
  for(const send of [async()=>Response.json({error:{message:demoToken}},{status:401}),async()=>{throw new Error(demoToken); }]){
    const result=await relay(request(),['v1','actions'],demoConfig,send);
    assert.ok(result.status>=500);
    assert.doesNotMatch(await result.text(),new RegExp(demoToken));
  }
});

test('demo writes and job reads stop at the disabled capability, including deposit confirmation',async()=>{
  const jobPath=['v1','jobs','00000000-0000-4000-8000-000000000001'];
  const depositPath=['v1','buildings','building-1','settlement','deposit-confirmation'];
  for(const [request,path] of [
    [post(actionPath.join('/'),agreement,demoHeaders),actionPath],
    [new Request('http://127.0.0.1:3010/api/hanaro/'+jobPath.join('/'),{headers:demoHeaders}),jobPath],
    [post(depositPath.join('/'),{settlement_id:'demo',amount:1,reference:'demo',simulation_only:true},demoHeaders),depositPath],
  ]){
    const result=await relay(request,path,demoConfig,async(url,init)=>{assert.equal(url.pathname,'/v1/actions');assert.equal(init.method,'GET');return response();});
    assert.equal(result.status,403);
    assert.equal((await result.json()).error.code,'READ_ONLY_MODE');
  }
});

test('unknown demo roles cannot fall back to a cookie and backend role denial is preserved',async()=>{
  const forged=post(actionPath.join('/'),agreement,{...demoHeaders,'X-Hanaro-Demo-Role':'toString',Cookie:'hanaro_access=local-secret'});
  assert.equal((await relay(forged,actionPath,demoConfig,async()=>assert.fail('unknown role was relayed'))).status,403);
  const denied=await relay(post(actionPath.join('/'),agreement,demoHeaders),actionPath,demoConfig,async(_url,init)=>init.method==='GET' ? enabled() : Response.json({error:{code:'ROLE_FORBIDDEN'}},{status:403}));
  assert.equal(denied.status,403);
  assert.equal((await denied.json()).error.code,'ROLE_FORBIDDEN');
});

test('a Next listener URL still enforces the browser origin from the serving host',async()=>{
  const nextRequest=(origin)=>new Request('http://localhost:3000/api/hanaro/'+actionPath.join('/'),{
    method:'POST',headers:{...demoHeaders,host:'demo.example','x-forwarded-proto':'https',origin},body:JSON.stringify(agreement),
  });
  const accepted=await relay(nextRequest('https://demo.example'),actionPath,demoConfig,async(_url,init)=>init.method==='GET' ? enabled() : Response.json({id:'created'},{status:202}));
  assert.equal(accepted.status,202);
  const refused=await relay(nextRequest('http://localhost:3000'),actionPath,demoConfig,async()=>assert.fail('foreign origin was relayed'));
  assert.equal(refused.status,403);
  assert.equal((await refused.json()).error.code,'ORIGIN_FORBIDDEN');
});
