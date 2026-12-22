import {
  initialState,
  labels,
  transition,
  validTerms,
  type Command,
  type DemoState,
  type Result,
  type Role,
} from "../domain/model.ts";
import { isPurpose } from "../domain/disbursement.ts";
export interface DemoService {
  load(): Promise<DemoState>;
  execute(role: Role, command: Command): Promise<Result>;
  newSession(): Promise<DemoState>;
}
const KEY = "hanaro-demo-v1";
export const DEMO_STATE_CHANGED = "hanaro-demo-state-changed";
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const integer = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) >= 0;
/** Scene 1 proposal is optional, so states saved before it stay valid under schema 1. */
function validProposal(value: unknown): boolean {
  return (
    record(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    ["voting", "passed", "rejected"].includes(String(value.status)) &&
    typeof value.opensAt === "string" &&
    Number.isFinite(Date.parse(value.opensAt)) &&
    typeof value.closesAt === "string" &&
    Number.isFinite(Date.parse(value.closesAt)) &&
    integer(value.passThreshold) &&
    typeof value.passRuleLabel === "string" &&
    validTerms(value.terms) &&
    record(value.votes) &&
    Object.values(value.votes).every(
      (vote) => vote === null || vote === "for" || vote === "against",
    ) &&
    Array.isArray(value.rules) &&
    value.rules.every(
      (rule) =>
        record(rule) &&
        typeof rule.target === "string" &&
        typeof rule.summary === "string",
    )
  );
}
/** Scenes 3·4 subsidy state. Optional, same reason as above. */
function validSubsidy(value: unknown): boolean {
  return (
    record(value) &&
    integer(value.districtBudget) &&
    integer(value.returned) &&
    Array.isArray(value.applications) &&
    value.applications.every(
      (a) =>
        record(a) &&
        typeof a.id === "string" &&
        ["operating", "incentive"].includes(String(a.program)) &&
        typeof a.buildingId === "string" &&
        typeof a.buildingLabel === "string" &&
        typeof a.basis === "string" &&
        integer(a.spaces) &&
        integer(a.amount) &&
        ["submitted", "approved", "held", "rejected"].includes(
          String(a.status),
        ) &&
        typeof a.issued === "boolean" &&
        optionalText(a.reasonCode) &&
        optionalText(a.approvalId),
    )
  );
}
/** Scene 5 voucher payment request. Optional list, same reason as above. */
function validDisbursement(value: unknown): boolean {
  return (
    record(value) &&
    typeof value.id === "string" &&
    value.fund === "voucher" &&
    isPurpose(value.purpose) &&
    typeof value.purposeLabel === "string" &&
    typeof value.recipient === "string" &&
    typeof value.recipientLabel === "string" &&
    integer(value.amount) &&
    ["requested", "verified", "paid", "rejected"].includes(
      String(value.status),
    ) &&
    typeof value.serviceComplete === "boolean" &&
    Array.isArray(value.approvals) &&
    value.approvals.every(
      (role) => typeof role === "string" && role in labels,
    ) &&
    typeof value.proposalId === "string" &&
    optionalText(value.rejectedCode)
  );
}
const optionalText = (value: unknown) =>
  value === undefined || typeof value === "string";
/** Scene 6 entry fields are optional, so entries saved before them stay valid. */
function validEntryExtras(entry: Record<string, unknown>): boolean {
  const evidence = entry.evidence;
  const movements = entry.movements;
  return (
    (evidence === undefined ||
      (record(evidence) &&
        optionalText(evidence.proposalId) &&
        optionalText(evidence.districtApprovalId) &&
        optionalText(evidence.settlementId))) &&
    optionalText(entry.txHash) &&
    optionalText(entry.explorerUrl) &&
    (movements === undefined ||
      (Array.isArray(movements) &&
        movements.every(
          (m) =>
            record(m) &&
            ["general", "operating-voucher", "incentive-voucher"].includes(
              String(m.fund),
            ) &&
            ["deposit", "payment", "return"].includes(String(m.kind)) &&
            integer(m.amount),
        )))
  );
}
function validState(value: unknown): value is DemoState {
  if (
    !record(value) ||
    value.schema !== 1 ||
    !integer(value.revision) ||
    typeof value.now !== "string" ||
    !Number.isFinite(Date.parse(value.now)) ||
    !record(value.balances) ||
    !Array.isArray(value.entries)
  )
    return false;
  const balances = value.balances;
  if (
    !Object.keys(initialState().balances).every((key) => integer(balances[key]))
  )
    return false;
  if (
    value.settlement !== null &&
    (!record(value.settlement) ||
      typeof value.settlement.id !== "string" ||
      !integer(value.settlement.amount) ||
      typeof value.settlement.converted !== "boolean")
  )
    return false;
  const request = value.request;
  if (
    request !== null &&
    (!record(request) ||
      !Array.isArray(request.approvals) ||
      !request.approvals.every(
        (role) => typeof role === "string" && role in labels,
      ) ||
      !integer(request.amount) ||
      typeof request.id !== "string" ||
      typeof request.recipient !== "string" ||
      typeof request.serviceComplete !== "boolean" ||
      !["awaiting-approval", "ready", "paid"].includes(String(request.status)))
  )
    return false;
  if (value.proposal !== undefined && !validProposal(value.proposal))
    return false;
  if (value.subsidy !== undefined && !validSubsidy(value.subsidy)) return false;
  if (
    value.disbursements !== undefined &&
    !(
      Array.isArray(value.disbursements) &&
      value.disbursements.every(validDisbursement)
    )
  )
    return false;
  return value.entries.every(
    (entry) =>
      record(entry) &&
      typeof entry.id === "string" &&
      typeof entry.title === "string" &&
      typeof entry.reason === "string" &&
      typeof entry.code === "string" &&
      typeof entry.at === "string" &&
      typeof entry.actor === "string" &&
      entry.actor in labels &&
      entry.source === "mock" &&
      ["posted", "rejected"].includes(String(entry.status)) &&
      typeof entry.balanceUnchanged === "boolean" &&
      integer(entry.amount) &&
      [
        "general",
        "operating-voucher",
        "incentive-voucher",
        "wholesale",
      ].includes(String(entry.fund)) &&
      Array.isArray(entry.refs) &&
      entry.refs.every((ref) => typeof ref === "string") &&
      validEntryExtras(entry) &&
      (entry.legs === undefined ||
        (Array.isArray(entry.legs) &&
          entry.legs.every(
            (leg) =>
              record(leg) &&
              typeof leg.from === "string" &&
              typeof leg.to === "string" &&
              integer(leg.amount),
          ))),
  );
}
/** Single browser tab queue + Web Locks across tabs. Replace this class with an API adapter. */
export class MockDemoService implements DemoService {
  private queue: Promise<unknown> = Promise.resolve();
  async load(): Promise<DemoState> {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return initialState();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(
        "저장한 시연 데이터를 읽을 수 없어요. 새 시연을 시작하세요.",
      );
    }
    if (!validState(parsed))
      throw new Error(
        "저장한 시연 데이터를 읽을 수 없어요. 새 시연을 시작하세요.",
      );
    return parsed;
  }
  execute(role: Role, command: Command): Promise<Result> {
    const run = async () => {
      const result = transition(await this.load(), role, command);
      window.localStorage.setItem(KEY, JSON.stringify(result.state));
      window.dispatchEvent(new Event(DEMO_STATE_CHANGED));
      return result;
    };
    const task = this.queue.then(async (): Promise<Result> =>
      navigator.locks ? await navigator.locks.request(KEY, run) : await run(),
    );
    this.queue = task.catch(() => undefined);
    return task;
  }
  async newSession(): Promise<DemoState> {
    const run = () => {
      const state = initialState();
      window.localStorage.setItem(KEY, JSON.stringify(state));
      window.dispatchEvent(new Event(DEMO_STATE_CHANGED));
      return state;
    };
    const task = this.queue.then(() =>
      navigator.locks ? navigator.locks.request(KEY, run) : run(),
    );
    this.queue = task.catch(() => undefined);
    return task;
  }
}
