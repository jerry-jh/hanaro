// Run through HANARO_WIRE_ALL=1 node tools/live_writes_browser.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const building = "building-1";
const local = /^http:\/\/127\.0\.0\.1:\d+$/;
const word = text => `0x${Buffer.from(text).toString("hex").padEnd(64, "0")}`;
const krw = value => new Intl.NumberFormat("ko-KR").format(value);
const kst = timestamp => new Date((Number(timestamp) + 9 * 3600) * 1000).toISOString();
const token = (contracts, bank) => contracts[`MockDepositToken (은행 ${bank})`];
const paymentEvent = "PaymentExecuted(uint256,address,uint256,address,address,bytes32,uint32,uint256)";
const grantEvent = "GrantSpent(address,address,bytes32,bytes32,uint256,uint256)";
const interbankEvent = "InterbankSettled(address,address,address,address,uint256)";
const transferEvent = "Transfer(address,address,uint256)";
const functionSignatures = [
  "activePolicy()", "balanceOf(address)", "budget(uint8)", "executePayment(uint256)", "expiry(uint8)",
  "getClaim(address,uint8,uint32)", "getRequest(uint256)", "getSettlement(bytes32)", "grantBalance(address,uint8)",
  "issue(address,uint256)", "ownerCount()", "period()", "proposals(uint256)", "recordDeposit(address,bytes32,uint256)",
  "precheckRequest(address,uint256,address,bytes32,uint8)", "UnregisteredRecipient()",
  "requestStatus(uint256)", "setIssuanceHold(bool)", "settle(address,address,uint256)", "settlementBurn(address,uint256)",
  "settlementMint(address,uint256)", "totalSupply()", "voted(uint256,address)",
];

// Calculate the selectors on the host so the optional Docker browser needs no Foundry installation.
export function collectCastEvidence() {
  const cast = (mode, value) => execFileSync("cast", [mode, value], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  return {
    selectors: Object.fromEntries(functionSignatures.map(signature => [signature, cast("sig", signature)])),
    topics: Object.fromEntries([paymentEvent, grantEvent, interbankEvent, transferEvent].map(signature => [signature, cast("keccak", signature)])),
  };
}

function chainClient(rpc, castData) {
  function encode(signature, args) {
    assert.ok(Object.hasOwn(castData.selectors, signature), `missing selector for ${signature}`);
    const types = signature.match(/\(([^)]*)\)/)[1].split(",").filter(Boolean);
    assert.equal(types.length, args.length);
    const fields = types.map((type, index) => {
      const raw = args[index];
      if (type === "bytes32") {
        assert.match(raw, /^0x[0-9a-fA-F]{64}$/);
        return raw.slice(2);
      }
      const unsigned = type === "bool" ? BigInt(raw === "true") : BigInt(raw);
      assert.ok(unsigned >= 0n && unsigned < (1n << 256n));
      return unsigned.toString(16).padStart(64, "0");
    });
    return castData.selectors[signature] + fields.join("");
  }
  const rpcCall = async (method, ...params) => {
    const response = await fetch(rpc, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await response.json();
    assert.ok(!body.error, `local RPC ${method} error ${body.error?.code}`);
    return body.result;
  };
  const call = async (block, address, signature, ...args) => rpcCall("eth_call", {
    to: address, data: encode(signature, args),
  }, block);
  const at = async (block, ...args) => (await call(block, ...args)).slice(2).match(/.{64}/g).map(value => BigInt(`0x${value}`));
  const words = (...args) => at("latest", ...args);
  const read = async (...args) => Number((await words(...args))[0]);
  const readAt = async (block, ...args) => Number((await at(`0x${block.toString(16)}`, ...args))[0]);
  const receipt = hash => rpcCall("eth_getTransactionReceipt", hash);
  async function mine(from, to, signature, args, status = 1) {
    // This Anvil instance was just created on a random loopback port without a fork.
    assert.match(to, /^0x[0-9a-fA-F]{40}$/, `missing destination for ${signature}`);
    await rpcCall("anvil_impersonateAccount", from);
    try {
      const hash = await rpcCall("eth_sendTransaction", { from, to, data: encode(signature, args), gas: "0xf4240" });
      let result = await receipt(hash);
      for (let attempt = 0; !result && attempt < 25; attempt++) {
        await delay(40);
        result = await receipt(hash);
      }
      assert.ok(result, `no receipt for ${signature}`);
      assert.equal(Number(result.status), status, `${signature} receipt status`);
      return result;
    } finally {
      await rpcCall("anvil_stopImpersonatingAccount", from);
    }
  }
  return { rpcCall, read, readAt, words, at, receipt, mine, ...castData };
}

function apiClient(api, tokens) {
  const jobs = [];
  async function request(path, role, options = {}, status = 200) {
    const headers = new Headers(options.headers);
    if (role) headers.set("Authorization", `Bearer ${tokens[role]}`);
    const response = await fetch(`${api}${path}`, { ...options, headers });
    const data = await response.json();
    assert.equal(response.status, status, `${path} returned ${data.error?.code ?? response.status}`);
    return data;
  }
  async function action(role, name, payload, expected = "CONFIRMED") {
    const { id } = await request(`/v1/actions/${name}`, role, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": `wire-all-${name}-${jobs.length}` },
      body: JSON.stringify({ building_id: building, payload }),
    }, 202);
    let job = await request(`/v1/jobs/${id}/dispatch`, role, { method: "POST" });
    for (let poll = 0; poll < 20 && !["CONFIRMED", "PRECHECK_FAILED", "REVERTED"].includes(job.status); poll++) {
      await delay(100);
      job = await request(`/v1/jobs/${id}`, role);
    }
    assert.equal(job.status, expected, `${name}: ${job.error_code} (${job.error_name})`);
    const { tx_hash, block_number, error_code, error_name, status } = job;
    jobs.push({ action: name, role, status, tx_hash, block_number, error_code, error_name });
    return job;
  }
  return { jobs, action, request };
}

async function runGrants(chain, { action }, manifest, beforeReturn) {
  const { contracts: c, roles: r } = manifest;
  const vault = c.SettlementVault;
  const issuer = c.GrantIssuer;
  const bankA = token(c, "A");
  const bankD = token(c, "D");
  await chain.mine(r.bankA, bankA, "recordDeposit(address,bytes32,uint256)", [r.district, word("wire-all-budget"), 1_000_000]);
  await chain.mine(r.bankA, bankA, "issue(address,uint256)", [r.district, 1_000_000]);

  const rule = (purpose, scope, recipient, limit) =>
    ({ purpose: word(purpose), scope: word(scope), recipients: [recipient], limit, approvalsRequired: 2 });
  const rules = [
    rule("cleaning", "building", r.vendor, 80_000),
    rule("painting", "parking-maintenance", r.paintingVendor, 150_000),
    rule("lighting", "parking-lighting", r.lightingVendor, 40_000),
    rule("rental", "building", r.rentalVendor, 30_000),
  ];
  const proposal = await action("representative", "propose_policy", { rules, mode: 1, opening_terms: word("wire-all") });
  await action("representative", "record_agreement", {
    proposal_id: Number(proposal.proposal_id), yes_count: 6, yes_weight: 6, evidence: word("wire-all-agreement"),
  });
  await action("representative", "apply_for_support", {});
  await action("district", "enroll", { building_wallet: vault, spaces: 5, start: 1790780400, end: 1798729199 });

  const claims = [];
  const period = await chain.read(c.DemoClock, "period()");
  assert.equal(period, 202611);
  async function record(program, month, first, second) {
    const key = { building_wallet: vault, program, period: month };
    await action("platform", "submit_record", { ...key, first, second, evidence_reference: "wire-all-local" });
    return key;
  }
  async function claimState(key, status, amount) {
    const values = await chain.words(issuer, "getClaim(address,uint8,uint32)", vault, key.program, key.period);
    const [first, second, allocated, state] = values.map(Number);
    assert.deepEqual([state, allocated], [status, amount]);
    claims.push({ program: key.program, period: key.period, status, first, second, amount });
  }
  const held = await record(0, 202610, 5, 3);
  await action("district", "approve_claim", held, "PRECHECK_FAILED");
  await action("district", "hold_claim", { ...held, reason: word("CAPACITY_REDUCED") });
  await claimState(held, 2, 0);
  const rejected = await record(1, 202610, 3, 5);
  await action("district", "approve_claim", rejected, "PRECHECK_FAILED");
  await action("district", "reject_claim", { ...rejected, reason: word("USAGE_BELOW_THRESHOLD") });
  await claimState(rejected, 3, 0);
  for (const [program, usage, allocation] of [[0, 5, 100_000], [1, 4, 40_000]]) {
    const key = await record(program, period, usage, 5);
    const approval = await action("district", "fund_budget_approve", { amount: 200_000 });
    await action("district", "fund_budget", { program, amount: 200_000, approval_job_id: approval.id });
    await action("district", "approve_claim", key);
    await claimState(key, 4, allocation);
    await action("bankA", "issue_claim", key);
    await claimState(key, 5, allocation);
  }

  async function ready(amount, recipient, purpose) {
    const { request_id } = await action("representative", "request_payment", {
      amount, recipient, purpose: word(purpose), source: 1,
    });
    const key = { request_id: Number(request_id) };
    await action("owner1", "confirm_service", key);
    await action("owner1", "approve_payment", key);
    await action("owner2", "approve_payment", key);
    return key;
  }
  const paint = await ready(100_000, r.paintingVendor, "painting");
  await action("bankA", "execute_payment", paint);
  const rent = await ready(30_000, r.rentalVendor, "rental");
  const refusal = await action("bankA", "execute_payment", rent, "PRECHECK_FAILED");
  assert.equal(refusal.error_code, "SCOPE_NOT_ALLOWED");
  assert.equal(refusal.tx_hash, null);

  const lighting = await ready(20_000, r.lightingVendor, "lighting");
  const assets = async () => Promise.all([
    chain.read(issuer, "grantBalance(address,uint8)", vault, 1),
    chain.read(bankA, "balanceOf(address)", issuer),
    chain.read(bankA, "totalSupply()"),
    chain.read(bankD, "balanceOf(address)", r.lightingVendor),
    chain.read(c.MockWholesaleCBDC, "balanceOf(address)", r.bankA),
    chain.read(c.MockWholesaleCBDC, "balanceOf(address)", r.bankD),
    chain.read(vault, "requestStatus(uint256)", lighting.request_id),
  ]);
  await chain.mine(r.bankD, bankD, "setIssuanceHold(bool)", ["true"]);
  const before = await assets();
  const reverted = await chain.mine(r.bankA, vault, "executePayment(uint256)", [lighting.request_id], 0);
  const after = await assets();
  assert.deepEqual(after, before, "reverted payment changed assets or request");
  assert.deepEqual(reverted.logs, []);
  const trace = await chain.rpcCall("debug_traceTransaction", reverted.transactionHash, { tracer: "callTracer" });
  const nested = call => [call, ...(call.calls ?? []).flatMap(nested)];
  const calls = nested(trace);
  const rollbackLegs = ["settlementBurn(address,uint256)", "settle(address,address,uint256)", "settlementMint(address,uint256)"];
  for (const signature of rollbackLegs) {
    const selector = chain.selectors[signature];
    assert.ok(calls.some(call => call.input?.startsWith(selector)), `${signature} missing in rollback trace`);
  }
  const rollback = {
    hash: reverted.transactionHash, block: Number(reverted.blockNumber), receipt_status: 0, trace: rollbackLegs,
    assets: ["incentive", "issuer_token", "token_supply_A", "vendor_token_D", "wholesale_A", "wholesale_D", "request_status"],
    before, after,
  };
  await chain.mine(r.bankD, bankD, "setIssuanceHold(bool)", ["false"]);
  await action("bankA", "execute_payment", lighting);
  assert.equal(await chain.read(issuer, "grantBalance(address,uint8)", vault, 1), 20_000);
  await beforeReturn();

  const expiry = Math.max(...await Promise.all([0, 1].map(program => chain.read(issuer, "expiry(uint8)", program))));
  await action("operator", "advance_clock", { next_timestamp: expiry + 1 });
  await action("operator", "return_expired", { building_wallet: vault, program: 1 });
  for (const program of [0, 1]) {
    await action("operator", "return_budget_expired", { program });
    assert.equal(await chain.read(issuer, "budget(uint8)", program), 0);
    assert.equal(await chain.read(issuer, "grantBalance(address,uint8)", vault, program), 0);
  }
  const pending = await action("representative", "propose_policy", { rules, mode: 1, opening_terms: word("wire-all-open") });
  return { claims, rollback, pending: Number(pending.proposal_id), active: Number(proposal.proposal_id) };
}

const funds = ["parking_revenue", "operating_voucher", "incentive_voucher"];
const fees = { "102": 67_500, "103": 62_000, "104": 64_000 };
const routes = {
  district: ["dash", "op", "inc", "voucher", "history", "budget"],
  miyuol: ["dash", "settle", "record", "history"],
  "bank-h": ["dash", "settle", "pay", "interbank", "account", "wallet", "ledger", "audit"],
  "bank-a": ["dash", "issue", "pay", "interbank", "account", "wallet", "ledger", "audit"],
  "bank-b": ["dash", "receive", "wallet"],
  bok: ["dash", "interbank", "account"],
  vendor: ["deposits", "convert"],
};

async function snapshot(chain, manifest) {
  const { contracts: c, roles: r } = manifest;
  const vault = c.SettlementVault;
  const issuer = c.GrantIssuer;
  const block = Number(await chain.rpcCall("eth_blockNumber"));
  const home = manifest.buildings?.[manifest.defaultBuilding];
  const deposit = role => manifest.banks?.[role]?.token ?? token(c, role.at(-1));
  const vendorBanks = manifest.vendorBanks ?? { vendor: "bankB", paintingVendor: "bankC", lightingVendor: "bankD", rentalVendor: "bankB" };
  const [parking, operating, incentive, period, ownerCount, activePolicy, vendorBalance] = await Promise.all([
    chain.read(deposit(home?.bank ?? "bankH"), "balanceOf(address)", vault),
    chain.read(issuer, "grantBalance(address,uint8)", vault, 0),
    chain.read(issuer, "grantBalance(address,uint8)", vault, 1),
    chain.read(c.DemoClock, "period()"),
    chain.read(c.BuildingGovernance, "ownerCount()"),
    chain.read(c.BuildingGovernance, "activePolicy()"),
    chain.read(deposit(vendorBanks.vendor), "balanceOf(address)", r.vendor),
  ]);
  const banks = {};
  const vendors = {};
  await Promise.all(Object.keys(manifest.banks ?? { bankH: null, bankA: null, bankB: null, bankC: null, bankD: null }).map(async role => {
    banks[role.at(-1)] = await chain.read(c.MockWholesaleCBDC, "balanceOf(address)", r[role]);
  }));
  for (const [role, bank] of Object.entries(vendorBanks)) {
    vendors[role] = await chain.read(deposit(bank), "balanceOf(address)", r[role]);
  }

  const paymentEvents = await chain.rpcCall("eth_getLogs", {
    address: vault, fromBlock: "0x0", toBlock: "latest",
    topics: [chain.topics[paymentEvent]],
  });
  const grantEvents = await chain.rpcCall("eth_getLogs", {
    address: issuer, fromBlock: "0x0", toBlock: "latest",
    topics: [chain.topics[grantEvent]],
  });
  const decode = logs => logs.data.slice(2).match(/.{64}/g).map(value => BigInt(`0x${value}`));
  const payments = paymentEvents.map(log => {
    const [amount, payer, payee, , month] = decode(log);
    const grant = grantEvents.find(event => event.transactionHash === log.transactionHash);
    const [, operatingGrant, incentiveGrant] = grant ? decode(grant).map(Number) : [0, 0, 0];
    const bank = addr => Object.keys(r).find(role => role.startsWith("bank") && BigInt(r[role]) === addr);
    return {
      hash: log.transactionHash, block: Number(log.blockNumber), request: Number(log.topics[1]),
      period: Number(month), amount: Number(amount), payer: bank(payer), payee: bank(payee),
      operating: operatingGrant, incentive: incentiveGrant,
    };
  });
  const paid = funds.map((_, index) => payments.filter(row => row.period === period)
    .reduce((sum, row) => sum + [row.amount - row.operating - row.incentive, row.operating, row.incentive][index], 0));
  const shares = paid.map(amount => Math.floor(amount / ownerCount));
  return {
    block, period, ownerCount, activePolicy, vendorBalance, banks, vendors, payments,
    balances: Object.fromEntries(funds.map((fund, index) => [fund, [parking, operating, incentive][index]])),
    paid: Object.fromEntries(funds.map((fund, index) => [fund, paid[index]])),
    shares: Object.fromEntries(funds.map((fund, index) => [fund, shares[index]])),
    totalShare: shares.reduce((sum, value) => sum + value, 0),
  };
}

async function verifyOperations(chain, backend, manifest, expected, claims, settlements) {
  const path = `/v1/buildings/${building}`;
  const { contracts: c } = manifest;
  const reads = [
    [`${path}/claims`, "district", item => {
      const states = ["Missing", "Recorded", "Held", "Rejected", "Approved", "Issued"];
      const match = claims.findLast(row => row.program === item.program && row.period === item.period);
      assert.ok(match, `novel claim ${item.program}/${item.period}`);
      assert.deepEqual([item.status, item.first, item.second, item.amount], [states[match.status], match.first, match.second, match.amount]);
    }, 4],
    [`${path}/settlements`, "platform", async item => {
      assert.ok(settlements.includes(item.settlement_id));
      const [share, converted, exists] = await chain.words(c.SettlementVault, "getSettlement(bytes32)", item.settlement_id_hex);
      assert.deepEqual([item.building_share, item.state, exists], [Number(share), converted ? "CONVERTED" : "SUBMITTED", 1n]);
    }, 2],
    [`${path}/requests`, "bankH", async item => {
      const [amount, to, , source, period, approvals, service, paid] = await chain.words(
        c.SettlementVault, "getRequest(uint256)", item.request_id,
      );
      assert.deepEqual(
        [item.amount, BigInt(item.recipient), item.payment_source, item.period, item.approvals, item.service_confirmed, item.chain_status],
        [Number(amount), to, Number(source), Number(period), Number(approvals), Boolean(service), paid ? "Paid" : "Ready"],
      );
    }, 5],
    [`${path}/grant-activity`, "district", item => {
      const byEvent = {
        GrantIssued: [100_000, 40_000], GrantReturned: [0, 20_000],
        BudgetFunded: [200_000, 200_000], BudgetReturned: [100_000, 160_000],
      };
      if (item.event === "GrantSpent") {
        const payment = expected.payments.find(payment => payment.hash === item.tx_hash);
        assert.ok(payment, `unmatched grant payout ${item.tx_hash}`);
        assert.equal(item.amount, item.program === 0 ? payment.operating : payment.incentive);
      } else {
        assert.equal(item.amount, byEvent[item.event]?.[item.program], item.event);
      }
    }, 9],
    ["/v1/interbank", "centralBank", item => {
      const matching = expected.payments.find(payment => payment.hash === item.tx_hash);
      assert.ok(matching, `unmatched interbank event ${item.tx_hash}`);
      assert.deepEqual([item.from_bank, item.to_bank, item.amount, item.block],
        [matching.payer, matching.payee, matching.amount, matching.block]);
    }, 4],
    ["/v1/banks/accounts", "centralBank", item => {
      assert.equal(item.balance, expected.banks[item.bank_role.slice(-1)]);
    }, 5],
    ["/v1/vendors", "vendor", item => {
      if (Object.hasOwn(expected.vendors, item.vendor_role)) assert.equal(item.balance, expected.vendors[item.vendor_role]);
    }, 3],
  ];
  const results = {};
  for (const [url, role, verify, count] of reads) {
    const data = await backend.request(url, role);
    assert.ok(data.items.length >= count, `${url} returned fewer than ${count} rows`);
    for (const item of data.items) {
      await verify(item);
      if (item.tx_hash) {
        const receipt = await chain.receipt(item.tx_hash);
        assert.equal(Number(receipt.blockNumber), item.block);
        assert.equal(Number(receipt.status), 1);
      }
    }
    results[url] = data.items;
  }
  return results;
}

async function pageCapture(browser, app, path, localTokens) {
  const context = await browser.newContext({ viewport: app.size });
  await context.route("**/*", route => new URL(route.request().url()).origin === app.origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const responses = [];
  const requests = [];
  const pageErrors = [];
  page.on("pageerror", () => pageErrors.push("browser script error"));
  page.on("response", response => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/hanaro/")) return;
    requests.push((async () => {
      const headers = await response.request().allHeaders();
      assert.equal(headers.authorization, undefined);
      const body = await response.text();
      assert.ok(localTokens.every(token => !body.includes(token)), "local token in browser response");
      responses.push({ path: url.pathname.replace("/api/hanaro", "") + url.search, status: response.status(), data: JSON.parse(body) });
    })());
    requests.at(-1).catch(() => {});
  });
  try {
    assert.equal((await page.goto(app.origin + path)).status(), 200);
    const drain = async () => {
      await Promise.all(requests);
      assert.deepEqual(pageErrors, []);
      for (const response of responses) {
        assert.equal(response.status, 200, `${path} ${response.path} -> ${response.status}`);
      }
      return responses;
    };
    return { page, context, drain };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function verifyResidentTabs({ browser, app, expected, tokens, record, stage, buildingId = building }) {
  const names = ["홈", "자금 내역", "투표"];
  for (const resident of ["102", "103", "104"]) {
    const path = `/?mode=real&resident=${resident}&frame=off`;
    const { page, context, drain } = await pageCapture(browser, app, path, tokens);
    try {
      await page.locator(`[data-resident-unit="${resident}"]`).waitFor();
      await page.locator('[data-resident-value="period"]').waitFor();
      if (stage === "deck8") {
        const home = page.locator(`[data-resident-building="${buildingId}"]`);
        assert.match(await home.innerText(), /빌라/);
      }
      const nav = page.getByRole("navigation", { name: "주요 메뉴" });
      assert.deepEqual(await nav.getByRole("button").allTextContents(), names);
      const roles = page.getByRole("combobox", { name: "역할 선택" });
      assert.doesNotMatch((await roles.locator("option").allTextContents()).join(" "), /은행a|은행b|한은/i);
      for (const [index, tab] of names.entries()) {
        await nav.getByRole("button", { name: tab, exact: true }).click();
        if (index === 1) await page.getByRole("heading", { name: "공개 자금 내역", exact: true }).waitFor();
        const responses = await drain();
        const url = `/v1/buildings/${buildingId}/residents/${resident}`;
        const member = responses.find(response => response.path.split("?")[0] === url);
        assert.ok(member, `resident ${resident} did not load its own authenticated API`);
        const data = member.data;
        const apiBalance = value => typeof value === "object" ? value.amount : value;
        for (const [fund, amount] of Object.entries(expected.balances)) {
          assert.equal(apiBalance(data.balances[fund]), amount, `${resident} API balance ${fund}`);
        }
        assert.equal(data.demo_period, expected.period);
        assert.equal(data.benefits.owner_count, expected.ownerCount);
        assert.equal(data.benefits.total_share, expected.totalShare);
        assert.equal(data.benefits.parking_fee_reduction, expected.shares.parking_revenue);
        for (const fund of funds) {
          assert.equal(data.benefits.funds[fund].paid_amount, expected.paid[fund]);
          assert.equal(data.benefits.funds[fund].household_share, expected.shares[fund]);
        }
        const domValues = {};
        for (const node of await page.locator("[data-resident-value][data-amount]").all()) {
          if (!await node.isVisible()) continue;
          const key = await node.getAttribute("data-resident-value");
          const value = Number(await node.getAttribute("data-amount"));
          const chainAmounts = {
            ...expected.balances, owner_count: expected.ownerCount, period: expected.period,
            total_share: expected.totalShare, parking_fee_reduction: expected.shares.parking_revenue,
            maintenance_fee: expected.period === (stage === "deck8" ? 202701 : 202611) ? fees[resident] : null,
            payable_amount: expected.period === (stage === "deck8" ? 202701 : 202611) ? Math.max(0, fees[resident] - expected.shares.parking_revenue) : null,
          };
          assert.equal(value, chainAmounts[key], `${resident} ${tab} DOM ${key}`);
          domValues[key] = value;
          if (key !== "period") assert.equal(await node.innerText(), `${krw(value)}원`);
        }
        const proposals = await page.locator("[data-resident-proposal]").evaluateAll(nodes => nodes.map(node => ({
          id: Number(node.getAttribute("data-resident-proposal")), yes: Number(node.getAttribute("data-yes-count")),
        })));
        if (index === 2) assert.ok(proposals.some(row => row.id === expected.activePolicy && row.yes === 6), `${resident} active agreement missing in DOM`);
        else assert.ok(Object.keys(domValues).length > 0, `${resident} ${tab} has no visible comparison fields`);
        await record(page, {
          app: "mobile", route: "/", resident, tab, stage, block: expected.block, screenshot: `mobile-${resident}-${stage}-${index}.png`,
          api: responses.map(response => response.path), values: domValues, proposals,
        });
        if (index === 0 && stage === "before-return") {
          await page.getByRole("button", { name: "혜택 계산 근거", exact: true }).click();
          const detail = page.getByRole("dialog");
          const ownerCount = detail.locator('[data-resident-value="owner_count"]');
          assert.equal(Number(await ownerCount.getAttribute("data-amount")), expected.ownerCount);
          for (const fund of funds) assert.match(await detail.innerText(), new RegExp(krw(expected.shares[fund])));
          await record(page, {
            app: "mobile", route: "/", resident, tab: "혜택 계산 근거", stage, block: expected.block,
            screenshot: `mobile-${resident}-calculation.png`, api: [url], values: { owner_count: expected.ownerCount, ...expected.shares },
          });
          await detail.getByRole("button", { name: "상세 닫기" }).click();
        }
        if (index === 1 && stage === "before-return") {
          const payouts = expected.payments.filter(payment => payment.period === expected.period);
          const section = page.getByRole("heading", { name: "선택 월 지급", exact: true }).locator("..");
          const rows = section.getByRole("button");
          assert.equal(await rows.count(), payouts.length);
          for (const [position, payment] of payouts.entries()) {
            const item = data.benefits.payments[position];
            assert.equal(item.tx_hash, payment.hash);
            assert.equal(item.block, payment.block);
            assert.match(await rows.nth(position).innerText(), new RegExp(krw(payment.amount)));
            await rows.nth(position).click();
            const detail = page.getByRole("dialog");
            const requestNumber = detail.getByText("지급 요청 번호", { exact: true }).locator("../dd");
            assert.equal(await requestNumber.innerText(), item.request_id);
            assert.match(await detail.innerText(), new RegExp(krw(payment.amount)));
            for (const amount of [payment.operating, payment.incentive].filter(Boolean)) {
              assert.match(await detail.innerText(), new RegExp(krw(amount)));
            }
            if (position === 0) {
              await record(page, {
                app: "mobile", route: "/", resident, tab: "이번 달 지급 상세", stage, block: payment.block,
                screenshot: `mobile-${resident}-payment.png`, api: [url], values: {
                  amount: payment.amount, tx_hash: payment.hash, payments: payouts.length, funds: item.funds,
                },
              });
            }
            await detail.getByRole("button", { name: "상세 닫기" }).click();
          }
        }
      }
      if (stage === "deck8") {
        await nav.getByRole("button", { name: "자금 내역", exact: true }).click();
        const selectedPath = `/v1/buildings/${buildingId}/residents/${resident}?period=202611`;
        await Promise.all([
          page.waitForResponse(response => response.url() === `${app.origin}/api/hanaro${selectedPath}`),
          page.getByLabel("혜택 조회 월").selectOption("202611"),
        ]);
        const period = page.locator('[data-resident-value="period"][data-amount="202611"]');
        await period.waitFor();
        assert.equal(await period.innerText(), "2026년 11월");
        const responses = await drain();
        const selected = responses.find(response => response.path === selectedPath);
        assert.equal(selected?.data.benefit_period, 202611);
        assert.equal(selected.data.demo_period, expected.period);
        const payouts = expected.payments.filter(payment => payment.period === 202611);
        assert.deepEqual(selected.data.benefits.payments.map(item => item.tx_hash).sort(), payouts.map(item => item.hash).sort());
        const section = page.getByRole("heading", { name: "선택 월 지급", exact: true }).locator("..");
        assert.equal(await section.getByRole("button").count(), payouts.length);
        assert.doesNotMatch(await page.locator("body").innerText(), /TestKRW/);
      }
    } finally {
      await context.close();
    }
  }
}

async function verifyBallots({ browser, app, tokens, record, chain, manifest, proposal }) {
  const results = {};
  const governance = manifest.contracts.BuildingGovernance;
  const before = await chain.words(governance, "proposals(uint256)", proposal);
  for (const [resident, choice, english, owner] of [["102", "찬성", true, "owner1"], ["103", "반대", false, "owner2"]]) {
    const { page, context, drain } = await pageCapture(browser, app, `/?mode=real&resident=${resident}&frame=off`, tokens);
    try {
      await page.locator('[data-resident-value="period"]').waitFor();
      await page.getByRole("navigation", { name: "주요 메뉴" }).getByRole("button", { name: "투표", exact: true }).click();
      const proposalCard = page.locator(`[data-resident-proposal="${proposal}"]`);
      await proposalCard.click();
      const detail = page.getByRole("dialog");
      await detail.getByRole("button", { name: choice, exact: true }).click();
      await detail.getByText(`내 투표 ${choice}`, { exact: true }).waitFor();
      await detail.getByText("투표를 기록했습니다.", { exact: true }).waitFor();
      const responses = await drain();
      const path = `/v1/buildings/${building}/residents/${resident}/votes/${proposal}`;
      const ballot = responses.find(response => response.path === path)?.data;
      assert.ok(ballot, `${resident} no ballot response`);
      assert.deepEqual([ballot.source, ballot.support, ballot.tx_hash, ballot.block], ["database", english, null, null]);
      assert.equal(await chain.read(governance, "voted(uint256,address)", proposal, manifest.roles[owner]), 0);
      results[resident] = ballot;
      await record(page, {
        app: "mobile", route: "/", resident, tab: "개별 투표 상세", stage: "after-return", screenshot: `mobile-${resident}-ballot.png`,
        api: [path], values: { individual_vote: choice, source: ballot.source },
      });
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(await chain.words(governance, "proposals(uint256)", proposal), before);
  return results;
}

async function verifyConsoleTabs({ browser, app, expected, tokens, record, chain, manifest, operations }) {
  const checkedBlocks = new Map();
  const paymentTimes = new Map();
  const { contracts: c } = manifest;
  const balancesAt = block => {
    if (!checkedBlocks.has(block)) checkedBlocks.set(block, Promise.all([
      chain.readAt(block, token(c, "H"), "balanceOf(address)", c.SettlementVault),
      ...[0, 1].map(program => chain.readAt(block, c.GrantIssuer, "grantBalance(address,uint8)", c.SettlementVault, program)),
    ]));
    return checkedBlocks.get(block);
  };
  const start = await pageCapture(browser, app, "/?mode=real", tokens);
  try {
    await start.page.waitForURL("**/district?mode=real");
    await start.page.getByRole("heading", { name: "대시보드", exact: true }).waitFor();
    await record(start.page, { app: "console", route: "/", tab: "redirect", screenshot: "pc-root.png" });
  } finally {
    await start.context.close();
  }
  for (const [route, tabs] of Object.entries(routes)) {
    const { page, context, drain } = await pageCapture(browser, app, `/${route}?mode=real`, tokens);
    try {
      const ledger = page.locator('section[aria-label="익명 공개장부"]');
      await ledger.getByText("건물 보유 자금 · 체인 잔액").first().waitFor();
      await page.locator(".skel-wrap").waitFor({ state: "hidden" });
      const nav = page.locator("aside.nav button.nv");
      await nav.last().waitFor();
      assert.equal(await nav.count(), tabs.length, `/${route} tab count`);
      const top = page.locator(".main .top h1");
      for (const [index, tab] of tabs.entries()) {
        const button = nav.nth(index);
        await button.click();
        assert.equal(new URL(page.url()).hash, ["dash", "deposits"].includes(tab) ? "" : `#${tab}`);
        const responses = await drain();
        const publicRead = responses.find(response => response.path.includes(`/v1/ledger/${building}?view=public`));
        assert.ok(publicRead, `/${route} did not query its public ledger`);
        const block = publicRead.data.block_number;
        const observedBalances = await balancesAt(block);
        const labels = {
          parking_revenue: "주차수익", operating_voucher: "운영보전금", incentive_voucher: "인센티브",
        };
        const values = {};
        for (const [position, fund] of funds.entries()) {
          const value = observedBalances[position];
          const node = ledger.locator(".k").filter({ has: page.getByText(labels[fund], { exact: true }) }).locator(".v");
          assert.equal((await node.innerText()).replace(/[^\d]/g, ""), String(value), `/${route}#${tab} DOM ${fund}`);
          values[fund] = value;
        }
        for (const balance of publicRead.data.balances) assert.equal(balance.amount, values[balance.fund]);
        const heading = await top.innerText();
        const work = page.locator(".main .body > :not([aria-label='익명 공개장부'])");
        const institutionValues = {};
        if (tab === "interbank" || tab === "receive" || route === "district" && tab === "voucher") {
          const all = work.getByRole("tab", { name: /^전체\s*\d+$/ });
          if (await all.count() === 1) await all.click();
          const relevant = expected.payments.filter(payment => route === "bok"
            || route === "district" && payment.operating + payment.incentive > 0
            || route === "bank-b" && payment.payee === "bankB" || route === "bank-h" && payment.payer === "bankH"
            || route === "bank-a" && payment.payer === "bankA");
          const observed = [];
          for (const payment of relevant) {
            const row = work.locator("table tbody tr").filter({ has: page.locator(`[title="${payment.hash}"]`) });
            const text = await row.innerText();
            assert.match(text, new RegExp(krw(payment.amount)), `/${route}#${tab} payment amount`);
            if (tab !== "voucher") {
              if (!paymentTimes.has(payment.block)) {
                const header = await chain.rpcCall("eth_getBlockByNumber", `0x${payment.block.toString(16)}`, false);
                paymentTimes.set(payment.block, Number(header.timestamp));
              }
              const entry = operations["/v1/interbank"].find(item => item.tx_hash === payment.hash);
              assert.equal(entry.block_timestamp, paymentTimes.get(payment.block));
              const date = kst(entry.block_timestamp);
              const displayed = await row.locator("td").first().innerText();
              assert.ok(displayed.includes(`${date.slice(5, 10).replace("-", ".")} ${date.slice(11, 16)}`), `/${route}#${tab} block time`);
              assert.ok(displayed.includes(`시연 월 ${kst(entry.timestamp).slice(0, 7)}`), `/${route}#${tab} demo month`);
            }
            if (tab !== "voucher") assert.match(text, new RegExp(`은행 ${payment.payer.slice(-1)}`), `/${route}#${tab} sending bank`);
            if (tab !== "receive") assert.match(text, new RegExp(`은행 ${payment.payee.slice(-1)}`), `/${route}#${tab} receiving bank`);
            observed.push(payment);
          }
          if (tab === "receive") {
            const rows = work.locator("table tbody tr");
            assert.equal(await rows.count(), relevant.length, "은행 B table displayed a transfer to a different bank");
          }
          institutionValues.payments = observed;
        }
        if (route === "miyuol" && tab === "settle") {
          const data = operations?.[`/v1/buildings/${building}/settlements`] ?? [];
          assert.equal(data.length, 2, "the settlement screen requires both confirmed conversions");
          for (const item of data) {
            const row = work.locator("table tbody tr").filter({ has: page.getByText(item.settlement_id, { exact: true }) });
            assert.match(await row.innerText(), new RegExp(krw(item.building_share)));
          }
          institutionValues.settlements = data.map(({ settlement_id, building_share }) => ({ settlement_id, building_share }));
        }
        if (route === "district" && ["op", "inc"].includes(tab)) {
          const program = tab === "op" ? 0 : 1;
          const claims = (operations?.[`/v1/buildings/${building}/claims`] ?? []).filter(item => item.program === program && item.period === 202611);
          assert.equal(claims.length, 1, "expected one issued claim for the selected program");
          await page.getByLabel("심사 월").selectOption("202611");
          await work.getByRole("button", { name: /^처리 완료\s*1$/ }).click();
          const row = work.locator("table.prog tbody tr").filter({ hasText: building });
          assert.match(await row.innerText(), new RegExp(krw(claims[0].amount)));
          institutionValues.claim = { program, period: 202611, amount: claims[0].amount, status: claims[0].status };
        }
        if (route === "bok" && tab === "account") {
          const accounts = work.locator("table").filter({ has: page.getByRole("columnheader", { name: "잔액", exact: true }) });
          for (const [name, balance] of Object.entries(expected.banks)) {
            const row = accounts.locator("tbody tr").filter({ has: page.getByText(`은행 ${name}`, { exact: true }) });
            assert.match(await row.innerText(), new RegExp(krw(balance)));
          }
          institutionValues.banks = expected.banks;
        }
        if (["bank-a", "bank-h"].includes(route) && tab === "account") {
          const balance = expected.banks[route.slice(-1).toUpperCase()];
          const kpi = work.locator(".k").filter({ hasText: "결제 계정 잔액" }).locator(".v");
          assert.equal((await kpi.innerText()).replace(/[^\d]/g, ""), String(balance));
          institutionValues.balance = balance;
        }
        if (["bank-a", "bank-h"].includes(route) && ["dash", "wallet", "ledger"].includes(tab)) {
          const bank = route.at(-1).toUpperCase();
          const bankRole = `bank${bank}`;
          if (tab === "ledger") {
            const activity = responses.find(response => response.path.includes(`/v1/banks/${bankRole}/activity`)).data;
            const confirmed = activity.entries.find(entry => entry.proof_status === "confirmed");
            assert.ok(confirmed, `${bankRole} lacks confirmed history`);
            const receipt = await chain.receipt(confirmed.tx_hash);
            assert.equal(Number(receipt.status), 1);
            assert.equal(confirmed.block_timestamp, Number((await chain.rpcCall("eth_getBlockByNumber", receipt.blockNumber, false)).timestamp));
            const row = work.locator("table tbody tr").filter({ has: page.locator(`[title="${confirmed.tx_hash}"]`) });
            assert.match(await row.innerText(), /체인 확정/);
            institutionValues.confirmedTransaction = confirmed.tx_hash;
          } else {
            const customers = responses.find(response => response.path.includes(`/v1/banks/${bankRole}/customers`)).data;
            let total = 0;
            for (const item of customers.items) {
              assert.equal(item.bank_role, bankRole);
              assert.equal(item.token_address.toLowerCase(), token(c, bank).toLowerCase());
              assert.equal(item.balance, await chain.readAt(customers.block_number, token(c, bank), "balanceOf(address)", item.address));
              total += item.balance;
            }
            assert.equal(customers.items.some(item => item.building_id === building), bank === "H");
            if (tab === "dash") {
              const kpi = work.locator(".k").filter({ hasText: "고객 예금토큰 잔액" }).locator(".v");
              assert.equal((await kpi.innerText()).replace(/[^\d]/g, ""), String(total));
            } else {
              const rows = work.locator("table tbody tr");
              assert.equal(await rows.count(), customers.items.length);
              for (const item of customers.items) {
                const row = rows.filter({ has: page.locator(`span[title="${item.address}"]`) });
                assert.equal(await row.locator("td").last().innerText(), `${krw(item.balance)}원`);
              }
            }
            institutionValues.customers = { count: customers.items.length, total };
          }
        }
        if (route === "vendor" && tab === "deposits" || route === "bank-b" && tab === "wallet") {
          const balance = krw(expected.vendorBalance);
          assert.ok(await work.getByText(`${balance}원`, { exact: true }).count() > 0, `/${route}#${tab} no vendor balance`);
          institutionValues.vendorBalance = expected.vendorBalance;
        }
        if (route === "vendor" && tab === "convert") {
          await work.getByText("예금 전환은 시연 범위 밖입니다.", { exact: true }).waitFor();
        }
        const body = await page.locator(".main .body").evaluate(node => [...node.children]
          .filter(child => child.getAttribute("aria-label") !== "익명 공개장부").map(child => child.innerText).join("\n"));
        assert.doesNotMatch(body, /UNAUTHENTICATED|NOT_SUPPORTED|FORBIDDEN|NETWORK_ERROR|INVALID_BACKEND_RESPONSE/);
        assert.ok(body.trim(), `/${route}#${tab} business content missing`);
        await record(page, {
          app: "console", route: `/${route}${index ? `#${tab}` : ""}`, tab: heading, block,
          screenshot: `pc-${route}-${tab}.png`, api: responses.map(response => response.path), values,
          institutionValues, workText: body.slice(0, 2500),
        });
      }
    } finally {
      await context.close();
    }
  }
}

export async function verifyWireAll({ browser, apps, wireAll, pc, mobile, output }) {
  const { rpc, api, manifest, tokens, castData } = wireAll;
  assert.ok([rpc, api, ...apps.map(app => app.origin)].every(origin => local.test(origin)));
  assert.equal(manifest.chainId, 91342);
  const chain = chainClient(rpc, castData);
  assert.equal(Number(await chain.rpcCall("eth_chainId")), 91342);
  const info = await chain.rpcCall("anvil_nodeInfo");
  assert.ok(info && !Object.values(info.forkConfig ?? {}).some(Boolean), "writes require fresh unforked Anvil");
  const backend = apiClient(api, tokens);
  mkdirSync(output, { recursive: true });
  const results = { chain: "local-unforked-anvil", chainId: 91342, pcDemo: pc, mobileDemo: mobile, screens: [] };
  const fail = (name, error) => ({ name, error: error.message });
  const failures = [];
  const record = async (page, screen) => {
    await page.screenshot({ path: join(output, screen.screenshot), fullPage: true, animations: "disabled" });
    results.screens.push(screen);
  };
  const [pcApp, mobileApp] = apps;
  const settings = { browser, tokens: Object.values(tokens), record };
  async function check(name, operation) {
    try {
      await operation();
    } catch (error) {
      failures.push(fail(name, error));
      console.error(`${name}: ${error.message}`);
    }
  }
  console.log("Running grant approval, hold, rejection, allocation, payout, rollback and returns");
  const makeSnapshot = () => snapshot(chain, manifest);
  results.returns = await runGrants(chain, backend, manifest, async () => {
    results.beforeReturn = await makeSnapshot();
    assert.equal(results.beforeReturn.balances.incentive_voucher, 20_000);
    await check("resident tabs before returns", () => verifyResidentTabs({
      ...settings, app: mobileApp, expected: results.beforeReturn, stage: "before-return",
    }));
  });
  results.grantJobs = backend.jobs;
  results.afterReturn = await makeSnapshot();
  await check("operations API comparison", async () => {
    results.operations = await verifyOperations(chain, backend, manifest, results.afterReturn, results.returns.claims,
      [pc.settlementId, mobile.settlementId]);
  });
  for (const [name, dataset] of [["PC", pc.jobs], ["mobile", mobile.jobs], ["grant", backend.jobs]]) {
    await check(`${name} receipt replay`, async () => {
      for (const job of dataset) {
        if (job.status === "PRECHECK_FAILED") assert.equal(job.tx_hash, null);
        else {
          const receipt = await chain.receipt(job.tx_hash);
          assert.equal(Number(receipt.status), 1, job.action);
          if (job.block_number !== undefined) assert.equal(Number(receipt.blockNumber), job.block_number, job.action);
        }
      }
    });
  }
  await check("standard PC tabs", () => verifyConsoleTabs({
    ...settings, app: pcApp, expected: results.afterReturn, chain, manifest, operations: results.operations,
  }));
  await check("resident tabs after returns", () => verifyResidentTabs({
    ...settings, app: mobileApp, expected: results.afterReturn, stage: "after-return",
  }));
  await check("individual ballots", async () => {
    results.ballots = await verifyBallots({
      ...settings, app: mobileApp, chain, manifest, proposal: results.returns.pending,
    });
  });
  results.mismatches = failures;
  writeFileSync(join(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
  console.log(`Wire-all local comparisons: ${failures.length} mismatch(es), ${results.screens.length} verified screen(s)`);
  assert.deepEqual(failures, []);
}

export async function verifyDeck8Live({ rpc, manifest, castData }, ...demos) {
  assert.match(rpc, local);
  const chain = chainClient(rpc, castData);
  const { contracts, roles, banks } = manifest;
  const vault = manifest.buildings["building-2"].wallet;
  const matches = (log, [tokenAddress, sender, receiver]) =>
    log.address.toLowerCase() === tokenAddress.toLowerCase() &&
    BigInt(log.topics[1]) === BigInt(sender) && BigInt(log.topics[2]) === BigInt(receiver) && BigInt(log.data) === 80_000n;
  const legs = [
    [banks.bankD.token, vault, "0x0"],
    [contracts.MockWholesaleCBDC, roles.bankD, roles.bankF],
    [banks.bankF.token, "0x0", roles.vendor],
  ];
  for (const demo of demos) {
    for (const job of demo.jobs.filter(job => job.status === "CONFIRMED")) {
      const receipt = await chain.receipt(job.tx_hash);
      assert.equal(Number(receipt.status), 1, job.action);
      assert.equal(Number(receipt.blockNumber), job.block_number, job.action);
    }
    const execution = demo.jobs.find(job => job.action === "execute_payment");
    assert.equal(execution.actor_role, "bankD");
    const receipt = await chain.receipt(execution.tx_hash);
    assert.equal(Number(receipt.status), 1);
    const transfers = receipt.logs.filter(log => log.topics[0] === chain.topics[transferEvent]);
    assert.equal(transfers.length, 3);
    transfers.forEach((log, index) => assert.ok(matches(log, legs[index]), `D→F transfer leg ${index + 1}`));
    const block = Number(receipt.blockNumber);
    assert.equal(await chain.readAt(block - 1, banks.bankD.token, "balanceOf(address)", vault), demo.balances.vault + 80_000);
    assert.equal(await chain.readAt(block, banks.bankD.token, "balanceOf(address)", vault), demo.balances.vault);
    assert.equal(await chain.readAt(block, banks.bankF.token, "balanceOf(address)", roles.vendor), demo.balances.recipient);
  }
}

export async function consolePolishScreen(page, name, output, target) {
  const hits = (await page.locator("body").innerText()).match(/\b(cleaning|painting|lighting|parking-maintenance|parking-lighting)\b/g) ?? [];
  if (target) {
    await page.setViewportSize({ width: 1440, height: 800 });
    await target.evaluate(async element => {
      await document.fonts.ready;
      element.scrollIntoView({ block: "center", behavior: "instant" });
    });
    await page.screenshot({ path: join(output, `${name}.png`), animations: "disabled" });
  }
  return { name, hits };
}

export async function verifyDeck8({ browser, apps, wireAll, output, polishOutput }) {
  const { rpc, api, manifest, tokens, castData } = wireAll;
  const { contracts, roles, banks, buildings, defaultBuilding } = manifest;
  assert.ok([rpc, api, ...apps.map(app => app.origin)].every(origin => local.test(origin)));
  assert.equal(defaultBuilding, "building-2");
  const chain = chainClient(rpc, castData);
  const expected = await snapshot(chain, manifest);
  assert.equal(expected.balances.parking_revenue, 13_120);
  assert.deepEqual(expected.vendors, { vendor: 80_000, paintingVendor: 100_000, lightingVendor: 40_000 });
  const period = manifest.scenarioPeriod ?? 202611;
  const backend = apiClient(api, tokens);
  const screens = [];
  const mismatches = [];
  const purposeScreens = [];
  const settings = { browser, tokens: Object.values(tokens), record: async (page, screen) => {
    await page.screenshot({ path: join(output, screen.screenshot), fullPage: true, animations: "disabled" });
    screens.push(screen);
  } };
  mkdirSync(output, { recursive: true });
  async function check(name, operation) {
    try { await operation(); } catch (error) {
      mismatches.push({ name, error: error.message });
      console.error(`${name}: ${error.message}`);
    }
  }
  const outcomePath = `/v1/support/outcomes?period=${period}`;
  let outcomes = [];
  await check("grant claims and receipts", async () => {
    const { items } = await backend.request(outcomePath, "district");
    outcomes = items;
    assert.equal(outcomes.length, 6);
    for (const item of outcomes) {
      const [first, second, allocated, status] = (await chain.words(contracts.GrantIssuer, "getClaim(address,uint8,uint32)",
        buildings[item.building_id].wallet, item.program, period)).map(Number);
      const expectedStatus = { "building-1": "unallocated", "building-2": "rejected", "building-3": "paid" }[item.building_id];
      assert.equal(item.period, period);
      assert.equal(item.status, expectedStatus);
      assert.equal(status, item.building_id === "building-1" ? item.program === 0 ? 2 : 3 : 5);
      assert.deepEqual([item.first, item.second, item.allocated_amount], [first, second, allocated]);
      const amount = item.building_id === "building-1" ? 0 : item.program === 0 ? 100_000 : 40_000;
      assert.equal(item.allocated_amount, amount);
      assert.equal(item.paid_amount, item.status === "paid" ? amount : 0);
      if (item.status === "rejected" && item.tx_hash === null) {
        const [value] = await chain.at(`0x${item.block.toString(16)}`, buildings[item.building_id].wallet,
          "precheckRequest(address,uint256,address,bytes32,uint8)", roles.representative,
          amount, manifest.rejectedRecipient, word(item.program === 0 ? "painting" : "lighting"), 1);
        assert.equal(value >> 224n, BigInt(castData.selectors["UnregisteredRecipient()"]));
        assert.equal(item.reason, "UNREGISTERED_RECIPIENT");
        continue;
      }
      assert.ok(item.tx_hash, `${item.building_id} program ${item.program} lacks chain evidence`);
      const receipt = await chain.receipt(item.tx_hash);
      assert.equal(Number(receipt.blockNumber), item.block);
      assert.equal(Number(receipt.status), item.status === "rejected" ? 0 : 1);
      if (item.status === "paid") {
        const bank = item.program === 0 ? "bankG" : "bankH";
        assert.equal(item.recipient_bank, bank);
        const entry = receipt.logs.find(log => log.topics[0] === chain.topics[interbankEvent]);
        assert.equal(BigInt(entry.topics[1]), BigInt(roles.bankA));
        assert.equal(BigInt(entry.topics[2]), BigInt(roles[bank]));
        assert.equal(Number(BigInt("0x" + entry.data.slice(-64))), amount);
      }
    }
  });
  await check("institution API amounts", async () => {
    const accounts = await backend.request("/v1/banks/accounts", "centralBank");
    assert.deepEqual(accounts.items.map(item => item.bank_role).sort(), Object.keys(banks).sort());
    for (const item of accounts.items) assert.equal(item.balance, expected.banks[item.bank_role.at(-1)]);
    for (const [id, bank] of Object.entries(banks)) {
      const customers = await backend.request(`/v1/banks/${id}/customers`, id);
      for (const item of customers.items) {
        assert.equal(item.token_address.toLowerCase(), bank.token.toLowerCase());
        assert.equal(item.balance, await chain.readAt(customers.block_number, bank.token, "balanceOf(address)", item.address));
      }
      const home = Object.entries(buildings).find(([, item]) => item.bank === id);
      if (home) assert.ok(customers.items.some(item => item.building_id === home[0] &&
        item.address.toLowerCase() === home[1].wallet.toLowerCase()), `${id} building wallet missing`);
    }
    const vendors = await backend.request("/v1/vendors", "vendor");
    for (const [role, amount] of Object.entries(expected.vendors)) {
      const item = vendors.items.find(item => item.vendor_role === role);
      assert.equal(item.bank_role, manifest.vendorBanks[role]);
      assert.equal(item.balance, amount);
    }
    const interbank = await backend.request("/v1/interbank", "centralBank");
    for (const [from, to, amount] of [["bankD", "bankF", 80_000], ["bankA", "bankG", 100_000], ["bankA", "bankH", 40_000]]) {
      const item = interbank.items.find(item => item.from_bank === from && item.to_bank === to && item.amount === amount);
      assert.ok(item, `${from}→${to} ${amount} missing`);
      const receipt = await chain.receipt(item.tx_hash);
      assert.equal(Number(receipt.status), 1);
      assert.equal(Number(receipt.blockNumber), item.block);
    }
  });
  const pcApp = apps[0];
  for (const route of ["district", "miyuol", "bok", "vendor", ...Object.values(banks).map(bank => `bank-${bank.letter.toLowerCase()}`)]) {
    await check(`PC /${route}`, async () => {
      const started = performance.now();
      const { page, context, drain } = await pageCapture(browser, pcApp, `/${route}?mode=real`, settings.tokens);
      try {
        const ledger = page.locator('section[aria-label="익명 공개장부"]');
        await ledger.getByText("건물 보유 자금 · 체인 잔액").first().waitFor();
        await page.locator(".skel-wrap").waitFor({ state: "hidden" });
        assert.ok(performance.now() - started < 90_000, `/${route} first load exceeded the browser deadline`);
        const nav = page.locator("aside.nav button.nv");
        await nav.last().waitFor();
        if (route.startsWith("bank-")) {
          const institution = Object.values(banks).find(bank => bank.letter.toLowerCase() === route.at(-1));
          assert.match(await page.locator("aside.nav button.logo").innerText(), new RegExp(institution.name));
        }
        for (const [index, button] of (await nav.all()).entries()) {
          await button.click();
          const tab = new URL(page.url()).hash.slice(1);
          const responses = await drain();
          const ledgerResponse = responses.find(response => response.path === `/v1/ledger/${defaultBuilding}?view=public`);
          assert.ok(ledgerResponse, `/${route} did not load building-2 public ledger`);
          for (const [position, label] of ["주차수익", "운영보전금", "인센티브"].entries()) {
            const fund = funds[position];
            const balance = ledgerResponse.data.balances.find(item => item.fund === fund).amount;
            assert.equal(balance, expected.balances[fund]);
            const node = ledger.locator(".k").filter({ has: page.getByText(label, { exact: true }) }).locator(".v");
            assert.equal((await node.innerText()).replace(/[^\d]/g, ""), String(balance));
          }
          const work = page.locator(".main .body > :not([aria-label='익명 공개장부'])");
          const workText = (await work.allInnerTexts()).join("\n");
          assert.ok(workText.trim(), `/${route}#${tab} business content missing`);
          assert.doesNotMatch(workText, /UNAUTHENTICATED|NOT_SUPPORTED|FORBIDDEN|NETWORK_ERROR|INVALID_BACKEND_RESPONSE|CHAIN_MISCONFIGURED|CHAIN_UNAVAILABLE|BACKEND_TIMEOUT|5면 이상/);
          await ledger.getByText(/로컬 Anvil/).first().waitFor();
          assert.equal(await ledger.locator('a[href*="sepolia-explorer.giwa.io"]').count(), 0);
          if (route === "miyuol" && tab === "settle") {
            assert.match(workText, /이용자 → PG → 공유주차 플랫폼 \(B은행 정산\) → 건물 지갑 → 업체/);
            for (const amount of ["160,000", "4,800", "155,200", "93,120", "62,080"]) {
              assert.ok(workText.includes(amount), `settlement split missing ${amount}`);
            }
          }
          if (route === "bank-b" && tab === "") {
            assert.equal(await page.locator('[data-deck8-platform-share="62080"]').count(), 1);
          }
          if (route === "bank-a" && tab === "ledger") {
            const funding = new Set(responses.filter(response => response.path.startsWith("/v1/banks/bankA/activity"))
              .flatMap(response => response.data.entries.filter(entry => entry.effect === "budget_fund" && entry.tx_hash).map(entry => entry.tx_hash)));
            assert.equal(funding.size, 2);
            const seen = [];
            let issuance = false;
            const next = work.getByRole("button", { name: "다음", exact: true });
            while (true) {
              const text = (await work.allInnerTexts()).join("\n");
              assert.doesNotMatch(text, /voucher_combined|unallocated_budget_/);
              issuance ||= text.includes("과태료 연계 인센티브 발행");
              for (const hash of funding) {
                const rows = work.locator("tbody tr").filter({ has: page.locator(`[title="${hash}"]`) });
                for (const row of await rows.all()) {
                  assert.match(await row.innerText(), /구청 공통 예산/);
                  seen.push(hash);
                }
              }
              if (!(await next.count()) || await next.isDisabled()) break;
              await next.click();
            }
            assert.ok(issuance, "incentive issuance label missing");
            assert.deepEqual(seen.sort(), [...funding].sort(), "shared budget transactions must be listed once");
            const previous = work.getByRole("button", { name: "이전", exact: true });
            while (await previous.count() && await previous.isEnabled()) await previous.click();
          }
          if (route === "bank-a" && tab === "audit") {
            const audit = work.locator("table tbody tr");
            assert.ok((await audit.allInnerTexts()).some(row => row.includes("확정") && row.includes("체인")),
              "bank audit should show source-labeled receipt evidence when no matching DB entry exists");
          }
          if (route === "bok" && tab === "interbank") {
            await work.getByRole("tab", { name: /^전체/ }).click();
            const text = (await work.allInnerTexts()).join("\n");
            assert.match(text, /구청 지원금 지갑/);
            assert.match(text, /수선·도색업체/);
            assert.match(text, /조명업체/);
            assert.doesNotMatch(text, /0x[0-9a-f]{40}\b/i);
            if (polishOutput) purposeScreens.push(await consolePolishScreen(page, "bok-interbank-all", polishOutput));
          }
          if (route === "vendor" && tab === "") {
            const vendor = work.getByRole("combobox", { name: "업체" });
            const initial = await vendor.inputValue();
            for (const name of ["도색 업체", "조명 업체"]) {
              await vendor.selectOption(name);
              const text = (await work.allInnerTexts()).join("\n");
              assert.match(text, /구청 지원금 지갑/);
              assert.doesNotMatch(text, /0x[0-9a-f]{40}\b/i);
              if (polishOutput) purposeScreens.push(await consolePolishScreen(page, `vendor-${name}`, polishOutput));
            }
            await vendor.selectOption(initial);
          }
          if (route === "district" && tab === "") {
            assert.match(workText, /11월 승인 280,000원/);
            const execution = page.getByRole("heading", { name: "사업별 집행 현황" }).locator("../..");
            const incentive = execution.getByRole("row").filter({ hasText: "과태료 연계 인센티브" });
            assert.equal(await incentive.getByRole("cell").last().innerText(), "40,000원");
            assert.equal(responses.filter(response => response.path === "/v1/interbank?limit=200").length, 1);
          }
          if (route === "district" && tab === "budget") {
            const returned = work.locator(".k").filter({ has: page.getByText("반납", { exact: true }) });
            assert.equal(await returned.locator(".v").innerText(), "40,000원");
            for (const [key, reason] of [
              ["building-1:0", "개방 실적 미확인"],
              ["building-1:1", "사용 실적 기준(80%) 미달"],
              ["building-2:0", "등록되지 않은 수취인"],
            ]) {
              const text = await page.locator(`[data-deck8-outcome="${key}"]`).innerText();
              assert.ok(text.includes(reason));
              assert.doesNotMatch(text, /opening-unverified|usage-threshold|UNREGISTERED_RECIPIENT/);
            }
          }
          if (route === "district" && ["op", "inc"].includes(tab)) {
            const program = tab === "op" ? 0 : 1;
            for (const item of outcomes.filter(item => item.program === program)) {
              const node = page.locator(`[data-deck8-outcome="${item.building_id}:${program}"]`);
              assert.equal(await node.getAttribute("data-outcome"), item.status);
              assert.equal(Number(await node.getAttribute("data-amount")), item.allocated_amount);
              assert.equal(Number(await node.getAttribute("data-paid-amount")), item.paid_amount);
              assert.ok((await node.innerText()).includes(buildings[item.building_id].type));
            }
          }
          if (route === "bok" && tab === "account") {
            for (const [id, bank] of Object.entries(banks)) {
              const node = page.locator(`[data-deck8-settlement-account="${id}"]`);
              assert.equal(Number(await node.getAttribute("data-amount")), expected.banks[bank.letter]);
              assert.ok((await node.innerText()).includes(bank.name));
            }
          }
          await settings.record(page, { app: "pc", route, tab, heading: await page.locator(".main .top h1").innerText(),
            screenshot: `pc-${route}-${tab || index}.png`, block: ledgerResponse.data.block_number,
            balances: expected.balances, api: [...new Set(responses.map(response => response.path))] });
          if (polishOutput) {
            purposeScreens.push(await consolePolishScreen(page, `${route}-${tab || index}`, polishOutput));
            if (route === "bank-a" && tab === "pay") {
              const paid = page.locator("button.tab").filter({ hasText: /^지급 완료/ });
              await paid.click();
              const table = paid.locator("xpath=../../..");
              const row = table.locator("tbody tr").filter({ hasText: "100,000원" });
              await row.first().waitFor();
              purposeScreens.push(await consolePolishScreen(page, "bank-a-paid", polishOutput, row.first()));
            }
            if (route === "district" && ["op", "inc"].includes(tab)) {
              const program = tab === "op" ? 0 : 1;
              const rejected = work.locator(`[data-deck8-outcome="building-2:${program}"][data-outcome="rejected"]`);
              await rejected.getByText("등록되지 않은 수취인", { exact: true }).waitFor();
              purposeScreens.push(await consolePolishScreen(page, `district-${tab}-rejected`, polishOutput, rejected));
            }
          }
        }
      } finally { await context.close(); }
    });
  }
  await check("mobile residents", () => verifyResidentTabs({
    ...settings, app: apps[1], expected, stage: "deck8", buildingId: defaultBuilding,
  }));
  writeFileSync(join(output, "results.json"), JSON.stringify({
    chain: "local-unforked-anvil", chainId: manifest.chainId, expected, outcomes, screens, mismatches,
  }, null, 2) + "\n");
  console.log(`Deck8 local comparisons: ${mismatches.length} mismatch(es), ${screens.length} verified screen(s)`);
  assert.deepEqual(mismatches, []);
  if (polishOutput) writeFileSync(join(polishOutput, "console-purpose-screens.json"), JSON.stringify(purposeScreens, null, 2) + "\n");
}
