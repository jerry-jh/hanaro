import { test } from "node:test";
import assert from "node:assert/strict";
import {
  financialEntries,
  interbankSummary,
  initialState,
  progress,
  transition,
  type Command,
  type DemoState,
  type Reason,
  type Role,
} from "./model.ts";
function step(s: DemoState, role: Role, command: Command) {
  const result = transition(s, role, command);
  assert.equal(result.ok, true, result.message);
  return result.state;
}
function funded() {
  return step(
    step(initialState(), "platform", {
      type: "submit-settlement",
      settlementId: "ST-2026-10-001",
    }),
    "bank-a",
    { type: "convert" },
  );
}
function requested() {
  return step(funded(), "representative", {
    type: "request",
    amount: 80000,
    recipient: "vendor-cleaning",
  });
}
function ready() {
  let s = step(requested(), "resident-101", { type: "confirm-service" });
  s = step(s, "resident-101", { type: "approve" });
  return step(s, "resident-102", { type: "approve" });
}
function rejected(s: DemoState, role: Role, command: Command, code: Reason) {
  const before = structuredClone(s);
  const r = transition(s, role, command);
  assert.equal(r.ok, false);
  assert.equal(r.code, code);
  assert.deepEqual(r.state.balances, before.balances);
  assert.deepEqual(s, before, "input immutable");
  assert.deepEqual(r.state.request, before.request);
  assert.deepEqual(r.state.settlement, before.settlement);
  assert.equal(r.state.entries[0].balanceUnchanged, true);
  assert.equal(r.state.entries[0].status, "rejected");
  return r.state;
}
test("scene 2 completes with consistent bank legs, balances, references, and real mock counts", () => {
  const s = step(ready(), "bank-a", { type: "settle" });
  assert.equal(progress(s), 5);
  assert.equal(s.balances.buildingGeneral, 13120);
  assert.equal(s.balances.vendorGeneral, 80000);
  assert.equal(s.balances.bankAWholesale, 420000);
  assert.equal(s.balances.bankBWholesale, 580000);
  assert.equal(
    s.balances.bankAWholesale + s.balances.bankBWholesale,
    s.balances.wholesaleIssued,
  );
  assert.equal(s.balances.operatingVoucher + s.balances.incentiveVoucher, 0);
  assert.equal(financialEntries(s).length, 2);
  assert.deepEqual(interbankSummary(s), { count: 1, amount: 80000 });
  assert.equal(s.entries[0].legs?.length, 3);
  assert.ok(s.entries[0].refs.includes("ST-2026-10-001"));
  assert.ok(s.entries[0].refs.includes("AG-2026-10-001"));
  assert.ok(s.entries[0].refs.includes(s.request!.id));
  assert.ok(
    s.entries.every((e) => e.source === "mock" && e.id.startsWith("DEMO-")),
  );
});
test("unregistered recipient rejects 50,000 without balance change", () =>
  void rejected(
    funded(),
    "representative",
    { type: "request", amount: 50000, recipient: "unknown" },
    "UNREGISTERED_RECIPIENT",
  ));
test("cleaning amount above monthly limit rejects", () =>
  void rejected(
    funded(),
    "representative",
    { type: "request", amount: 80001, recipient: "vendor-cleaning" },
    "MONTHLY_LIMIT",
  ));
for (const amount of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
  test(`invalid amount ${amount} rejects`, () =>
    void rejected(
      funded(),
      "representative",
      { type: "request", amount, recipient: "vendor-cleaning" },
      "INVALID_AMOUNT",
    ));
test("duplicate settlement and conversion do not mint twice", () => {
  const s = funded();
  rejected(
    s,
    "platform",
    { type: "submit-settlement", settlementId: "ST-2026-10-001" },
    "DUPLICATE_SETTLEMENT",
  );
  rejected(s, "bank-a", { type: "convert" }, "ALREADY_CONVERTED");
});
test("conversion needs submitted settlement", () =>
  void rejected(
    initialState(),
    "bank-a",
    { type: "convert" },
    "SETTLEMENT_MISSING",
  ));
test("only allowlisted settlement fixture accepted", () =>
  void rejected(
    initialState(),
    "platform",
    { type: "submit-settlement", settlementId: "unverified" },
    "SETTLEMENT_MISSING",
  ));
test("no request before conversion", () =>
  void rejected(
    initialState(),
    "representative",
    { type: "request", amount: 80000, recipient: "vendor-cleaning" },
    "INSUFFICIENT_BALANCE",
  ));
test("pending payment cannot be replaced", () =>
  void rejected(
    requested(),
    "representative",
    { type: "request", amount: 70000, recipient: "vendor-cleaning" },
    "REQUEST_EXISTS",
  ));
test("service must be completed before approval or settlement", () => {
  rejected(
    requested(),
    "resident-101",
    { type: "approve" },
    "SERVICE_INCOMPLETE",
  );
  rejected(requested(), "bank-a", { type: "settle" }, "SERVICE_INCOMPLETE");
});
test("one resident approval cannot satisfy two-person rule", () => {
  let s = step(requested(), "resident-101", { type: "confirm-service" });
  s = step(s, "resident-101", { type: "approve" });
  rejected(s, "resident-101", { type: "approve" }, "DUPLICATE_APPROVAL");
  rejected(s, "bank-a", { type: "settle" }, "APPROVALS_MISSING");
});
test("settlement failure preserves every balance and can retry same request", () => {
  const s = ready();
  const failed = rejected(
    s,
    "bank-a",
    { type: "settle", simulateFailure: true },
    "SETTLEMENT_FAILED",
  );
  const paid = step(failed, "bank-a", { type: "settle" });
  assert.equal(paid.request?.id, s.request?.id);
  assert.equal(paid.balances.buildingGeneral, 13120);
});
test("duplicate settlement click cannot pay twice", () => {
  const s = step(ready(), "bank-a", { type: "settle" });
  rejected(s, "bank-a", { type: "settle" }, "ALREADY_PAID");
});
test("monthly limit accumulates successful cleaning payments", () => {
  let s = funded();
  for (const amount of [40000, 40000]) {
    s = step(s, "representative", {
      type: "request",
      amount,
      recipient: "vendor-cleaning",
    });
    s = step(s, "resident-101", { type: "confirm-service" });
    s = step(s, "resident-101", { type: "approve" });
    s = step(s, "resident-102", { type: "approve" });
    s = step(s, "bank-a", { type: "settle" });
  }
  assert.deepEqual(interbankSummary(s), { count: 2, amount: 80000 });
  rejected(
    s,
    "representative",
    { type: "request", amount: 1, recipient: "vendor-cleaning" },
    "MONTHLY_LIMIT",
  );
});
test("insufficient wholesale balance prevents every leg", () => {
  const s = ready();
  s.balances.bankAWholesale = 79999;
  rejected(s, "bank-a", { type: "settle" }, "INSUFFICIENT_BALANCE");
});
test("operator has no monetary or resident approval authority", () => {
  const s = ready();
  for (const command of [
    { type: "convert" },
    { type: "settle" },
    { type: "approve" },
    { type: "confirm-service" },
    { type: "request", amount: 80000, recipient: "vendor-cleaning" },
    { type: "submit-settlement", settlementId: "ST-2026-10-001" },
  ] satisfies Command[])
    rejected(s, "operator", command, "FORBIDDEN_ROLE");
});
test("resident, platform, bank B and observer cannot trigger bank A settlement", () => {
  for (const role of [
    "resident-101",
    "platform",
    "bank-b",
    "observer",
    "district",
    "vendor",
  ] satisfies Role[])
    rejected(ready(), role, { type: "settle" }, "FORBIDDEN_ROLE");
});
test("only operator can change time; time change never moves money", () => {
  const s = ready();
  rejected(
    s,
    "bank-a",
    { type: "set-time", date: "2027-01-01" },
    "FORBIDDEN_ROLE",
  );
  const later = step(s, "operator", { type: "set-time", date: "2027-01-01" });
  assert.deepEqual(later.balances, s.balances);
  assert.equal(later.now, "2027-01-01T09:00:00+09:00");
  rejected(
    later,
    "operator",
    { type: "set-time", date: "invalid" },
    "INVALID_TIME",
  );
});
test("missing request is handled without throwing", () =>
  void rejected(
    initialState(),
    "bank-a",
    { type: "settle" },
    "REQUEST_MISSING",
  ));
