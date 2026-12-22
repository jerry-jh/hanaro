// Usage: node tools/resident_plain_browser.mjs http://127.0.0.1:3101 [screenshot-directory before|after] [--check-payment-contrast]
// Uses the resident UI in real mode against deterministic HTTP responses, plus the built-in examples.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "../.frontend-verification/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const checkPaymentContrast = args.includes("--check-payment-contrast");
const [baseUrl, screenshotDir, screenshotPhase] = args.filter(arg => arg !== "--check-payment-contrast");
const origin = new URL(baseUrl).origin;
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname), "serve the app on loopback");
if (screenshotDir) {
  assert.ok(["before", "after"].includes(screenshotPhase));
  mkdirSync(screenshotDir, { recursive: true });
}

const units = ["102", "103", "104"];
const tabs = [["home", "홈"], ["funds", "자금 내역"], ["vote", "투표"]];
const modes = ["real", "mock", "latest"];
const buildingId = "building-2";
const block = 41234567;
const timestamp = Date.parse("2026-11-24T06:30:00Z") / 1000;
const txHash = `0x${"a".repeat(64)}`;
const vendorAddress = `0x${"b".repeat(40)}`;
const unlistedAddress = `0x${"c".repeat(40)}`;
const balances = { parking_revenue: 13_120, operating_voucher: 100_000, incentive_voucher: 40_000 };
const chain = { source: "chain", tx_hash: txHash, block };
const database = { source: "database", tx_hash: null, block: null };
const bytes32 = value => `0x${Buffer.from(value).toString("hex").padEnd(64, "0")}`;

function ballot(resident) {
  return { ...database, resident, proposal_id: "2", support: true, recorded_at: "2026-11-24T06:30:00Z" };
}

function residentSnapshot(resident, savedBallot) {
  const purpose = bytes32("cleaning");
  const scope = bytes32(resident === "103" ? "공용 공간 GIWA" : "building");
  const payment = { ...chain, request_id: "7", purpose, amount: 80_000, funds: { parking_revenue: 80_000 } };
  const fund = { ...chain, paid_amount: payment.amount, household_share: 10_000, unallocated_remainder: 0 };
  const policy = {
    ...chain,
    registered_tx_hash: txHash,
    registered_block: block,
    deadline: timestamp,
    ballots: { ...database, in_favor: savedBallot ? 2 : 1, opposed: 1 },
    rules: [{ purpose, scope, monthly_limit: 100_000, approvals_required: 2, recipients: [vendorAddress, unlistedAddress] }],
  };
  return {
    ...chain, source: "chain+database", building_id: buildingId, resident, chain_id: 91342, demo_period: 202611,
    balances, active_policy_id: "1", total_weight: 8, has_older_proposals: false,
    maintenance_fee: { ...database, amount: 50_000,
      evidence_reference: resident === "103" ? `11월 관리비 정산표 · 해시 ${txHash}` : "11월 관리비 정산표" },
    payable_amount: 40_000, applied_fee_reduction: 10_000,
    benefits: {
      ...chain, owner_count: 8, complete: true, total_share: 10_000, parking_fee_reduction: 10_000,
      funds: {
        parking_revenue: fund,
        operating_voucher: { ...fund, paid_amount: 0, household_share: 0 },
        incentive_voucher: { ...fund, paid_amount: 0, household_share: 0 },
      },
      payments: [payment], formula: "건물 지급액을 등록 세대 수로 나눕니다.",
    },
    proposals: [
      { ...policy, proposal_id: "2", decision_method: "onchain_votes", yes_count: 2, yes_weight: 2, votes: 3,
        voting_open: true, closed: false, passed: false, can_vote: !savedBallot, my_ballot: savedBallot },
      { ...policy, proposal_id: "1", decision_method: "representative_reported_agreement", yes_count: 6, yes_weight: 6, votes: 0,
        voting_open: false, closed: true, passed: true, can_vote: false, my_ballot: null },
    ],
  };
}

const deployment = {
  buildings: [{ id: buildingId, name: "건물 2", type: "빌라", bank_role: "bankD" }],
  banks: [{ id: "bankD", name: "D은행" }],
  vendors: [{ id: "cleaningVendor", name: "청소업체", address: vendorAddress }],
};

function publicLedger(offset) {
  const entry = { source: "chain", effect: "payment", proof_status: "confirmed", tx_hash: txHash,
    receipt: { status: 1, block_number: block }, amount: 80_000 };
  const firstPage = [
    { ...entry, entry_key: "payment", purpose: "cleaning", demo_timestamp: timestamp, block_timestamp: timestamp - 86_400 },
    { ...entry, entry_key: "observation", action: "chain_observation", effect: "none", amount: null, block_number: block - 1 },
  ];
  const previousPage = [
    { ...entry, entry_key: "older-payment", purpose: "painting", block_timestamp: timestamp - 86_400, block_number: block - 2 },
  ];
  return {
    building_id: buildingId, chain_id: 91342, block_number: block, source: "chain+database",
    balances: Object.entries(balances).map(([fund, amount]) => ({ fund, amount, source: "chain", unit: "KRW" })),
    activity: {
      audience: "public", building_id: buildingId, chain_id: 91342, block_number: block,
      event_window: { from_block: block - 2, to_block: block, full_history: false },
      limit: 2, offset, has_more: offset === 0, entries: offset ? previousPage : firstPage,
    },
  };
}

async function stubResidentApi(context, resident) {
  let savedBallot = resident === "104" ? ballot(resident) : null;
  const unexpectedRequests = [];
  const residentPath = `/api/hanaro/v1/buildings/${buildingId}/residents/${resident}`;
  await context.route("**/api/hanaro/**", route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const method = request.method();
    if (method === "GET" && pathname === residentPath) return route.fulfill({ json: residentSnapshot(resident, savedBallot) });
    if (method === "GET" && pathname === "/api/hanaro/v1/deployment") return route.fulfill({ json: deployment });
    if (method === "GET" && pathname === `/api/hanaro/v1/ledger/${buildingId}`) {
      return route.fulfill({ json: publicLedger(Number(searchParams.get("offset"))) });
    }
    if (method === "POST" && pathname === `${residentPath}/votes/2` && request.postDataJSON()?.support === true) {
      savedBallot = ballot(resident);
      return route.fulfill({ json: savedBallot });
    }
    unexpectedRequests.push(`${method} ${pathname}`);
    return route.abort();
  });
  return unexpectedRequests;
}

const forbidden = /GIWA|Sepolia|Anvil|블록|체인|해시|서버\s*DB|컨트랙트|탐색기|0x[\da-f]{6,}/gi;
const screens = [];
const displayIssues = [];
const expectedDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

function checkDisplay(condition, label) {
  if (!condition) displayIssues.push(label);
}

function transactionSubtitle(row) {
  return row.locator(".transaction-name").evaluate(node => node.querySelector("small")?.innerText ?? null);
}

function luminance(color) {
  const channels = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
  assert.ok(channels, `expected an opaque sRGB color, got ${color}`);
  const weights = [0.2126, 0.7152, 0.0722];
  return channels.slice(1).reduce((total, channel, index) => {
    const srgb = Number(channel) / 255;
    const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    return total + weights[index] * linear;
  }, 0);
}

async function inspectPaymentContrast(page, resident) {
  const heading = page.getByRole("heading", { name: "선택 월 지급", exact: true });
  const amount = page.locator("section").filter({ has: heading }).locator(".r103-transaction-amount");
  await amount.waitFor({ state: "visible" });
  for (const hovered of [false, true]) {
    if (hovered) await amount.hover();
    else await page.mouse.move(0, 0);
    const colors = await amount.evaluate(node => {
      const row = node.closest("button");
      let backdrop = row;
      let background = getComputedStyle(backdrop).backgroundColor;
      while (background === "rgba(0, 0, 0, 0)" && backdrop.parentElement) {
        backdrop = backdrop.parentElement;
        background = getComputedStyle(backdrop).backgroundColor;
      }
      return { text: getComputedStyle(node).color, background, hovered: row.matches(":hover") };
    });
    assert.equal(colors.hovered, hovered);
    const text = luminance(colors.text);
    const background = luminance(colors.background);
    const contrast = (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
    const state = hovered ? "마우스를 올렸을 때" : "기본";
    const result = `${resident}호 선택 월 지급 ${state} ${contrast.toFixed(2)}:1 (${colors.text} / ${colors.background})`;
    console.log(result);
    checkDisplay(contrast >= 4.5, result);
  }
}

async function inspect(page, mode, resident, tab, detail) {
  const text = await page.locator("body").innerText();
  const hits = [...text.matchAll(forbidden)].map(([match]) => /^0x/i.test(match) ? "0x identifier" : match);
  const links = await page.locator("a:visible").evaluateAll(nodes => nodes.map(node => node.href));
  for (const href of links) {
    if (/explorer|etherscan|blockscout|0x[\da-f]{6,}/i.test(href)) hits.push("explorer link");
    if (new URL(href).pathname === "/live-demo") hits.push("live-demo link");
  }
  screens.push({ mode, resident, tab, ...(detail && { detail }), hits });
  return text;
}

async function screenshot(page, name) {
  if (!screenshotDir) return;
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  await page.screenshot({ path: join(screenshotDir, `${screenshotPhase}-${name}.png`), animations: "disabled" });
}

const detailOpeners = "button.resident-detail-button, button.transaction-row, button.r103-saving-card, button.r104-item, button.r103-revenue-card, button.past-agenda, button.agenda-card:not([aria-label='투표 보기'])";
async function inspectDetails(page, mode, resident, tab) {
  const openers = page.locator(detailOpeners);
  const dialog = page.getByRole("dialog");
  const count = await openers.count();
  for (let index = 0; index < count; index++) {
    const opener = openers.nth(index);
    await opener.click();
    await dialog.waitFor();
    const title = await dialog.getByRole("heading", { level: 2 }).innerText();
    await inspect(page, mode, resident, tab, `${index + 1}. ${title}`);
    const detailText = await dialog.innerText();
    if (mode === "real" && title === "세대 혜택 계산") assert.match(detailText, /11월 관리비 정산표/);
    if (mode === "real" && tab === "funds" && index === 0) assert.match(detailText, /지급 요청 번호\s*7\s*지급 금액\s*80,000원/);
    if (mode === "real" && tab === "vote" && index === 0) {
      assert.match(detailText, /필요 승인\s*2/);
      assert.match(detailText, /허용 범위\s*.*공용 공간/);
      checkDisplay(/등록 수취인\s*청소업체 · 등록 업체/.test(detailText), `${resident} registered recipients`);
      const favorCount = resident === "104" ? 2 : 1;
      checkDisplay(new RegExp(`앱 투표 찬성\\s*${favorCount}\\s*앱 투표 반대\\s*1`).test(detailText), `${resident} app vote counts`);
    }
    if (mode === "real" && resident === "104") {
      if (tab === "funds" && index === 0) {
        await dialog.getByText("지급 요청 번호", { exact: true }).waitFor();
        await screenshot(page, "payment-detail");
      }
      if (tab === "vote" && index === 0) {
        await dialog.getByText("등록 수취인", { exact: true }).waitFor();
        await screenshot(page, "proposal-detail");
      }
    }
    await dialog.getByRole("button", { name: "상세 닫기" }).click();
    await dialog.waitFor({ state: "hidden" });
  }
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.HANARO_CHROME_PATH });
try {
  for (const mode of modes) {
    for (const resident of units) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      try {
        await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const unexpectedRequests = await stubResidentApi(context, resident);
        const page = await context.newPage();
        page.setDefaultTimeout(12_000);
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(error.message));
        const query = new URLSearchParams({ mode: mode === "real" ? "real" : "mock", resident, frame: "off" });
        if (mode === "latest") query.set("scenario", "latest");
        assert.equal((await page.goto(`${origin}/?${query}`)).status(), 200);
        if (mode === "real") await page.locator(`[data-resident-unit="${resident}"] [data-resident-value="period"]`).waitFor();
        if (mode === "latest" && resident !== "102") await page.locator(".r103-saving-card").waitFor();

        const nav = page.getByRole("navigation", { name: "주요 메뉴" });
        for (const [tab, label] of tabs) {
          const tabButton = nav.getByRole("button", { name: label, exact: true });
          if (tab !== "home") {
            await tabButton.focus();
            await tabButton.click();
          }
          await nav.locator('[aria-current="page"]').getByText(label, { exact: true }).waitFor();
          if (mode === "real" && tab === "funds") await page.getByRole("heading", { name: "공개 자금 내역" }).waitFor();
          await inspect(page, mode, resident, tab);
          if (mode === "real" && resident === "104") await screenshot(page, tab);
          await inspectDetails(page, mode, resident, tab);

          if (mode === "real" && tab === "funds") {
            if (checkPaymentContrast) await inspectPaymentContrast(page, resident);
            const rows = page.locator("button.transaction-row");
            checkDisplay((await transactionSubtitle(rows.nth(1))) === expectedDate.format(timestamp * 1000), `${resident} demo transaction time`);
            checkDisplay((await transactionSubtitle(rows.nth(0))) === null, `${resident} payment without time`);
            checkDisplay((await transactionSubtitle(rows.nth(2))) === null, `${resident} public transaction without time`);
            await page.getByRole("button", { name: "이전 거래", exact: true }).click();
            const older = page.getByRole("button", { name: /도색비/ });
            await older.waitFor();
            checkDisplay((await transactionSubtitle(older)) === expectedDate.format((timestamp - 86_400) * 1000), `${resident} block transaction time`);
            await inspect(page, mode, resident, "funds-previous");
            await inspectDetails(page, mode, resident, "funds-previous");
          }
          if (mode === "real" && tab === "vote" && resident === "102") {
            await page.locator('[data-resident-proposal="2"]').click();
            const dialog = page.getByRole("dialog");
            await dialog.getByRole("button", { name: "찬성", exact: true }).click();
            await dialog.getByRole("status").waitFor();
            const text = await inspect(page, mode, resident, tab, "투표 직후");
            assert.match(text, /내 투표 찬성/);
            checkDisplay((await dialog.getByRole("status").innerText()) === "투표를 기록했습니다.", `${resident} vote confirmation`);
          }
        }
        assert.deepEqual(pageErrors, [], `${mode} ${resident} page errors`);
        assert.deepEqual(unexpectedRequests, [], `${mode} ${resident} API requests`);
      } finally {
        await context.close();
      }
    }
  }

  const demo = await browser.newPage();
  await demo.route("**/api/hanaro/**", route => route.abort());
  assert.equal((await demo.goto(`${origin}/live-demo`)).status(), 200);
  await demo.getByRole("heading", { name: "실연동 시연", exact: true }).waitFor();
  await demo.close();

  const summary = Object.fromEntries(modes.map(mode => {
    const entries = screens.filter(screen => screen.mode === mode);
    return [mode, {
      tabs: entries.filter(screen => !screen.detail && screen.tab !== "funds-previous").length,
      previousPages: entries.filter(screen => !screen.detail && screen.tab === "funds-previous").length,
      sheets: entries.filter(screen => screen.detail).length,
    }];
  }));
  const violations = screens.filter(screen => screen.hits.length);
  const hits = violations.reduce((total, screen) => total + screen.hits.length, 0);
  console.log(JSON.stringify({ screens: screens.length, summary, affectedScreens: violations.length, hits, displayIssues }));
  for (const { mode, resident, tab, detail, hits } of violations) {
    console.log(`${mode} ${resident} ${tab}${detail ? ` / ${detail}` : ""}: ${[...new Set(hits)].join(", ")}`);
  }
  if (violations.length || displayIssues.length) process.exitCode = 1;
} finally {
  await browser.close();
}
