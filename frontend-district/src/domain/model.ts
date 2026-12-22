import { parkingSettlement } from "./settlement.ts";
/** Pure mock policy engine. This is neither an API nor an authorization boundary. */
export type Role =
  | "representative"
  | "resident-101"
  | "resident-102"
  | "platform"
  | "bank-a"
  | "bank-b"
  | "central-bank"
  | "district"
  | "vendor"
  | "operator"
  | "observer";
export type Fund =
  "general" | "operating-voucher" | "incentive-voucher" | "wholesale";
export type Source = "mock";
export type TransactionStatus = "posted" | "rejected";
export type RequestStatus = "awaiting-approval" | "ready" | "paid";
export type Reason =
  | "OK"
  | "FORBIDDEN_ROLE"
  | "DUPLICATE_SETTLEMENT"
  | "SETTLEMENT_MISSING"
  | "ALREADY_CONVERTED"
  | "INVALID_AMOUNT"
  | "UNREGISTERED_RECIPIENT"
  | "MONTHLY_LIMIT"
  | "INSUFFICIENT_BALANCE"
  | "REQUEST_EXISTS"
  | "REQUEST_MISSING"
  | "ALREADY_PAID"
  | "SERVICE_INCOMPLETE"
  | "APPROVALS_MISSING"
  | "DUPLICATE_APPROVAL"
  | "SETTLEMENT_FAILED"
  | "INVALID_TIME";
export interface Conditions {
  recipient: string;
  monthlyLimit: number;
  requiredApprovals: number;
  serviceRequired: boolean;
  fund: Fund;
  purpose: "cleaning";
}
export interface Balances {
  buildingGeneral: number;
  operatingVoucher: number;
  incentiveVoucher: number;
  vendorGeneral: number;
  bankAWholesale: number;
  bankBWholesale: number;
  wholesaleIssued: number;
}
export interface PaymentRequest {
  id: string;
  amount: number;
  recipient: string;
  purpose: "cleaning";
  status: RequestStatus;
  serviceComplete: boolean;
  approvals: Role[];
  proposalId: string;
  settlementId: string;
}
export interface Entry {
  id: string;
  at: string;
  title: string;
  status: TransactionStatus;
  code: Reason;
  reason: string;
  actor: Role;
  amount: number;
  fund: Fund;
  source: Source;
  balanceUnchanged: boolean;
  refs: string[];
  legs?: { from: string; to: string; amount: number; fund: Fund }[];
}
export interface DemoState {
  schema: 1;
  revision: number;
  now: string;
  settlement: { id: string; amount: number; converted: boolean } | null;
  request: PaymentRequest | null;
  balances: Balances;
  entries: Entry[];
}
export type Command =
  | { type: "submit-settlement"; settlementId: string }
  | { type: "convert" }
  | { type: "request"; amount: number; recipient: string }
  | { type: "confirm-service" }
  | { type: "approve" }
  | { type: "settle"; simulateFailure?: boolean }
  | { type: "set-time"; date: string };
export interface Result {
  ok: boolean;
  code: Reason;
  message: string;
  state: DemoState;
}
export const money = (amount: number) =>
  new Intl.NumberFormat("ko-KR").format(amount) + "원";
export const policy: Conditions = {
  recipient: "vendor-cleaning",
  monthlyLimit: 80_000,
  requiredApprovals: 2,
  serviceRequired: true,
  fund: "general",
  purpose: "cleaning",
};
export const labels: Record<Role, string> = {
  representative: "건물 대표",
  "resident-101": "거주민 101호",
  "resident-102": "거주민 102호",
  platform: "외부 플랫폼",
  "bank-a": "은행 A",
  "bank-b": "은행 B",
  "central-bank": "한국은행 역할",
  district: "구청",
  vendor: "업체",
  operator: "시연 운영",
  observer: "하나금융TI 콘솔",
};
export const fundLabels: Record<Fund, string> = {
  general: "일반 예금토큰",
  "operating-voucher": "운영보전금",
  "incentive-voucher": "과태료 연계 인센티브",
  wholesale: "기관용 디지털화폐",
};
export function initialState(): DemoState {
  return {
    schema: 1,
    revision: 0,
    now: "2026-10-31T09:00:00+09:00",
    settlement: null,
    request: null,
    balances: {
      buildingGeneral: 0,
      operatingVoucher: 0,
      incentiveVoucher: 0,
      vendorGeneral: 0,
      bankAWholesale: 500_000,
      bankBWholesale: 500_000,
      wholesaleIssued: 1_000_000,
    },
    entries: [],
  };
}
const permitted: Record<Command["type"], Role[]> = {
  "submit-settlement": ["platform"],
  convert: ["bank-a"],
  request: ["representative"],
  "confirm-service": ["resident-101", "resident-102"],
  approve: ["resident-101", "resident-102"],
  settle: ["bank-a"],
  "set-time": ["operator"],
};
/** Apply to a clone and commit once. Failures only append an audit event; no monetary fields change. */
export function transition(
  previous: DemoState,
  role: Role,
  command: Command,
): Result {
  const state = structuredClone(previous);
  let amount = 0;
  const refs = [
    "AG-2026-10-001",
    ...(state.settlement ? [state.settlement.id] : []),
    ...(state.request ? [state.request.id] : []),
  ];
  const record = (
    ok: boolean,
    code: Reason,
    message: string,
    title: string,
    legs?: Entry["legs"],
  ): Result => {
    state.revision++;
    state.entries.unshift({
      id: `DEMO-${String(state.revision).padStart(4, "0")}`,
      at: state.now,
      title,
      status: ok ? "posted" : "rejected",
      code,
      reason: message,
      actor: role,
      amount,
      fund: "general",
      source: "mock",
      balanceUnchanged: !ok || !legs?.length,
      refs,
      legs,
    });
    return { ok, code, message, state };
  };
  const reject = (code: Reason, message: string) =>
    record(false, code, message, "요청 거부");
  if (!permitted[command.type].includes(role))
    return reject(
      "FORBIDDEN_ROLE",
      "이 역할에는 실행 권한이 없어요. 잔액은 바뀌지 않았어요.",
    );
  switch (command.type) {
    case "submit-settlement": {
      if (state.settlement)
        return reject(
          "DUPLICATE_SETTLEMENT",
          "이미 정산을 제출했어요. 중복 입금은 처리하지 않아요.",
        );
      if (command.settlementId !== parkingSettlement.id)
        return reject(
          "SETTLEMENT_MISSING",
          "이 시연에 등록된 정산 ID가 아니에요.",
        );
      state.settlement = {
        id: command.settlementId,
        amount: parkingSettlement.buildingShare,
        converted: false,
      };
      refs.push(command.settlementId);
      return record(
        true,
        "OK",
        "확정 정산을 제출했어요. 은행 A에서 계좌 입금 확인 후 전환하세요.",
        "정산 제출",
      );
    }
    case "convert": {
      if (!state.settlement)
        return reject(
          "SETTLEMENT_MISSING",
          "외부 플랫폼의 정산 제출이 필요해요.",
        );
      if (state.settlement.converted)
        return reject("ALREADY_CONVERTED", "이미 전환한 정산이에요.");
      amount = state.settlement.amount;
      state.balances.buildingGeneral += amount;
      state.settlement.converted = true;
      return record(
        true,
        "OK",
        "계좌 입금을 모의 확인하고 일반 예금토큰으로 전환했어요.",
        "주차 수익 입금 후 전환",
        [
          {
            from: "건물 계좌(모의)",
            to: "건물 일반 예금토큰",
            amount,
            fund: "general",
          },
        ],
      );
    }
    case "request": {
      amount = command.amount;
      if (!Number.isSafeInteger(amount) || amount <= 0)
        return reject("INVALID_AMOUNT", "금액은 1원 이상의 정수로 입력하세요.");
      if (command.recipient !== policy.recipient)
        return reject(
          "UNREGISTERED_RECIPIENT",
          "안건에 등록되지 않은 수취인이에요.",
        );
      const spent = state.entries
        .filter(
          (e) => e.title === "청소비 은행 간 결제" && e.status === "posted",
        )
        .reduce((sum, e) => sum + e.amount, 0);
      if (amount + spent > policy.monthlyLimit)
        return reject("MONTHLY_LIMIT", "청소비 월 한도 80,000원을 넘었어요.");
      if (
        !state.settlement?.converted ||
        amount > state.balances.buildingGeneral
      )
        return reject(
          "INSUFFICIENT_BALANCE",
          "전환된 일반 예금토큰 잔액이 부족해요.",
        );
      if (state.request && state.request.status !== "paid")
        return reject("REQUEST_EXISTS", "진행 중인 지급 요청이 있어요.");
      state.request = {
        id: `PAY-${String(state.revision + 1).padStart(4, "0")}`,
        amount,
        recipient: command.recipient,
        purpose: "cleaning",
        status: "awaiting-approval",
        serviceComplete: false,
        approvals: [],
        proposalId: "AG-2026-10-001",
        settlementId: state.settlement.id,
      };
      refs.push(state.request.id);
      return record(
        true,
        "OK",
        "청소비 지급을 요청했어요. 용역 완료 확인과 주민 2인 승인이 필요해요.",
        "청소비 지급 요청",
      );
    }
    case "confirm-service":
    case "approve":
    case "settle": {
      const request = state.request;
      if (!request)
        return reject(
          "REQUEST_MISSING",
          "먼저 건물 대표가 지급을 요청해야 해요.",
        );
      amount = request.amount;
      if (request.status === "paid")
        return reject("ALREADY_PAID", "이미 지급한 요청이에요.");
      if (command.type === "confirm-service") {
        if (request.serviceComplete)
          return reject("DUPLICATE_APPROVAL", "이미 용역 완료를 확인했어요.");
        request.serviceComplete = true;
      } else if (command.type === "approve") {
        if (!request.serviceComplete)
          return reject("SERVICE_INCOMPLETE", "용역 완료를 먼저 확인하세요.");
        if (request.approvals.includes(role))
          return reject(
            "DUPLICATE_APPROVAL",
            "이 주민은 이미 승인했어요. 다른 주민의 승인이 필요해요.",
          );
        request.approvals.push(role);
      } else {
        if (!request.serviceComplete)
          return reject(
            "SERVICE_INCOMPLETE",
            "용역 완료 확인이 없어 지급할 수 없어요.",
          );
        if (request.approvals.length < policy.requiredApprovals)
          return reject("APPROVALS_MISSING", "주민 2인의 승인이 필요해요.");
        if (request.recipient !== policy.recipient)
          return reject("UNREGISTERED_RECIPIENT", "등록된 수취인이 아니에요.");
        if (request.amount > policy.monthlyLimit)
          return reject("MONTHLY_LIMIT", "청소비 월 한도를 넘었어요.");
        if (
          state.balances.buildingGeneral < amount ||
          state.balances.bankAWholesale < amount
        )
          return reject(
            "INSUFFICIENT_BALANCE",
            "결제에 필요한 잔액이 부족해요.",
          );
        if (command.simulateFailure)
          return reject(
            "SETTLEMENT_FAILED",
            "모의 결제 장애가 발생했어요. 모든 잔액을 유지했어요. 같은 요청으로 다시 시도하세요.",
          );
        state.balances.buildingGeneral -= amount;
        state.balances.bankAWholesale -= amount;
        state.balances.bankBWholesale += amount;
        state.balances.vendorGeneral += amount;
        request.status = "paid";
        return record(
          true,
          "OK",
          `청소 업체에 ${money(amount)} 지급을 완료했어요. 은행 A 상환·기관용 화폐 결제·은행 B 발행을 함께 모사했어요.`,
          "청소비 은행 간 결제",
          [
            {
              from: "건물 일반 예금토큰",
              to: "은행 A 상환",
              amount,
              fund: "general",
            },
            { from: "은행 A", to: "은행 B", amount, fund: "wholesale" },
            {
              from: "은행 B 발행",
              to: "청소 업체 일반 예금토큰",
              amount,
              fund: "general",
            },
          ],
        );
      }
      request.status =
        request.serviceComplete &&
        request.approvals.length >= policy.requiredApprovals
          ? "ready"
          : "awaiting-approval";
      return record(
        true,
        "OK",
        command.type === "approve"
          ? "주민 승인을 기록했어요. 지급 조건을 모두 충족하면 은행 A에서 결제하세요."
          : "용역 완료를 확인했어요. 주민 승인을 진행하세요.",
        command.type === "approve" ? "주민 지급 승인" : "용역 완료 확인",
      );
    }
    case "set-time": {
      if (!["2026-10-31", "2027-01-01"].includes(command.date))
        return reject("INVALID_TIME", "시연에 등록된 날짜를 선택하세요.");
      state.now = `${command.date}T09:00:00+09:00`;
      return record(
        true,
        "OK",
        "시연 시간만 바꿨어요. 운영보전금 지급·자동 반납은 아직 구현하지 않았어요.",
        "시연 시간 변경",
      );
    }
  }
}
export function progress(state: DemoState): number {
  if (state.request?.status === "paid") return 5;
  if (state.request?.status === "ready") return 4;
  if (state.request) return 3;
  if (state.settlement?.converted) return 2;
  if (state.settlement) return 1;
  return 0;
}
export function financialEntries(state: DemoState) {
  return state.entries.filter((e) => e.status === "posted" && e.legs?.length);
}
export function interbankSummary(state: DemoState) {
  const legs = financialEntries(state).flatMap((entry) =>
    (entry.legs ?? []).filter((leg) => leg.fund === "wholesale"),
  );
  return {
    count: legs.length,
    amount: legs.reduce((total, leg) => total + leg.amount, 0),
  };
}
