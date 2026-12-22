import type { Attempt, FlowJob } from "./job-flow";
import type { BankRole } from "./deployment";

export const ROLE_LABELS = {
  representative: "건물 대표",
  platform: "플랫폼",
  owner1: "주민 1",
  owner2: "주민 2",
  owner3: "주민 3",
  owner4: "주민 4",
  owner5: "주민 5",
  owner6: "주민 6",
  owner7: "주민 7",
  owner8: "주민 8",
  district: "구청",
  operator: "시연 운영자",
} as const;
export type DemoRole = keyof typeof ROLE_LABELS | BankRole;

export const DEMO_STEPS = [
  { id: "agreement", title: "관리단 결의·위임 등록", actors: "건물 대표", operations: [
    { id: "proposal", action: "propose_policy", role: "representative", label: "청소비 지급 안건 생성" },
    { id: "agreement", action: "record_agreement", role: "representative", label: "관리단 결의·위임으로 확정" },
  ] },
  { id: "settlement", title: "주차수익 정산 제출", actors: "플랫폼", operations: [
    { id: "settlement", action: "submit_settlement", role: "platform", label: "정산 제출" },
  ] },
  { id: "conversion", title: "예금토큰 전환", actors: "건물 지갑 은행", operations: [
    { id: "conversion", action: "convert_settlement", role: "bankD", label: "예금토큰 전환" },
  ] },
  { id: "request", title: "청소비 지급 요청", actors: "건물 대표", operations: [
    { id: "request", action: "request_payment", role: "representative", label: "지급 요청" },
  ] },
  { id: "approvals", title: "용역 확인 및 주민 승인", actors: "주민 1 · 주민 2", operations: [
    { id: "service", action: "confirm_service", role: "owner1", label: "용역 확인" },
    { id: "approval1", action: "approve_payment", role: "owner1", label: "주민 1 승인" },
    { id: "approval2", action: "approve_payment", role: "owner2", label: "주민 2 승인" },
  ] },
  { id: "execute", title: "청소비 지급 실행", actors: "건물 지갑 은행", operations: [
    { id: "execute", action: "execute_payment", role: "bankD", label: "지급 실행" },
  ] },
] as const;
export const REFUSAL = { id: "refusal", action: "request_payment", role: "representative", label: "미등록 업체 요청" } as const;
export const NEXT_MONTH = { id: "next-month", action: "advance_clock", role: "operator", label: "다음 시연 월로 이동" } as const;
type StepTemplate = (typeof DEMO_STEPS)[number];
type OperationTemplate = StepTemplate["operations"][number] | typeof REFUSAL | typeof NEXT_MONTH;
export type DemoOperation = Omit<OperationTemplate, "role" | "label"> & { role: DemoRole; label: string };
export type DemoStep = Omit<StepTemplate, "actors" | "operations"> & { actors: string; operations: readonly DemoOperation[] };

export function demoSteps(
  context: Pick<DemoContext, "payer_bank_role" | "recipient_bank_role">,
  names: Readonly<Record<string, string>>,
): readonly DemoStep[] {
  const payer = context.payer_bank_role ?? "bankH";
  const payee = context.recipient_bank_role ?? "bankB";
  return DEMO_STEPS.map(step => {
    if (step.id !== "conversion" && step.id !== "execute") return step;
    return {
      ...step, actors: names[payer] ?? payer,
      operations: step.operations.map(operation => ({
        ...operation, role: payer,
        label: step.id === "execute" ? `지급 실행 · ${names[payer] ?? payer} → ${names[payee] ?? payee}` : operation.label,
      })),
    };
  });
}
export type DemoJob = FlowJob & {
  tx_hash: string | null;
  receipt_status: number | null;
  proposal_id: string | null;
  request_id: string | null;
  error_code: string | null;
  error_name: string | null;
};
export type DemoContext = {
  building_id: string;
  payer_bank_role?: BankRole;
  recipient_bank_role?: BankRole;
  chain_id: number;
  vault_address: string;
  recipient: string;
  parking_scope: string;
  demo_period: number;
  demo_timestamp: number;
  paid_this_period: number;
  vault_balance: number;
  recipient_balance: number;
  scenario: {
    source: "configuration";
    payment_amount: number;
    settlement_gross: number;
    building_share: number;
    approvals_required: number;
    yes_count: number;
    yes_weight: number;
  } | null;
};
export type DemoCapability = {
  chain_writes_enabled: boolean;
  actions: { action: string; allowed_roles: string[] }[];
};
type Payload = Record<string, unknown>;
export type DemoAttempt = Attempt & { payload: Payload; delayed?: boolean };
export type DemoRun = {
  id: string;
  jobs: Partial<Record<DemoOperation["id"], DemoJob>>;
  attempts: Partial<Record<DemoOperation["id"], DemoAttempt>>;
  openingBalance?: { vault: number; recipient: number };
};

export function newDemoRun(): DemoRun {
  return { id: `LW-${crypto.randomUUID().replaceAll("-", "").slice(0, 28)}`, jobs: {}, attempts: {} };
}

export function isConfirmed(job?: Pick<DemoJob, "status" | "receipt_status">): boolean {
  return job?.status === "CONFIRMED" && job.receipt_status === 1;
}

export function isRetryableSubmission(job?: Pick<DemoJob, "status" | "receipt_status">): boolean {
  return job?.status === "SUBMISSION_UNKNOWN" || (job?.status === "SUBMITTED" && job.receipt_status === null);
}

export function nextOperation(step: DemoStep, jobs: DemoRun["jobs"]) {
  return step.operations.find((operation) => !isConfirmed(jobs[operation.id]));
}

export function canRunOperation(operation: DemoOperation, role: DemoRole | "", capability?: DemoCapability): boolean {
  return operation.role === role && capability?.chain_writes_enabled === true &&
    capability.actions.some((action) => action.action === operation.action && action.allowed_roles.includes(role));
}

export const needsNextMonth = (paidThisPeriod: number) => paidThisPeriod > 0;
const KST_SECONDS = 9 * 3600;
export function nextDemoMonth(timestamp: number): number {
  const now = new Date((timestamp + KST_SECONDS) * 1000);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) / 1000 - KST_SECONDS;
}

function bytes32(value: string): string {
  return `0x${Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, "0")).join("").padEnd(64, "0")}`;
}

function actionId(id: string | null | undefined): number {
  const value = Number(id);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("INVALID_JOB_REFERENCE");
  return value;
}

export function demoPayload(operation: DemoOperation, context: DemoContext, run: DemoRun): Payload {
  const scenario = context.scenario;
  if (!scenario) throw new Error("DEMO_SCENARIO_UNAVAILABLE");
  switch (operation.id) {
    case "proposal":
      return { rules: [{ purpose: bytes32("cleaning"), scope: context.parking_scope, recipients: [context.recipient], limit: scenario.payment_amount, approvalsRequired: scenario.approvals_required }], mode: 1, opening_terms: bytes32("mock-terms") };
    case "agreement":
      return { proposal_id: actionId(run.jobs.proposal?.proposal_id), yes_count: scenario.yes_count, yes_weight: scenario.yes_weight, evidence: bytes32(run.id) };
    case "settlement":
      return { settlement_id: run.id, period: context.demo_period, gross_amount: scenario.settlement_gross, evidence_reference: `parking-${run.id}` };
    case "conversion":
      return { settlement_id: run.id, amount: scenario.building_share };
    case "request":
    case "refusal":
      return { amount: scenario.payment_amount, recipient: operation.id === "request" ? context.recipient : `0x${"0".repeat(40)}`, purpose: bytes32("cleaning"), source: 0 };
    case "service":
    case "approval1":
    case "approval2":
    case "execute":
      return { request_id: actionId(run.jobs.request?.request_id) };
    case "next-month":
      return { next_timestamp: nextDemoMonth(context.demo_timestamp) };
  }
}
