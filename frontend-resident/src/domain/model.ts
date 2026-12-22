import { parkingSettlement } from "./settlement.ts";
import {
  governancePolicy,
  proposalDraft,
  seededVotes,
  type VoteChoice,
} from "./governance.ts";
export type { VoteChoice } from "./governance.ts";
import {
  approvalsFor,
  disbursementPurposes,
  isPurpose,
  purposeAllowed,
  voucherExpired,
  returnMovements,
  voucherMovements,
  voucherPolicy,
  voucherRecipients,
  voucherSplit,
  voucherTotal,
  type DisbursementPurpose,
} from "./disbursement.ts";
import {
  approvalIdFor,
  openRecordApplications,
  programFund,
  programLabel,
  reviewFailure,
  subsidyPolicy,
  subsidyStateOf,
  usageRecordApplications,
  type SubsidyState,
} from "./subsidy.ts";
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
  | "INVALID_TIME"
  | "PROPOSAL_EXISTS"
  | "INVALID_TERMS"
  | "PROPOSAL_MISSING"
  | "VOTING_CLOSED"
  | "DUPLICATE_VOTE"
  | "INVALID_VOTE"
  | "ALREADY_CLOSED"
  | "INVALID_FUND"
  | "INVALID_PURPOSE"
  | "PURPOSE_NOT_ALLOWED"
  | "VOUCHER_EXPIRED"
  | "REQUEST_REJECTED"
  | "DUPLICATE_SUBMISSION"
  | "APPLICATION_MISSING"
  | "ALREADY_REVIEWED"
  | "MIN_OPEN_NOT_MET"
  | "USAGE_BELOW_THRESHOLD"
  | "NOT_APPROVED"
  | "ALREADY_ISSUED"
  | "BUDGET_INSUFFICIENT"
  | "VOUCHER_NOT_EXPIRED"
  | "NOTHING_TO_RETURN"
  | "RULES_MISSING";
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
  /** Scene 6 evidence numbers. Optional so older saved entries still load. */
  evidence?: Evidence;
  /** Chain transaction hash. For now the internal entry ID. */
  txHash?: string;
  /** Block explorer link. Empty until a chain is connected. */
  explorerUrl?: string;
  /** Building wallet movements by fund, for the per-fund ledger. */
  movements?: Movement[];
}
export interface Evidence {
  proposalId?: string;
  districtApprovalId?: string;
  settlementId?: string;
}
export type BuildingFund = Exclude<Fund, "wholesale">;
export type MovementKind = "deposit" | "payment" | "return";
export interface Movement {
  fund: BuildingFund;
  kind: MovementKind;
  amount: number;
}
export interface ProposalTerms {
  openSpaces: number;
  openHours: string;
  monthlyFee: number;
  recipient: string;
  recipientLabel: string;
  monthlyLimit: number;
  requiredApprovals: number;
  supportMethod: "operating-voucher";
  subsidyUse: string;
}
export interface RegisteredRule {
  target: string;
  summary: string;
}
export type ProposalStatus = "voting" | "passed" | "rejected";
export interface Proposal {
  id: string;
  title: string;
  status: ProposalStatus;
  opensAt: string;
  closesAt: string;
  /** 시연 설정값: minimum "for" votes to pass. */
  passThreshold: number;
  passRuleLabel: string;
  terms: ProposalTerms;
  /** Household number → vote. null means not voted. */
  votes: Record<string, VoteChoice | null>;
  /** Filled when the proposal passes. */
  rules: RegisteredRule[];
}
export interface DemoState {
  schema: 1;
  revision: number;
  now: string;
  settlement: { id: string; amount: number; converted: boolean } | null;
  request: PaymentRequest | null;
  balances: Balances;
  entries: Entry[];
  /** Scene 1. Optional so states saved before scene 1 still load under schema 1. */
  proposal?: Proposal;
  /** Scene 5 voucher payment requests. Optional for the same reason. */
  disbursements?: Disbursement[];
  /** Scenes 3·4 subsidies and district budget. Optional for the same reason. */
  subsidy?: SubsidyState;
}
/** Spending status, requirements 6.2: REQUESTED → VERIFIED → PAID / REJECTED. */
export type DisbursementStatus = "requested" | "verified" | "paid" | "rejected";
export interface Disbursement {
  id: string;
  fund: "voucher";
  purpose: DisbursementPurpose;
  purposeLabel: string;
  recipient: string;
  recipientLabel: string;
  amount: number;
  status: DisbursementStatus;
  serviceComplete: boolean;
  approvals: Role[];
  proposalId: string;
  /** Set when execution rejects the request for good (scope or expiry). */
  rejectedCode?: Reason;
}
export type Command =
  | { type: "submit-settlement"; settlementId: string }
  | { type: "convert" }
  | { type: "request"; amount: number; recipient: string }
  /** Without requestId (or with the cleaning request's ID) these act on scene 2. */
  | { type: "confirm-service"; requestId?: string }
  | { type: "approve"; requestId?: string }
  | { type: "settle"; simulateFailure?: boolean }
  | { type: "set-time"; date: string }
  | { type: "register-proposal"; terms?: ProposalTerms }
  | { type: "cast-vote"; proposalId: string; choice: VoteChoice }
  | { type: "close-proposal"; proposalId: string }
  | {
      type: "request-disbursement";
      fund: "voucher";
      purpose: DisbursementPurpose;
      recipient: string;
      amount: number;
    }
  | {
      type: "execute-disbursement";
      requestId: string;
      simulateFailure?: boolean;
    }
  | { type: "submit-open-records" }
  | { type: "submit-usage-records" }
  | { type: "review-subsidy"; applicationId: string }
  | { type: "issue-voucher"; applicationId: string }
  | { type: "return-expired-vouchers" };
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
  observer: "조회 전용",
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
  "register-proposal": ["representative"],
  "cast-vote": ["resident-101", "resident-102"],
  "close-proposal": ["representative"],
  "request-disbursement": ["representative"],
  "execute-disbursement": ["bank-a"],
  "submit-open-records": ["platform"],
  "submit-usage-records": ["platform"],
  "review-subsidy": ["district"],
  "issue-voucher": ["bank-a"],
  // District reclaims expired vouchers. The demo operator only changes time (no money).
  "return-expired-vouchers": ["district"],
};
/** Default terms: proposal fixture plus the cleaning payment policy. */
export function draftTerms(): ProposalTerms {
  return {
    openSpaces: proposalDraft.openSpaces,
    openHours: proposalDraft.openHours,
    monthlyFee: proposalDraft.monthlyFee,
    recipient: proposalDraft.recipient,
    recipientLabel: proposalDraft.recipientLabel,
    monthlyLimit: policy.monthlyLimit,
    requiredApprovals: policy.requiredApprovals,
    supportMethod: proposalDraft.supportMethod,
    subsidyUse: proposalDraft.subsidyUse,
  };
}
/**
 * Payment rules registered by a passed proposal (scene 1 step 3, GOV-02·03):
 * recipient, monthly limit and approvals. null before the proposal passes.
 */
export function passedRules(state: DemoState): ProposalTerms | null {
  return state.proposal?.status === "passed" ? state.proposal.terms : null;
}
export function validTerms(terms: unknown): terms is ProposalTerms {
  if (typeof terms !== "object" || terms === null) return false;
  const t = terms as Record<string, unknown>;
  const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;
  const text = (v: unknown) => typeof v === "string" && v.trim() !== "";
  return (
    count(t.openSpaces) &&
    count(t.monthlyFee) &&
    count(t.monthlyLimit) &&
    count(t.requiredApprovals) &&
    text(t.openHours) &&
    text(t.recipient) &&
    text(t.recipientLabel) &&
    text(t.subsidyUse) &&
    t.supportMethod === "operating-voucher"
  );
}
export function voteTally(proposal: Proposal) {
  const votes = Object.values(proposal.votes);
  const yes = votes.filter((v) => v === "for").length;
  const no = votes.filter((v) => v === "against").length;
  return {
    for: yes,
    against: no,
    notVoted: votes.length - yes - no,
    households: votes.length,
  };
}
/** Rules registered when the proposal passes (scenario scene 1, step 3). */
export function rulesFor(terms: ProposalTerms): RegisteredRule[] {
  return [
    {
      target: "외부 플랫폼 등록 정보",
      summary: `${terms.openSpaces}면 개방 · ${terms.openHours} · 월정액 ${money(terms.monthlyFee)}`,
    },
    {
      target: "건물 공용 지갑 · 주민 승인 규칙",
      summary: `${terms.recipientLabel} · 월 한도 ${money(terms.monthlyLimit)} · 주민 ${terms.requiredApprovals}인 승인 · 용역 완료 확인`,
    },
    {
      target: "구청 접수",
      summary: `지원 방식 ${fundLabels[terms.supportMethod]} · 사용처 ${terms.subsidyUse}(구청 허용 범위 안)`,
    },
  ];
}
const DAY = 86_400_000;
const KST = 9 * 3_600_000;
function addDays(at: string, days: number) {
  const shifted = new Date(Date.parse(at) + days * DAY + KST);
  return `${shifted.toISOString().slice(0, 19)}+09:00`;
}
const householdOf = (role: Role) => role.replace("resident-", "");
/** Apply to a clone and commit once. Failures only append an audit event; no monetary fields change. */
export function transition(
  previous: DemoState,
  role: Role,
  command: Command,
): Result {
  const state = structuredClone(previous);
  let amount = 0;
  // The fund this entry moves or tried to move (was hard-coded "general" in record).
  let fund: Fund = "general";
  const evidence: Evidence = {
    proposalId: state.proposal?.id ?? parkingSettlement.proposalId,
    ...(state.settlement ? { settlementId: state.settlement.id } : {}),
  };
  let movements: Movement[] | undefined;
  // Rules from the passed proposal; the fixed policy is only a fallback.
  const rules = passedRules(state);
  const needed = rules?.requiredApprovals ?? policy.requiredApprovals;
  // Scene 5: mark the entry as a voucher payment with its district approvals.
  const markVoucher = (value: number) => {
    const split = voucherSplit(state.balances, value);
    fund =
      split.operating === 0 && state.balances.incentiveVoucher > 0
        ? "incentive-voucher"
        : "operating-voucher";
    // Only vouchers that actually cover the amount count as evidence.
    const approvals = approvalsFor({
      operating: split.operating,
      incentive: Math.min(split.incentive, state.balances.incentiveVoucher),
    });
    if (approvals) evidence.districtApprovalId = approvals;
    delete evidence.settlementId;
    return split;
  };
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
    const id = `DEMO-${String(state.revision).padStart(4, "0")}`;
    state.entries.unshift({
      id,
      at: state.now,
      title,
      status: ok ? "posted" : "rejected",
      code,
      reason: message,
      actor: role,
      amount,
      fund,
      source: "mock",
      balanceUnchanged: !ok || !legs?.length,
      refs,
      legs,
      evidence,
      // Placeholder until a chain is connected: the internal ID, no explorer link.
      txHash: id,
      ...(ok && movements ? { movements } : {}),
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
      movements = [{ fund: "general", kind: "deposit", amount }];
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
      if (!rules)
        return reject(
          "RULES_MISSING",
          "가결된 지급 규칙이 없어요. 안건이 가결된 뒤 요청하세요.",
        );
      if (!Number.isSafeInteger(amount) || amount <= 0)
        return reject("INVALID_AMOUNT", "금액은 1원 이상의 정수로 입력하세요.");
      if (command.recipient !== rules.recipient)
        return reject(
          "UNREGISTERED_RECIPIENT",
          "안건에 등록되지 않은 수취인이에요.",
        );
      const spent = state.entries
        .filter(
          (e) => e.title === "청소비 은행 간 결제" && e.status === "posted",
        )
        .reduce((sum, e) => sum + e.amount, 0);
      if (amount + spent > rules.monthlyLimit)
        return reject(
          "MONTHLY_LIMIT",
          `청소비 월 한도 ${money(rules.monthlyLimit)}을 넘었어요.`,
        );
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
      // Scene 5: a requestId other than the cleaning request targets a voucher payment.
      if (
        command.type !== "settle" &&
        command.requestId !== undefined &&
        command.requestId !== state.request?.id
      ) {
        const d = state.disbursements?.find((x) => x.id === command.requestId);
        if (!d) return reject("REQUEST_MISSING", "해당 지급 요청이 없어요.");
        amount = d.amount;
        markVoucher(d.amount);
        refs.push(d.id);
        if (d.status === "paid")
          return reject("ALREADY_PAID", "이미 지급한 요청이에요.");
        if (d.status === "rejected")
          return reject("REQUEST_REJECTED", "이미 거부된 요청이에요.");
        if (command.type === "confirm-service") {
          if (d.serviceComplete)
            return reject("DUPLICATE_APPROVAL", "이미 용역 완료를 확인했어요.");
          d.serviceComplete = true;
        } else {
          if (!d.serviceComplete)
            return reject("SERVICE_INCOMPLETE", "용역 완료를 먼저 확인하세요.");
          if (d.approvals.includes(role))
            return reject(
              "DUPLICATE_APPROVAL",
              "이 주민은 이미 승인했어요. 다른 주민의 승인이 필요해요.",
            );
          d.approvals.push(role);
        }
        d.status =
          d.serviceComplete && d.approvals.length >= needed
            ? "verified"
            : "requested";
        return record(
          true,
          "OK",
          command.type === "approve"
            ? "주민 승인을 기록했어요. 조건을 모두 충족하면 은행 A에서 실행하세요."
            : "용역 완료를 확인했어요. 주민 승인을 진행하세요.",
          `${d.purposeLabel} ${command.type === "approve" ? "주민 지급 승인" : "용역 완료 확인"}`,
        );
      }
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
        if (request.approvals.length < needed)
          return reject("APPROVALS_MISSING", `주민 ${needed}인의 승인이 필요해요.`);
        if (request.recipient !== (rules ?? policy).recipient)
          return reject("UNREGISTERED_RECIPIENT", "등록된 수취인이 아니에요.");
        if (request.amount > (rules ?? policy).monthlyLimit)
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
        movements = [{ fund: "general", kind: "payment", amount }];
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
        request.approvals.length >= needed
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
        "시연 시간만 바꿨어요. 자금은 움직이지 않아요. 기한이 지난 운영보전금은 구청 화면에서 반납 처리하세요.",
        "시연 시간 변경",
      );
    }
    case "register-proposal": {
      if (state.proposal)
        return reject(
          "PROPOSAL_EXISTS",
          "이미 등록한 안건이 있어요. 이 시연에서는 안건을 하나만 다뤄요.",
        );
      const terms = command.terms ?? draftTerms();
      if (!validTerms(terms))
        return reject(
          "INVALID_TERMS",
          "안건 조건을 확인하세요. 면수·금액·인원은 1 이상의 정수여야 해요.",
        );
      state.proposal = {
        id: proposalDraft.id,
        title: proposalDraft.title,
        status: "voting",
        opensAt: state.now,
        closesAt: addDays(state.now, governancePolicy.votingDays),
        passThreshold: governancePolicy.passThreshold,
        passRuleLabel: governancePolicy.passRuleLabel,
        terms: { ...terms },
        votes: { ...seededVotes },
        rules: [],
      };
      return record(
        true,
        "OK",
        "안건을 등록했어요. 주민 투표를 진행하세요.",
        "안건 등록",
      );
    }
    case "cast-vote": {
      const proposal = state.proposal;
      if (!proposal || proposal.id !== command.proposalId)
        return reject("PROPOSAL_MISSING", "투표할 안건이 없어요.");
      if (
        proposal.status !== "voting" ||
        Date.parse(state.now) > Date.parse(proposal.closesAt)
      )
        return reject("VOTING_CLOSED", "투표가 마감된 안건이에요.");
      if (command.choice !== "for" && command.choice !== "against")
        return reject("INVALID_VOTE", "찬성 또는 반대를 선택하세요.");
      const household = householdOf(role);
      if (proposal.votes[household] !== null)
        return reject(
          "DUPLICATE_VOTE",
          "이 세대는 이미 투표했어요. 한 세대는 한 번만 투표해요.",
        );
      proposal.votes[household] = command.choice;
      return record(
        true,
        "OK",
        `${household}호 ${command.choice === "for" ? "찬성" : "반대"} 투표를 기록했어요.`,
        "주민 투표",
      );
    }
    case "close-proposal": {
      const proposal = state.proposal;
      if (!proposal || proposal.id !== command.proposalId)
        return reject("PROPOSAL_MISSING", "마감할 안건이 없어요.");
      if (proposal.status !== "voting")
        return reject("ALREADY_CLOSED", "이미 마감한 안건이에요.");
      const passed = voteTally(proposal).for >= proposal.passThreshold;
      proposal.status = passed ? "passed" : "rejected";
      if (passed) proposal.rules = rulesFor(proposal.terms);
      return record(
        true,
        "OK",
        passed
          ? "가결됐어요. 개방 조건·지급 규칙·지원 방식을 등록했어요."
          : "부결됐어요. 규칙을 등록하지 않았어요.",
        passed ? "안건 마감 · 가결" : "안건 마감 · 부결",
      );
    }
    case "request-disbursement": {
      amount = command.amount;
      markVoucher(Number.isSafeInteger(amount) && amount > 0 ? amount : 0);
      if (command.fund !== "voucher")
        return reject("INVALID_FUND", "이 요청은 운영보전금으로만 할 수 있어요.");
      if (!isPurpose(command.purpose))
        return reject("INVALID_PURPOSE", "등록된 사용처를 선택하세요.");
      if (!Number.isSafeInteger(amount) || amount <= 0)
        return reject("INVALID_AMOUNT", "금액은 1원 이상의 정수로 입력하세요.");
      if (!(command.recipient in voucherRecipients))
        return reject("UNREGISTERED_RECIPIENT", "등록되지 않은 수취인이에요.");
      if (voucherExpired(state.now))
        return reject(
          "VOUCHER_EXPIRED",
          `운영보전금 사용 기한(${voucherPolicy.expiresLabel})이 지나 지급을 요청할 수 없어요.`,
        );
      if (amount > voucherTotal(state.balances))
        return reject(
          "INSUFFICIENT_BALANCE",
          "운영보전금 잔액이 부족해요. 운영보전금은 구청 지원금·인센티브 지급 후 생겨요.",
        );
      if (
        state.disbursements?.some(
          (d) => d.status === "requested" || d.status === "verified",
        )
      )
        return reject("REQUEST_EXISTS", "진행 중인 운영보전금 지급 요청이 있어요.");
      const purpose = disbursementPurposes[command.purpose];
      const id = `DSB-${String(state.revision + 1).padStart(4, "0")}`;
      state.disbursements = [
        ...(state.disbursements ?? []),
        {
          id,
          fund: "voucher",
          purpose: command.purpose,
          purposeLabel: purpose.label,
          recipient: command.recipient,
          recipientLabel: voucherRecipients[command.recipient],
          amount,
          status: "requested",
          serviceComplete: false,
          approvals: [],
          proposalId: evidence.proposalId ?? parkingSettlement.proposalId,
        },
      ];
      refs.push(id);
      return record(
        true,
        "OK",
        `${purpose.label} 지급을 요청했어요. 용역 완료 확인과 주민 ${needed}인 승인이 필요해요.`,
        `${purpose.label} 지급 요청`,
      );
    }
    case "execute-disbursement": {
      const d = state.disbursements?.find((x) => x.id === command.requestId);
      if (!d) return reject("REQUEST_MISSING", "해당 지급 요청이 없어요.");
      amount = d.amount;
      const split = markVoucher(d.amount);
      refs.push(d.id);
      if (d.status === "paid")
        return reject("ALREADY_PAID", "이미 지급한 요청이에요.");
      if (d.status === "rejected")
        return reject("REQUEST_REJECTED", "이미 거부된 요청이에요.");
      if (!d.serviceComplete)
        return reject(
          "SERVICE_INCOMPLETE",
          "용역 완료 확인이 없어 지급할 수 없어요.",
        );
      if (d.approvals.length < needed)
        return reject("APPROVALS_MISSING", `주민 ${needed}인의 승인이 필요해요.`);
      // District conditions. These reject the request for good, even with resident approval.
      if (!purposeAllowed(d.purpose)) {
        d.status = "rejected";
        d.rejectedCode = "PURPOSE_NOT_ALLOWED";
        return reject(
          "PURPOSE_NOT_ALLOWED",
          `허용 범위 밖 사용처예요. 구청 조건은 '${voucherPolicy.allowedScope}'이에요. 잔액은 바뀌지 않았어요.`,
        );
      }
      if (voucherExpired(state.now)) {
        d.status = "rejected";
        d.rejectedCode = "VOUCHER_EXPIRED";
        return reject(
          "VOUCHER_EXPIRED",
          `운영보전금 사용 기한(${voucherPolicy.expiresLabel})이 지났어요. 잔액은 바뀌지 않았어요.`,
        );
      }
      if (!(d.recipient in voucherRecipients))
        return reject("UNREGISTERED_RECIPIENT", "등록된 수취인이 아니에요.");
      if (
        voucherTotal(state.balances) < amount ||
        state.balances.bankAWholesale < amount
      )
        return reject("INSUFFICIENT_BALANCE", "결제에 필요한 잔액이 부족해요.");
      if (command.simulateFailure)
        return reject(
          "SETTLEMENT_FAILED",
          "모의 결제 장애가 발생했어요. 모든 잔액을 유지했어요. 같은 요청으로 다시 시도하세요.",
        );
      // Same structure as settle: redeem at bank A, wholesale A→B, issue at bank B.
      state.balances.operatingVoucher -= split.operating;
      state.balances.incentiveVoucher -= split.incentive;
      state.balances.bankAWholesale -= amount;
      state.balances.bankBWholesale += amount;
      state.balances.vendorGeneral += amount;
      d.status = "paid";
      movements = voucherMovements(split);
      return record(
        true,
        "OK",
        `${d.recipientLabel}에 ${money(amount)} 지급을 완료했어요. 운영보전금 ${money(split.operating)}, 인센티브 ${money(split.incentive)} 순으로 사용했어요.`,
        `${d.purposeLabel} 은행 간 결제`,
        [
          ...movements.map((m) => ({
            from: `건물 ${fundLabels[m.fund]}`,
            to: "은행 A 상환",
            amount: m.amount,
            fund: m.fund as Fund,
          })),
          { from: "은행 A", to: "은행 B", amount, fund: "wholesale" },
          {
            from: "은행 B 발행",
            to: `${d.recipientLabel.split(" · ")[0]} 일반 예금토큰`,
            amount,
            fund: "general",
          },
        ],
      );
    }
    case "submit-open-records": {
      const sub = subsidyStateOf(state.subsidy);
      if (sub.applications.some((a) => a.program === "operating"))
        return reject(
          "DUPLICATE_SUBMISSION",
          "이미 10월 개방 기록을 제출했어요. 중복 제출은 처리하지 않아요.",
        );
      sub.applications.push(...openRecordApplications());
      state.subsidy = sub;
      return record(
        true,
        "OK",
        "10월 개방 기록을 제출했어요. 구청 검토를 기다려요.",
        "10월 개방 기록 제출",
      );
    }
    case "submit-usage-records": {
      const sub = subsidyStateOf(state.subsidy);
      if (sub.applications.some((a) => a.program === "incentive"))
        return reject(
          "DUPLICATE_SUBMISSION",
          "이미 10월 사용 실적을 제출했어요. 중복 제출은 처리하지 않아요.",
        );
      sub.applications.push(...usageRecordApplications());
      state.subsidy = sub;
      return record(
        true,
        "OK",
        "10월 사용 실적을 제출했어요. 구청 검토를 기다려요.",
        "10월 사용 실적 제출",
      );
    }
    case "review-subsidy":
    case "issue-voucher": {
      const sub = subsidyStateOf(state.subsidy);
      const app = sub.applications.find((a) => a.id === command.applicationId);
      if (!app)
        return reject("APPLICATION_MISSING", "해당 지원 신청이 없어요.");
      state.subsidy = sub;
      amount = app.amount;
      fund = programFund[app.program];
      delete evidence.settlementId;
      refs.push(app.id);
      const label = `${programLabel[app.program]} · ${app.buildingLabel}`;
      if (command.type === "review-subsidy") {
        if (app.status !== "submitted")
          return reject("ALREADY_REVIEWED", "이미 검토한 신청이에요.");
        const failure = reviewFailure(app);
        if (failure) {
          // Held or rejected for good. The district budget does not move.
          app.status = failure.status;
          app.reasonCode = failure.code;
          return record(
            false,
            failure.code,
            `${failure.message} 예산 잔액은 바뀌지 않았어요.`,
            `${programLabel[app.program]} 지급 ${failure.status === "held" ? "보류" : "반려"}`,
          );
        }
        app.status = "approved";
        app.approvalId = approvalIdFor(app.program);
        evidence.districtApprovalId = app.approvalId;
        return record(
          true,
          "OK",
          `${label} ${money(app.amount)} 지급을 승인했어요. 승인 번호 ${app.approvalId}. 은행 A에서 운영보전금을 발행하세요.`,
          `${programLabel[app.program]} 지급 승인`,
        );
      }
      if (app.status !== "approved")
        return reject("NOT_APPROVED", "구청 승인 전이거나 보류·반려된 신청이에요.");
      evidence.districtApprovalId = app.approvalId;
      if (app.issued)
        return reject("ALREADY_ISSUED", "이미 운영보전금을 발행한 신청이에요.");
      if (sub.districtBudget < app.amount)
        return reject("BUDGET_INSUFFICIENT", "구청 예산 잔액이 부족해요.");
      sub.districtBudget -= app.amount;
      if (fund === "operating-voucher") state.balances.operatingVoucher += app.amount;
      else state.balances.incentiveVoucher += app.amount;
      app.issued = true;
      movements = [{ fund: programFund[app.program], kind: "deposit", amount }];
      return record(
        true,
        "OK",
        `${label} ${money(amount)}을 운영보전금으로 건물 지갑에 발행했어요. 허용 범위 '${voucherPolicy.allowedScope}', 기한 ${voucherPolicy.expiresLabel}, 반납 지갑 ${subsidyPolicy.returnWallet}.`,
        `${programLabel[app.program]} 운영보전금 발행`,
        [
          {
            from: "구청 일반 예금토큰",
            to: `건물 ${fundLabels[programFund[app.program]]}`,
            amount,
            fund: programFund[app.program],
          },
        ],
      );
    }
    case "return-expired-vouchers": {
      const split = {
        operating: state.balances.operatingVoucher,
        incentive: state.balances.incentiveVoucher,
      };
      amount = split.operating + split.incentive;
      fund = split.operating > 0 ? "operating-voucher" : "incentive-voucher";
      delete evidence.settlementId;
      const approvals = approvalsFor(split);
      if (approvals) evidence.districtApprovalId = approvals;
      if (!voucherExpired(state.now))
        return reject(
          "VOUCHER_NOT_EXPIRED",
          `사용 기한(${voucherPolicy.expiresLabel}) 전이라 반납할 수 없어요.`,
        );
      if (amount === 0)
        return reject("NOTHING_TO_RETURN", "반납할 운영보전금 잔액이 없어요.");
      const sub = subsidyStateOf(state.subsidy);
      state.subsidy = sub;
      state.balances.operatingVoucher = 0;
      state.balances.incentiveVoucher = 0;
      sub.districtBudget += amount;
      sub.returned += amount;
      movements = returnMovements(split);
      return record(
        true,
        "OK",
        `사용 기한이 지나 남은 운영보전금 ${money(amount)}을 ${subsidyPolicy.returnWallet}으로 반납했어요.`,
        "기한 경과 반납",
        movements.map((m) => ({
          from: `건물 ${fundLabels[m.fund]}`,
          to: subsidyPolicy.returnWallet,
          amount: m.amount,
          fund: m.fund as Fund,
        })),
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
