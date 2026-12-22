import assert from "node:assert/strict";
import test from "node:test";
import { loadResident, submitResidentBallot } from "./client.ts";

test("household reads relay only the selected server-side role", async (context) => {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push([url, new Headers(options.headers)]);
    const resident = url.split("/").at(-1);
    return Response.json({ building_id: "building-1", resident, chain_id: 91342, source: "chain" });
  });
  for (const [unit, role] of [["102", "owner1"], ["103", "owner2"], ["104", "owner3"]]) {
    assert.equal((await loadResident("building-1", unit)).resident, unit);
    const [path, headers] = requests.at(-1);
    assert.equal(path, `/api/hanaro/v1/buildings/building-1/residents/${unit}`);
    assert.equal(headers.get("X-Hanaro-Demo-Role"), role);
    assert.equal(headers.get("Authorization"), null);
  }
  await assert.rejects(loadResident("another-building", "104"), { code: "INVALID_BACKEND_RESPONSE" });
});

test("a credential-bearing page resolves household requests against its clean origin", async (context) => {
  const page = new URL("https://fixture:fixture@resident.example/?resident=102&mode=real");
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: page } });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else delete globalThis.window;
  });
  context.mock.method(globalThis, "fetch", async (url, options) => {
    // A browser resolves relative request URLs against the document URL before validating them.
    const request = new Request(new URL(url, page), options);
    assert.equal(request.url, "https://resident.example/api/hanaro/v1/buildings/building-1/residents/102");
    assert.equal(request.credentials, "same-origin");
    assert.equal(request.headers.get("Authorization"), null);
    return Response.json({ building_id: "building-1", resident: "102", chain_id: 91342, source: "chain" });
  });
  assert.equal((await loadResident("building-1", "102")).resident, "102");
});

test("household reads request the selected benefit month and verify the returned month", async (context) => {
  const paths = [];
  let returnedPeriod = 202611;
  context.mock.method(globalThis, "fetch", async (url) => {
    paths.push(url);
    return Response.json({ building_id: "building-2", resident: "104", chain_id: 91342, source: "chain",
      demo_period: 202701, benefit_period: returnedPeriod });
  });
  const historical = await loadResident("building-2", "104", undefined, 202611);
  assert.equal(paths[0], "/api/hanaro/v1/buildings/building-2/residents/104?period=202611");
  assert.equal(historical.benefit_period, 202611);
  returnedPeriod = 202701;
  await assert.rejects(loadResident("building-2", "104", undefined, 202611), { code: "INVALID_BACKEND_RESPONSE" });
  assert.equal((await loadResident("building-2", "104")).demo_period, 202701);
});

test("individual resident ballot posts only the choice to the database API", async (context) => {
  const timeout = context.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/hanaro/v1/buildings/building-1/residents/104/votes/2");
    assert.equal(options.method, "POST");
    assert.equal(options.headers["X-Hanaro-Demo-Role"], "owner3");
    assert.deepEqual(JSON.parse(options.body), { support: false });
    return Response.json({ resident: "104", proposal_id: "2", source: "database", support: false });
  });
  assert.equal((await submitResidentBallot("building-1", "104", "2", false)).source, "database");
  assert.deepEqual(timeout.mock.calls.map(({ arguments: args }) => args[0]), [110_000]);
});

test('resident presentation uses the scoped deployment building and its bank', async () => {
  const { buildingLabel } = await import('../../../../../shared/deployment.ts');
  assert.equal(buildingLabel({ id: 'building-2', name: '건물 2', type: '빌라', bank_role: 'bankD' }, [{ id: 'bankD', letter: 'D', name: 'D은행' }]), '건물 2 · 빌라 · D은행');
});
