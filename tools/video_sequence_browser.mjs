// Product-screen rehearsal using an unforked Anvil, PostgreSQL, FastAPI, and both Next apps.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "../.frontend-verification/node_modules/playwright/index.mjs";
import { building, buildingPath, bytes32, offCamera, ownerRoles, period, videoApi } from "./video_sequence_actions.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const sysEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "SYSTEMROOT", "LANG", "LC_ALL", "USER", "PLAYWRIGHT_BROWSERS_PATH"]
  .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
const roles = [...ownerRoles, "representative", "operator", "platform", "district", "centralBank",
  ..."ABCDEFGH".split("").map(letter => `bank${letter}`), "vendor"];
const signers = [...ownerRoles, "representative", "operator", "platform", "district", "bankA", "bankD"];
const workerName = "HANARO_VIDEO_BROWSER_JOB";
const settlementId = "LIVE-S2-PARKING-202611";
const lightingBuilding = "building-3";
const explorer = "https://sepolia-explorer.giwa.io/tx/";
const http = port => `http://127.0.0.1:${port}`;

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

function command(file, args, cwd, env = sysEnv, stdio = "ignore") {
  const result = spawnSync(file, args, { cwd, env, stdio, timeout: 240_000 });
  assert.equal(result.status, 0, `${file.split("/").at(-1)} ${args[0]} failed`);
}

async function rpcResponse(origin, method, params = []) {
  const response = await fetch(origin, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, 200, method);
  return response.json();
}

async function services() {
  const work = mkdtempSync(join(tmpdir(), "hanaro-video-"));
  const name = `video-s2-${randomBytes(6).toString("hex")}`;
  const database = `${name}-db`;
  const browser = `${name}-chrome`;
  const proc = [];
  const start = (label, file, args, cwd, env = sysEnv, stdio = "ignore") => {
    const child = spawn(file, args, { cwd, env, stdio });
    child.on("error", () => {});
    proc.push(child);
    return { label, child };
  };
  const ready = async ({ label, child }, check) => {
    for (let attempt = 0; attempt < 180; attempt++) {
      assert.ok(child.pid && child.exitCode === null && child.signalCode === null, `${label} stopped`);
      try { if (await check()) return; } catch { /* wait for the listener */ }
      await delay(400);
    }
    assert.fail(`${label} did not become ready`);
  };
  const output = resolve(process.env.HANARO_VIDEO_OUTPUT ?? join(root, ".frontend-verification/video-sequence"));
  const baseline = process.env.HANARO_VIDEO_BASELINE_CONSOLE;
  const unprepared = process.argv.includes("--unprepared");
  try {
    const contracts = join(root, "contracts");
    const backend = join(root, "backend");
    const python = join(backend, ".venv/bin/python");
    const port = await freePort();
    const rpc = http(port);
    const anvil = start("Anvil", "anvil", ["--host", "127.0.0.1", "--port", String(port), "--chain-id", "91342", "--silent"], root);
    await ready(anvil, async () => {
      const { result } = await rpcResponse(rpc, "anvil_nodeInfo");
      return result && !Object.values(result.forkConfig ?? {}).some(Boolean);
    });
    const keysPath = join(work, "roles.json");
    const manifestPath = join(work, "giwa-sepolia-live-s2.json");
    console.log(unprepared ? "Deploying the original baseline without camera preparation" : "Preparing the camera-start deployment");
    command(python, ["tools/deck8.py", unprepared ? "deploy" : "camera", "--local", "--rpc-url", rpc, "--keys", keysPath,
      "--manifest", manifestPath, "--interval", "0.05"], contracts);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.chainId, 91342);
    assert.equal(manifest.defaultBuilding, building);
    assert.ok(manifest.writeEnabled);
    const keys = JSON.parse(readFileSync(keysPath, "utf8"));
    rmSync(keysPath);
    const tokens = Object.fromEntries(roles.map(role => [role, randomBytes(32).toString("base64url")]));
    const auth = Object.fromEntries(roles.map(role => [createHash("sha256").update(tokens[role]).digest("hex"),
      { user_id: `video-${role}`, roles: [role],
        building_ids: role.startsWith("owner") || (baseline && role === "platform") ? [building] : Object.keys(manifest.buildings) }]));
    const pgPort = await freePort();
    const pg = start("PostgreSQL", "docker", ["run", "--rm", "--name", database, "--publish", `127.0.0.1:${pgPort}:5432`,
      "--env", "POSTGRES_USER=live_verifier", "--env", "POSTGRES_DB=postgres",
      "--env", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:16-alpine"], root);
    await ready(pg, () => spawnSync("pg_isready", ["-h", "127.0.0.1", "-p", String(pgPort), "-U", "live_verifier"],
      { stdio: "ignore" }).status === 0);
    const apiPort = await freePort();
    const api = http(apiPort);
    const sites = [
      { label: "console", cwd: baseline ?? join(root, "frontend/apps/console"), port: await freePort() },
      { label: "resident", cwd: join(root, "frontend/apps/frontend-v2"), port: await freePort() },
    ];
    const backendEnv = { ...sysEnv, PYTHON_DOTENV_DISABLED: "1",
      DATABASE_URL: `postgresql+psycopg://live_verifier@127.0.0.1:${pgPort}/postgres`,
      CHAIN_RPC_URL: rpc, CHAIN_ID: "91342", LEDGER_BUILDING_ID: building, CHAIN_DEPLOYMENT_FILE: manifestPath,
      CHAIN_RPC_MIN_INTERVAL: "0", CHAIN_CONFIRMATIONS: "1", CHAIN_WRITES_ENABLED: "true",
      CHAIN_WRITE_CONFIRMATION: "I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES", AUTH_TOKEN_HASHES_JSON: JSON.stringify(auth),
      ROLE_SIGNER_PRIVATE_KEYS_JSON: JSON.stringify(Object.fromEntries(signers.map(role => [role, keys[role].private_key]))),
      TRANSACTION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      CORS_ORIGINS: sites.map(site => http(site.port)).join(","),
    };
    command(python, ["-m", "alembic", "upgrade", "head"], backend, backendEnv);
    const server = start("FastAPI", python, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port",
      String(apiPort), "--no-access-log"], backend, backendEnv);
    await ready(server, async () => (await fetch(`${api}/ready`)).ok);
    for (const site of sites) {
      const next = start(site.label, process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1",
        "--port", String(site.port)], site.cwd, { ...sysEnv, NEXT_TELEMETRY_DISABLED: "1",
        HANARO_BUILDING_ID: building, HANARO_LOCAL_MODE: "1", HANARO_API_BASE_URL: api, HANARO_DEMO_TOKENS_JSON: JSON.stringify(tokens) });
      await ready(next, async () => (await fetch(`${http(site.port)}/api/hanaro/demo`)).ok);
    }
    mkdirSync(output, { recursive: true });
    const job = { rpc, api, consoleSite: http(sites[0].port), residentSite: http(sites[1].port), manifest, tokens,
      baseline: Boolean(baseline), unprepared };
    const env = { ...sysEnv, [workerName]: JSON.stringify(job) };
    const { child } = start("Browser", "docker", ["run", "--rm", "--name", browser, "--network", "host",
      "--volume", `${root}:/workspace:ro`, "--volume", `${output}:/evidence`, "--workdir", "/workspace",
      "--env", workerName, "mcr.microsoft.com/playwright:v1.58.2-noble", "node", "tools/video_sequence_browser.mjs"],
    root, env, "inherit");
    const exit = await new Promise(resolve => {
      child.once("exit", resolve);
      child.once("error", () => resolve(-1));
    });
    assert.equal(exit, 0, "Browser rehearsal did not complete");
  } finally {
    spawnSync("docker", ["stop", "--time", "2", browser, database], { stdio: "ignore" });
    await Promise.all(proc.reverse().map(async child => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      const exit = new Promise(resolve => child.once("exit", resolve));
      child.kill("SIGTERM");
      await Promise.race([exit, delay(2_000)]);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }));
    rmSync(work, { recursive: true, force: true });
  }
}

function chainReader(origin) {
  const rpc = async (method, params) => {
    const { result, error } = await rpcResponse(origin, method, params);
    assert.equal(error, undefined, `${method} failed`);
    return result;
  };
  const selector = async signature => (await rpc("web3_sha3", [`0x${Buffer.from(signature).toString("hex")}`])).slice(0, 10);
  const calldata = async (signature, args) => {
    const words = args.map(value => (typeof value === "number" ? value.toString(16) : value.slice(2)).padStart(64, "0"));
    return (await selector(signature)) + words.join("");
  };
  const call = async (to, signature, args = []) => rpc("eth_call", [{ to, data: await calldata(signature, args) }, "latest"]);
  const uint = async (...args) => Number(BigInt(await call(...args)));
  const receipt = async (hash, status = 1) => {
    assert.match(hash, /^0x[\da-f]{64}$/i);
    const mined = await rpc("eth_getTransactionReceipt", [hash]);
    assert.equal(Number(mined.status), status);
    return mined;
  };
  const mine = async (from, to, signature, args) => {
    await rpc("anvil_impersonateAccount", [from]);
    try {
      return await rpc("eth_sendTransaction", [{ from, to, data: await calldata(signature, args), gas: "0xf4240" }]);
    } finally {
      await rpc("anvil_stopImpersonatingAccount", [from]);
    }
  };
  return { rpc, selector, calldata, call, uint, receipt, mine };
}

async function rehearsal({ api, rpc, consoleSite, residentSite, manifest, tokens, baseline, unprepared }) {
  assert.ok([api, rpc, consoleSite, residentSite].every(url => /^http:\/\/127\.0\.0\.1:\d+$/.test(url)));
  const output = "/evidence";
  const evidence = { chain: "local-unforked-anvil", chain_id: manifest.chainId, building, period, baseline, unprepared, events: [] };
  const path = join(output, unprepared ? "baseline-unprepared.json" : baseline ? "baseline-payment.json" : "results.json");
  const save = () => writeFileSync(path, JSON.stringify(evidence, null, 2) + "\n");
  const log = (step, mode, role, called, tx_hash, result, block) => {
    evidence.events.push({ step, role, mode, called, tx_hash, result, ...(block ? { block } : {}) });
    save();
  };
  const back = videoApi(api, tokens);
  const off = (step, action, id) => offCamera(back, action, id, (...proof) => log(step, "off-camera", ...proof));
  const { rpc: readRpc, uint, selector, calldata, call, receipt, mine } = chainReader(rpc);
  const addresses = manifest.contracts;
  const vault = addresses.SettlementVault;
  const lightingVault = manifest.buildings[lightingBuilding].wallet;
  const issuer = addresses.GrantIssuer;
  const tokenAt = letter => addresses[`MockDepositToken (은행 ${letter})`];
  const balance = (letter, holder) => uint(tokenAt(letter), "balanceOf(address)", [holder]);
  const grant = (holder = vault, program = 1) => uint(issuer, "grantBalance(address,uint8)", [holder, program]);
  const claimPath = (id = building) => `/v1/buildings/${id}/claims/1/${period}`;
  const payment = (role, id, buildingId = building) => back(role, `/v1/buildings/${buildingId}/requests/${id}`);
  const settlement = role => back(role, `${buildingPath}/settlement?settlement_id=${settlementId}`);
  const on = async (step, role, called, hash) => {
    const block = hash ? Number((await receipt(hash)).blockNumber) : undefined;
    log(step, "screen", role, called, hash, "confirmed", block);
  };

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: 2 });
    await context.route("**/*", route => [consoleSite, residentSite].includes(new URL(route.request().url()).origin)
      ? route.continue() : route.abort());
    const page = await context.newPage();
    const resident = await context.newPage();
    for (const tab of [page, resident]) tab.setDefaultTimeout(35_000);
    const exact = (where, name) => where.getByRole("button", { name, exact: true });
    const nav = (where, name) => exact(where.getByRole("navigation", { name: "주요 메뉴" }), name);
    const tabClick = name => page.locator("button.tab").filter({ hasText: name }).click();
    const row = text => page.locator("tbody tr").filter({ hasText: text });
    const districtRow = (name = "건물 2") => page.locator("table.prog tbody tr").filter({ hasText: name });
    const issueRow = (name = "건물 2") => row(name).filter({ hasText: "40,000" });
    const paymentRow = (id, purpose, buildingId = building) => baseline ? row(purpose)
      : page.locator(`tr[data-payment-request="${buildingId}:${id}"]`);
    const executionJobResponse = () => page.waitForResponse(response => response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/hanaro/v1/actions/execute_payment");
    const paymentCard = page.locator("section.card").filter({
      has: page.getByRole("heading", { name: "지급 실행", exact: true, level: 2 }),
    });
    const history = paymentCard.locator("[data-execution-history]");
    const assertAttemptOrder = async expected => {
      assert.deepEqual(await history.locator("[data-explorer-link]").evaluateAll(
        (nodes, hashes) => nodes.map(node => node.dataset.explorerLink).filter(hash => hashes.includes(hash)), expected), expected);
    };
    const attemptHash = async (attemptRow, ...labels) => {
      const link = attemptRow.getByRole("link", { name: "블록체인 탐색기에서 확인", exact: true });
      await link.waitFor();
      for (const label of labels) {
        assert.equal(await attemptRow.getByText(label, { exact: true }).count(), 1, label);
      }
      const hash = await link.getAttribute("data-explorer-link");
      assert.match(hash, /^0x[\da-f]{64}$/i);
      assert.equal(await attemptRow.locator(`[title="${hash}"]`).count(), 1);
      assert.equal(await link.getAttribute("href"), explorer + hash);
      assert.equal(await link.getAttribute("target"), "_blank");
      return hash;
    };
    const blockTimestamp = async block => Number((await readRpc("eth_getBlockByNumber",
      [`0x${block.toString(16)}`, false])).timestamp);
    const shot = async (name, focus) => {
      if (baseline || unprepared) return;
      await page.locator(".toast").waitFor({ state: "hidden" });
      await page.getByText("지원금 결과 조회 중", { exact: true }).waitFor({ state: "hidden" });
      await page.mouse.move(0, 0);
      await focus.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(output, `${name}.png`), animations: "disabled" });
    };
    const open = async (where, origin, route) => {
      const url = origin + route;
      const response = await where.goto(url) ?? await where.reload();
      assert.equal(response.status(), 200, route);
      assert.equal(where.url(), url);
    };
    const consoleAt = (role, panel) => open(page, consoleSite, `/${role}?mode=real#${panel}`);
    const residentAt = () => open(resident, residentSite, "/?mode=real&resident=102&frame=off");
    const recipientScreen = async (role, amount, hash) => {
      await consoleAt(role, "receive");
      await page.getByRole("heading", { name: "결제 수신", exact: true }).waitFor();
      const paid = row(amount).filter({ has: page.locator(`[title="${hash}"]`) });
      await paid.waitFor();
    };

    if (unprepared) {
      const claim = await back("district", claimPath());
      await consoleAt("district", "inc");
      await page.getByRole("heading", { name: "과태료 연계 인센티브 심사", exact: true }).waitFor();
      assert.equal(await exact(districtRow(), "승인").count(), 0);
      log(6, "screen", "district", "과태료 연계 인센티브 심사", null, claim.status);
      await consoleAt("bank-a", "issue");
      await page.getByRole("heading", { name: "지원금 발행", exact: true }).waitFor();
      assert.equal(await exact(issueRow(), "발행").count(), 0);
      log(7, "screen", "bankA", "지원금 발행", null, "no issuance row");
      assert.equal(claim.status, "Recorded", "Baseline lacked the incentive record and issuance row");
    }

    const initial = await back("representative", `${buildingPath}/policy`);
    assert.equal(initial.owner_count, 8);
    const proposalId = Number(initial.current_proposal_id);
    assert.ok(proposalId > 0 && initial.current_proposal.voting_open);
    assert.equal((await back("representative", `${buildingPath}/policy/rules/${bytes32("cleaning")}`)).registered, false);
    assert.equal((await back("bankD", `${buildingPath}/requests`)).items.length, 0);
    assert.equal(await balance("D", vault), 0);
    assert.equal((await back("district", claimPath())).status, "Recorded");

    console.log("1. Resident ballot and policy close");
    await residentAt();
    await nav(resident, "투표").click();
    const vote = exact(resident, "찬성");
    await vote.waitFor();
    assert.equal(await vote.count(), 1);
    await vote.click();
    await resident.getByText("내 투표 찬성", { exact: true }).waitFor();
    log(1, "screen", "owner1", "주민 앱 찬성", null, "ballot recorded");
    await off(1, "close-vote", proposalId);
    await resident.reload();
    await nav(resident, "투표").click();
    const current = resident.locator("section").filter({ has: resident.getByRole("heading", { name: "현재 운영 정책" }) });
    await current.locator(`[data-resident-proposal="${proposalId}"][data-yes-count="8"]`)
      .getByText("관리단 결의·위임으로 확정", { exact: true }).waitFor();
    const rule = await back("representative", `${buildingPath}/policy/rules/${bytes32("cleaning")}`);
    assert.deepEqual([rule.active_policy_id, rule.monthly_limit, rule.approvals_required], [String(proposalId), 80_000, 2]);

    console.log("2. Platform settlement submission");
    await consoleAt("miyuol", "settle");
    await page.locator("summary").filter({ hasText: "새 정산 제출" }).click();
    const form = page.locator("details[open] form");
    for (const [label, value] of Object.entries({ "기간 (YYYYMM)": String(period), "정산 ID": settlementId,
      "주차 결제 총액": "160000", "근거 ID": "VIDEO-PARKING-202611" })) await form.getByLabel(label).fill(value);
    await exact(form, baseline ? "새 정산 제출" : "정산 제출").click();
    await form.locator(".st.ok").waitFor();
    await tabClick(/^제출 완료 \d/);
    await row(settlementId).getByText("입금 확인 대기", { exact: true }).waitFor();
    const submitted = await settlement("platform");
    assert.equal(submitted.chain.converted, false);
    assert.equal(submitted.record.building_share, 93_120);
    await on(2, "platform", "정산 제출", submitted.submission_event.tx_hash);

    console.log("3. D deposit confirmation and conversion");
    await consoleAt("bank-d", "settle");
    await exact(row(settlementId), "입금 확인").click();
    await exact(row(settlementId), "전환").waitFor();
    assert.equal((await settlement("bankD")).record.deposit_confirmation.amount, 93_120);
    assert.equal(await balance("D", vault), 0);
    log(3, "screen", "bankD", "입금 확인", null, "deposit recorded");
    await exact(row(settlementId), "전환").click();
    await tabClick(/^전환 완료 [1-9]/);
    await row(settlementId).getByText("전환 검증", { exact: true }).waitFor();
    const converted = await settlement("bankD");
    assert.ok(converted.conversion_verified);
    assert.equal(await balance("D", vault), 93_120);
    await on(3, "bankD", "전환", converted.conversion_event.tx_hash);

    console.log("4–5. Cleaning request, approvals, and D execution");
    const { request_id: cleaning } = await off(4, "cleaning");
    const cleaningReady = await payment("bankD", cleaning);
    assert.deepEqual([cleaningReady.service_confirmed, cleaningReady.approval_count, cleaningReady.paid], [true, 2, false]);
    await consoleAt("bank-d", "pay");
    const cleaningRow = paymentRow(cleaning, "청소비");
    await cleaningRow.getByText("주민 승인 2/2", { exact: true }).waitFor();
    const vendorBefore = await balance("F", manifest.roles.vendor);
    const cleaningJob = executionJobResponse();
    await exact(cleaningRow, "지급 실행").click();
    const cleaningResponse = await cleaningJob;
    assert.equal(cleaningResponse.status(), 202);
    assert.deepEqual(cleaningResponse.request().postDataJSON().payload, { request_id: cleaning });
    await tabClick(/^지급 완료 [1-9]/);
    await cleaningRow.getByText("지급 완료", { exact: true }).first().waitFor();
    const cleaned = await payment("bankD", cleaning);
    assert.equal(cleaned.paid, true);
    assert.equal(await balance("D", vault), 13_120);
    assert.equal(await balance("F", manifest.roles.vendor), vendorBefore + 80_000);
    const cleaningHash = cleaned.execution_event.tx_hash;
    await recipientScreen("bank-f", "+80,000", cleaningHash);
    await resident.reload();
    await nav(resident, "자금 내역").click();
    await resident.locator("section").filter({ has: resident.getByRole("heading", { name: "선택 월 지급" }) })
      .getByRole("button", { name: /청소비 지급.*80,000원/ }).waitFor();
    await on(5, "bankD", "지급 실행", cleaningHash);

    console.log("6. District approves both qualifying incentives");
    await consoleAt("district", "inc");
    const qualifying = [[building, "건물 2", vault], [lightingBuilding, "건물 3", lightingVault]];
    for (const [, name, holder] of qualifying) {
      await districtRow(name).getByText("기준 충족", { exact: true }).waitFor();
      await districtRow(name).getByText("승인 대기", { exact: true }).waitFor();
      const checked = await call(issuer, "precheckApproval(address,address,uint8,uint32)", [manifest.roles.district, holder, 1, period]);
      assert.equal(checked, bytes32(""));
    }
    assert.equal(await exact(districtRow("건물 1"), "승인").count(), 0);
    const approvalLabel = "기준 충족 2건 일괄 승인";
    const approvalButton = exact(page, approvalLabel);
    await approvalButton.waitFor();
    await shot("06-before", approvalButton);
    await approvalButton.click();
    await page.locator(".toast").filter({ hasText: /^2건 승인 완료$/ }).waitFor();
    await tabClick(/^처리 완료 \d/);
    const approvalHashes = [];
    for (const [buildingId, name, holder] of qualifying) {
      await districtRow(name).getByText("승인 완료", { exact: true }).waitFor();
      const approved = await back("district", `${claimPath(buildingId)}/history`);
      assert.deepEqual([approved.state.status, approved.state.amount, await grant(holder)], ["Approved", 40_000, 0]);
      const hash = approved.jobs.find(job => job.action === "approve_claim" && job.status === "CONFIRMED").tx_hash;
      approvalHashes.push(hash);
      await on(6, "district", approvalLabel, hash);
    }
    assert.equal(new Set(approvalHashes).size, 2);
    evidence.district_batch = { label: approvalLabel, hashes: approvalHashes };
    await shot("06-after", districtRow());

    console.log("7. A issues both approved incentives");
    await consoleAt("bank-a", "issue");
    await page.locator("button.tab.on").filter({ hasText: /^발행 대기 2$/ }).waitFor();
    await shot("07-before", issueRow());
    for (const [, name] of qualifying) {
      const issue = exact(issueRow(name), "발행");
      await issue.click();
      await issue.waitFor({ state: "hidden" });
    }
    await tabClick(/^발행 완료 [1-9]/);
    for (const [buildingId, name, holder] of qualifying) {
      await issueRow(name).getByText("발행 완료", { exact: true }).waitFor();
      const issued = await back("bankA", `${claimPath(buildingId)}/history`);
      assert.deepEqual([issued.state.status, issued.state.issued_amount, await grant(holder)], ["Issued", 40_000, 40_000]);
      await on(7, "bankA", "발행", issued.jobs.find(job => job.action === "issue_claim" && job.status === "CONFIRMED").tx_hash);
    }
    await shot("07-after", issueRow());

    console.log("8–9. Building 2's unregistered-recipient request reverts and appears in A's history");
    const nextRequest = holder => uint(holder, "nextRequestId()");
    const refusalState = () => Promise.all([nextRequest(vault), grant(vault, 0), grant(), balance("D", vault), balance("A", issuer)]);
    const beforeRefusal = await refusalState();
    const { tx_hash: failedHash } = await off(8, "refused-request");
    const reverted = await receipt(failedHash, 0);
    const failedBlock = Number(reverted.blockNumber);
    assert.equal(reverted.logs.length, 0);
    const revertedTx = await readRpc("eth_getTransactionByHash", [failedHash]);
    assert.equal(revertedTx.from.toLowerCase(), manifest.roles.representative.toLowerCase());
    assert.equal(revertedTx.to.toLowerCase(), vault.toLowerCase());
    assert.equal(Number(revertedTx.gas), 500_000);
    const requestSig = "requestPayment(uint256,address,bytes32,uint8)";
    const refusedArgs = [40_000, manifest.rejectedRecipient, bytes32("lighting"), 1];
    assert.equal(revertedTx.input.toLowerCase(), (await calldata(requestSig, refusedArgs)).toLowerCase());
    const replay = await rpcResponse(rpc, "eth_call", [{
      from: revertedTx.from, to: revertedTx.to, data: revertedTx.input,
    }, reverted.blockNumber]);
    const reason = await selector("UnregisteredRecipient()");
    assert.equal(replay.error?.data, reason);
    assert.deepEqual(await refusalState(), beforeRefusal);
    const [timestamp, { items, request_refusals }] = await Promise.all([
      blockTimestamp(failedBlock), back("bankA", `${buildingPath}/requests`),
    ]);
    assert.equal(items.some(item => Number(item.request_id) === beforeRefusal[0]), false);
    assert.deepEqual(request_refusals.map(item => ({ ...item, recipient: item.recipient.toLowerCase() })), [{
      block_timestamp: timestamp, purpose: bytes32("lighting"), amount: 40_000,
      payment_source: 1, recipient: manifest.rejectedRecipient.toLowerCase(), reason_code: "UNREGISTERED_RECIPIENT",
      tx_hash: failedHash, block: failedBlock,
    }]);

    await consoleAt("bank-a", "pay");
    const refusedRow = history.locator("tr[data-request-refusal]");
    const refusal = "지급 요청 거부 · 미등록 업체";
    const refusedAttempt = () => attemptHash(refusedRow, "조명비", "건물 2 · 빌라 · D은행 → 미등록 업체",
      "등록 업체 아님", "이동 없음", refusal);
    assert.equal(await refusedAttempt(), failedHash);
    const kst = new Date((timestamp + 9 * 3600) * 1000).toISOString();
    assert.equal(await refusedRow.getByRole("cell").first().innerText(), `${kst.slice(5, 10).replace("-", ".")} ${kst.slice(11, 16)}`);
    assert.equal(await refusedRow.locator("s").innerText(), "40,000원");
    assert.equal(await refusedRow.getByText(/요청 #/).count(), 0);
    await shot("09-after", paymentCard);
    log(9, "screen", "bankA", refusal, failedHash, "reverted", failedBlock);
    evidence.refusal = { selector: reason, reason_code: "UNREGISTERED_RECIPIENT", next_request_id: beforeRefusal[0],
      balances: beforeRefusal.slice(1), explorer_href: explorer + failedHash };
    await consoleAt("bank-d", "pay");
    await history.locator(`[data-explorer-link="${cleaningHash}"]`).waitFor();
    assert.equal(await refusedRow.count(), 0);

    console.log("10–11. Building 3 requests lighting directly on-chain and A executes it");
    assert.ok(await grant(lightingVault) >= 40_000);
    const lighting = await nextRequest(lightingVault);
    const r = manifest.roles;
    const steps = [
      ["building3Representative", requestSig, [40_000, r.lightingVendor, bytes32("lighting"), 1]],
      ["building3Owner1", "confirmService(uint256)", [lighting]],
      ["building3Owner1", "approvePayment(uint256)", [lighting]],
      ["building3Owner2", "approvePayment(uint256)", [lighting]],
    ];
    for (const [role, signature, args] of steps) {
      const hash = await mine(r[role], lightingVault, signature, args);
      log(10, "off-camera", role, signature, hash, "confirmed", Number((await receipt(hash)).blockNumber));
    }
    assert.equal(await nextRequest(lightingVault), lighting + 1);
    assert.equal(await call(lightingVault, "precheckExecution(address,uint256)", [r.bankA, lighting]), bytes32(""));
    const ready = await payment("bankA", lighting, lightingBuilding);
    assert.deepEqual([ready.amount, ready.payment_source, ready.service_confirmed, ready.approval_count,
      ready.approvals_required, ready.paid], [40_000, "Voucher", true, 2, 2, false]);

    await consoleAt("bank-a", "pay");
    const lightingRow = paymentRow(lighting, "조명비", lightingBuilding);
    await lightingRow.getByText("주민 승인 2/2", { exact: true }).waitFor();
    await lightingRow.getByText("조명비", { exact: true }).waitFor();
    assert.match(await lightingRow.getByRole("cell").nth(1).innerText(), /^건물 3 · 주택 · E은행\s+→ 조명 업체 · H은행$/);
    const lightingJob = executionJobResponse();
    await shot("11-before", lightingRow);
    await exact(lightingRow, "지급 실행").click();
    const lightingResponse = await lightingJob;
    assert.equal(lightingResponse.status(), 202);
    const submittedPayment = lightingResponse.request().postDataJSON();
    assert.equal(submittedPayment.building_id, lightingBuilding);
    assert.deepEqual(submittedPayment.payload, { request_id: lighting, allow_scope_revert: true });
    const { id: lightingJobId } = await lightingResponse.json();
    const succeededRow = history.locator('tr[data-attempt="succeeded"]').filter({ hasText: "조명비" });
    const succeededHash = await attemptHash(succeededRow, `요청 #${lighting}`, "주민 승인 2/2", "지급 완료", "→ 조명 업체 · H은행");
    await assertAttemptOrder([succeededHash, failedHash]);
    assert.equal(await refusedAttempt(), failedHash);
    await lightingRow.waitFor({ state: "hidden" });
    await shot("11-after-ready", paymentCard);
    await tabClick(/^지급 완료 [1-9]/);
    await lightingRow.getByText("지급 완료", { exact: true }).waitFor();
    assert.equal(await lightingRow.locator(`[title="${succeededHash}"]`).count(), 1);
    assert.equal(await lightingRow.locator("[data-attempt], [data-explorer-link]").count(), 0);
    await assertAttemptOrder([succeededHash, failedHash]);
    const paid = await payment("bankA", lighting, lightingBuilding);
    assert.equal(paid.paid, true);
    assert.equal(await grant(lightingVault), 0);
    assert.equal(await grant(), 40_000);

    const succeeded = await receipt(succeededHash);
    const succeededBlock = Number(succeeded.blockNumber);
    const succeededJob = await back("bankA", `/v1/jobs/${lightingJobId}`);
    assert.deepEqual([succeededJob.status, succeededJob.receipt_status, succeededJob.tx_hash, succeededJob.block_number],
      ["CONFIRMED", 1, succeededHash, succeededBlock]);
    assert.deepEqual(paid.execution_attempts, [
      { tx_hash: succeededHash, block: succeededBlock, result: "succeeded", reason_code: null,
        block_timestamp: await blockTimestamp(succeededBlock), approval_count: 2, approvals_required: 2, funded_programs: null },
    ]);

    const transferTopic = await readRpc("web3_sha3", [`0x${Buffer.from("Transfer(address,address,uint256)").toString("hex")}`]);
    const indexed = address => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
    const transfers = succeeded.logs.filter(entry => entry.topics[0] === transferTopic && BigInt(entry.data) === 40_000n);
    const legs = [
      [tokenAt("A"), issuer, "0x0"],
      [addresses.MockWholesaleCBDC, r.bankA, r.bankH],
      [tokenAt("H"), "0x0", r.lightingVendor],
    ];
    assert.deepEqual(transfers.map(entry => [entry.address, ...entry.topics.slice(1)]),
      legs.map(([token, from, to]) => [token.toLowerCase(), indexed(from), indexed(to)]));
    evidence.lighting_settlement = { building: lightingBuilding, request_id: lighting, transaction: succeededHash,
      amount: 40_000, legs };
    await shot("11-after-paid", paymentCard);
    await recipientScreen("bank-h", "+40,000", succeededHash);
    await on(11, "bankA", "지급 실행", succeededHash);
    console.log("Checking resident wording in both app modes");
    command(process.execPath, ["tools/resident_plain_browser.mjs", residentSite], root, sysEnv, "inherit");
    evidence.resident_plain = "passed";
    save();
    console.log("Video sequence and resident wording checks passed");
  } catch (error) {
    evidence.failure = error.message;
    save();
    throw error;
  } finally {
    await browser.close();
  }
}

if (process.env[workerName]) await rehearsal(JSON.parse(process.env[workerName]));
else await services();
