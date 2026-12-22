import {
  initialState,
  labels,
  transition,
  type Command,
  type DemoState,
  type Result,
  type Role,
} from "../domain/model.ts";
export interface DemoService {
  load(): Promise<DemoState>;
  execute(role: Role, command: Command): Promise<Result>;
  newSession(): Promise<DemoState>;
}
const KEY = "hanaro-demo-v1";
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const integer = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) >= 0;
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
      return state;
    };
    const task = this.queue.then(() =>
      navigator.locks ? navigator.locks.request(KEY, run) : run(),
    );
    this.queue = task.catch(() => undefined);
    return task;
  }
}
