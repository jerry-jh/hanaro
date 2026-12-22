// Authenticated API steps performed between product-screen shots.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export const building = "building-2";
export const buildingPath = `/v1/buildings/${building}`;
export const period = 202611;
export const ownerRoles = Array.from({ length: 8 }, (_, i) => `owner${i + 1}`);
export const bytes32 = value => `0x${Buffer.from(value).toString("hex").padEnd(64, "0")}`;

export function videoApi(origin, tokens) {
  const base = new URL(origin);
  const local = base.protocol === "http:" && base.hostname === "127.0.0.1";
  assert.ok((local || base.protocol === "https:") && base.pathname === "/" && !base.username &&
    !base.password && !base.search && !base.hash, "Use the HTTPS backend origin or a loopback development origin");
  return async (role, path, { body, key } = {}) => {
    assert.ok(tokens[role], `Missing bearer credential for ${role}`);
    const response = await fetch(new URL(path, base), {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${tokens[role]}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(120_000),
    });
    const data = await response.json();
    assert.ok(response.ok, `${role} ${path}: HTTP ${response.status} ${data.error?.code ?? ""}`);
    return data;
  };
}

export async function offCamera(api, action, id, record) {
  const deploy = await api("representative", "/v1/deployment");
  assert.equal(deploy.default_building_id, building);
  const wallet = deploy.buildings.find(item => item.id === building)?.wallet;
  assert.match(wallet, /^0x[\da-f]{40}$/i);
  const run = async (role, name, payload, expectedStatus = "CONFIRMED", expectedError = null) => {
    const called = `/v1/actions/${name}`;
    let job = await api(role, called, {
      body: { building_id: building, payload },
      key: `video-s2:${wallet.toLowerCase()}:${role}:${name}:${payload.proposal_id ?? payload.request_id ?? action}`,
    });
    const jobPath = `/v1/jobs/${job.id}`;
    for (let attempt = 0; attempt < 150; attempt++) {
      if (job.status === expectedStatus) {
        assert.equal(job.receipt_status, expectedStatus === "REVERTED" ? 0 : 1);
        if (expectedError) assert.equal(job.error_code, expectedError);
        record(role, name, job.tx_hash, job.status, job.block_number);
        return job;
      }
      assert.ok(["CREATED", "SIGNED", "SUBMITTED", "SUBMISSION_UNKNOWN"].includes(job.status),
        `${name}: ${job.status} ${job.error_code ?? ""}`);
      job = job.status === "SUBMITTED" ? await api(role, jobPath) :
        await api(role, `${jobPath}/dispatch`, { body: {} });
      if (job.status !== expectedStatus) await delay(1_000);
    }
    assert.fail(`${name}: confirmation timed out`);
  };

  if (action === "close-vote") {
    assert.ok(Number.isSafeInteger(id) && id > 0, "Supply the proposal ID");
    const snapshot = await api("owner1", `${buildingPath}/residents/102`);
    const proposal = snapshot.proposals.find(item => Number(item.proposal_id) === id);
    assert.equal(proposal?.my_ballot?.support, true, "102 must vote in the resident app first");
    for (const role of ownerRoles) await run(role, "vote", { proposal_id: id, support: true });
    await run("operator", "close_proposal", { proposal_id: id });
    return { proposal_id: id };
  }
  if (action === "refused-request") {
    const recipient = deploy.rejected_recipient;
    assert.match(recipient, /^0x[\da-f]{40}$/i);
    const { tx_hash } = await run("representative", "request_payment", {
      amount: 40_000, recipient, purpose: bytes32("lighting"), source: 1, allow_recipient_revert: true,
    }, "REVERTED", "UNREGISTERED_RECIPIENT");
    assert.match(tx_hash, /^0x[\da-f]{64}$/i);
    return { tx_hash };
  }
  assert.equal(action, "cleaning", "Unknown off-camera step");
  const vendor = deploy.vendors.find(item => item.id === "vendor");
  assert.equal(vendor?.bank_role, "bankF");
  const job = await run("representative", "request_payment", {
    amount: 80_000, recipient: vendor.address, purpose: bytes32("cleaning"), source: 0,
  });
  const request_id = Number(job.request_id);
  assert.ok(Number.isSafeInteger(request_id) && request_id > 0);
  await run("owner1", "confirm_service", { request_id });
  await run("owner1", "approve_payment", { request_id });
  await run("owner2", "approve_payment", { request_id });
  return { request_id };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, rawId] = process.argv.slice(2);
  if (!process.env.HANARO_VIDEO_API_URL || !process.env.HANARO_VIDEO_ROLE_TOKENS_JSON) {
    process.exitCode = 1;
    console.error("Set HANARO_VIDEO_API_URL and HANARO_VIDEO_ROLE_TOKENS_JSON before running this script");
  } else {
    try {
      const api = videoApi(process.env.HANARO_VIDEO_API_URL, JSON.parse(process.env.HANARO_VIDEO_ROLE_TOKENS_JSON));
      const result = await offCamera(api, action, Number(rawId), (role, called, tx_hash, result, block) =>
        console.log(JSON.stringify({ role, called, tx_hash, result, block })));
      console.log(JSON.stringify(result));
    } catch (error) {
      console.error(error instanceof SyntaxError ? "Invalid JSON input or response" : error.message);
      process.exitCode = 1;
    }
  }
}
