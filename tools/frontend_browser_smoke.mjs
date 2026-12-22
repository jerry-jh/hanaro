// Local servers and intercepted fixture responses only. Never submits operational transactions.
import { chromium } from '../.frontend-verification/node_modules/playwright/index.mjs';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const reports=new URL('../.frontend-verification/results/',import.meta.url);
mkdirSync(reports,{recursive:true});
const outputPath=name=>fileURLToPath(new URL(name,reports));
const apiOrigin=new URL(process.env.HANARO_BROWSER_API_URL??'http://127.0.0.1:8000').origin;
const fixture=JSON.parse(readFileSync(new URL('../docs/integration/verification/public-ledger.json',import.meta.url),'utf8'));
const real=process.argv.includes('--real-pc');
const browser=await chromium.launch({headless:true,executablePath:process.env.HANARO_CHROME_PATH});
const results=[];
try {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  let status=200;
  let mobileReads=0;
  await context.route('**/*',async route=>{
    const url=route.request().url();
    if(url.includes('/api/hanaro/')||url.startsWith(apiOrigin+'/')) {
      assert.equal(route.request().method(),'GET','only fixture GET permitted');
      const { origin, pathname } = new URL(url);
      if(origin==='http://127.0.0.1:3101') {
        mobileReads++;
        const resident = pathname.match(/\/v1\/buildings\/([^/]+)\/residents\/(102|103|104)$/);
        const ledger = pathname.match(/\/v1\/ledger\/([^/]+)$/);
        if(resident) return route.fulfill({status, json: status===200 ? {
          building_id:resident[1], resident:resident[2], chain_id:91342, block:fixture.block_number,
          source:'chain', demo_period:202611, balances:{parking_revenue:0,operating_voucher:0,incentive_voucher:0},
          benefits:{payments:[], parking_fee_reduction:0,total_share:0}, proposals:[],
        } : {error:{code:'HTTP_'+status}}});
        if(pathname.endsWith('/v1/deployment')) return route.fulfill({status:503, json:{error:{code:'HTTP_503'}}});
        assert.ok(ledger && url.includes('view=public'));
        const data = {...fixture, building_id:ledger[1], activity:{...fixture.activity, building_id:ledger[1]}};
        return route.fulfill({status, json:status===200 ? data : {error:{code:'HTTP_'+status}}});
      }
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
    await page.getByText('예시 데이터',{exact:true}).waitFor({timeout:5_000});
    await page.screenshot({path:outputPath(`mobile-${resident}-preview.png`),fullPage:true});
    results.push({test:`mobile ${resident} preview`,passed:true});
  }
  await page.goto('http://127.0.0.1:3101/?resident=104&mode=mock&scenario=latest&frame=off');
  await page.getByRole('heading',{name:'8개 은행 거래 예시'}).waitFor();
  await page.getByText('예시 데이터',{exact:true}).waitFor();
  assert.ok((await page.locator('body').innerText()).includes('A은행 → G은행'));
  assert.ok((await page.locator('body').innerText()).includes('A은행 → H은행'));
  assert.equal(mobileReads,0);
  await page.screenshot({path:outputPath('mobile-latest-demo.png'),fullPage:true});
  results.push({test:'mobile latest local scenario with split painting/lighting',passed:true});
  await page.goto('http://127.0.0.1:3101/?resident=104&mode=real&frame=off');
  await page.locator('[data-resident-value="period"]').waitFor();
  await page.getByRole('button',{name:'자금 내역',exact:true}).click();
  await page.getByText('조회 범위에 거래가 없습니다.',{exact:true}).waitFor();
  await page.screenshot({path:outputPath('mobile-real-public.png'),fullPage:true});
  results.push({test:'mobile real empty public ledger',passed:true});
  await page.getByRole('combobox',{name:'역할 선택'}).selectOption('102');
  await page.locator('[data-resident-unit="102"] [data-resident-value="period"]').waitFor({timeout:5_000});
  assert.equal(await page.getByText('예시 데이터',{exact:true}).count(),0);
  status=504;
  await page.getByRole('button',{name:'자금 내역',exact:true}).click();
  await page.getByText('공개장부 조회가 지연되고 있습니다.',{exact:true}).waitFor({timeout:5_000});
  status=200;
  await page.getByRole('button',{name:'다시 조회',exact:true}).click();
  await page.getByText('조회 범위에 거래가 없습니다.',{exact:true}).waitFor();
  assert.equal(mobileReads,7);
  results.push({test:'mobile real 102 public ledger and delayed-read retry',passed:true});
  for(status of [401,403,503]) {
    await page.reload();
    await page.getByText(status===503?'세대 자료를 불러올 수 없습니다.':'세대 조회 권한을 확인해 주세요.',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-resident-value="period"]').count(),0);
    results.push({test:`mobile real ${status} without mock fallback`,passed:true});
  }
  status=200;
  await page.setViewportSize({width:1440,height:1000});
  for(const route of ['district','bank-a','bank-h','bank-b','bok','miyuol','vendor','operator']) {
    await page.goto(`http://127.0.0.1:3102/${route}?mode=${real?'real':'mock'}`);
    await page.locator('.foot').waitFor();
    if(real) {
      await page.getByText('조회 범위 내 공개 거래가 없습니다.').waitFor();
      assert.ok((await page.locator('body').innerText()).includes('41904799'));
    } else await page.waitForTimeout(350);
    results.push({test:`PC ${route} ${real?'real public':'mock'} layout`,passed:true});
  }
  await page.screenshot({path:outputPath(`pc-${real?'real-public':'mock'}.png`),fullPage:true});
  if(real) {
    for(status of [401,403,503]) {
      await page.reload();await page.locator('.body [role="alert"]').waitFor();
      assert.equal(await page.getByText('조회 범위 내 공개 거래가 없습니다.').count(),0);
      results.push({test:`PC real ${status} without mock fallback`,passed:true});
    }
  }
  assert.deepEqual(errors,[]);
  writeFileSync(outputPath(`browser-${real?'real':'mock'}.json`),JSON.stringify({fixtureOnly:true,results,pageErrors:errors},null,2));
  console.log(JSON.stringify({passed:results.length,pageErrors:errors}));
} finally {await browser.close();}
