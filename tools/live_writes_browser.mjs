// Run with a local Chrome/Chromium and Playwright installed in .frontend-verification.
// Starts its own unforked loopback Anvil, temporary PostgreSQL and real HTTP servers.
// With HANARO_DECK8=1, pass "before" to store the baseline console screenshots separately.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "../.frontend-verification/node_modules/playwright/index.mjs";
import { collectCastEvidence, consolePolishScreen, verifyDeck8, verifyDeck8Live, verifyWireAll } from "./wire_all_browser.mjs";
import { verifyRetryExplorer } from "./retry_explorer_browser.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const backend = join(root, "backend");
const contracts = join(root, "contracts");
const python = join(backend, ".venv/bin/python");
const deck8 = process.env.HANARO_DECK8 === "1";
const explorerCheck = process.env.HANARO_EXPLORER_CHECK === "1";
assert.ok(!explorerCheck || deck8, "HANARO_EXPLORER_CHECK requires HANARO_DECK8=1");
const deck8Output = join(root, ".frontend-verification/deck8");
const output = deck8 ? join(deck8Output, "live-writes") : join(root, ".frontend-verification/live-writes");
const buildingId = deck8 ? "building-2" : "building-1";
const payerBank = deck8 ? "bankD" : "bankH";
const rpcReadRetries = 3;
const sysEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  ["PATH", "HOME", "TMPDIR", "SYSTEMROOT", "LANG", "LC_ALL", "USER"].includes(key)));
const processes = [];
const [polishPhase = deck8 ? "after" : undefined] = process.argv.slice(2);
assert.ok(polishPhase === undefined || (deck8 && ["before", "after"].includes(polishPhase)),
  "Use before or after with HANARO_DECK8=1 to check console purpose labels and capture rows");
const polishOutput = polishPhase && join(deck8Output, `console-polish-${polishPhase}`);

function command(file, args, cwd = root, env = sysEnv) {
  const result = spawnSync(file, args, { cwd, env, stdio: "ignore", timeout: 240_000 });
  assert.equal(result.status, 0, `${file.split("/").at(-1)} ${args[0]} failed`);
}

function start(name, file, args, cwd = root, env = sysEnv) {
  const child = spawn(file, args, { cwd, env, stdio: "ignore" });
  child.label = name;
  child.on("error", () => {});
  processes.push(child);
  return child;
}

async function stop(child) {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await Promise.race([new Promise(resolve => child.once("exit", resolve)), delay(3_000)]);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitFor(child, check, attempts = 150) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    assert.ok(child.pid && child.exitCode === null && child.signalCode === null, `${child.label} stopped`);
    try { if (await check()) return; } catch { /* start-up connection may be refused */ }
    await delay(400);
  }
  assert.fail(`${child.label} did not become ready`);
}

const http = port => `http://127.0.0.1:${port}`;

async function startRpcProxy(rpc) {
  let disabledTested = false;
  let faultArmed = false;
  let faultTxHash;
  let receiptFailures = 0;
  let submissionAttempts = 0;
  let submissionFault;
  const acknowledged = new Set();
  const server = createHttpServer(async (request, response) => {
    if (request.url === "/disabled-tested" && request.method === "POST") {
      disabledTested = true;
      response.writeHead(204).end();
      return;
    }
    if (request.url === "/receipt-fault") {
      if (request.method === "POST") {
        faultArmed = true;
        response.writeHead(204).end();
      } else {
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
          faultTxHash, receiptFailures, submissionAttempts, acknowledged: [...acknowledged],
        }));
      }
      return;
    }
    const url = new URL(request.url, rpc);
    if (url.pathname === "/submission-fault") {
      if (request.method === "POST") {
        const drop = Number(url.searchParams.get("drop"));
        if (!Number.isInteger(drop) || drop < 1 || (submissionFault && !submissionFault.txHash)) {
          response.writeHead(409).end();
        } else {
          submissionFault = { drop, attempts: 0, sameBytes: true };
          response.writeHead(204).end();
        }
      } else if (submissionFault) {
        const { drop, attempts, sameBytes, txHash } = submissionFault;
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ drop, attempts, sameBytes, txHash }));
      } else {
        response.writeHead(404).end();
      }
      return;
    }
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const { method, params } = JSON.parse(body);
      if (faultArmed && faultTxHash && method === "eth_getTransactionReceipt" && params[0] === faultTxHash) {
        // Exhaust the dispatch lookup so polling still exercises receipt recovery.
        receiptFailures++;
        faultArmed = receiptFailures < rpcReadRetries + 1;
        response.writeHead(503).end();
        return;
      }
      const submitting = method === "eth_sendRawTransaction";
      if (submitting) submissionAttempts++;
      const fault = submitting && submissionFault && !submissionFault.txHash ? submissionFault : null;
      if (fault) {
        fault.raw ??= params[0];
        fault.attempts++;
        fault.sameBytes &&= fault.raw === params[0];
        if (!fault.sameBytes || fault.attempts <= fault.drop) {
          // Lose the RPC response before Anvil can accept this submission.
          response.destroy();
          return;
        }
      }
      const upstream = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      const resultBody = Buffer.from(await upstream.arrayBuffer());
      if (submitting && upstream.ok) {
        const { result } = JSON.parse(resultBody);
        if (result) {
          acknowledged.add(result);
          if (faultArmed && !faultTxHash) faultTxHash = result;
          if (fault) fault.txHash = result;
        }
      }
      response.writeHead(upstream.status, { "Content-Type": "application/json" }).end(resultBody);
    } catch {
      response.writeHead(502).end();
    }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  return { server, disabledTested: () => disabledTested };
}

const steps = [
  ["agreement", "representative", 2], ["settlement", "platform", 1],
  ["conversion", payerBank, 1], ["request", "representative", 1],
  ["approvals", "owner1", 2], ["approvals", "owner2", 3], ["execute", payerBank, 1],
];

async function makePage(browser, app) {
  const context = await browser.newContext({ viewport: app.size });
  // Both apps must talk to their own Next proxy. The browser cannot reach Anvil or FastAPI.
  await context.route("**/*", route => new URL(route.request().url()).origin === app.origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(75_000);
  assert.equal((await page.goto(app.url)).status(), 200);
  return { context, page };
}

async function capturePendingPayment(browser, app, output) {
  const { page, context } = await makePage(browser, { ...app, size: { width: 1440, height: 800 },
    url: `${app.origin}/bank-d?mode=real` });
  try {
    const paymentRow = heading => page.getByRole("heading", { level: 2, name: heading, exact: true })
      .locator("xpath=../../..").locator("tbody tr").filter({ hasText: "주민 승인 2/2" }).filter({ hasText: "80,000원" });
    await paymentRow("처리할 업무").waitFor();
    const desk = await consolePolishScreen(page, "bank-d-tasks", output);
    await page.locator("aside.nav").getByRole("button", { name: /^지급 실행/ }).click();
    await page.locator("button.tab.on").filter({ hasText: /^실행 대기/ }).waitFor();
    const row = paymentRow("지급 실행");
    await row.getByRole("button", { name: "지급 실행", exact: true }).waitFor();
    const payment = await consolePolishScreen(page, "bank-d-pending", output, row);
    writeFileSync(join(output, "pending-purpose-screens.json"), JSON.stringify([desk, payment], null, 2) + "\n");
  } finally {
    await context.close();
  }
}

async function runDemo(browser, app, repeat, secrets, rpcProxy, polishOutput) {
  const { context, page } = await makePage(browser, app);
  const jobs = new Map();
  const failures = [];
  const responses = [];
  const proposalKeys = [];
  let proposalJobId;
  let proposalDispatches = 0;
  let proposalReceiptReads = 0;
  let receiptRecovery;
  let approvalCreates = 0;
  let approvalJobId;
  let approvalReads = 0;
  const approvalDispatches = [];
  const droppedApprovals = repeat ? 4 : 2;
  let submissionRecovery;
  page.on("pageerror", () => failures.push("browser script error"));
  page.on("response", response => {
    const request = response.request();
    if (!new URL(response.url()).pathname.startsWith("/api/hanaro/")) return;
    responses.push((async () => {
      const headers = await request.allHeaders();
      assert.equal(headers.authorization, undefined);
      assert.equal((await response.allHeaders())["set-cookie"], undefined);
      const body = await response.text();
      assert.ok(!secrets.some(secret => body.includes(secret)), "credential appeared in a browser response");
      const job = JSON.parse(body);
      if (job.id && job.status) jobs.set(job.id, job);
    })().catch(() => failures.push("unexpected proxy response or credentials")));
  });
  const role = page.locator("[data-demo-role]");
  const row = step => page.locator(`[data-demo-step="${step}"]`);
  const busyAttempts = 4;
  const previous = { active_job_id: "00000000-0000-4000-8000-000000000001", tx_hash: `0x${"2".repeat(64)}` };
  const delayed = route => route.fulfill({ status: 504, json: { error: { code: "BACKEND_TIMEOUT" } } });
  await page.route("**/api/hanaro/v1/actions/propose_policy", async route => {
    proposalKeys.push(route.request().headers()["idempotency-key"]);
    const response = await route.fetch();
    assert.equal(response.status(), 202);
    const job = await response.json();
    if (proposalKeys.length === 1) {
      proposalJobId = job.id;
      if (!repeat) return delayed(route);
    }
    assert.equal(job.id, proposalJobId);
    return route.fulfill({ response });
  });
  await page.route("**/api/hanaro/v1/actions/approve_payment", async route => {
    if (route.request().headers()["x-hanaro-demo-role"] !== "owner2") return route.continue();
    approvalCreates++;
    const response = await route.fetch();
    assert.equal(response.status(), 202);
    approvalJobId = (await response.json()).id;
    return route.fulfill({ response });
  });
  await page.route("**/api/hanaro/v1/jobs/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === `/api/hanaro/v1/jobs/${approvalJobId}`) approvalReads++;
    if (path === `/api/hanaro/v1/jobs/${approvalJobId}/dispatch`) {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      approvalDispatches.push(await response.json());
      return route.fulfill({ response });
    }
    if (path === `/api/hanaro/v1/jobs/${proposalJobId}/dispatch`) {
      proposalDispatches++;
      if (repeat) {
        if (proposalDispatches <= busyAttempts) {
          return route.fulfill({ status: 409, json: { error: { code: "SIGNER_BUSY", details: previous } } });
        }
        return route.continue();
      }
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      assert.ok(["SUBMITTED", "CONFIRMED"].includes((await response.json()).status));
      return proposalDispatches === 1 ? delayed(route) : route.fulfill({ response });
    }
    if (!repeat && path === `/api/hanaro/v1/jobs/${proposalJobId}`) {
      proposalReceiptReads++;
      if (proposalReceiptReads === 2) return delayed(route);
      if (proposalReceiptReads === 1 || proposalReceiptReads === 3) {
        const job = await (await route.fetch()).json();
        return route.fulfill({ json: { ...job, status: "SUBMITTED", receipt_status: null } });
      }
    }
    return route.continue();
  });
  const shot = async name => {
    const path = `${app.name}-${name}.png`;
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({ path: join(output, path), fullPage: true });
    return path;
  };
  const screenshots = [];
  await role.locator('option[value="representative"]').waitFor({ state: "attached" });
  const panel = page.locator(".hanaro-live-demo");
  const introduction = await panel.innerText();
  assert.match(introduction, /기관 역할 모의 승인/);
  assert.doesNotMatch(introduction, /바우처/);
  if (deck8) {
    await role.selectOption("representative");
    await panel.getByText(/빌라/).first().waitFor();
    const copy = await panel.innerText();
    assert.match(copy, /빌라/);
    assert.match(copy, /D은행/);
    assert.match(copy, /F은행/);
  }
  for (const [index, [step, actor, count]] of steps.entries()) {
    if (polishOutput && step === "execute") await capturePendingPayment(browser, app, polishOutput);
    if (repeat && step === "settlement") {
      await role.selectOption("operator");
      await page.locator("[data-demo-next-month]").click();
      await page.locator('[data-demo-operation="next-month"] [data-demo-status="CONFIRMED"]').waitFor();
      screenshots.push(await shot("next-month"));
    }
    if (await role.inputValue() !== actor) await role.selectOption(actor);
    if (!repeat && step === "request") {
      await page.locator("[data-demo-refusal]").click();
      await page.locator('[data-demo-status="PRECHECK_FAILED"]').waitFor();
      screenshots.push(await shot("refusal"));
    }
    const testSubmissionRecovery = step === "approvals" && actor === "owner2";
    if (testSubmissionRecovery) {
      assert.equal((await fetch(`${rpcProxy}/submission-fault?drop=${droppedApprovals}`, { method: "POST" })).status, 204);
    }
    await row(step).locator("[data-demo-run]").click();
    if (testSubmissionRecovery && repeat) {
      const recheck = row(step).getByRole("button", { name: "같은 요청 다시 확인", exact: true }).and(page.locator(":enabled"));
      await recheck.waitFor({ timeout: 15_000 });
      assert.equal(approvalDispatches.length, droppedApprovals, "automatic submission recovery should stop after three retries");
      assert.equal(await row(step).locator('[data-demo-operation="approval2"] [data-demo-status="SUBMISSION_UNKNOWN"]').count(), 1);
      await recheck.click();
    }
    if (repeat && step === "agreement") {
      const signerBusy = page.getByRole("status").filter({ hasText: "이전 거래 확인 중" });
      await signerBusy.waitFor({ timeout: 5_000 });
      await page.getByText(`요청 ${previous.active_job_id}`).waitFor({ timeout: 5_000 });
      assert.equal(await page.getByRole("link", { name: previous.tx_hash, exact: true }).getAttribute("href"),
        `https://sepolia-explorer.giwa.io/tx/${previous.tx_hash}`);
      const manualRetry = page.getByRole("button", { name: "다시 시도", exact: true }).and(page.locator(":enabled"));
      await manualRetry.waitFor({ timeout: 10_000 });
      assert.equal(proposalDispatches, busyAttempts, "automatic signer retries should stop after three retries");
      const dispatchResponse = page.waitForResponse(response => response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/hanaro/v1/jobs/${proposalJobId}/dispatch`);
      await manualRetry.click();
      const response = await dispatchResponse;
      assert.equal(response.status(), 200, "dispatch should succeed after the receipt RPC outage");
      const job = await response.json();
      assert.equal(job.action, "propose_policy");
      assert.equal(job.id, proposalJobId);
      assert.equal(job.status, "SUBMITTED");
      assert.equal(job.receipt_status, null);
      assert.match(job.tx_hash, /^0x[\da-f]{64}$/i);
      const receiptResponse = await page.waitForResponse(async response => response.request().method() === "GET" &&
        new URL(response.url()).pathname === `/api/hanaro/v1/jobs/${job.id}` && response.ok() &&
        (await response.json()).status === "CONFIRMED");
      const confirmed = await receiptResponse.json();
      assert.equal(confirmed.status, "CONFIRMED");
      assert.equal(confirmed.receipt_status, 1);
      assert.equal(confirmed.tx_hash, job.tx_hash);
      await signerBusy.waitFor({ state: "hidden" });
      receiptRecovery = { txHash: job.tx_hash, dispatchStatus: job.status, pollStatus: confirmed.status, busyAttempts };
    }
    if (!repeat && step === "agreement") {
      for (const responseLostAfter of ["creation", "dispatch", "receipt lookup"]) {
        await page.getByRole("status").filter({ hasText: "응답 지연" }).waitFor({ timeout: 5_000 });
        assert.ok(proposalJobId, `Job ID missing after ${responseLostAfter}`);
        await page.getByRole("button", { name: "다시 조회", exact: true }).click();
      }
    }
    const confirmed = row(step).locator('[data-demo-status="CONFIRMED"]').nth(count - 1);
    const failed = row(step).locator('[data-demo-status="PRECHECK_FAILED"], [data-demo-status="REVERTED"]').first();
    const error = panel.locator(".hanaro-live-demo__error");
    // The explicit refusal runs on the request row and is asserted separately above.
    const failure = step === "request" ? error : failed.or(error).first();
    await Promise.race([
      confirmed.waitFor(),
      failure.waitFor().then(async () => assert.fail(`${step}: ${await failure.innerText()}`)),
    ]);
    if (testSubmissionRecovery) {
      const fault = await (await fetch(`${rpcProxy}/submission-fault`)).json();
      assert.equal(approvalCreates, 1);
      assert.equal(approvalReads, 0, "unknown submission should recover with POST dispatch");
      assert.equal(fault.drop, droppedApprovals);
      assert.equal(fault.attempts, droppedApprovals + 1);
      assert.equal(fault.sameBytes, true);
      assert.match(fault.txHash, /^0x[\da-f]{64}$/i);
      assert.deepEqual(approvalDispatches.map(job => job.status), [
        ...Array(droppedApprovals).fill("SUBMISSION_UNKNOWN"), "CONFIRMED",
      ]);
      for (const job of approvalDispatches) {
        assert.equal(job.id, approvalJobId);
        assert.equal(job.tx_hash, fault.txHash);
      }
      submissionRecovery = { jobId: approvalJobId, ...fault };
    }
    if (step === "conversion") {
      await page.locator(`[data-demo-balance="vault"][data-amount="${repeat ? 106240 : 93120}"]`).waitFor();
    }
    screenshots.push(await shot(`${index + 1}-${step}`));
  }
  const balances = { vault: repeat ? 26240 : 13120, recipient: repeat ? 160000 : 80000 };
  for (const [key, value] of Object.entries(balances)) {
    await page.locator(`[data-demo-balance="${key}"][data-amount="${value}"]`).waitFor();
  }
  screenshots.push(await shot("balances"));
  const visibleHashes = await page.locator("[data-demo-step] [data-demo-tx]").allTextContents();
  assert.equal(visibleHashes.length, 9);
  await Promise.all(responses);
  assert.deepEqual(failures, []);
  const confirmed = [...jobs.values()].filter(job => job.status === "CONFIRMED");
  assert.equal(confirmed.length, repeat ? 10 : 9);
  for (const job of confirmed) {
    assert.equal(job.receipt_status, 1);
    assert.match(job.tx_hash, /^0x[\da-f]{64}$/i);
    if (job.action !== "advance_clock") assert.ok(visibleHashes.includes(job.tx_hash));
  }
  const execution = confirmed.find(job => job.action === "execute_payment");
  assert.ok(execution.events.some(event => event.event === "InterbankSettled"));
  assert.equal(execution.events.filter(event => event.event === "Transfer").length, 3);
  const refused = [...jobs.values()].filter(job => job.status === "PRECHECK_FAILED");
  if (repeat) {
    assert.equal(proposalKeys.length, 1);
    assert.equal(proposalDispatches, busyAttempts + 1);
  } else {
    assert.deepEqual(proposalKeys, [proposalKeys[0], proposalKeys[0]]);
    assert.match(proposalKeys[0], /^LW-[\da-f]{28}-proposal$/);
    assert.equal(proposalDispatches, 1);
    assert.equal(proposalReceiptReads, 4);
    assert.equal(refused.length, 1);
    assert.equal(refused[0].error_code, "UNREGISTERED_RECIPIENT");
    assert.equal(refused[0].tx_hash, null);
  }
  const settlementId = await page.locator("[data-demo-settlement-id]").innerText();
  assert.match(settlementId, /^LW-[a-f\d]{28}$/);
  await context.close();
  return {
    url: new URL(app.url).pathname, settlementId, screenshots, balances, receiptRecovery, submissionRecovery,
    jobs: [...confirmed, ...refused].map(({ action, actor_role, status, receipt_status, tx_hash, block_number, error_code }) =>
      ({ action, actor_role, status, receipt_status, tx_hash, block_number, error_code })),
  };
}

async function browserChecks(apps, secrets, vault, rpcProxy, wireAll, polishOutput) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.HANARO_CHROME_PATH });
  try {
    for (const app of apps) {
      console.log(`Checking writes-disabled behavior on ${app.name}`);
      const { context, page } = await makePage(browser, app);
      page.on("pageerror", () => console.error(`${app.name} browser script error`));
      const role = page.locator("[data-demo-role]");
      await role.locator('option[value="representative"]').waitFor({ state: "attached" });
      await role.selectOption("representative");
      await page.getByText("체인 쓰기 꺼짐", { exact: true }).waitFor();
      assert.equal(await page.locator('[data-demo-step="agreement"] [data-demo-run]').isDisabled(), true);
      const blocked = await page.evaluate(async building_id => {
        const response = await fetch("/api/hanaro/v1/actions/record_agreement", { method: "POST",
          headers: { "X-Hanaro-Demo-Role": "representative", "Idempotency-Key": "disabled-probe", "Content-Type": "application/json" },
          body: JSON.stringify({ building_id, payload: {} }) });
        return [response.status, (await response.json()).error.code];
      }, buildingId);
      assert.deepEqual(blocked, [403, "READ_ONLY_MODE"]);
      await context.close();
    }
    assert.equal((await fetch(`${rpcProxy}/disabled-tested`, { method: "POST" })).status, 204);
    for (let attempt = 0; attempt < 150; attempt++) {
      const actions = await fetch(`${apps[0].origin}/api/hanaro/v1/actions`, { headers: { "X-Hanaro-Demo-Role": "representative" } });
      if (actions.ok && (await actions.json()).chain_writes_enabled === true) break;
      if (attempt === 149) assert.fail("writes never became enabled");
      await delay(400);
    }
    const wrongRole = await fetch(`${apps[0].origin}/api/hanaro/v1/actions/record_agreement`, { method: "POST",
      headers: { "X-Hanaro-Demo-Role": payerBank, "Idempotency-Key": "wrong-role-probe", "Content-Type": "application/json", Origin: apps[0].origin },
      body: JSON.stringify({ building_id: buildingId, payload: {} }) });
    assert.equal(wrongRole.status, 403);
    assert.equal((await wrongRole.json()).error.code, "ROLE_FORBIDDEN");
    console.log("Running PC and mobile browser flows against the same local deployment");
    const pc = await runDemo(browser, apps[0], false, secrets, rpcProxy, polishOutput);
    console.log("PC completed all six stages");
    // Target the first acknowledged mobile transaction without disturbing the PC response-loss path.
    assert.equal((await fetch(`${rpcProxy}/receipt-fault`, { method: "POST" })).status, 204);
    const mobile = await runDemo(browser, apps[1], true, secrets, rpcProxy);
    assert.notEqual(pc.settlementId, mobile.settlementId);
    const { faultTxHash, receiptFailures, submissionAttempts, acknowledged } = await (await fetch(`${rpcProxy}/receipt-fault`)).json();
    assert.equal(receiptFailures, rpcReadRetries + 1);
    assert.equal(mobile.receiptRecovery.txHash, faultTxHash);
    const confirmedHashes = [...pc.jobs, ...mobile.jobs].filter(job => job.status === "CONFIRMED").map(job => job.tx_hash);
    const droppedSubmissions = pc.submissionRecovery.drop + mobile.submissionRecovery.drop;
    assert.equal(submissionAttempts, confirmedHashes.length + droppedSubmissions, "only unacknowledged submissions should be retried");
    assert.deepEqual(acknowledged.sort(), confirmedHashes.sort());
    console.log("Mobile polling recovered the transaction after the dispatch receipt retries were exhausted");
    if (deck8) await verifyDeck8Live(wireAll, pc, mobile);
    writeFileSync(join(output, "results.json"), JSON.stringify({ chain: "local-unforked-anvil", chainId: 91342,
      disabledInBothApps: true, wrongRoleDenied: true, buildingId, payerBank, receiptFailures, submissionAttempts, vault, pc, mobile }, null, 2) + "\n");
    console.log(`Local browser receipts and screenshots saved to ${output}`);
    if (wireAll && !deck8) await verifyWireAll({ browser, apps, wireAll, pc, mobile, output: join(root, ".frontend-verification/wire-all") });
  } finally {
    await browser.close();
  }
}

async function localServices({ scenarioOnly = false } = {}) {
  const work = mkdtempSync(join(tmpdir(), "hanaro-live-"));
  const name = `browser-live-${randomBytes(6).toString("hex")}`;
  const manifestPath = join(contracts, "deployments", `${name}.local.json`);
  const keysPath = join(work, "roles.json");
  const evidence = join(work, "scenario.json");
  const pgPath = join(work, "pg");
  const useDocker = process.env.HANARO_LIVE_DOCKER === "1";
  const verifyRoutes = !deck8 && process.env.HANARO_WIRE_ALL === "1";
  const pgContainer = `${name}-db`;
  const browserContainer = `${name}-chrome`;
  let postgresRunning = false;
  let rpcProxy;
  try {
    mkdirSync(output, { recursive: true });
    const rpcPort = await freePort();
    const rpc = http(rpcPort);
    const anvil = start("Anvil", "anvil", ["--host", "127.0.0.1", "--port", String(rpcPort), "--chain-id", "91342", "--silent"]);
    await waitFor(anvil, async () => {
      const response = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "anvil_nodeInfo", params: [], id: 1 }) });
      const { result } = await response.json();
      return result && !Object.values(result.forkConfig ?? {}).some(Boolean);
    });
    console.log("Preparing fresh local deployment and PostgreSQL");
    if (deck8) {
      const deployArgs = ["--local", "--rpc-url", rpc, "--keys", keysPath, "--manifest", manifestPath];
      command(python, ["tools/deck8.py", "deploy", ...deployArgs], contracts);
      if (scenarioOnly) {
        command(python, ["tools/deck8.py", "scenario", ...deployArgs, "--evidence", evidence], contracts);
        if (!explorerCheck) {
          writeFileSync(join(deck8Output, "scenario.json"), readFileSync(evidence));
          writeFileSync(join(deck8Output, "manifest.local.json"), readFileSync(manifestPath));
        }
      }
    } else {
      command(python, ["tools/local_kit.py", "deploy", "--local", "--name", name, "--keys", keysPath, "--rpc-url", rpc], contracts);
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.chainId, 91342);
    assert.equal(manifest.defaultBuilding ?? buildingId, buildingId);
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, writeEnabled: !scenarioOnly }));
    if (!scenarioOnly) rpcProxy = await startRpcProxy(rpc);
    const proxyUrl = rpcProxy && http(rpcProxy.server.address().port);
    const wallets = JSON.parse(readFileSync(keysPath, "utf8"));
    rmSync(keysPath);
    const signingRoles = ["representative", "platform", payerBank, "bankA", "owner1", "owner2", "district", "operator"];
    const roles = [...signingRoles];
    if (verifyRoutes || deck8) roles.push("owner3", "bankB", "centralBank", "vendor");
    if (deck8) roles.push("bankC", "bankE", "bankF", "bankG", "bankH");
    const tokens = Object.fromEntries(roles.map(role => [role, randomBytes(32).toString("base64url")]));
    const signerKeys = Object.fromEntries(signingRoles.concat(verifyRoutes ? ["owner3"] : [])
      .map(role => [role, wallets[role].private_key]));
    const encryptionKey = `${randomBytes(32).toString("base64url")}=`;
    const auth = Object.fromEntries(roles.map(role => [createHash("sha256").update(tokens[role]).digest("hex"),
      { user_id: `local-${role}`, roles: [role],
        building_ids: deck8 && !role.startsWith("owner") ? Object.keys(manifest.buildings) : [buildingId] }]));
    const pgPort = await freePort();
    if (useDocker) {
      const postgres = start("PostgreSQL", "docker", ["run", "--rm", "--name", pgContainer, "--publish", `127.0.0.1:${pgPort}:5432`,
        "--env", "POSTGRES_USER=live_verifier", "--env", "POSTGRES_DB=postgres", "--env", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:16-alpine"]);
      await waitFor(postgres, () => spawnSync("pg_isready", ["-h", "127.0.0.1", "-p", String(pgPort), "-U", "live_verifier"], { stdio: "ignore" }).status === 0);
    } else {
      command("initdb", ["-D", pgPath, "-U", "live_verifier", "--auth=trust", "--no-locale"]);
      command("pg_ctl", ["start", "-w", "-D", pgPath, "-l", join(work, "postgres.log"), "-o", `-h 127.0.0.1 -p ${pgPort} -c unix_socket_directories=`]);
      postgresRunning = true;
    }
    const apiPort = await freePort();
    const api = http(apiPort);
    const apps = [
      { name: "pc", dir: "console", path: "/operator?mode=real", size: { width: 1440, height: 1100 } },
      { name: "mobile", dir: "frontend-v2", path: "/live-demo", size: { width: 390, height: 844 } },
    ];
    for (const app of apps) {
      app.port = await freePort();
      app.origin = http(app.port);
      app.url = app.origin + app.path;
    }
    const backendEnv = { ...sysEnv, PYTHON_DOTENV_DISABLED: "1", CHAIN_ID: "91342",
      CHAIN_RPC_URL: proxyUrl ?? rpc, LEDGER_BUILDING_ID: buildingId,
      CHAIN_DEPLOYMENT_FILE: manifestPath, CHAIN_RPC_READ_RETRIES: String(rpcReadRetries),
      CHAIN_RPC_MIN_INTERVAL: "0", CHAIN_CONFIRMATIONS: "1",
      CHAIN_WRITE_CONFIRMATION: "I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES", ROLE_SIGNER_PRIVATE_KEYS_JSON: JSON.stringify(signerKeys),
      TRANSACTION_ENCRYPTION_KEY: encryptionKey, AUTH_TOKEN_HASHES_JSON: JSON.stringify(auth),
      DATABASE_URL: `postgresql+psycopg://live_verifier@127.0.0.1:${pgPort}/postgres`, CORS_ORIGINS: apps.map(app => app.origin).join(",") };
    command(python, ["-m", "alembic", "upgrade", "head"], backend, backendEnv);
    if (verifyRoutes || scenarioOnly) {
      const feePeriod = scenarioOnly ? 202701 : 202611;
      const feeValues = [["102", 67500], ["103", 62000], ["104", 64000]].map(([unit, amount]) =>
        `('${buildingId}','${unit}',${feePeriod},${amount},'wire-all-bill-${unit}')`);
      command("psql", ["-h", "127.0.0.1", "-p", String(pgPort), "-U", "live_verifier", "-d", "postgres",
        "-X", "-v", "ON_ERROR_STOP=1", "-c",
        `INSERT INTO resident_maintenance_fees (building_id, resident, period, amount, evidence_reference) VALUES ${feeValues.join(", ")}`]);
    }
    if (scenarioOnly) {
      const { gross, pgFee, settled, platformShare, buildingShare } =
        JSON.parse(readFileSync(evidence, "utf8")).parkingSettlement;
      const settlementId = "DECK8-PARKING-202611";
      const key = Buffer.alloc(32);
      key.write(settlementId);
      command("psql", ["-h", "127.0.0.1", "-p", String(pgPort), "-U", "live_verifier", "-d", "postgres",
        "-X", "-v", "ON_ERROR_STOP=1", "-c",
        `INSERT INTO settlements (id, building_id, period, settlement_id_text, settlement_id_bytes32,
            gross_amount, pg_fee_amount, net_amount, building_share, operator_share, state, created_at)
          VALUES (gen_random_uuid(), '${buildingId}', ${manifest.scenarioPeriod}, '${settlementId}', decode('${key.toString("hex")}', 'hex'),
            ${gross}, ${pgFee}, ${settled}, ${buildingShare}, ${platformShare}, 'CONVERTED', now())`]);
    }
    // The deployed archive loader rejects local chains. Supply the local scenario report only
    // in this verifier's API process, so the real endpoint still matches receipts to chain events.
    const uvicorn = explorerCheck && scenarioOnly
      ? ["-c", `
import json, sys, uvicorn
from pathlib import Path
from app import operations_api
report = json.loads(Path(sys.argv.pop(1)).read_text())
assert report['local'] is True and report['chainId'] == 91342
operations_api.load_deck8_evidence = lambda registry: report
uvicorn.main()
`, evidence]
      : ["-m", "uvicorn"];
    const startApi = enabled => start("FastAPI", python, [...uvicorn, "app.main:app", "--host", "127.0.0.1", "--port", String(apiPort), "--no-access-log"], backend,
      { ...backendEnv, CHAIN_WRITES_ENABLED: String(enabled) });
    const disabled = startApi(false);
    await waitFor(disabled, async () => (await fetch(`${api}/ready`)).ok);
    for (const app of apps) {
      const cwd = join(root, "frontend/apps", app.dir);
      const child = start(app.name, process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(app.port)], cwd,
        { ...sysEnv, NEXT_TELEMETRY_DISABLED: "1", HANARO_LOCAL_MODE: "1", HANARO_BUILDING_ID: buildingId,
          HANARO_API_BASE_URL: api, HANARO_DEMO_TOKENS_JSON: JSON.stringify(tokens) });
      await waitFor(child, async () => (await fetch(`${app.origin}/api/hanaro/demo`)).ok);
    }
    const job = { apps, secrets: Object.values(tokens), vault: manifest.contracts.SettlementVault, scenarioOnly, rpcProxy: proxyUrl,
      wireAll: verifyRoutes || deck8 ? { rpc, api, manifest, tokens, castData: collectCastEvidence() } : undefined };
    const worker = useDocker
      ? spawn("docker", ["run", "--rm", "--name", browserContainer, "--network", "host", "--volume", `${root}:/workspace`, "--workdir", "/workspace",
          "--env", "HANARO_LIVE_BROWSER_JOB", "--env", "HANARO_DECK8", "--env", "HANARO_EXPLORER_CHECK",
          "mcr.microsoft.com/playwright:v1.58.2-noble", "node", "tools/live_writes_browser.mjs", ...(polishPhase ? [polishPhase] : [])],
        { env: { ...sysEnv, HANARO_DECK8: deck8 ? "1" : "0", HANARO_EXPLORER_CHECK: explorerCheck ? "1" : "0",
          HANARO_LIVE_BROWSER_JOB: JSON.stringify(job) }, stdio: "inherit" })
      : spawn(process.execPath, ["tools/live_writes_browser.mjs", ...(polishPhase ? [polishPhase] : [])], { cwd: root,
        env: { ...sysEnv, HANARO_DECK8: deck8 ? "1" : "0", HANARO_CHROME_PATH: process.env.HANARO_CHROME_PATH,
          HANARO_EXPLORER_CHECK: explorerCheck ? "1" : "0", HANARO_LIVE_BROWSER_JOB: JSON.stringify(job) }, stdio: "inherit" });
    worker.label = "Browser verification";
    const workerExit = new Promise(resolve => {
      worker.once("exit", resolve);
      worker.once("error", () => resolve(-1));
    });
    processes.push(worker);
    if (!scenarioOnly) {
      await waitFor(worker, rpcProxy.disabledTested, 500);
      await stop(disabled);
      const enabled = startApi(true);
      await waitFor(enabled, async () => (await fetch(`${api}/ready`)).ok);
    }
    assert.equal(await workerExit, 0, "Browser verification did not complete");
  } finally {
    if (useDocker) spawnSync("docker", ["stop", "--time", "2", browserContainer, pgContainer], { stdio: "ignore" });
    await Promise.all(processes.reverse().map(stop));
    if (rpcProxy) await new Promise(resolve => rpcProxy.server.close(resolve));
    if (postgresRunning) command("pg_ctl", ["stop", "-w", "-m", "fast", "-D", pgPath]);
    rmSync(manifestPath, { force: true });
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.env.HANARO_LIVE_BROWSER_JOB) {
  const { apps, secrets, vault, rpcProxy, wireAll, scenarioOnly } = JSON.parse(process.env.HANARO_LIVE_BROWSER_JOB);
  assert.ok(apps.every(app => /^http:\/\/127\.0\.0\.1:\d+$/.test(app.origin) && new URL(app.url).origin === app.origin));
  if (scenarioOnly) {
    const browser = await chromium.launch({ headless: true, executablePath: process.env.HANARO_CHROME_PATH });
    try {
      if (explorerCheck) {
        await verifyRetryExplorer(browser, apps[0], join(deck8Output, `retry-explorer-${polishPhase}`), polishPhase);
      } else {
        await verifyDeck8({ browser, apps, wireAll, output: join(deck8Output, "read"), polishOutput });
      }
    } finally {
      await browser.close();
    }
  } else {
    assert.match(rpcProxy, /^http:\/\/127\.0\.0\.1:\d+$/);
    await browserChecks(apps, secrets, vault, rpcProxy, wireAll, polishOutput);
  }
} else if (explorerCheck) {
  await localServices({ scenarioOnly: true });
} else {
  if (polishOutput) mkdirSync(polishOutput, { recursive: true });
  if (deck8) await localServices({ scenarioOnly: true });
  await localServices();
  if (polishOutput) {
    const screens = ["console-purpose-screens.json", "pending-purpose-screens.json"]
      .flatMap(name => JSON.parse(readFileSync(join(polishOutput, name), "utf8")));
    const leaks = screens.filter(screen => screen.hits.length);
    const count = leaks.reduce((sum, screen) => sum + screen.hits.length, 0);
    console.log(`Console purposes: ${count} raw codes across ${screens.length} screen states`);
    assert.equal(count, 0, leaks.map(screen => `${screen.name}: ${screen.hits.join(", ")}`).join("\n"));
  }
}
