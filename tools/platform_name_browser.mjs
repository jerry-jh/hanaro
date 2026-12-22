// Run against both Next production servers connected to a local Anvil/FastAPI deployment.
// Usage: node tools/platform_name_browser.mjs <console-url> <resident-url> <output-directory> before|after
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "../.frontend-verification/node_modules/playwright/index.mjs";

const [consoleUrl, residentUrl, output, phase] = process.argv.slice(2);
assert.ok(output && ["before", "after"].includes(phase), "Supply console, resident, output, and phase");
function localOrigin(url) {
  const parsed = new URL(url);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname), "Serve the app locally");
  return parsed.origin;
}
const consoleOrigin = localOrigin(consoleUrl);
const residentOrigin = localOrigin(residentUrl);
const legacy = /미유올/g;
const name = "공유주차 플랫폼";
const platformRoute = phase === "before" ? "/miyuol" : "/platform";
const report = { phase, completed: false, scans: {}, coverage: {}, findings: [], alias: {}, deployment: {} };

function expect(condition, detail) {
  if (!condition) report.findings.push(detail);
}

function scan(text, area, screen) {
  const hits = text.match(legacy)?.length ?? 0;
  report.scans[area] ??= { states: 0, hits: 0 };
  report.scans[area].states++;
  report.scans[area].hits += hits;
  (report.coverage[area] ??= []).push(screen);
  expect(hits === 0, `${area} ${screen}: ${hits} legacy name(s)`);
}

async function visibleText(page) {
  // Native select menus are rendered by the OS. Read all options of visible controls.
  const options = await page.locator("select:visible").evaluateAll(selects =>
    selects.flatMap(select => Array.from(select.options)
      .filter(option => !option.hidden).map(option => option.label)),
  );
  const text = await page.locator("body").innerText();
  return [await page.title(), text, ...options.filter(option => !text.includes(option))].join("\n");
}

async function visit(page, origin, path, mode, fragment = "") {
  const response = await page.goto(`${origin}${path}?mode=${mode}${fragment}`);
  if (response) assert.equal(response.status(), 200, `${path} ${mode} ${fragment}`);
}

async function settledConsole(page, mode) {
  const modeLabel = mode === "real" ? "Real · 기관 API 실연동" : "Demo · 예시 데이터";
  await page.locator(".app footer.foot").filter({ hasText: modeLabel }).waitFor();
  await page.locator('.body > :not(.skel-wrap):not([aria-label="익명 공개장부"]):visible').first().waitFor();
  assert.equal(await page.locator(".body > .card .empty button.link").filter({ hasText: /^다시 조회$/ }).count(), 0, page.url());
}

async function capture(page, screen) {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.screenshot({ path: join(output, `${phase}-${screen}.png`), animations: "disabled" });
}

async function consoleSweep(page, mode) {
  const area = `console-${mode}`;
  await visit(page, consoleOrigin, "/district", mode);
  await settledConsole(page, mode);
  const roleMenu = page.getByRole("menu");
  const switcher = page.locator("button.logo");
  await switcher.click();
  const links = await roleMenu.getByRole("menuitem").evaluateAll(items =>
    items.map(item => new URL(item.href).pathname),
  );
  assert.equal(links.length, 12, `All institutions available in ${mode}`);
  expect(links.includes("/platform") && !links.includes("/miyuol"), `${area}: platform role link does not use /platform`);

  for (const path of [...links, "/operator"]) {
    await visit(page, consoleOrigin, path, mode);
    if (path === "/operator" && mode === "real") {
      await page.locator(".hanaro-live-demo").waitFor();
      scan(await visibleText(page), area, path);
      continue;
    }
    await settledConsole(page, mode);
    await switcher.click();
    await roleMenu.waitFor();
    scan(await visibleText(page), area, `${path} role menu`);
    await page.keyboard.press("Escape");
    await roleMenu.waitFor({ state: "hidden" });
    const officer = page.locator(".me button");
    await officer.click();
    await page.locator(".me .menu").waitFor();
    scan(await visibleText(page), area, `${path} officer menu`);
    await officer.click();

    for (const nav of await page.locator(".nav button.nv").all()) {
      await nav.click();
      await page.waitForFunction(button => button.classList.contains("on"), await nav.elementHandle());
      await settledConsole(page, mode);
      const heading = await page.locator(".top h1").innerText();
      scan(await visibleText(page), area, `${path} ${heading}`);
      for (const tab of await page.locator(".body button.tab:visible").all()) {
        const label = await tab.innerText();
        await tab.click();
        scan(await visibleText(page), area, `${path} ${heading} ${label}`);
        if (path === "/district" && heading.endsWith("심사")) {
          for (const row of await page.locator(".body tr.pick:visible").all()) {
            await row.locator("td").first().click();
            const drawer = page.locator(".drawer");
            await drawer.waitFor();
            scan(await drawer.innerText(), area, `${path} ${heading} ${label} detail`);
            await drawer.getByRole("button", { name: "닫기", exact: true }).click();
          }
        }
      }
    }
  }
}

async function residentSweep(page, mode) {
  const area = `resident-${mode}`;
  for (const unit of ["102", "103", "104"]) {
    await visit(page, residentOrigin, "/", mode, `&resident=${unit}&frame=off`);
    if (mode === "real") await page.locator("[data-resident-building]").waitFor();
    for (const tab of await page.getByRole("navigation", { name: "주요 메뉴" }).getByRole("button").all()) {
      const label = await tab.innerText();
      await tab.focus();
      await tab.click();
      if (mode === "real" && label.trim() === "자금 내역") {
        await page.getByRole("heading", { name: "공개 자금 내역" }).waitFor();
      }
      scan(await visibleText(page), area, `${unit} ${label}`);
      const details = page.locator("button.transaction-row, button.past-agenda, button.resident-detail-button, button.agenda-card:not([aria-label='투표 보기'])");
      for (const detail of await details.all()) {
        await detail.click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        scan(await dialog.innerText(), area, `${unit} ${label} detail`);
        await dialog.getByRole("button", { name: "상세 닫기" }).click();
      }
    }
  }
  if (mode === "real") {
    await visit(page, residentOrigin, "/live-demo", mode);
    await page.locator(".hanaro-live-demo").waitFor();
  } else {
    await visit(page, residentOrigin, "/", mode, "&resident=104&scenario=latest");
    await page.getByRole("navigation", { name: "주요 메뉴" }).waitFor();
  }
  scan(await visibleText(page), area, `${mode} demo`);
}

async function aliasAndScreenshots(page, mode) {
  const flow = page.getByText(/이용자 → PG →/);
  const aliasViews = [];
  for (const path of ["/miyuol", "/platform"]) {
    const response = await page.goto(`${consoleOrigin}${path}?mode=${mode}#settle`);
    if (response && response.status() !== 200) {
      aliasViews.push(null);
      continue;
    }
    await settledConsole(page, mode);
    await flow.waitFor();
    aliasViews.push({
      title: await page.title(),
      role: await page.locator("button.logo").innerText(),
      menu: await page.locator(".nav button.nv").allInnerTexts(),
      heading: await page.locator(".top h1").innerText(),
      flow: await flow.innerText(),
    });
  }
  report.alias[mode] = aliasViews.every(Boolean) && JSON.stringify(aliasViews[0]) === JSON.stringify(aliasViews[1]);
  expect(report.alias[mode], `${mode}: /platform and /miyuol do not show the same settlement screen`);
  await visit(page, consoleOrigin, platformRoute, mode);
  await settledConsole(page, mode);
  await page.waitForFunction(() => localStorage.getItem("console-last-org") === "miyuol");
  await page.goto(`${consoleOrigin}/?mode=${mode}`);
  await page.waitForURL(url => ["/miyuol", "/platform"].includes(url.pathname));
  expect(new URL(page.url()).pathname === "/platform", `${mode}: saved platform role does not reopen at /platform`);

  if (mode !== "mock") return;
  await visit(page, consoleOrigin, platformRoute, mode, "#settle");
  await flow.waitFor();
  expect((await flow.innerText()).includes(name), "Settlement flow lacks the new platform name");
  await capture(page, "platform-settlement");
  await page.locator("button.logo").click();
  await page.getByRole("menu").waitFor();
  const platformItem = page.getByRole("menuitem").filter({ hasText: name });
  expect(await platformItem.count() === 1, "Role menu lacks the new platform name");
  expect((await platformItem.locator(".mk").allInnerTexts())[0] === "플", "Role menu lacks the new platform mark");
  await capture(page, "role-menu");

  await visit(page, consoleOrigin, "/bank-d", mode, "#settle");
  const column = page.getByRole("columnheader", { name: /①.*제출/ });
  await column.waitFor();
  expect((await column.innerText()).includes("① 플랫폼 제출"), "D-bank conversion column lacks the short platform name");
  const completed = page.getByRole("button", { name: /^전환 완료/ });
  if (await completed.count()) await completed.click();
  await capture(page, "bank-d-conversion");
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.HANARO_CHROME_PATH });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const residentPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const response = await context.request.get(`${consoleOrigin}/api/hanaro/v1/deployment`, {
    headers: { "X-Hanaro-Demo-Role": "platform" },
  });
  assert.equal(response.status(), 200, "Read the local backend deployment through the console relay");
  const deployment = await response.json();
  const bankB = deployment.banks.find(bank => bank.id === "bankB");
  report.deployment = { bankBRole: bankB.role };
  scan(JSON.stringify(deployment), "deployment", "/v1/deployment");
  expect(bankB.role === "플랫폼 정산은행", "Deployment bankB.role lacks the short platform name");
  for (const mode of ["mock", "real"]) {
    await aliasAndScreenshots(page, mode);
    await consoleSweep(page, mode);
    await residentSweep(residentPage, mode);
  }
  report.completed = true;
} finally {
  await browser.close();
  await writeFile(join(output, `${phase}-check.json`), JSON.stringify(report, null, 2) + "\n");
}
console.log(JSON.stringify({ phase, scans: report.scans, alias: report.alias, deployment: report.deployment, findings: report.findings.length }));
assert.equal(report.findings.length, 0, `${phase}: see ${phase}-check.json`);
