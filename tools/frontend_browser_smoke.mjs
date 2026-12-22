// Local servers and intercepted fixture responses only. Never submits operational transactions.
import { chromium } from '../.frontend-verification/node_modules/playwright/index.mjs';
import { readFileSync,writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const fixture=JSON.parse(readFileSync(new URL('../docs/verification/public-ledger.json',import.meta.url),'utf8'));
const real=process.argv.includes('--real-pc');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const results=[];
try {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  let status=200;
  await context.route('**/*',async route=>{
    const url=route.request().url();
    if(url.includes('/api/hanaro/')||url.startsWith('https://hanaro-api-production.up.railway.app/')) {
      assert.equal(route.request().method(),'GET','only fixture GET permitted');
      assert.ok(url.includes('view=public'),'anonymous browser must only request public projection');
      await new Promise(r=>setTimeout(r,150));
      return route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?fixture:{error:{code:'HTTP_'+status}})});
    }
    if(!url.startsWith('http://127.0.0.1:')) return route.abort();
    return route.continue();
  });
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  for(const resident of ['102','103','104']) {
    await page.setViewportSize({width:390,height:844});
    await page.goto(`http://127.0.0.1:3101/?resident=${resident}&mode=mock&frame=off`);
    await page.getByRole('navigation',{name:'주요 메뉴'}).waitFor();
    assert.ok((await page.locator('body').innerText()).includes('하나로'));
    await page.screenshot({path:`docs/verification/mobile-${resident}-preview.png`,fullPage:true});
    results.push({test:`mobile ${resident} preview`,passed:true});
  }
  await page.goto('http://127.0.0.1:3101/?resident=104&mode=mock&scenario=latest&frame=off');
  await page.getByText('Demo · 최신 5은행 시나리오').waitFor();
  assert.ok((await page.locator('body').innerText()).includes('bankA → bankC'));
  assert.ok((await page.locator('body').innerText()).includes('bankA → bankD'));
  await page.screenshot({path:'docs/verification/mobile-latest-demo.png',fullPage:true});
  results.push({test:'mobile latest local scenario with split painting/lighting',passed:true});
  await page.goto('http://127.0.0.1:3101/?resident=104&mode=real&frame=off');
  await page.getByText('Real · 익명 공개장부',{exact:false}).waitFor();
  await page.getByRole('button',{name:'자금 내역',exact:true}).click();
  await page.getByText('조회 범위 내 공개 거래가 없습니다.').waitFor();
  assert.ok((await page.locator('body').innerText()).includes('41904799'));
  await page.screenshot({path:'docs/verification/mobile-real-public.png',fullPage:true});
  results.push({test:'mobile real empty public ledger and source/block',passed:true});
  for(status of [401,403,503]) {
    await page.reload();await page.locator('section[role="alert"]').waitFor();
    assert.equal(await page.getByText('Real · 익명 공개장부',{exact:false}).count(),0);
    results.push({test:`mobile real ${status} without mock fallback`,passed:true});
  }
  status=200;
  await page.setViewportSize({width:1440,height:1000});
  for(const route of ['district','bank-a','bank-h','bank-b','bok','miyuol','vendor','operator']) {
    await page.goto(`http://127.0.0.1:3102/${route}`);
    await page.locator('.foot').waitFor();
    if(real) {
      await page.getByText('조회 범위 내 공개 거래가 없습니다.').waitFor();
      assert.ok((await page.locator('body').innerText()).includes('41904799'));
    } else await page.waitForTimeout(350);
    results.push({test:`PC ${route} ${real?'real public':'mock'} layout`,passed:true});
  }
  await page.screenshot({path:`docs/verification/pc-${real?'real-public':'mock'}.png`,fullPage:true});
  if(real) {
    for(status of [401,403,503]) {
      await page.reload();await page.locator('.body [role="alert"]').waitFor();
      assert.equal(await page.getByText('조회 범위 내 공개 거래가 없습니다.').count(),0);
      results.push({test:`PC real ${status} without mock fallback`,passed:true});
    }
  }
  assert.deepEqual(errors,[]);
  writeFileSync(`docs/verification/browser-${real?'real':'mock'}.json`,JSON.stringify({fixtureOnly:true,results,pageErrors:errors},null,2));
  console.log(JSON.stringify({passed:results.length,pageErrors:errors}));
} finally {await browser.close();}
