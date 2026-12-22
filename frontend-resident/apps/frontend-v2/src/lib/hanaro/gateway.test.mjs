import test from 'node:test';
import assert from 'node:assert/strict';
import {relay} from './gateway.ts';
const config={baseUrl:'http://127.0.0.1:8000',buildingId:'building-1',localToken:'local-secret',fixtureWrites:true};
const response=()=>Response.json({actions:[],chain_writes_enabled:false});
const post=(path,body,headers={})=>new Request('http://127.0.0.1:3010/api/hanaro/'+path,{method:'POST',headers:{origin:'http://127.0.0.1:3010','content-type':'application/json',...headers},body:JSON.stringify(body)});
test('read-only loopback fallback never exposes its token in a response',async()=>{
  let auth;
  const result=await relay(new Request('http://127.0.0.1:3010/api/hanaro/v1/actions'),['v1','actions'],config,async(url,init)=>{auth=init.headers.get('Authorization');return response();});
  assert.equal(auth,'Bearer local-secret');assert.equal(result.status,200);assert.doesNotMatch(await result.text(),/local-secret/);
});
test('local token cannot authenticate a public origin or remote backend',async()=>{
  for(const [request,settings] of [[new Request('https://public.example/api/hanaro/v1/actions'),config],[new Request('http://127.0.0.1:3010/api/hanaro/v1/actions'),{...config,baseUrl:'https://backend.example'}]]){
    const result=await relay(request,['v1','actions'],settings,async()=>{throw new Error('must not contact backend');});assert.equal(result.status,401);
  }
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
test('backend errors remain errors; no fabricated successful fixture',async()=>{
  const result=await relay(new Request('http://127.0.0.1:3010/api/hanaro/v1/actions'),['v1','actions'],config,async()=>Response.json({error:{code:'CHAIN_UNAVAILABLE'}},{status:503}));assert.equal(result.status,503);assert.equal((await result.json()).error.code,'CHAIN_UNAVAILABLE');
});
