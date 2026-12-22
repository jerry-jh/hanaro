import {chromium} from '../.frontend-verification/node_modules/playwright/index.mjs';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const reports=new URL('../.frontend-verification/results/',import.meta.url);
mkdirSync(reports,{recursive:true});
const outputPath=name=>fileURLToPath(new URL(name,reports));
const apiOrigin=new URL(process.env.HANARO_BROWSER_API_URL??'http://127.0.0.1:8000').origin;
const fixture=readFileSync(new URL('../docs/integration/verification/public-ledger.json',import.meta.url),'utf8');
const browser=await chromium.launch({headless:true,executablePath:process.env.HANARO_CHROME_PATH});
const results=[];
try {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let requests=0;
  let delayNextRead=true;
  await page.addInitScript(()=>{
    const timeout=AbortSignal.timeout.bind(AbortSignal);
    window.publicLedgerTimeouts=[];
    AbortSignal.timeout=milliseconds=>{
      window.publicLedgerTimeouts.push(milliseconds);
      return timeout(milliseconds);
    };
  });
  await context.route('**/*',route=>{
    const url=route.request().url();
    if(url.startsWith(apiOrigin+'/')) {
      requests++;
      assert.equal(route.request().method(),'GET');
      assert.ok(url.endsWith('?view=public'));
      if(delayNextRead) {
        delayNextRead=false;
        return route.fulfill({status:504,contentType:'text/plain',body:'Gateway Timeout'});
      }
      return route.fulfill({status:200,contentType:'application/json',body:fixture});
    }
    return url.startsWith('http://127.0.0.1:3102/')?route.continue():route.abort();
  });
  await page.goto('http://127.0.0.1:3102/district?mode=real');
  const ledger=page.getByRole('region',{name:'익명 공개장부'});
  await ledger.getByRole('alert').filter({hasText:'공개장부 응답이 지연되고 있습니다.'}).waitFor({timeout:5_000});
  assert.deepEqual(await page.evaluate(()=>window.publicLedgerTimeouts),[60_000]);
  assert.equal(requests,1);
  await ledger.getByRole('button',{name:'다시 조회',exact:true}).click();
  await page.getByText('조회 범위 내 공개 거래가 없습니다.').waitFor();
  assert.equal(requests,2,'retry issues one new public read');
  results.push('public ledger uses a 60-second timeout and recovers from a delayed response');
  const before=requests;
  await page.getByRole('button',{name:'테스트',exact:true}).click();
  await page.waitForURL('**/district?mode=mock');
  await page.locator('footer.foot:visible').filter({hasText:'Demo · 예시 데이터'}).waitFor();
  await page.getByRole('button',{name:'실연동으로 돌아가기',exact:true}).waitFor();
  await page.waitForTimeout(500);
  assert.equal(requests,before,'entering mock must not make an upstream request, including hydration');
  assert.equal(await page.getByRole('heading',{name:'익명 공개장부 · Real · 읽기 전용'}).count(),0);
  assert.equal(await page.getByText('조회 실패',{exact:false}).count(),0);
  results.push('test button opens original mock without upstream request');

  await page.getByRole('button',{name:'승인 내역',exact:true}).click();
  const mockHash=page.locator('.txw').first();
  await mockHash.waitFor();
  assert.equal(await page.locator('a[href^="https://sepolia-explorer.giwa.io/"]').count(),0);
  assert.match(await mockHash.innerText(),/예시 0x[0-9a-f]{4}…[0-9a-f]{4}/i);
  assert.equal(await page.locator('.chain-pill').innerText(),'예시 데이터');
  assert.equal(await page.locator('.src').filter({hasText:/^체인$/}).count(),0);
  assert.ok(await page.locator('.src').filter({hasText:/^예시 데이터$/}).count());
  assert.doesNotMatch(await page.locator('.body').innerText(),/빌라|바우처|\bVoucher\b/);
  results.push('mock transaction hash, block and source are labeled examples');

  await page.goto('http://127.0.0.1:3102/miyuol?mode=mock#record');
  const wallet=page.getByRole('row',{name:/공동 지갑.*0x/});
  await wallet.waitFor();
  assert.match(await wallet.innerText(),/예시 0x[0-9a-f]{4}…[0-9a-f]{4}/i);
  assert.doesNotMatch(await page.locator('.body').innerText(),/빌라|바우처|\bVoucher\b/);
  results.push('mock wallet address and building name are labeled');

  await page.locator('button.logo').click();
  await page.getByRole('menuitem',{name:/은행 A/}).click();
  await page.waitForURL('**/bank-a?mode=mock');
  await page.locator('footer.foot:visible').filter({hasText:'Demo · 예시 데이터'}).waitFor();
  await page.waitForTimeout(500);
  assert.equal(requests,before,'institution switch must preserve mock');
  assert.ok((await page.locator('body').innerText()).includes('지원금 발행'));
  results.push('institution switch preserves mock');
  await page.reload();
  await page.locator('footer.foot:visible').filter({hasText:'Demo · 예시 데이터'}).waitFor();
  await page.waitForTimeout(500);assert.equal(requests,before,'refresh must preserve mock without hydration traffic');
  results.push('refresh preserves mock without hydration errors');
  await page.screenshot({path:outputPath('pc-test-mode.png'),fullPage:true});
  await page.getByRole('button',{name:'컨트랙트 검증 결과',exact:true}).click();
  await page.waitForURL('**/bank-a?mode=mock&results=contract');
  await page.getByRole('heading',{name:'컨트랙트 검증 결과',level:1,exact:true}).waitFor();
  await page.getByRole('cell',{name:'은행 H → 은행 B',exact:true}).waitFor();
  await page.getByRole('cell',{name:'은행 A → 은행 C',exact:true}).waitFor();
  await page.getByRole('cell',{name:'은행 A → 은행 D',exact:true}).waitFor();
  const body=await page.locator('body').innerText();
  assert.ok(body.includes('13,120'));assert.ok(body.includes('Ready · 지급 미완료'));
  assert.ok(body.includes('대표 보고 합의: 찬성 집계 6 / 8세대'));
  assert.ok(!(await page.getByRole('row',{name:/도색비/}).innerText()).includes('인센티브'),'zero incentive part must not label painting as mixed funding');
  assert.equal(requests,before,'saved contract results must not request upstream');
  results.push('saved contract evidence shows verified routes, balances and reverted business state');
  await page.screenshot({path:outputPath('pc-contract-results.png'),fullPage:true});
  await page.getByRole('button',{name:'기존 목업 화면',exact:true}).click();
  await page.waitForURL('**/bank-a?mode=mock');
  await page.locator('footer.foot:visible').filter({hasText:'Demo · 예시 데이터'}).waitFor();
  results.push('original mock is preserved after viewing evidence');
  await page.getByRole('button',{name:'컨트랙트 검증 결과',exact:true}).click();
  await page.waitForURL('**/bank-a?mode=mock&results=contract');
  await page.reload();
  await page.getByRole('heading',{name:'컨트랙트 검증 결과',level:1,exact:true}).waitFor();
  assert.equal(requests,before);
  results.push('saved evidence survives refresh without upstream traffic');
  await page.getByRole('button',{name:'실연동으로 돌아가기',exact:true}).click();
  await page.waitForURL('**/bank-a?mode=real');
  await page.getByText('조회 범위 내 공개 거래가 없습니다.').waitFor();
  assert.ok(requests>before);assert.deepEqual(errors,[]);
  results.push('return button restores real public mode');
  writeFileSync(outputPath('pc-test-mode-browser.json'),JSON.stringify({fixtureOnly:true,results,pageErrors:errors},null,2));
  console.log(JSON.stringify({passed:results.length,pageErrors:errors}));
} finally {await browser.close();}
