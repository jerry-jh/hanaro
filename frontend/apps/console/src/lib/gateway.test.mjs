import test from "node:test";
import assert from "node:assert/strict";
import { relay } from "../../../../shared/hanaro-gateway.ts";

const config = {
  baseUrl: "https://backend.example",
  buildingId: "building-1",
  demoTokens: {
    district: "fake-district-test-token",
    bankB: "fake-bank-b-test-token",
    owner1: "fake-owner-one-test-token",
    owner2: "fake-owner-two-test-token",
  },
};
const path = (value) => value.split("/");
function browserRequest(resource, role, body) {
  const headers = { "X-Hanaro-Demo-Role": role, Authorization: "Bearer ignored-browser-value" };
  if (body) Object.assign(headers, { Origin: "https://demo.example", "Idempotency-Key": "fixture-key" });
  return new Request("https://demo.example/api/hanaro/" + resource, {
    method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body),
  });
}

test("bank reads use the server token and remove upstream credentials", async () => {
  const resource = "v1/banks/accounts";
  const request = browserRequest(resource, "bankB");
  const result = await relay(request, path(resource), config, async (url, init) => {
    assert.equal(url.href, "https://backend.example/v1/banks/accounts");
    assert.equal(init.headers.get("Authorization"), "Bearer " + config.demoTokens.bankB);
    return Response.json({ items: [] }, { headers: { "Set-Cookie": config.demoTokens.bankB } });
  });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Set-Cookie"), null);
  assert.deepEqual(await result.json(), { items: [] });
});

test("demo metadata identifies a loopback Anvil without exposing bearer tokens", async t => {
  const previous = process.env.HANARO_LOCAL_MODE;
  process.env.HANARO_LOCAL_MODE = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.HANARO_LOCAL_MODE;
    else process.env.HANARO_LOCAL_MODE = previous;
  });
  for (const [baseUrl, local_chain] of [["http://127.0.0.1:8000", true], [config.baseUrl, false]]) {
    const response = await relay(browserRequest("demo", "district"), ["demo"], { ...config, baseUrl, institution: true },
      async () => assert.fail("demo metadata is served by the proxy"));
    assert.deepEqual(await response.json(), { roles: Object.keys(config.demoTokens), local_chain });
  }
});

test("district actions are scoped to the configured building and bank B stays read only", async () => {
  const resource = "v1/actions/approve_claim";
  const body = { building_id: config.buildingId, payload: { program: 0, period: 202611 } };
  const paths = [];
  const approved = await relay(browserRequest(resource, "district", body), path(resource), config, async (url) => {
    paths.push(url.pathname);
    return Response.json({ chain_writes_enabled: true });
  });
  assert.equal(approved.status, 200);
  assert.deepEqual(paths, ["/v1/actions", "/" + resource]);
  for (const [role, payload] of [["bankB", body], ["district", { ...body, building_id: "other" }]]) {
    const denied = await relay(browserRequest(resource, role, payload), path(resource), config,
      async () => assert.fail("request must be rejected before forwarding"));
    assert.equal(denied.status, role === "bankB" ? 403 : 422);
  }
});

test("only the unit's demo role can relay a resident ballot, even with GIWA writes off", async () => {
  const resource = "v1/buildings/building-1/residents/102/votes/4";
  const body = { support: false };
  const result = await relay(browserRequest(resource, "owner1", body), path(resource), config, async (url, init) => {
    assert.equal(url.pathname, "/" + resource);
    assert.equal(init.headers.get("Authorization"), "Bearer " + config.demoTokens.owner1);
    assert.deepEqual(JSON.parse(init.body), body);
    return Response.json({ source: "database" });
  });
  assert.equal(result.status, 200);
  const rejected = await relay(browserRequest(resource, "owner2", body), path(resource), config,
    async () => assert.fail("other unit may not vote"));
  assert.equal(rejected.status, 403);
});

test('the console relays authorized institution reads for the three-building deployment', async () => {
  const consoleConfig = { ...config, institution: true, demoTokens: { ...config.demoTokens, bankD: 'fake-bank-d-test-token' } };
  for (const resource of ['v1/deployment', 'v1/support/outcomes', 'v1/buildings/building-3/claims', 'v1/banks/bankF/customers']) {
    const result = await relay(browserRequest(resource, 'bankD'), resource.split('/'), consoleConfig, async (url, init) => {
      assert.equal(url.pathname, '/' + resource);
      assert.equal(init.headers.get('Authorization'), 'Bearer ' + consoleConfig.demoTokens.bankD);
      return Response.json({ items: [] });
    });
    assert.equal(result.status, 200);
  }
});
