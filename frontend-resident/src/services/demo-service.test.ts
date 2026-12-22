import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DEMO_STATE_CHANGED, MockDemoService } from "./demo-service.ts";
import { initialState } from "../domain/model.ts";
let saved: string | null;
let rejectWrite: boolean;
let events: string[];
beforeEach(() => {
  saved = null;
  rejectWrite = false;
  events = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      dispatchEvent: (event: Event) => { events.push(event.type); return true; },
      localStorage: {
        getItem: () => saved,
        setItem: (_key: string, value: string) => {
          if (rejectWrite) throw new Error("quota");
          saved = value;
        },
      },
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {},
  });
});
test("two concurrent settlement submissions commit once and log duplicate", async () => {
  const service = new MockDemoService();
  const results = await Promise.all([
    service.execute("platform", {
      type: "submit-settlement",
      settlementId: "ST-2026-10-001",
    }),
    service.execute("platform", {
      type: "submit-settlement",
      settlementId: "ST-2026-10-001",
    }),
  ]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(results[1].code, "DUPLICATE_SETTLEMENT");
  const restored = await new MockDemoService().load();
  assert.equal(restored.entries.length, 2);
  assert.equal(restored.balances.buildingGeneral, 0);
});
test("storage write failure leaves saved state unchanged and queue can retry", async () => {
  const service = new MockDemoService();
  await service.execute("platform", {
    type: "submit-settlement",
    settlementId: "ST-2026-10-001",
  });
  const before = saved;
  assert.deepEqual(events, [DEMO_STATE_CHANGED]);
  rejectWrite = true;
  await assert.rejects(service.execute("bank-a", { type: "convert" }), /quota/);
  assert.equal(saved, before);
  assert.deepEqual(events, [DEMO_STATE_CHANGED]);
  rejectWrite = false;
  const retry = await service.execute("bank-a", { type: "convert" });
  assert.equal(retry.state.balances.buildingGeneral, 93120);
  assert.deepEqual(events, [DEMO_STATE_CHANGED, DEMO_STATE_CHANGED]);
  assert.equal(retry.state.entries.filter((e) => e.legs?.length).length, 1);
});
test("corrupted local data is recoverable by starting a fresh mock session", async () => {
  saved = "{broken";
  const service = new MockDemoService();
  await assert.rejects(service.load());
  const reset = await service.newSession();
  assert.equal(reset.revision, 0);
  assert.equal((await service.load()).balances.vendorGeneral, 0);
});
test("incomplete stored requests fail cleanly before the screen renders", async () => {
  saved = JSON.stringify({ ...initialState(), request: { status: "ready" } });
  await assert.rejects(
    new MockDemoService().load(),
    /저장한 시연 데이터를 읽을 수 없어요/,
  );
});
test("new session resets only mock records and registered liquidity fixture", async () => {
  const service = new MockDemoService();
  await service.execute("platform", {
    type: "submit-settlement",
    settlementId: "ST-2026-10-001",
  });
  await service.execute("bank-a", { type: "convert" });
  const reset = await service.newSession();
  assert.equal(reset.balances.buildingGeneral, 0);
  assert.equal(reset.balances.bankAWholesale, 500000);
  assert.equal(reset.settlement, null);
  assert.equal(reset.entries.length, 0);
});
test("scene 1 proposal is saved and loaded under schema 1", async () => {
  const service = new MockDemoService();
  await service.execute("representative", { type: "register-proposal" });
  await service.execute("resident-101", {
    type: "cast-vote",
    proposalId: "AG-2026-10-001",
    choice: "for",
  });
  const loaded = await new MockDemoService().load();
  assert.equal(loaded.schema, 1);
  assert.equal(loaded.proposal?.votes["101"], "for");
});
test("states saved before scene 1 still load", async () => {
  saved = JSON.stringify(initialState());
  const loaded = await new MockDemoService().load();
  assert.equal(loaded.proposal, undefined);
});
test("broken stored proposal fails cleanly before the screen renders", async () => {
  saved = JSON.stringify({ ...initialState(), proposal: { status: "voting" } });
  await assert.rejects(
    new MockDemoService().load(),
    /저장한 시연 데이터를 읽을 수 없어요/,
  );
});
test("entries saved without scene 6 fields still load", async () => {
  const service = new MockDemoService();
  await service.execute("platform", {
    type: "submit-settlement",
    settlementId: "ST-2026-10-001",
  });
  const old = JSON.parse(saved!);
  for (const e of old.entries) {
    delete e.evidence;
    delete e.txHash;
  }
  saved = JSON.stringify(old);
  const loaded = await new MockDemoService().load();
  assert.equal(loaded.entries[0].evidence, undefined);
});
test("broken scene 6 entry fields fail cleanly", async () => {
  const service = new MockDemoService();
  await service.execute("platform", {
    type: "submit-settlement",
    settlementId: "ST-2026-10-001",
  });
  const bad = JSON.parse(saved!);
  bad.entries[0].movements = [{ fund: "general", kind: "gift", amount: 1 }];
  saved = JSON.stringify(bad);
  await assert.rejects(
    new MockDemoService().load(),
    /저장한 시연 데이터를 읽을 수 없어요/,
  );
});
test("broken stored voucher request fails cleanly", async () => {
  saved = JSON.stringify({
    ...initialState(),
    disbursements: [{ id: "DSB-0001", status: "paid" }],
  });
  await assert.rejects(
    new MockDemoService().load(),
    /저장한 시연 데이터를 읽을 수 없어요/,
  );
});
test("broken stored subsidy state fails cleanly", async () => {
  saved = JSON.stringify({
    ...initialState(),
    subsidy: { districtBudget: 1000000, returned: 0, applications: [{ id: "GR" }] },
  });
  await assert.rejects(
    new MockDemoService().load(),
    /저장한 시연 데이터를 읽을 수 없어요/,
  );
});
