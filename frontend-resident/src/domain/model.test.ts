import { test } from "node:test";
import assert from "node:assert/strict";
import { activeScene, sceneAction } from "./journey.ts";
import { roleTasks } from "./role-tasks.ts";
import {
  financialEntries,
  interbankSummary,
  draftTerms,
  initialState,
  progress,
  transition,
  voteTally,
  type Command,
  type DemoState,
  type Reason,
  type Role,
} from "./model.ts";
import {
  buildingBalance,
  fundLedger,
  ledgerEntries,
  ledgerTotals,
  monthlySummary,
  netAmount,
  programSummary,
  sceneMetrics,
  vendorReceipts,
} from "./ledger.ts";
function step(s: DemoState, role: Role, command: Command) {
  const result = transition(s, role, command);
  assert.equal(result.ok, true, result.message);
  return result.state;
}
/** Scene 1 done: the proposal passed and its payment rules are registered. */
function passed() {
  return step(voted(), "representative", {
    type: "close-proposal",
    proposalId: AG,
  });
}
/** Scene 2 starts after scene 1 (rules registered), as in the scenario order. */
function funded() {
  return step(
    step(passed(), "platform", {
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
    passed(),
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

// Scene 1: proposal, vote, close. Demo setting: passes with 5 or more "for" votes.
const AG = "AG-2026-10-001";
function registered() {
  return step(initialState(), "representative", { type: "register-proposal" });
}
function voted() {
  let s = step(registered(), "resident-101", {
    type: "cast-vote",
    proposalId: AG,
    choice: "for",
  });
  s = step(s, "resident-102", {
    type: "cast-vote",
    proposalId: AG,
    choice: "for",
  });
  return s;
}
function proposalRejected(
  s: DemoState,
  role: Role,
  command: Command,
  code: Reason,
) {
  const before = structuredClone(s);
  const r = transition(s, role, command);
  assert.equal(r.ok, false);
  assert.equal(r.code, code);
  assert.deepEqual(s, before, "input immutable");
  assert.deepEqual(r.state.proposal, before.proposal);
  assert.deepEqual(r.state.balances, before.balances);
  assert.equal(r.state.entries[0].status, "rejected");
  assert.equal(r.state.entries[0].balanceUnchanged, true);
  return r.state;
}
test("initial state has no proposal and stays on schema 1", () => {
  const s = initialState();
  assert.equal(s.schema, 1);
  assert.equal("proposal" in s, false);
});
test("register-proposal opens voting with draft terms and seeded votes", () => {
  const s = registered();
  const p = s.proposal!;
  assert.equal(p.id, AG);
  assert.equal(p.status, "voting");
  assert.deepEqual(p.terms, draftTerms());
  assert.equal(p.terms.openSpaces, 5);
  assert.equal(p.terms.monthlyFee, 40000);
  assert.equal(p.terms.monthlyLimit, 80000);
  assert.equal(p.passThreshold, 5);
  assert.match(p.passRuleLabel, /시연 설정값/);
  assert.equal(p.opensAt, "2026-10-31T09:00:00+09:00");
  assert.equal(p.closesAt, "2026-11-07T09:00:00+09:00");
  assert.deepEqual(voteTally(p), {
    for: 4,
    against: 1,
    notVoted: 3,
    households: 8,
  });
  assert.equal(p.votes["101"], null);
  assert.equal(p.votes["102"], null);
  assert.deepEqual(p.rules, []);
  assert.deepEqual(s.balances, initialState().balances);
  assert.equal(s.entries[0].title, "안건 등록");
  assert.equal(s.entries[0].status, "posted");
});
test("register-proposal rejects wrong role, a second proposal and invalid terms", () => {
  proposalRejected(
    initialState(),
    "resident-101",
    { type: "register-proposal" },
    "FORBIDDEN_ROLE",
  );
  proposalRejected(
    registered(),
    "representative",
    { type: "register-proposal" },
    "PROPOSAL_EXISTS",
  );
  for (const terms of [
    { ...draftTerms(), openSpaces: 0 },
    { ...draftTerms(), monthlyFee: 1.5 },
    { ...draftTerms(), recipientLabel: " " },
  ])
    proposalRejected(
      initialState(),
      "representative",
      { type: "register-proposal", terms },
      "INVALID_TERMS",
    );
});
test("scene 1 passes at 6 for, 1 against, 1 not voted and registers three rules", () => {
  const s = step(voted(), "representative", {
    type: "close-proposal",
    proposalId: AG,
  });
  const p = s.proposal!;
  assert.deepEqual(voteTally(p), {
    for: 6,
    against: 1,
    notVoted: 1,
    households: 8,
  });
  assert.equal(p.status, "passed");
  assert.deepEqual(
    p.rules.map((r) => r.target),
    ["외부 플랫폼 등록 정보", "건물 공용 지갑 · 주민 승인 규칙", "구청 접수"],
  );
  assert.equal(p.rules[0].summary, "5면 개방 · 매일 24시간 · 월정액 40,000원");
  assert.match(p.rules[1].summary, /청소 업체 · 월 한도 80,000원 · 주민 2인 승인/);
  assert.match(p.rules[2].summary, /운영보전금/);
  assert.deepEqual(s.balances, initialState().balances);
  assert.equal(s.entries[0].title, "안건 마감 · 가결");
});
test("cast-vote records one vote per household", () => {
  const s = step(registered(), "resident-102", {
    type: "cast-vote",
    proposalId: AG,
    choice: "against",
  });
  assert.equal(s.proposal!.votes["102"], "against");
  assert.equal(voteTally(s.proposal!).against, 2);
  assert.equal(s.entries[0].title, "주민 투표");
});
test("cast-vote rejects missing proposal, duplicates, wrong roles, bad choice and closed voting", () => {
  const vote = (choice: "for" | "against" = "for"): Command => ({
    type: "cast-vote",
    proposalId: AG,
    choice,
  });
  proposalRejected(initialState(), "resident-101", vote(), "PROPOSAL_MISSING");
  proposalRejected(
    registered(),
    "resident-101",
    { type: "cast-vote", proposalId: "AG-OTHER", choice: "for" },
    "PROPOSAL_MISSING",
  );
  const once = step(registered(), "resident-101", vote());
  proposalRejected(once, "resident-101", vote("against"), "DUPLICATE_VOTE");
  for (const role of ["representative", "operator", "observer"] satisfies Role[])
    proposalRejected(registered(), role, vote(), "FORBIDDEN_ROLE");
  proposalRejected(
    registered(),
    "resident-101",
    { type: "cast-vote", proposalId: AG, choice: "abstain" } as unknown as Command,
    "INVALID_VOTE",
  );
  const closed = step(registered(), "representative", {
    type: "close-proposal",
    proposalId: AG,
  });
  proposalRejected(closed, "resident-101", vote(), "VOTING_CLOSED");
  const late = step(registered(), "operator", {
    type: "set-time",
    date: "2027-01-01",
  });
  proposalRejected(late, "resident-101", vote(), "VOTING_CLOSED");
});
test("close-proposal fails the proposal below the threshold and registers no rules", () => {
  const s = step(registered(), "representative", {
    type: "close-proposal",
    proposalId: AG,
  });
  assert.equal(s.proposal!.status, "rejected");
  assert.deepEqual(s.proposal!.rules, []);
  assert.equal(s.entries[0].title, "안건 마감 · 부결");
});
test("close-proposal passes exactly at the 5-household threshold", () => {
  let s = step(registered(), "resident-101", {
    type: "cast-vote",
    proposalId: AG,
    choice: "for",
  });
  s = step(s, "resident-102", {
    type: "cast-vote",
    proposalId: AG,
    choice: "against",
  });
  s = step(s, "representative", { type: "close-proposal", proposalId: AG });
  assert.equal(voteTally(s.proposal!).for, 5);
  assert.equal(s.proposal!.status, "passed");
});
test("close-proposal rejects missing proposal, a second close and wrong roles", () => {
  const close: Command = { type: "close-proposal", proposalId: AG };
  proposalRejected(initialState(), "representative", close, "PROPOSAL_MISSING");
  proposalRejected(
    registered(),
    "representative",
    { type: "close-proposal", proposalId: "AG-OTHER" },
    "PROPOSAL_MISSING",
  );
  const closed = step(voted(), "representative", close);
  proposalRejected(closed, "representative", close, "ALREADY_CLOSED");
  for (const role of ["resident-101", "operator", "bank-a"] satisfies Role[])
    proposalRejected(voted(), role, close, "FORBIDDEN_ROLE");
});
test("scene 2 gives the same result after scene 1", () => {
  let s = step(voted(), "representative", {
    type: "close-proposal",
    proposalId: AG,
  });
  s = step(s, "platform", {
    type: "submit-settlement",
    settlementId: "ST-2026-10-001",
  });
  s = step(s, "bank-a", { type: "convert" });
  s = step(s, "representative", {
    type: "request",
    amount: 80000,
    recipient: "vendor-cleaning",
  });
  s = step(s, "resident-101", { type: "confirm-service" });
  s = step(s, "resident-101", { type: "approve" });
  s = step(s, "resident-102", { type: "approve" });
  s = step(s, "bank-a", { type: "settle" });
  const plain = step(ready(), "bank-a", { type: "settle" });
  assert.deepEqual(s.balances, plain.balances);
  assert.equal(s.request!.status, "paid");
  assert.deepEqual(interbankSummary(s), interbankSummary(plain));
  assert.equal(financialEntries(s).length, financialEntries(plain).length);
});

// Scene 6: evidence, tx hash placeholder, and per-fund ledger.
function scenes1and2() {
  let s = step(voted(), "representative", {
    type: "close-proposal",
    proposalId: AG,
  });
  s = step(s, "platform", {
    type: "submit-settlement",
    settlementId: "ST-2026-10-001",
  });
  s = step(s, "bank-a", { type: "convert" });
  s = transition(s, "representative", {
    type: "request",
    amount: 50000,
    recipient: "unregistered",
  }).state;
  s = step(s, "representative", {
    type: "request",
    amount: 80000,
    recipient: "vendor-cleaning",
  });
  s = step(s, "resident-101", { type: "confirm-service" });
  s = step(s, "resident-101", { type: "approve" });
  s = step(s, "resident-102", { type: "approve" });
  return step(s, "bank-a", { type: "settle" });
}
test("entries record their fund, evidence and a tx hash placeholder", () => {
  const s = scenes1and2();
  for (const e of s.entries) {
    assert.equal(e.txHash, e.id);
    assert.equal(e.explorerUrl, undefined);
    assert.equal(e.evidence?.proposalId, AG);
  }
  const [settle] = s.entries.filter((e) => e.title === "청소비 은행 간 결제");
  assert.equal(settle.fund, "general");
  assert.equal(settle.evidence?.settlementId, "ST-2026-10-001");
  assert.deepEqual(settle.movements, [
    { fund: "general", kind: "payment", amount: 80000 },
  ]);
  const [convert] = s.entries.filter((e) => e.title === "주차 수익 입금 후 전환");
  assert.deepEqual(convert.movements, [
    { fund: "general", kind: "deposit", amount: 93120 },
  ]);
  for (const e of s.entries.filter((x) => x.status === "rejected"))
    assert.equal(e.movements, undefined);
});
test("ledger: opening + deposits − payments − returns equals each fund balance", () => {
  const s = scenes1and2();
  const ledger = fundLedger(s);
  for (const row of ledger) {
    assert.equal(
      row.opening + row.deposits - row.payments - row.returns,
      row.balance,
    );
    assert.equal(row.balance, buildingBalance(s.balances, row.fund));
  }
  assert.deepEqual(ledger[0], {
    fund: "general",
    opening: 0,
    deposits: 93120,
    payments: 80000,
    returns: 0,
    balance: 13120,
  });
  assert.equal(ledger[1].balance, 0);
  assert.equal(ledger[2].balance, 0);
});
test("ledger uses a given opening balance for vouchers", () => {
  const s = initialState();
  s.balances.operatingVoucher = 100000;
  s.balances.incentiveVoucher = 40000;
  const ledger = fundLedger(s, s.balances);
  assert.equal(ledger[1].balance, 100000);
  assert.equal(ledger[2].balance, 40000);
});
test("public ledger lists money movements and rejected payments only", () => {
  const s = scenes1and2();
  const rows = ledgerEntries(s);
  assert.deepEqual(
    rows.map((e) => e.title),
    ["청소비 은행 간 결제", "요청 거부", "주차 수익 입금 후 전환"],
  );
  assert.equal(rows[1].code, "UNREGISTERED_RECIPIENT");
  assert.equal(rows[1].balanceUnchanged, true);
  assert.deepEqual(rows.map(netAmount), [-80000, 0, 93120]);
});

// Scene 5: voucher payments. Voucher issuance (scenes 3·4) is not built,
// so these tests put the voucher balances in directly.
function withVouchers(s: DemoState = initialState()) {
  const v = structuredClone(s);
  v.balances.operatingVoucher = 100000;
  v.balances.incentiveVoucher = 40000;
  return v;
}
const painting = (amount = 120000): Command => ({
  type: "request-disbursement",
  fund: "voucher",
  purpose: "parking-painting",
  recipient: "vendor-painting",
  amount,
});
const purifier = (amount = 20000): Command => ({
  type: "request-disbursement",
  fund: "voucher",
  purpose: "water-purifier-rental",
  recipient: "vendor-water",
  amount,
});
function lastDisbursement(s: DemoState) {
  return s.disbursements![s.disbursements!.length - 1];
}
function approvedVoucher(s: DemoState) {
  const id = lastDisbursement(s).id;
  s = step(s, "resident-101", { type: "confirm-service", requestId: id });
  s = step(s, "resident-101", { type: "approve", requestId: id });
  return step(s, "resident-102", { type: "approve", requestId: id });
}
function voucherRejected(
  s: DemoState,
  role: Role,
  command: Command,
  code: Reason,
) {
  const before = structuredClone(s);
  const r = transition(s, role, command);
  assert.equal(r.ok, false);
  assert.equal(r.code, code);
  assert.deepEqual(s, before, "input immutable");
  assert.deepEqual(r.state.balances, before.balances);
  assert.equal(r.state.entries[0].status, "rejected");
  assert.equal(r.state.entries[0].balanceUnchanged, true);
  assert.equal(r.state.entries[0].movements, undefined);
  return r.state;
}
test("initial state has no voucher requests", () => {
  assert.equal("disbursements" in initialState(), false);
});
test("request-disbursement records a voucher request with district evidence", () => {
  const s = step(withVouchers(), "representative", painting());
  const d = lastDisbursement(s);
  assert.equal(d.status, "requested");
  assert.equal(d.amount, 120000);
  assert.equal(d.purposeLabel, "주차장 도색");
  assert.equal(d.recipientLabel, "도색 업체 · 은행 B");
  assert.equal(s.entries[0].fund, "operating-voucher");
  assert.equal(
    s.entries[0].evidence?.districtApprovalId,
    "DS-2026-10-OP-001 · DS-2026-10-IN-001",
  );
  assert.equal(s.entries[0].evidence?.settlementId, undefined);
  assert.deepEqual(s.balances, withVouchers().balances);
});
test("request-disbursement rejects role, fund, purpose, amount, recipient, balance and duplicates", () => {
  const v = withVouchers();
  voucherRejected(v, "resident-101", painting(), "FORBIDDEN_ROLE");
  voucherRejected(
    v,
    "representative",
    { ...painting(), fund: "general" } as unknown as Command,
    "INVALID_FUND",
  );
  voucherRejected(
    v,
    "representative",
    { ...painting(), purpose: "gift" } as unknown as Command,
    "INVALID_PURPOSE",
  );
  for (const amount of [0, -1, 1.5])
    voucherRejected(v, "representative", painting(amount), "INVALID_AMOUNT");
  voucherRejected(
    v,
    "representative",
    { ...painting(), recipient: "unregistered" } as Command,
    "UNREGISTERED_RECIPIENT",
  );
  voucherRejected(initialState(), "representative", painting(), "INSUFFICIENT_BALANCE");
  voucherRejected(v, "representative", painting(140001), "INSUFFICIENT_BALANCE");
  const pending = step(v, "representative", painting());
  voucherRejected(pending, "representative", purifier(), "REQUEST_EXISTS");
});
test("scene 5 pays painting 120,000 with operating subsidy first, then incentive", () => {
  let s = approvedVoucher(step(withVouchers(), "representative", painting()));
  assert.equal(lastDisbursement(s).status, "verified");
  const opening = withVouchers().balances;
  s = step(s, "bank-a", {
    type: "execute-disbursement",
    requestId: lastDisbursement(s).id,
  });
  assert.equal(lastDisbursement(s).status, "paid");
  assert.equal(s.balances.operatingVoucher, 0);
  assert.equal(s.balances.incentiveVoucher, 20000);
  assert.equal(s.balances.bankAWholesale, 380000);
  assert.equal(s.balances.bankBWholesale, 620000);
  assert.equal(s.balances.vendorGeneral, 120000);
  const e = s.entries[0];
  assert.equal(e.title, "주차장 도색 은행 간 결제");
  assert.equal(e.fund, "operating-voucher");
  assert.deepEqual(e.movements, [
    { fund: "operating-voucher", kind: "payment", amount: 100000 },
    { fund: "incentive-voucher", kind: "payment", amount: 20000 },
  ]);
  assert.deepEqual(
    e.legs?.map((l) => [l.fund, l.amount]),
    [
      ["operating-voucher", 100000],
      ["incentive-voucher", 20000],
      ["wholesale", 120000],
      ["general", 120000],
    ],
  );
  assert.deepEqual(interbankSummary(s), { count: 1, amount: 120000 });
  for (const row of fundLedger(s, opening))
    assert.equal(row.balance, buildingBalance(s.balances, row.fund));
  assert.deepEqual(
    fundLedger(s, opening).map((r) => [r.fund, r.payments, r.balance]),
    [
      ["general", 0, 0],
      ["operating-voucher", 100000, 0],
      ["incentive-voucher", 20000, 20000],
    ],
  );
});
test("a small voucher payment uses only the operating subsidy", () => {
  let s = approvedVoucher(step(withVouchers(), "representative", painting(50000)));
  s = step(s, "bank-a", {
    type: "execute-disbursement",
    requestId: lastDisbursement(s).id,
  });
  assert.equal(s.balances.operatingVoucher, 50000);
  assert.equal(s.balances.incentiveVoucher, 40000);
  assert.deepEqual(s.entries[0].movements, [
    { fund: "operating-voucher", kind: "payment", amount: 50000 },
  ]);
  assert.equal(s.entries[0].evidence?.districtApprovalId, "DS-2026-10-OP-001");
});
test("water purifier rental is requested and approved, then rejected at execution", () => {
  let s = approvedVoucher(step(withVouchers(), "representative", purifier()));
  const id = lastDisbursement(s).id;
  const before = structuredClone(s.balances);
  const r = transition(s, "bank-a", { type: "execute-disbursement", requestId: id });
  assert.equal(r.ok, false);
  assert.equal(r.code, "PURPOSE_NOT_ALLOWED");
  assert.deepEqual(r.state.balances, before);
  assert.equal(r.state.entries[0].balanceUnchanged, true);
  assert.equal(lastDisbursement(r.state).status, "rejected");
  assert.equal(lastDisbursement(r.state).rejectedCode, "PURPOSE_NOT_ALLOWED");
  s = r.state;
  voucherRejected(
    s,
    "bank-a",
    { type: "execute-disbursement", requestId: id },
    "REQUEST_REJECTED",
  );
  voucherRejected(s, "resident-101", { type: "approve", requestId: id }, "REQUEST_REJECTED");
  // A rejected request does not block the next one.
  step(s, "representative", painting());
});
test("execute-disbursement rejects missing steps, wrong roles and expired vouchers", () => {
  let s = step(withVouchers(), "representative", painting());
  const id = lastDisbursement(s).id;
  const execute: Command = { type: "execute-disbursement", requestId: id };
  voucherRejected(s, "bank-a", { type: "execute-disbursement", requestId: "DSB-NONE" }, "REQUEST_MISSING");
  voucherRejected(s, "bank-a", execute, "SERVICE_INCOMPLETE");
  s = step(s, "resident-101", { type: "confirm-service", requestId: id });
  s = step(s, "resident-101", { type: "approve", requestId: id });
  voucherRejected(s, "bank-a", execute, "APPROVALS_MISSING");
  s = step(s, "resident-102", { type: "approve", requestId: id });
  for (const role of ["representative", "resident-101", "operator", "bank-b"] satisfies Role[])
    voucherRejected(s, role, execute, "FORBIDDEN_ROLE");
  const failed = voucherRejected(s, "bank-a", { ...execute, simulateFailure: true }, "SETTLEMENT_FAILED");
  assert.equal(lastDisbursement(failed).status, "verified", "retry stays possible");
  const drained = structuredClone(s);
  drained.balances.operatingVoucher = 0;
  voucherRejected(drained, "bank-a", execute, "INSUFFICIENT_BALANCE");
  const late = step(s, "operator", { type: "set-time", date: "2027-01-01" });
  const expired = voucherRejected(late, "bank-a", execute, "VOUCHER_EXPIRED");
  assert.equal(lastDisbursement(expired).status, "rejected");
  const paid = step(s, "bank-a", execute);
  voucherRejected(paid, "bank-a", execute, "ALREADY_PAID");
});
test("voucher approvals reject missing request, early approval and duplicates", () => {
  const s = step(withVouchers(), "representative", painting());
  const id = lastDisbursement(s).id;
  voucherRejected(s, "resident-101", { type: "approve", requestId: "DSB-NONE" }, "REQUEST_MISSING");
  voucherRejected(s, "resident-101", { type: "approve", requestId: id }, "SERVICE_INCOMPLETE");
  const confirmed = step(s, "resident-101", { type: "confirm-service", requestId: id });
  voucherRejected(confirmed, "resident-102", { type: "confirm-service", requestId: id }, "DUPLICATE_APPROVAL");
  const once = step(confirmed, "resident-101", { type: "approve", requestId: id });
  voucherRejected(once, "resident-101", { type: "approve", requestId: id }, "DUPLICATE_APPROVAL");
});
test("scene 2 approvals still work without requestId while a voucher request is open", () => {
  let s = withVouchers(requested());
  s = step(s, "representative", painting());
  s = step(s, "resident-101", { type: "confirm-service" });
  s = step(s, "resident-101", { type: "approve", requestId: s.request!.id });
  s = step(s, "resident-102", { type: "approve" });
  assert.equal(s.request!.status, "ready");
  assert.equal(lastDisbursement(s).status, "requested");
  assert.equal(lastDisbursement(s).approvals.length, 0);
  s = step(s, "bank-a", { type: "settle" });
  assert.equal(s.balances.buildingGeneral, 13120);
});

// Scene 3: operating subsidy. Platform records → district review → bank A voucher issue.
const OP_V1 = "GR-2026-10-OP-VILLA-1";
const OP_V2 = "GR-2026-10-OP-VILLA-2";
function subsidyRejected(
  s: DemoState,
  role: Role,
  command: Command,
  code: Reason,
) {
  const before = structuredClone(s);
  const r = transition(s, role, command);
  assert.equal(r.ok, false);
  assert.equal(r.code, code);
  assert.deepEqual(s, before, "input immutable");
  assert.deepEqual(r.state.balances, before.balances);
  assert.equal(
    r.state.subsidy?.districtBudget ?? 1000000,
    before.subsidy?.districtBudget ?? 1000000,
    "district budget unchanged",
  );
  assert.equal(r.state.entries[0].status, "rejected");
  assert.equal(r.state.entries[0].balanceUnchanged, true);
  return r.state;
}
function openRecords(s: DemoState = initialState()) {
  return step(s, "platform", { type: "submit-open-records" });
}
function operatingIssued(s: DemoState = initialState()) {
  s = step(openRecords(s), "district", { type: "review-subsidy", applicationId: OP_V1 });
  return step(s, "bank-a", { type: "issue-voucher", applicationId: OP_V1 });
}
test("initial state has no subsidy data", () => {
  assert.equal("subsidy" in initialState(), false);
});
test("scene 3: open records create two submitted operating applications", () => {
  const s = openRecords();
  const apps = s.subsidy!.applications;
  assert.deepEqual(
    apps.map((a) => [a.id, a.basis, a.amount, a.status]),
    [
      [OP_V1, "10월 개방 유지 · 5면", 100000, "submitted"],
      [OP_V2, "10월 최소 3면 개방 · 등록 5면", 100000, "submitted"],
    ],
  );
  assert.equal(s.subsidy!.districtBudget, 1000000);
  subsidyRejected(s, "platform", { type: "submit-open-records" }, "DUPLICATE_SUBMISSION");
  subsidyRejected(initialState(), "district", { type: "submit-open-records" }, "FORBIDDEN_ROLE");
});
test("scene 3: district approves villa 1 (5 × 20,000) and holds villa 2 below 5 spaces", () => {
  let s = step(openRecords(), "district", { type: "review-subsidy", applicationId: OP_V1 });
  const v1 = s.subsidy!.applications[0];
  assert.equal(v1.status, "approved");
  assert.equal(v1.approvalId, "DS-2026-10-OP-001");
  assert.equal(s.entries[0].evidence?.districtApprovalId, "DS-2026-10-OP-001");
  assert.deepEqual(s.balances, initialState().balances);
  const held = subsidyRejected(
    s,
    "district",
    { type: "review-subsidy", applicationId: OP_V2 },
    "MIN_OPEN_NOT_MET",
  );
  assert.equal(held.subsidy!.applications[1].status, "held");
  assert.equal(held.subsidy!.applications[1].reasonCode, "MIN_OPEN_NOT_MET");
  assert.match(held.entries[0].reason, /예산 잔액은 바뀌지 않았어요/);
  s = held;
  subsidyRejected(s, "district", { type: "review-subsidy", applicationId: OP_V1 }, "ALREADY_REVIEWED");
  subsidyRejected(s, "district", { type: "review-subsidy", applicationId: "GR-NONE" }, "APPLICATION_MISSING");
  subsidyRejected(initialState(), "district", { type: "review-subsidy", applicationId: OP_V1 }, "APPLICATION_MISSING");
  subsidyRejected(openRecords(), "bank-a", { type: "review-subsidy", applicationId: OP_V1 }, "FORBIDDEN_ROLE");
});
test("scene 3: bank A issues 100,000 operating voucher with conditions and approval evidence", () => {
  const s = operatingIssued();
  assert.equal(s.balances.operatingVoucher, 100000);
  assert.equal(s.subsidy!.districtBudget, 900000);
  assert.equal(s.subsidy!.applications[0].issued, true);
  const e = s.entries[0];
  assert.equal(e.title, "운영보전금 발행");
  assert.equal(e.fund, "operating-voucher");
  assert.equal(e.evidence?.districtApprovalId, "DS-2026-10-OP-001");
  assert.deepEqual(e.movements, [
    { fund: "operating-voucher", kind: "deposit", amount: 100000 },
  ]);
  assert.match(e.reason, /주차장 유지·관리.*2026-12-31.*구청 지갑/);
  for (const row of fundLedger(s))
    assert.equal(row.balance, buildingBalance(s.balances, row.fund));
});
test("scene 3: voucher issue rejects unapproved, held, duplicate and wrong roles", () => {
  const submitted = openRecords();
  subsidyRejected(submitted, "bank-a", { type: "issue-voucher", applicationId: OP_V1 }, "NOT_APPROVED");
  const held = transition(submitted, "district", { type: "review-subsidy", applicationId: OP_V2 }).state;
  subsidyRejected(held, "bank-a", { type: "issue-voucher", applicationId: OP_V2 }, "NOT_APPROVED");
  const issued = operatingIssued();
  subsidyRejected(issued, "bank-a", { type: "issue-voucher", applicationId: OP_V1 }, "ALREADY_ISSUED");
  const approved = step(openRecords(), "district", { type: "review-subsidy", applicationId: OP_V1 });
  subsidyRejected(approved, "district", { type: "issue-voucher", applicationId: OP_V1 }, "FORBIDDEN_ROLE");
  const poor = structuredClone(approved);
  poor.subsidy!.districtBudget = 99999;
  subsidyRejected(poor, "bank-a", { type: "issue-voucher", applicationId: OP_V1 }, "BUDGET_INSUFFICIENT");
});

// Scene 4: fine-linked incentive by usage rate (sold ÷ open spaces).
const IN_V1 = "GR-2026-10-IN-VILLA-1";
const IN_A1 = "GR-2026-10-IN-APT-1";
function usageRecords(s: DemoState = initialState()) {
  return step(s, "platform", { type: "submit-usage-records" });
}
function incentiveIssued(s: DemoState = operatingIssued()) {
  s = step(usageRecords(s), "district", { type: "review-subsidy", applicationId: IN_V1 });
  return step(s, "bank-a", { type: "issue-voucher", applicationId: IN_V1 });
}
test("scene 4: usage records give villa 1 80% (4 ÷ 5) and apartment 1 60% (6 ÷ 10)", () => {
  const s = usageRecords();
  assert.deepEqual(
    s.subsidy!.applications.map((a) => [a.id, a.basis, a.amount]),
    [
      [IN_V1, "10월 사용 실적 80% (판매 4면 ÷ 개방 5면)", 40000],
      [IN_A1, "10월 사용 실적 60% (판매 6면 ÷ 개방 10면)", 60000],
    ],
  );
  subsidyRejected(s, "platform", { type: "submit-usage-records" }, "DUPLICATE_SUBMISSION");
  subsidyRejected(initialState(), "bank-a", { type: "submit-usage-records" }, "FORBIDDEN_ROLE");
  // Open records and usage records are separate submissions.
  step(openRecords(s), "district", { type: "review-subsidy", applicationId: OP_V1 });
});
test("T28: usage 80% and district approval issue a 40,000 incentive voucher", () => {
  const s = incentiveIssued();
  const app = s.subsidy!.applications.find((a) => a.id === IN_V1)!;
  assert.equal(app.status, "approved");
  assert.equal(app.approvalId, "DS-2026-10-IN-001");
  assert.equal(s.balances.incentiveVoucher, 40000);
  assert.equal(s.balances.operatingVoucher, 100000);
  assert.equal(s.balances.operatingVoucher + s.balances.incentiveVoucher, 140000);
  assert.equal(s.subsidy!.districtBudget, 860000);
  assert.equal(s.entries[0].title, "과태료 연계 인센티브 운영보전금 발행");
  assert.equal(s.entries[0].fund, "incentive-voucher");
  assert.equal(s.entries[0].evidence?.districtApprovalId, "DS-2026-10-IN-001");
  for (const row of fundLedger(s))
    assert.equal(row.balance, buildingBalance(s.balances, row.fund));
});
test("scene 4: apartment 1 at 60% is rejected with the budget unchanged", () => {
  const s = usageRecords();
  const r = subsidyRejected(
    s,
    "district",
    { type: "review-subsidy", applicationId: IN_A1 },
    "USAGE_BELOW_THRESHOLD",
  );
  const app = r.subsidy!.applications.find((a) => a.id === IN_A1)!;
  assert.equal(app.status, "rejected");
  assert.equal(r.entries[0].title, "과태료 연계 인센티브 지급 반려");
  assert.match(r.entries[0].reason, /사용 실적 기준\(80%\) 미달.*예산 잔액은 바뀌지 않았어요/);
  subsidyRejected(r, "bank-a", { type: "issue-voucher", applicationId: IN_A1 }, "NOT_APPROVED");
  subsidyRejected(r, "district", { type: "review-subsidy", applicationId: IN_A1 }, "ALREADY_REVIEWED");
});

// Scene 5 wrap-up: painting paid from scene 3·4 vouchers, then expiry return.
function allScenes() {
  // Scenes 1·2 (proposal passed, cleaning 80,000 paid), then scenes 3·4 vouchers.
  let s = incentiveIssued(operatingIssued(scenes1and2()));
  s = step(s, "representative", painting());
  s = approvedVoucher(s);
  return step(s, "bank-a", {
    type: "execute-disbursement",
    requestId: lastDisbursement(s).id,
  });
}
test("scene 5 after scenes 3·4: painting uses operating 100,000 then incentive 20,000", () => {
  const s = allScenes();
  assert.equal(s.balances.operatingVoucher, 0);
  assert.equal(s.balances.incentiveVoucher, 20000);
  assert.equal(s.balances.vendorGeneral, 200000);
  assert.deepEqual(interbankSummary(s), { count: 2, amount: 200000 });
  const e = s.entries[0];
  assert.deepEqual(
    e.legs?.map((l) => [l.from, l.to, l.amount]),
    [
      ["건물 운영보전금", "은행 A 상환", 100000],
      ["건물 과태료 연계 인센티브", "은행 A 상환", 20000],
      ["은행 A", "은행 B", 120000],
      ["은행 B 발행", "도색 업체 일반 예금토큰", 120000],
    ],
  );
  for (const row of fundLedger(s))
    assert.equal(row.balance, buildingBalance(s.balances, row.fund));
});
test("T27: after expiry the district reclaims the remaining 20,000 and voucher requests are rejected", () => {
  let s = allScenes();
  subsidyRejected(s, "district", { type: "return-expired-vouchers" }, "VOUCHER_NOT_EXPIRED");
  s = step(s, "operator", { type: "set-time", date: "2027-01-01" });
  for (const role of ["operator", "bank-a", "representative"] satisfies Role[])
    subsidyRejected(s, role, { type: "return-expired-vouchers" }, "FORBIDDEN_ROLE");
  s = step(s, "district", { type: "return-expired-vouchers" });
  const e = s.entries[0];
  assert.equal(e.title, "기한 경과 반납");
  assert.deepEqual(e.movements, [
    { fund: "incentive-voucher", kind: "return", amount: 20000 },
  ]);
  assert.equal(e.evidence?.districtApprovalId, "DS-2026-10-IN-001");
  assert.equal(s.subsidy!.returned, 20000);
  // 1,000,000 − 100,000 − 40,000 + 20,000
  assert.equal(s.subsidy!.districtBudget, 880000);
  // Final balances from the scenario.
  assert.equal(s.balances.buildingGeneral, 13120);
  assert.equal(s.balances.operatingVoucher + s.balances.incentiveVoucher, 0);
  const ledger = fundLedger(s);
  assert.deepEqual(
    ledger.map((r) => [r.fund, r.deposits, r.payments, r.returns, r.balance]),
    [
      ["general", 93120, 80000, 0, 13120],
      ["operating-voucher", 100000, 100000, 0, 0],
      ["incentive-voucher", 40000, 20000, 20000, 0],
    ],
  );
  subsidyRejected(s, "district", { type: "return-expired-vouchers" }, "NOTHING_TO_RETURN");
  // Requests after expiry are rejected as expired, not as low balance.
  subsidyRejected(s, "representative", painting(10000), "VOUCHER_EXPIRED");
});
test("expired vouchers cannot be requested even while balance remains", () => {
  const late = step(withVouchers(), "operator", { type: "set-time", date: "2027-01-01" });
  voucherRejected(late, "representative", painting(), "VOUCHER_EXPIRED");
});
test("vendor deposits are split by recipient from the records and add up to the vendor balance", () => {
  const s = allScenes();
  const rows = vendorReceipts(s);
  assert.deepEqual(
    rows.map((r) => [r.vendor, r.total, r.txIds.length]),
    [
      ["도색 업체", 120000, 1],
      ["청소 업체", 80000, 1],
    ],
  );
  assert.equal(
    rows.reduce((sum, r) => sum + r.total, 0),
    s.balances.vendorGeneral,
  );
});

// Scene 6 metrics over the whole demo, including the rejection paths.
function fullDemo() {
  let s = scenes1and2(); // includes the unregistered 50,000 rejection
  s = openRecords(s);
  s = step(s, "district", { type: "review-subsidy", applicationId: OP_V1 });
  s = transition(s, "district", { type: "review-subsidy", applicationId: OP_V2 }).state; // held
  s = step(s, "bank-a", { type: "issue-voucher", applicationId: OP_V1 });
  s = usageRecords(s);
  s = step(s, "district", { type: "review-subsidy", applicationId: IN_V1 });
  s = transition(s, "district", { type: "review-subsidy", applicationId: IN_A1 }).state; // rejected
  s = step(s, "bank-a", { type: "issue-voucher", applicationId: IN_V1 });
  s = approvedVoucher(step(s, "representative", painting()));
  s = step(s, "bank-a", { type: "execute-disbursement", requestId: lastDisbursement(s).id });
  s = approvedVoucher(step(s, "representative", purifier()));
  s = transition(s, "bank-a", { type: "execute-disbursement", requestId: lastDisbursement(s).id }).state; // scope
  s = step(s, "operator", { type: "set-time", date: "2027-01-01" });
  return step(s, "district", { type: "return-expired-vouchers" });
}

test("console journey follows all scenes, reviews, payment and expiry return", () => {
  assert.equal(activeScene(initialState()), 0);
  assert.equal(activeScene(registered()), 1);
  assert.equal(sceneAction(registered(), 1).href, "/resident");
  assert.equal(sceneAction(voted(), 1).href, "/representative");
  assert.equal(activeScene(passed()), 2);
  assert.equal(sceneAction(passed(), 2).href, "/platform#parking-settlement");
  assert.equal(sceneAction(ready(), 2).href, "/console/bank-a#cleaning-settlement");
  let s = scenes1and2();
  assert.equal(activeScene(s), 3);
  assert.equal(sceneAction(s, 3).href, "/platform#opening-records");
  s = operatingIssued(s);
  assert.equal(activeScene(s), 3);
  assert.equal(sceneAction(s, 3).href, "/console/district#support-reviews");
  s = transition(s, "district", { type: "review-subsidy", applicationId: OP_V2 }).state;
  assert.equal(activeScene(s), 4);
  assert.equal(sceneAction(s, 4).href, "/platform#usage-records");
  s = incentiveIssued(s);
  s = transition(s, "district", { type: "review-subsidy", applicationId: IN_A1 }).state;
  assert.equal(activeScene(s), 5);
  assert.equal(sceneAction(s, 5).href, "/representative");
  s = allScenes();
  assert.equal(sceneAction(s, 5).href, "/console/operations#demo-time");
  s = step(s, "operator", { type: "set-time", date: "2027-01-01" });
  assert.equal(sceneAction(s, 5).href, "/console/district#voucher-return");
  assert.equal(activeScene(fullDemo()), 6);
  assert.equal(sceneAction(fullDemo(), 6).href, "/vault");
});

test("role notifications hand off voting, settlement and payment only when ready", () => {
  const roles = (state: DemoState) => Object.keys(roleTasks(state)).sort();
  assert.deepEqual(roles(initialState()), ["representative"]);
  assert.deepEqual(roles(registered()), ["resident"]);
  const oneVote = step(registered(), "resident-101", {
    type: "cast-vote", proposalId: AG, choice: "against",
  });
  assert.deepEqual(roles(oneVote), ["resident"]);
  assert.deepEqual(roles(voted()), ["representative"]);
  assert.deepEqual(roles(passed()), ["platform"]);
  assert.deepEqual(roles(step(passed(), "platform", {
    type: "submit-settlement", settlementId: "ST-2026-10-001",
  })), ["console/bank-a"]);
  assert.deepEqual(roles(funded()), ["representative"]);
  assert.deepEqual(roles(requested()), ["resident"]);
  const oneApproval = step(step(requested(), "resident-101", { type: "confirm-service" }), "resident-101", { type: "approve" });
  assert.deepEqual(roles(oneApproval), ["resident"]);
  assert.deepEqual(roles(ready()), ["console/bank-a"]);
  const failure = transition(ready(), "bank-a", { type: "settle", simulateFailure: true }).state;
  assert.deepEqual(roles(failure), ["console/bank-a"]);
  assert.deepEqual(roles(step(ready(), "bank-a", { type: "settle" })), ["platform"]);
});

test("role notifications allow parallel review and issuance, then clear finished tasks", () => {
  let s = openRecords(scenes1and2());
  assert.equal(roleTasks(s)["console/district"].length, 2);
  s = step(s, "district", { type: "review-subsidy", applicationId: OP_V1 });
  assert.equal(roleTasks(s)["console/district"].length, 1);
  assert.equal(roleTasks(s)["console/bank-a"].length, 1);
  s = step(s, "bank-a", { type: "issue-voucher", applicationId: OP_V1 });
  assert.equal(roleTasks(s)["console/bank-a"], undefined);
  assert.equal(roleTasks(s)["console/district"].length, 1);
  s = transition(s, "district", { type: "review-subsidy", applicationId: OP_V2 }).state;
  assert.deepEqual(Object.keys(roleTasks(s)), ["platform"]);
  const paid = allScenes();
  assert.ok(roleTasks(paid)["console/operations"]);
  const expired = step(paid, "operator", { type: "set-time", date: "2027-01-01" });
  assert.deepEqual(Object.keys(roleTasks(expired)), ["console/district"]);
  assert.deepEqual(roleTasks(fullDemo()), {});
});

test("expired voting hands back to representative and expired vouchers stop resident tasks", () => {
  const lateVote = step(registered(), "operator", { type: "set-time", date: "2027-01-01" });
  assert.deepEqual(Object.keys(roleTasks(lateVote)), ["representative"]);
  const pending = step(incentiveIssued(operatingIssued(scenes1and2())), "representative", painting());
  assert.ok(roleTasks(pending).resident);
  const expired = step(pending, "operator", { type: "set-time", date: "2027-01-01" });
  assert.equal(roleTasks(expired).resident, undefined);
  assert.ok(roleTasks(expired)["console/district"]);
});
test("scene 6 metrics match the scenario: 2 rejected, 1 held, 1 incentive, 1 rejected subsidy, 6 monthly", () => {
  const s = fullDemo();
  assert.deepEqual(sceneMetrics(s), {
    paymentRejected: 2,
    held: 1,
    incentivePaid: 1,
    subsidyRejected: 1,
    deposits: 3,
    payments: 2,
    returns: 1,
    monthly: 6,
  });
  assert.equal(s.balances.buildingGeneral, 13120);
  assert.equal(s.balances.operatingVoucher + s.balances.incentiveVoucher, 0);
});
test("approval-order rejections are not counted as payment rejections", () => {
  const s = transition(requested(), "resident-101", { type: "approve" }).state;
  assert.equal(s.entries[0].code, "SERVICE_INCOMPLETE");
  assert.equal(sceneMetrics(s).paymentRejected, 0);
});
test("public ledger totals and monthly summary come from the records", () => {
  const s = fullDemo();
  assert.deepEqual(ledgerTotals(s), {
    saved: 93120,
    subsidy: 140000,
    spent: 200000,
    returned: 20000,
  });
  const total =
    s.balances.buildingGeneral + s.balances.operatingVoucher + s.balances.incentiveVoucher;
  const t = ledgerTotals(s);
  assert.equal(t.saved + t.subsidy - t.spent - t.returned, total);
  // The expiry return runs on 2027-01-01 but counts in the voucher's month (October).
  assert.deepEqual(monthlySummary(s), [
    { month: "2026-10", saved: 93120, subsidy: 140000, spent: 200000, returned: 20000 },
  ]);
  const returned = s.entries.find((e) => e.title === "기한 경과 반납")!;
  assert.equal(returned.at, "2027-01-01T09:00:00+09:00", "record time unchanged");
});

// Scene 1 step 3: scene 2 uses the rules registered by the passed proposal.
test("payment request before the proposal passes is rejected with RULES_MISSING", () => {
  const funds = step(
    step(initialState(), "platform", { type: "submit-settlement", settlementId: "ST-2026-10-001" }),
    "bank-a",
    { type: "convert" },
  );
  const cleaning: Command = { type: "request", amount: 80000, recipient: "vendor-cleaning" };
  rejected(funds, "representative", cleaning, "RULES_MISSING");
  // Still voting: not passed yet.
  rejected(step(funds, "representative", { type: "register-proposal" }), "representative", cleaning, "RULES_MISSING");
  // Failed proposal registers no rules.
  const failed = step(step(funds, "representative", { type: "register-proposal" }), "representative", {
    type: "close-proposal",
    proposalId: AG,
  });
  rejected(failed, "representative", cleaning, "RULES_MISSING");
});
test("scene 2 checks follow the passed rules (recipient, monthly limit, approvals)", () => {
  // A proposal with other rules: limit 50,000 and 1 approval.
  let s = step(initialState(), "representative", {
    type: "register-proposal",
    terms: { ...draftTerms(), monthlyLimit: 50000, requiredApprovals: 1 },
  });
  s = step(s, "resident-101", { type: "cast-vote", proposalId: AG, choice: "for" });
  s = step(s, "representative", { type: "close-proposal", proposalId: AG });
  s = step(s, "platform", { type: "submit-settlement", settlementId: "ST-2026-10-001" });
  s = step(s, "bank-a", { type: "convert" });
  rejected(s, "representative", { type: "request", amount: 50001, recipient: "vendor-cleaning" }, "MONTHLY_LIMIT");
  rejected(s, "representative", { type: "request", amount: 50000, recipient: "unregistered" }, "UNREGISTERED_RECIPIENT");
  s = step(s, "representative", { type: "request", amount: 50000, recipient: "vendor-cleaning" });
  s = step(s, "resident-101", { type: "confirm-service" });
  s = step(s, "resident-101", { type: "approve" });
  assert.equal(s.request!.status, "ready", "one approval is enough under these rules");
  s = step(s, "bank-a", { type: "settle" });
  assert.equal(s.balances.buildingGeneral, 43120);
});
test("district program summary: approved, issued, used, returned and held/rejected from the records", () => {
  const s = fullDemo();
  assert.deepEqual(programSummary(s), [
    {
      program: "operating",
      label: "운영보전금",
      approved: 100000,
      issued: 100000,
      used: 100000,
      returned: 0,
      exceptions: [
        { building: "가상 빌라 2동", status: "보류", code: "MIN_OPEN_NOT_MET", amount: 100000 },
      ],
    },
    {
      program: "incentive",
      label: "과태료 연계 인센티브",
      approved: 40000,
      issued: 40000,
      used: 20000,
      returned: 20000,
      exceptions: [
        { building: "가상 아파트 1동", status: "반려", code: "USAGE_BELOW_THRESHOLD", amount: 60000 },
      ],
    },
  ]);
});
