// HANARO_DECK8=1 HANARO_EXPLORER_CHECK=1 HANARO_LIVE_DOCKER=1 node tools/live_writes_browser.mjs [before|after]
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const outcomePath = "/api/hanaro/v1/support/outcomes";
const label = "블록체인 탐색기에서 확인";
const explorer = "https://sepolia-explorer.giwa.io/tx/";
const viewport = { width: 1440, height: 800 };

export async function verifyRetryExplorer(browser, app, output, phase) {
  mkdirSync(output, { recursive: true });
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await context.route("**/*", route => new URL(route.request().url()).origin === app.origin ? route.continue() : route.abort());

  async function inspect(name, path, role, selectRow) {
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    try {
      const response = await context.request.get(app.origin + outcomePath, { headers: { "X-Hanaro-Demo-Role": role } });
      assert.equal(response.status(), 200, `${role} GET ${outcomePath}`);
      const { items } = await response.json();
      const item = items.find(item => item.building_id === "building-3" && item.program === 1);
      assert.equal(item?.paid_amount, 40_000);
      const retry = item.retry_evidence;
      assert.ok(retry, `${role} GET ${outcomePath} did not return retry_evidence`);
      assert.deepEqual([retry.failed.status, retry.succeeded.status], [0, 1]);
      assert.ok(retry.failed.block < retry.succeeded.block);
      console.log(`${role} GET ${outcomePath} -> ${response.status()} · ${JSON.stringify(retry)}`);

      assert.equal((await page.goto(app.origin + path)).status(), 200);
      const row = await selectRow(page, retry);
      await row.waitFor();
      const bank = role === "bankA";
      const attempts = row.locator(bank ? "tr[data-attempt]" : "[data-attempt]");
      if (phase === "after") await attempts.last().waitFor();
      await row.evaluate(async element => {
        await document.fonts.ready;
        element.scrollIntoView({ block: "center", behavior: "instant" });
      });
      await page.screenshot({ path: join(output, `${name}.png`), animations: "disabled" });

      const order = bank ? ["succeeded", "failed"] : ["failed", "succeeded"];
      assert.deepEqual(await attempts.evaluateAll(nodes => nodes.map(node => node.dataset.attempt)), order, name);
      assert.equal(await page.locator("[data-attempt]").count(), 2, `${name} showed attempts on an unrelated row`);
      for (const [index, key] of order.entries()) {
        const stage = attempts.nth(index);
        const title = key === "failed"
          ? bank ? "실행 거부 · 예금토큰 발행 중단" : "1차 실행 실패 · 전액 되돌림"
          : bank ? "지급 완료" : "재시도 지급 완료";
        assert.equal(await stage.getByText(title, { exact: true }).count(), 1);
        if (!bank) assert.ok((await stage.innerText()).includes(`블록 #${retry[key].block.toLocaleString("ko-KR")}`));
        const link = stage.locator("a[data-explorer-link]");
        assert.equal(await link.count(), 1);
        assert.equal(await link.innerText(), label);
        assert.match(retry[key].tx_hash, /^0x[0-9a-f]{64}$/i);
        assert.equal(await link.getAttribute("data-explorer-link"), retry[key].tx_hash);
        assert.equal(await link.getAttribute("href"), explorer + retry[key].tx_hash);
        assert.equal(await link.getAttribute("target"), "_blank");
        assert.equal(await link.getAttribute("rel"), "noreferrer");
        assert.equal(await link.locator("svg").count(), 1);
        assert.ok((await link.boundingBox())?.height >= 32);
        assert.ok(await link.evaluate(node => parseFloat(getComputedStyle(node).fontSize)) >= 13);
      }
      console.log(`${name}: both explorer links matched the API and measured at least 32 px high`);
    } finally {
      await page.close();
    }
  }

  try {
    const results = await Promise.allSettled([
      inspect("district-incentive", "/district?mode=real#inc", "district", page =>
        page.locator('[data-deck8-outcome="building-3:1"][data-paid-amount="40000"]')),
      inspect("bank-a-payments", "/bank-a?mode=real#pay", "bankA", async (page, retry) => {
        const path = "/api/hanaro/v1/buildings/building-3/requests";
        const response = await context.request.get(app.origin + path, { headers: { "X-Hanaro-Demo-Role": "bankA" } });
        assert.equal(response.status(), 200, `bankA GET ${path}`);
        const payment = (await response.json()).items.find(item => item.execution_event?.tx_hash === retry.succeeded.tx_hash);
        assert.equal(payment?.chain_status, "Paid");
        assert.equal(payment.payment_source, 1);
        assert.equal(payment.from_bank, "bankA");
        console.log(`bankA GET ${path} -> ${response.status()} · Paid #${payment.request_id} · ${payment.execution_event.tx_hash}`);
        await page.locator("button.tab").filter({ hasText: /^지급 완료 [1-9]/ }).click();
        const paymentRow = page.locator(`tr[data-payment-request="building-3:${payment.request_id}"]`);
        await paymentRow.getByText("지급 완료", { exact: true }).waitFor();
        assert.equal(await paymentRow.locator("[data-attempt], [data-explorer-link]").count(), 0);
        return page.locator("[data-execution-history]");
      }),
      ...[
        ["/district?mode=mock#inc", "과태료 연계 인센티브 심사", 1],
        ["/bank-a?mode=mock#pay", "지급 실행", 2],
      ].map(async ([path, name, level]) => {
        const page = await context.newPage();
        const outcomeRequests = [];
        page.on("request", request => {
          if (new URL(request.url()).pathname === outcomePath) outcomeRequests.push(request.method());
        });
        try {
          assert.equal((await page.goto(app.origin + path)).status(), 200);
          await page.getByRole("heading", { name, level, exact: true }).waitFor();
          if (path.startsWith("/bank-a")) await page.locator("button.tab").filter({ hasText: /^지급 완료/ }).click();
          assert.equal(await page.locator("[data-attempt], [data-explorer-link]").count(), 0);
          assert.deepEqual(outcomeRequests, []);
        } finally {
          await page.close();
        }
      }),
    ]);
    const failures = results.filter(result => result.status === "rejected");
    for (const { reason } of failures) console.error(reason.message);
    assert.equal(failures.length, 0, "Retry explorer browser checks failed");
  } finally {
    await context.close();
  }
}
