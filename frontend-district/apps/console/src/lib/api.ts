import { configuredApiMode,getApiMode } from "./api-mode";
import { followJob, type Attempt } from "./job-flow";
import type * as Contract from "./contract";
import { parsePublicLedger } from "./public-ledger";
import { readBarrier } from "./readonly";
import { supportView, paymentView, governanceView, ledgerView } from "./read-adapters";
// 기관 화면(구청, 은행 A, 미유올)의 데이터 읽기·쓰기 창구. 화면은 이 파일만 부른다.
// 기준: FE_API_GUIDE.md 4절(액션), 6절(Job 상태), 9·10절(조회·지급), 11절(정산·전환), 12절(운영보전금), 13절(공개장부)
//
// NEXT_PUBLIC_API_BASE_URL이 있으면 실제 API, 없으면 같은 모양의 mock 응답.
// 토큰은 코드·환경 변수에 넣지 않는다. 로그인 경로가 setAccessTokenProvider로 넘겨준다(1절).
// 가이드에 이름이 없는 필드는 "OpenAPI 확인 필요"로 표시. 연결 전에 /openapi.json과 맞출 것.
// mock 상태는 브라우저 저장소 한 곳에 있어 구청·은행 A·미유올 화면이 같은 예시 상태를 본다.

import {
  BUILDINGS,
  BUILDING_SHARE,
  CBDC_OPENING,
  CBDC_OPENING_B,
  CLOCK_START,
  DEMO_BUILDINGS,
  FIXTURE_RULES,
  IN_SCOPE,
  MONTHLY_FEE,
  MOBILE_REJECTS,
  MONTHLY_LIMIT,
  OCT_VENDORS,
  PG_RATE,
  PRIOR_PERIODS,
  PROPOSAL,
  REQUESTS,
  REVIEW_PERIOD,
  SETTLEMENT_STAGE,
  TX_STEP,
  UNALLOCATED_BUDGET,
  VOUCHER_EXPIRY,
  VOUCHER_SCOPE,
  VENDORS,
  dailyOpen,
  fakeHash,
  fixtureEligible,
  octoberKeep,
  parkingBase,
  priorMet,
  recordSubmittedAt,
  reviewedAt,
  settlementSubmittedAt,
  type RequestFixture,
} from "./data";

// ───────── 응답 모양 ─────────

export type ProgramId = 0 | 1;
export type ClaimStatus = "Missing" | "Recorded" | "Held" | "Rejected" | "Approved" | "Issued";
export type ReasonCode = "CAPACITY_REDUCED" | "USAGE_BELOW_THRESHOLD" | "MANUAL_REVIEW";
export type JobStatus = "CREATED" | "SIGNED" | "SUBMITTED" | "SUBMISSION_UNKNOWN" | "PRECHECK_FAILED" | "REVERTED" | "CONFIRMED";
export type ProofStatus = "confirmed" | "reverted" | "pending" | "missing_receipt" | "missing_event" | "database_only";
export type Fund = "parking_revenue" | "operating_voucher" | "incentive_voucher";

// 9절 공통 응답 필드
export type ChainRead = {
  source: "chain";
  chain_id: number;
  building_id: string;
  block_number: number;
  block_hash: string;
  confirmations: number;
  demo_timestamp: number;
  demo_period: number;
  unit: "KRW";
  unsupported: string[];
};

export type Balance = { fund: Fund; amount: number; unit: "KRW"; custody: string; source: "chain" };

export type ProgramState = {
  program: ProgramId;
  scope: string; // 허용 범위 코드 (bytes32를 해독한 값). OpenAPI 확인 필요
  expiry: number; // Unix 초
  expired: boolean; // DemoClock > expiry일 때만 true
  voucher_balance: number; // 이 건물의 현재 가용 운영보전금 잔액
  unallocated_budget: number; // 구청 프로그램 전체 미배정 예산. 건물 잔액과 합산 금지
  budget_scope: "program_global_unallocated";
  // 지급 기준. OpenAPI 확인 필요
  rule: { min_open_spaces?: number; amount_per_space?: number; usage_threshold_bps?: number; amount_per_used_space?: number };
};

export type SupportResponse = ChainRead & {
  building_wallet: string; // 현재 배포 Vault. 쓰기 payload의 building_wallet은 이 값만 허용
  support_mode: "operating_subsidy" | "management_fee" | "facility_improvement" | null;
  enrolled: boolean; // OpenAPI 확인 필요
  programs: ProgramState[];
  balances: Balance[];
};

export type ClaimResponse = ChainRead & {
  program: ProgramId;
  period: number; // YYYYMM
  exists: boolean;
  status: ClaimStatus;
  claim_id: string | null; // lowercaseVault:program:YYYYMM (복합 참조)
  contract_address: string;
  first: number; // program 0: 등록 면수 / program 1: 사용 면수
  second: number; // program 0: 최소 개방 면수 / program 1: 개방 면수
  amount: number;
  issued_amount: number; // Issued일 때만 해당 월 amount
  reason_code: ReasonCode | null;
  evidence_reference: string | null;
  unallocated_budget: number;
  budget_scope: "program_global_unallocated";
  expiry: number;
  expired: boolean;
};

export type Job = {
  id: string; // UUID
  action: string;
  status: JobStatus;
  tx_hash: string | null;
  error_code: string | null;
  error_name: string | null;
  precheck_selector: string | null;
  program: ProgramId | null;
  claim_period: number | null;
  claim_id: string | null;
  approval_job_id: string | null;
  request_id: string | null; // 지급 요청 생성 Job의 확정 ID (10절)
  target_request_id: string | null; // execute_payment 등의 입력 참조
  recorded_at: string; // ISO
  audit_url: string;
};

// 10·12절 업무 이력 공통 모양
export type BusinessHistory<T> = {
  source: "chain+database";
  business_kind: string;
  business_id: string;
  state: T;
  jobs: Job[];
  limit: number;
  offset: number;
  has_more: boolean;
};
export type ClaimHistoryResponse = BusinessHistory<ClaimResponse>;

export type EventRef = { tx_hash: string; block_number: number; block_hash: string; log_index: number; source: "chain_log" | "database_receipt" };

// 10절 지급 요청 조회
export type PaymentReadResponse = ChainRead & {
  request_id: string; // 십진 문자열
  amount: number;
  recipient: string; // 주소
  purpose: string; // bytes32 hex
  payment_source: 0 | 1; // 0 주차 수익, 1 운영보전금
  service_confirmed: boolean;
  approvals: number;
  approvals_required: number;
  chain_status: "AwaitingApproval" | "Ready" | "Paid";
  creation_event: EventRef | null;
  execution_event: EventRef | null;
  related_jobs: { job_id: string; status: JobStatus; source: "database"; recorded_at: string }[];
};
export type PaymentHistoryResponse = BusinessHistory<PaymentReadResponse>;

// 11절 정산
export type DepositConfirmationResponse = {
  source: "database";
  confirmation_kind: "demo_evidence_only";
  settlement_id: string;
  amount: number;
  reference: string;
  actor_role: "bankH";
  recorded_at: string;
};
export type SettlementReadResponse = {
  source: "chain+database";
  record: {
    record_id: string;
    period: number;
    settlement_id: string;
    gross_amount: number;
    pg_fee: number;
    net_amount: number;
    building_amount: number;
    operator_amount: number;
    state: "DRAFT" | "SUBMITTED" | "CONVERTED"; // OpenAPI 확인 필요
    submitter_role: "platform";
    source_reference: string | null;
    submit_job_id: string | null;
    convert_job_id: string | null;
    deposit_confirmation: DepositConfirmationResponse | null;
  };
  chain: ChainRead & { settlement_id: string; settlement_id_hex: string; exists: boolean; converted: boolean; building_share: number; vault_balance: number };
  amount_matches: boolean;
  submission_event: EventRef | null;
  conversion_event: EventRef | null;
  conversion_verified: boolean;
  unsupported: string[];
};
export type SettlementHistoryResponse = BusinessHistory<SettlementReadResponse>;

export type ActivityEntry = {
  entry_key: string;
  action: string;
  category: string;
  effect: "none" | "deposit" | "issue" | "payment" | "return" | "budget_fund" | "budget_return" | "conversion";
  funds: string[];
  fund_parts?: {fund:string;amount:number|null}[];
  purpose?: "cleaning"|"painting"|"lighting"|"other"|null;
  amount: number | null;
  amount_source: "chain_event" | "database" | "database_request" | null;
  program: ProgramId | null;
  period: number | null;
  request_id: string | null;
  settlement_id: string | null;
  job_id: string | null;
  job_status: JobStatus | null;
  chain_status: string | null;
  proof_status: ProofStatus;
  tx_hash: string | null;
  receipt: { status: number; block_number: number; confirmations: number; gas_used: number|null } | null;
  source: "chain" | "chain+database" | "database";
  stage: string | null;
  reason_code: string | null;
  demo_timestamp: number | null;
  demo_time_source: string | null;
};

export type LedgerResponse = {
  building_id: string;
  chain_id: number;
  block_number: number;
  balances: Balance[];
  settlements: unknown[];
  source: "chain+database";
  activity: { source: "chain+database"; audience: "public" | "resident" | "institution"; entries: ActivityEntry[]; has_more: boolean } | null;
};

// 10절 감사 조회
export type AuditEntry = {
  id: string;
  job_id: string | null;
  actor_role: string;
  action: string;
  outcome: "CONFIRMED" | "PRECHECK_FAILED" | "REVERTED" | "RECORDED" | "DENIED";
  reason_code: string | null;
  tx_hash: string | null;
  recorded_at: string;
  details: { contract?: string; function?: string; business_kind?: string; business_id?: string; stage?: string };
};
export type AuditResponse = { source: "database"; building_id: string; chain_id: number; limit: number; offset: number; has_more: boolean; entries: AuditEntry[] };

// 9절 시연 시계
export type ClockResponse = { timestamp: number; period: number; timezone: string; operator: string | null; operator_visible: boolean };
// 9절 안건 (모바일 쪽 거버넌스). 필드 이름은 OpenAPI 확인 필요
export type Voter = { owner: string; weight: number; voted: boolean; support: boolean | null };
export type Proposal = {
  proposal_id: string; // 십진 문자열
  state: "Open" | "Passed" | "Failed"; // OpenAPI 확인 필요
  created_at: number|null;
  deadline: number; // Unix 초
  voters: Voter[];
  voting_open: boolean;
  deadline_passed: boolean;
  can_close: boolean;
  close_event: EventRef | null; // OpenAPI 확인 필요
  decision_method?: "onchain_votes" | "representative_reported_agreement" | "unknown";
  yes_count?: number;
  votes?: number;
};
export type GovernanceResponse = ChainRead & { current_proposal_id: string | null; current_proposal: Proposal | null; owner_count: number; total_weight: number };

export type ActionsResponse = {
  actions: { action: string; allowed_roles: string[]; contract: string; function: string; signer_role: string | null; execution: string }[];
  chain_writes_enabled: boolean;
};

// ── API에 없는 목록 (mock 전용) ──
// 8절: 현재 API는 설정된 건물 하나. 정산 ID·지급 요청 ID 목록 API도 없음
export type BuildingInfo = { building_id: string; building_wallet: string; name: string; dong: string };
export type SettlementRef = { building_id: string; settlement_id: string };
// 업체 이름과 목적 문구는 API에 없음 (수취 주소·bytes32만). 은행 B 고객 등록 정보 흉내
export type RequestRef = { building_id: string; request_id: string; purpose_code: string; recipient_label: string; created_at: string };
// 결제 계정 (기관용 디지털화폐). 조회 API 없음, 시연 설정값. 입출은 장부의 지급 거래와 같은 해시
export type SettlementAccount = {
  bank: "은행 A" | "은행 B";
  balance: number;
  entries: { at: string; kind: "mint" | "interbank_out" | "interbank_in"; counterparty: string; amount: number; tx_hash: string }[];
  source: "demo_setting";
};
export type SettlementAccounts = { issued: number; accounts: SettlementAccount[]; source: "demo_setting" };
// 업체 (은행 B 고객). 이름·시작 잔액·예금 전환은 API에 없음 (8절: 은행 B 고객 잔액 API 없음)
export type VendorConversion = { id: string; vendor: string; amount: number; destination: string; requested_at: string; status: "PROCESSING" | "DONE"; done_at: string | null };
export type VendorAccount = { vendor: string; bank: "은행 B"; opening_balance: number; conversions: VendorConversion[]; source: "demo_setting" };

// 미유올(platform) 쓰기 payload (11절 submit_settlement, 12절 submit_record)
// evidence_reference는 원천 문서의 불투명 식별자. [A-Za-z0-9_.:-] 1~128자. 원문·개인정보 금지
export type SettlementSubmitPayload = { settlement_id: string; period: number; gross_amount: number; evidence_reference?: string };
export type RecordSubmitPayload = { building_wallet: string; program: ProgramId; period: number; first: number; second: number; evidence_reference?: string };
export const EVIDENCE_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

// 미유올 자체 원천 데이터 (mock 전용, API에 없음). 연결 시 미유올 내부 시스템에서 받음
// 정산 계산(PG 3%, 순액 60:40)은 미유올 체인 밖 계산. 계약은 건물 귀속액만 받음
export type PlatformSettlement = {
  building_id: string;
  settlement_id: string;
  period: number;
  sold: number; // 월정액 판매 면수
  monthly_fee: number;
  gross_amount: number;
  pg_fee: number;
  net_amount: number;
  building_amount: number;
  operator_amount: number;
  evidence_reference: string; // 제안 값
};
export type PlatformRecord = {
  building_id: string;
  building_wallet: string;
  program: ProgramId;
  period: number;
  first: number; // program 0: 등록 면수 / program 1: 판매 면수
  second: number; // program 0: 최소 개방 면수 / program 1: 개방 면수
  evidence_reference: string; // 제안 값
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// ───────── 공개 함수 ─────────

const BASE = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ?? "https://hanaro-api-production.up.railway.app";
export const API_MODE = configuredApiMode;
const DEFAULT_BUILDING = process.env.NEXT_PUBLIC_BUILDING_ID ?? "building-1";

let tokenProvider: (() => string | null | Promise<string | null>) | null = null;
export function setAccessTokenProvider(fn: typeof tokenProvider) {
  tokenProvider = fn;
}

const isHttp = () => getApiMode() === "http";
function unavailable(code="NOT_SUPPORTED"):never {throw new ApiError(501,code,code);}
const q = encodeURIComponent;

// Deployed wire interfaces, separate from the legacy demo presentation models.
export const roleReads = {
  actions: () => http<Contract.ActionsResponse>("GET", "/v1/actions"),
  policy: (id = DEFAULT_BUILDING) => http<Contract.GovernanceResponse>("GET", `/v1/buildings/${q(id)}/policy`),
  support: (id = DEFAULT_BUILDING) => http<Contract.SupportResponse>("GET", `/v1/buildings/${q(id)}/support`),
  claim: (program: 0|1, period: number, id = DEFAULT_BUILDING) => http<Contract.ClaimResponse>("GET", `/v1/buildings/${q(id)}/claims/${program}/${period}`),
  payment: (requestId: string, id = DEFAULT_BUILDING) => http<Contract.PaymentReadResponse>("GET", `/v1/buildings/${q(id)}/requests/${q(requestId)}`),
  settlement: (settlementId: string, id = DEFAULT_BUILDING) => http<Contract.SettlementReadResponse>("GET", `/v1/buildings/${q(id)}/settlement?settlement_id=${q(settlementId)}`),
  clock: (id = DEFAULT_BUILDING) => http<Contract.ClockResponse>("GET", `/v1/demo/clock?building_id=${q(id)}`),
  audit: (id = DEFAULT_BUILDING) => http<Contract.AuditResponse>("GET", `/v1/buildings/${q(id)}/audit?limit=100`),
  claimHistory: (program:0|1, period:number, id = DEFAULT_BUILDING) => http<Contract.SupportHistoryResponse>("GET", `/v1/buildings/${q(id)}/claims/${program}/${period}/history`),
  paymentHistory: (requestId:string, id = DEFAULT_BUILDING) => http<Contract.BusinessHistoryResponse>("GET", `/v1/buildings/${q(id)}/requests/${q(requestId)}/history`),
  settlementHistory: (settlementId:string, id = DEFAULT_BUILDING) => http<Contract.SettlementHistoryResponse>("GET", `/v1/buildings/${q(id)}/settlement/history?settlement_id=${q(settlementId)}`),
};
export async function getPublicLedger(signal?: AbortSignal) {
  return parsePublicLedger(await http<Contract.LedgerResponse>("GET", `/v1/ledger/${q(DEFAULT_BUILDING)}?view=public`, undefined, {}, signal), DEFAULT_BUILDING);
}

export const getSupport = (buildingId = DEFAULT_BUILDING) =>
  isHttp() ? roleReads.support(buildingId).then(supportView) : mock.getSupport(buildingId);

export const getClaim = (program: ProgramId, period: number, buildingId = DEFAULT_BUILDING) =>
  isHttp() ? http<ClaimResponse>("GET", `/v1/buildings/${buildingId}/claims/${program}/${period}`) : mock.getClaim(buildingId, program, period);

export const getClaimHistory = (program: ProgramId, period: number, buildingId = DEFAULT_BUILDING) =>
  isHttp()
    ? http<ClaimHistoryResponse>("GET", `/v1/buildings/${buildingId}/claims/${program}/${period}/history`)
    : mock.getClaimHistory(buildingId, program, period);

export const getLedger = (include_activity: boolean, buildingId = DEFAULT_BUILDING) =>
  isHttp()
    ? http<Contract.LedgerResponse>("GET", `/v1/ledger/${q(buildingId)}?include_activity=${include_activity}&limit=100`).then(ledgerView)
    : mock.getLedger(buildingId, include_activity);

export const getSettlement = (settlementId: string, buildingId = DEFAULT_BUILDING) =>
  isHttp()
    ? http<SettlementReadResponse>("GET", `/v1/buildings/${buildingId}/settlement?settlement_id=${q(settlementId)}`)
    : mock.getSettlement(buildingId, settlementId);

export const getSettlementHistory = (settlementId: string, buildingId = DEFAULT_BUILDING) =>
  isHttp()
    ? http<SettlementHistoryResponse>("GET", `/v1/buildings/${buildingId}/settlement/history?settlement_id=${q(settlementId)}`)
    : mock.getSettlementHistory(buildingId, settlementId);

// 11절: 시연용 입금 근거 기록. Job·서명·TX 없음. 실제 입금 검증 아님
export const confirmDeposit = (body: { settlement_id: string; amount: number; reference: string; simulation_only: true }, buildingId = DEFAULT_BUILDING) =>
  isHttp()
    ? http<DepositConfirmationResponse>("POST", `/v1/buildings/${buildingId}/settlement/deposit-confirmation`, body)
    : mock.confirmDeposit(buildingId, body);

export const getRequest = (requestId: string, buildingId = DEFAULT_BUILDING) =>
  isHttp() ? roleReads.payment(requestId,buildingId).then(paymentView) : mock.getRequest(buildingId, requestId);

export const getRequestHistory = (requestId: string, buildingId = DEFAULT_BUILDING) =>
  isHttp()
    ? http<PaymentHistoryResponse>("GET", `/v1/buildings/${buildingId}/requests/${requestId}/history`)
    : mock.getRequestHistory(buildingId, requestId);

export const getAudit = (buildingId = DEFAULT_BUILDING) =>
  isHttp() ? http<AuditResponse>("GET", `/v1/buildings/${buildingId}/audit?limit=100`) : mock.getAudit(buildingId);

export const getClock = (buildingId = DEFAULT_BUILDING) =>
  isHttp() ? http<ClockResponse>("GET", `/v1/demo/clock?building_id=${q(buildingId)}`) : mock.getClock();

export const getGovernance = (buildingId = DEFAULT_BUILDING) =>
  isHttp() ? roleReads.policy(buildingId).then(governanceView) : mock.getGovernance(buildingId);

export const getActions = () => (isHttp() ? http<ActionsResponse>("GET", "/v1/actions") : mock.getActions());

export async function listBuildings(): Promise<BuildingInfo[]> {
  if (!isHttp()) return mock.listBuildings();
  const s = await getSupport();
  return [{ building_id: s.building_id, building_wallet: s.building_wallet, name: s.building_id, dong: "" }];
}
// 목록 API 없음: 실제 연결에서는 명시적인 미지원/스키마 상태로 처리한다.
export const listSettlements = async (): Promise<SettlementRef[]> => (isHttp() ? unavailable("SCHEMA_NOT_READY") : mock.listSettlements());
export const listPaymentRequests = async (): Promise<RequestRef[]> => (isHttp() ? unavailable() : mock.listPaymentRequests());
// 결제 계정 조회 API 없음. mock 전용 (시연 설정값)
export const getSettlementAccount = async (): Promise<SettlementAccount | null> => (isHttp() ? unavailable() : mock.getSettlementAccount());
export const getSettlementAccounts = async (): Promise<SettlementAccounts | null> => (isHttp() ? unavailable() : mock.getSettlementAccounts());
// 업체 계정·예금 전환 API 없음. mock 전용 (시연 설정값)
export const listVendors = async (): Promise<VendorAccount[]> => (isHttp() ? unavailable() : mock.listVendors());
export async function convertVendorDeposit(vendor: string, amount: number): Promise<VendorConversion> {
  if (isHttp()) throw new ApiError(501, "NOT_SUPPORTED", "Vendor deposit conversion API not available");
  return mock.convertVendorDeposit(vendor, amount);
}
// 미유올 원천 데이터 API 없음. 실제 연결에서는 명시적인 미지원 상태다.
export const listPlatformSettlements = async (period: number): Promise<PlatformSettlement[]> => (isHttp() ? unavailable() : mock.listPlatformSettlements(period));
export const listPlatformRecords = async (period: number): Promise<PlatformRecord[]> => (isHttp() ? unavailable() : mock.listPlatformRecords(period));

// 미유올 쓰기: 기존 actions → dispatch → poll (새 쓰기 endpoint 없음)
type RunOpts = { idempotencyKey: string; buildingId?: string; onStatus?: (job: Job) => void; intervalMs?: number };
// 11절: 정산 ID·기간·gross·근거 식별자. 근거 없이 dispatch하면 PRECHECK_FAILED / SETTLEMENT_EVIDENCE_REQUIRED
export const submitSettlement = (payload: SettlementSubmitPayload, opts: RunOpts) => runAction("submit_settlement", payload, opts);
// 12절: 월 실적 first/second. 증빙 원문 없이 참조만
export const submitRecord = (payload: RecordSubmitPayload, opts: RunOpts) => runAction("submit_record", payload, opts);

export const createAction = (action: string, payload: Record<string, unknown>, idempotencyKey: string, buildingId = DEFAULT_BUILDING) =>
  isHttp()
    ? http<Job>("POST", `/v1/actions/${action}`, { building_id: buildingId, payload }, { "Idempotency-Key": idempotencyKey })
    : mock.createAction(action, payload, idempotencyKey, buildingId);

export const dispatchJob = (id: string) => (isHttp() ? http<Job>("POST", `/v1/jobs/${id}/dispatch`) : mock.dispatchJob(id));

export const pollJob = (id: string) => (isHttp() ? http<Job>("GET", `/v1/jobs/${id}`) : mock.pollJob(id));

export const isPendingJob = (s: JobStatus) => s === "CREATED" || s === "SIGNED" || s === "SUBMITTED" || s === "SUBMISSION_UNKNOWN";

// 5절 권장 흐름: 생성 → dispatch → 끝날 때까지 같은 Job poll. 상태가 바뀔 때마다 onStatus
const actionAttempts = new Map<string, { fingerprint:string; attempt:Attempt }>();
export async function runAction(action: string, payload: Record<string, unknown>, opts: RunOpts): Promise<Job> {
  if (isHttp()) throw new ApiError(403,"READ_ONLY_MODE","운영 Job 생성·dispatch·조회가 비활성화되어 있습니다.");
  const fingerprint = JSON.stringify([action,opts.buildingId ?? DEFAULT_BUILDING,payload]);
  const prior = actionAttempts.get(opts.idempotencyKey);
  if (prior && prior.fingerprint !== fingerprint) throw new ApiError(409,"IDEMPOTENCY_CONFLICT","동일 업무 키의 요청 내용이 달라졌습니다.");
  const attempt = prior?.attempt ?? {idempotencyKey:opts.idempotencyKey};
  return followJob(attempt, {
    create:key=>createAction(action,payload,key,opts.buildingId), dispatch:dispatchJob, get:pollJob,
  }, value=>actionAttempts.set(opts.idempotencyKey,{fingerprint,attempt:{...value}}), job=>opts.onStatus?.(job), ()=>new Promise(resolve=>setTimeout(resolve,opts.intervalMs ?? 2000)));
}

export const newIdempotencyKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

// UTF-8 우측 0 패딩 bytes32 (12절 reason, 11절 정산 ID)
export function toBytes32(text: string) {
  const hex = Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
  return `0x${hex.padEnd(64, "0")}`;
}
export function fromBytes32(hex: string) {
  const bytes = hex.slice(2).match(/../g)?.map((h) => parseInt(h, 16)).filter((b) => b !== 0) ?? [];
  return new TextDecoder().decode(new Uint8Array(bytes));
}
export const reasonBytes32 = (code: ReasonCode) => toBytes32(code);
function decodeReason(hex: string): ReasonCode | null {
  const s = fromBytes32(hex);
  return s === "CAPACITY_REDUCED" || s === "USAGE_BELOW_THRESHOLD" || s === "MANUAL_REVIEW" ? s : null;
}

// ───────── 실제 API ─────────

async function http<T>(method: "GET" | "POST", path: string, body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
  if (getApiMode() === "mock") throw new ApiError(403,"MOCK_MODE","목업 모드에서는 실제 API를 호출하지 않습니다.");
  const blocked = readBarrier(method,path);
  if (blocked) throw new ApiError(403,blocked,blocked);
  const anonymous = /^\/v1\/ledger\/[^/?]+\?view=public$/.test(path);
  const token = !anonymous && tokenProvider ? await tokenProvider() : null;
  if (!anonymous && !token) throw new ApiError(401,"UNAUTHENTICATED","기관 인증 공급이 준비되지 않았습니다.");
  const res = await fetch(`${BASE}${path}`, {
    signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    method,
    headers: {
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  }).catch(()=>{throw new ApiError(0,"NETWORK_ERROR","네트워크 또는 CORS 오류");});
  const data = await res.json().catch(() => null);
  // dispatch는 PRECHECK_FAILED도 Job 결과로 돌려줌. status 필드가 있으면 Job으로 처리 (7절)
  if (!res.ok && !(data && typeof data === "object" && "status" in data && "id" in data)) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(res.status, err?.code ?? `HTTP_${res.status}`, err?.message ?? res.statusText);
  }
  if (data === null) throw new ApiError(502,"INVALID_BACKEND_RESPONSE","API 응답 형식 오류");
  return data as T;
}

// ───────── mock ─────────
// 같은 모양의 응답을 브라우저 안에서 만든다. 쓰기는 1~2초 처리 중을 거쳐 CONFIRMED.
// 주소 뒤 ?mock_job=precheck | reverted 로 실패 흐름, ?mock_writes=off 로 체인 쓰기 꺼짐을 볼 수 있음

const CHAIN_ID = 91342;
const MOCK_KEY = "console-mock-v4"; // 모든 기관 화면 공통
const ACTION_ROLE: Record<string, "district" | "bankA" | "bankH" | "platform" | "operator"> = {
  submit_settlement: "platform",
  submit_record: "platform",
  approve_claim: "district",
  hold_claim: "district",
  reject_claim: "district",
  fund_budget_approve: "district",
  fund_budget: "district",
  return_expired: "district",
  convert_settlement: "bankH",
  issue_claim: "bankA",
  execute_payment: "bankA",
  advance_clock: "operator",
  close_proposal: "operator",
};
const ACTION_CONTRACT: Record<string, string> = {
  submit_settlement: "SettlementVault",
  submit_record: "VoucherIssuer",
  approve_claim: "VoucherIssuer",
  hold_claim: "VoucherIssuer",
  reject_claim: "VoucherIssuer",
  fund_budget_approve: "MockDepositToken(A)",
  fund_budget: "VoucherIssuer",
  return_expired: "VoucherIssuer",
  convert_settlement: "MockDepositTokenH",
  issue_claim: "VoucherIssuer",
  execute_payment: "SettlementVault",
  advance_clock: "DemoClock",
  close_proposal: "BuildingGovernance",
};
const P = ["op", "inc"] as const;
const VOUCHER_FUND = ["operating_voucher", "incentive_voucher"] as const;

type MockJob = Job & {
  building_id: string;
  actor_role: string;
  payload: Record<string, unknown>;
  dispatched_at: number | null;
  delay: number;
  force: string | null;
  applied: boolean;
  demo_ts: number;
};
type Split = { 0: number; 1: number; parking: number };
type Done = { tx: string; at: number; job_id: string };
type RecordSub = Done & { first: number; second: number; evidence_reference: string | null };
type SettlementSub = Done & { evidence_reference: string };
type MockState = {
  clock: number; // DemoClock (Unix 초)
  lastTs: number; // 마지막으로 붙인 새 거래 시각
  closed: Done | null; // 안건 #1 마감 (close_proposal)
  clockMoves: (Done & { from: number; to: number })[]; // advance_clock
  records: Record<string, RecordSub>; // 시연 건물 10월 실적 미유올 제출 (i:program)
  settlements: Record<string, SettlementSub>; // 미유올 정산 제출 (settlement_id)
  reviews: Record<string, { status: ClaimStatus; reason_code: ReasonCode | null }>; // 시연 건물 10월 청구 구청 처리 (i:program)
  issued: Record<string, { tx: string; at: number; job_id: string }>; // 10월 청구 은행 A 발행 (i:program)
  jobs: Record<string, MockJob>;
  idem: Record<string, string>;
  budget: { op: number; inc: number };
  allowances: Record<string, { amount: number; used: boolean }>; // fund_budget_approve Job id → 승인 금액
  returned: Record<string, { amount: number; tx: string; at: number }>; // building_id:program
  deposits: Record<string, DepositConfirmationResponse>; // settlement_id
  converted: Record<string, { tx: string; at: number; job_id: string }>; // settlement_id
  paid: Record<string, { tx: string; at: number; job_id: string; split: Split }>; // i:request_id
  conversions: (VendorConversion & { created_ms: number })[]; // 업체 예금 전환 (시연 설정값)
};

const fresh = (): MockState => ({
  clock: CLOCK_START,
  lastTs: 0,
  closed: null,
  clockMoves: [],
  records: {},
  settlements: {},
  reviews: {},
  issued: {},
  jobs: {},
  idem: {},
  budget: { ...UNALLOCATED_BUDGET },
  allowances: {},
  returned: {},
  deposits: {},
  converted: {},
  paid: {},
  conversions: [],
});
let state: MockState | null = null;

function S(): MockState {
  if (state) return state;
  state = fresh();
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(MOCK_KEY) : null;
    if (raw) state = { ...fresh(), ...JSON.parse(raw) };
  } catch {}
  return state!;
}
function save() {
  try {
    window.localStorage.setItem(MOCK_KEY, JSON.stringify(S()));
  } catch {}
}
const query = (k: string) => {
  try {
    return new URLSearchParams(window.location.search).get(k);
  } catch {
    return null;
  }
};

const bIdOf = (i: number) => `building-${i + 1}`;
const walletOf = (i: number) => fakeHash(`vault-${i}`).slice(0, 42);
const addrOf = (label: string) => fakeHash(`addr-${label}`).slice(0, 42);
const idxOf = (buildingId: string) => {
  const i = Number(buildingId.replace("building-", "")) - 1;
  if (!BUILDINGS[i]) throw new ApiError(404, "BUILDING_NOT_CONFIGURED", "Unknown building");
  return i;
};
const idxOfWallet = (w: unknown) => {
  const i = BUILDINGS.findIndex((_, j) => walletOf(j) === String(w).toLowerCase());
  if (i < 0) throw new ApiError(403, "BUILDING_WALLET_FORBIDDEN", "building_wallet is not the configured vault");
  return i;
};
const tsOf = (iso: string) => new Date(iso).getTime() / 1000;
const isoOf = (ts: number) => new Date(ts * 1000).toISOString();
const KST = 9 * 3600;
const dayOf = (ts: number) => Math.floor((ts + KST) / 86400); // KST 날짜 번호
const periodOf = (ts: number) => {
  const d = new Date((ts + KST) * 1000);
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
};
const clockNow = () => ({ timestamp: S().clock, period: periodOf(S().clock) });
const isExpired = () => S().clock > VOUCHER_EXPIRY;
const block = () => 18_204_000 + Math.max(0, dayOf(S().clock) - dayOf(CLOCK_START)) * 40 + Object.keys(S().jobs).length * 3;
// 미리 넣은 거래 시각 (요청 생성·지급, 실적 제출, 정산 제출, 심사, 모바일 거절)
let fixtureTimes: number[] | null = null;
function allFixtureTimes() {
  fixtureTimes ??= [
    ...REQUESTS.flatMap((r) => [r.created, r.paidAt].filter((x): x is string => !!x)),
    ...MOBILE_REJECTS.map((r) => r.at),
    ...BUILDINGS.flatMap((_, i) => [recordSubmittedAt(i), reviewedAt(i), settlementSubmittedAt(i)]),
  ].map(tsOf);
  return fixtureTimes;
}
// 새로 처리한 건의 시각: 시연 날짜의 미리 넣은 마지막 거래 뒤로 5분씩 (없으면 그날 09:00 뒤로)
function nextTs() {
  const st = S();
  const day = dayOf(st.clock);
  const sameDay = allFixtureTimes().filter((t) => dayOf(t) === day);
  const base = Math.max(st.clock, sameDay.length ? Math.max(...sameDay) : day * 86400 - KST + 9 * 3600, st.lastTs);
  st.lastTs = base + TX_STEP;
  return st.lastTs;
}
const uuidOf = (seed: string) => {
  const h = fakeHash(seed).slice(2, 34);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const ev = (seed: string, n: number): EventRef => ({ tx_hash: fakeHash(seed), block_number: n, block_hash: fakeHash(`b${n}`), log_index: 1, source: "chain_log" });

function chainRead(buildingId: string): ChainRead {
  const n = block();
  return {
    source: "chain",
    chain_id: CHAIN_ID,
    building_id: buildingId,
    block_number: n,
    block_hash: fakeHash(`block-${n}`),
    confirmations: 5,
    demo_timestamp: clockNow().timestamp,
    demo_period: clockNow().period,
    unit: "KRW",
    unsupported: [],
  };
}

// ── 청구 ──

function baseClaim(i: number, p: "op" | "inc", period: number) {
  const b = BUILDINGS[i];
  if (!fixtureEligible(b, p)) return null;
  const R = FIXTURE_RULES;
  let first: number;
  let second: number;
  if (period === REVIEW_PERIOD) {
    if (p === "op") [first, second] = [b.openStart, b.openMin];
    else [first, second] = [b.sold, b.openStart];
  } else {
    const ok = priorMet(p, i, PRIOR_PERIODS.indexOf(period));
    if (p === "op") [first, second] = [b.openStart, ok ? b.openStart : R.op.minOpen - 2];
    else {
      const need = Math.ceil(R.inc.threshold * b.openStart);
      [first, second] = [ok ? Math.max(b.sold, need) : Math.floor(0.6 * b.openStart), b.openStart];
    }
  }
  const amount = amountOf(p, first, second);
  // 5~9월: 기준 충족은 발행까지, 미달은 보류·반려
  const prior: Review = amount ? { status: "Issued", reason_code: null } : decline(p);
  return { first, second, amount, prior };
}
type Review = { status: ClaimStatus; reason_code: ReasonCode | null };
const decline = (p: "op" | "inc"): Review => (p === "op" ? { status: "Held", reason_code: "CAPACITY_REDUCED" } : { status: "Rejected", reason_code: "USAGE_BELOW_THRESHOLD" });
// 지급 기준 (계약 getter 흉내). 미달이면 0
function amountOf(p: "op" | "inc", first: number, second: number) {
  const R = FIXTURE_RULES;
  const met = p === "op" ? second >= R.op.minOpen : second > 0 && first / second >= R.inc.threshold;
  return met ? (p === "op" ? second * R.op.perSpace : first * R.inc.perSold) : 0;
}
const isDemo = (i: number) => DEMO_BUILDINGS.includes(i);
const evidenceOf = (i: number, p: "op" | "inc", period: number) => `miyuol:${period}:${bIdOf(i)}:${p}`;

// 10월 실적 제출 (submit_record). 시연 건물은 미유올 화면에서 제출, 나머지는 10.31 제출
function recordOf(i: number, program: ProgramId): RecordSub | null {
  const p = P[program];
  const base = baseClaim(i, p, REVIEW_PERIOD);
  if (!base) return null;
  if (isDemo(i)) return S().records[`${i}:${program}`] ?? null;
  const seed = `record-${i}-${program}-${REVIEW_PERIOD}`;
  return { first: base.first, second: base.second, evidence_reference: evidenceOf(i, p, REVIEW_PERIOD), job_id: uuidOf(seed), tx: fakeHash(seed), at: tsOf(recordSubmittedAt(i)) };
}
// 시연 건물 밖의 10월 청구는 구청이 11.09에 처리한 상태로 시작
function fixtureReviewOf(i: number, program: ProgramId) {
  const rec = recordOf(i, program);
  if (!rec || isDemo(i)) return null;
  const p = P[program];
  const review: Review = amountOf(p, rec.first, rec.second) ? { status: "Approved", reason_code: null } : decline(p);
  const at = reviewedAt(i);
  const action = review.status === "Approved" ? "approve_claim" : review.status === "Held" ? "hold_claim" : "reject_claim";
  return { ...review, action, at, ts: tsOf(at), tx: fakeHash(`review-${i}-${program}-${REVIEW_PERIOD}`), job_id: uuidOf(`job-${i}-${program}-${REVIEW_PERIOD}`) };
}

function claimOf(i: number, program: ProgramId, period: number): ClaimResponse {
  const p = P[program];
  const key = `${i}:${program}`;
  const base = baseClaim(i, p, period);
  const wallet = walletOf(i);
  let row: { first: number; second: number; amount: number; evidence: string | null } | null = null;
  let cur: Review | null = null;
  if (base && period !== REVIEW_PERIOD) {
    row = { ...base, evidence: evidenceOf(i, p, period) };
    cur = base.prior;
  } else if (base) {
    const rec = recordOf(i, program);
    if (rec) {
      row = { first: rec.first, second: rec.second, amount: amountOf(p, rec.first, rec.second), evidence: rec.evidence_reference };
      cur = isDemo(i) ? (S().reviews[key] ?? { status: "Recorded", reason_code: null }) : fixtureReviewOf(i, program);
      if (cur?.status === "Approved" && S().issued[key]) cur = { status: "Issued", reason_code: null };
    }
  }
  const status: ClaimStatus = cur ? cur.status : "Missing";
  return {
    ...chainRead(bIdOf(i)),
    program,
    period,
    exists: !!row,
    status,
    claim_id: row ? `${wallet}:${program}:${period}` : null,
    contract_address: fakeHash("VoucherIssuer").slice(0, 42),
    first: row?.first ?? 0,
    second: row?.second ?? 0,
    amount: row?.amount ?? 0,
    issued_amount: status === "Issued" ? (row?.amount ?? 0) : 0,
    reason_code: cur?.reason_code ?? null,
    evidence_reference: row?.evidence ?? null,
    unallocated_budget: S().budget[p],
    budget_scope: "program_global_unallocated",
    expiry: VOUCHER_EXPIRY,
    expired: isExpired(),
  };
}

// ── 정산 ──

const settlementIdOf = (i: number) => `ST-202610-${String(i + 1).padStart(3, "0")}`;
function settlementFixture(i: number) {
  const b = BUILDINGS[i];
  if (!b.sold) return null;
  const gross = b.sold * MONTHLY_FEE;
  const pg = Math.round(gross * PG_RATE);
  const net = gross - pg;
  const building = Math.round(net * BUILDING_SHARE);
  const fixed = SETTLEMENT_STAGE[i] as "draft" | "deposited" | undefined;
  const stage: "draft" | "deposited" | "converted" = fixed ?? "converted";
  return { sid: settlementIdOf(i), sold: b.sold, gross, pg, net, building, operator: net - building, stage };
}
const findSettlement = (sid: string) => BUILDINGS.findIndex((_, j) => settlementIdOf(j) === sid && settlementFixture(j));
const idxOfSettlement = (sid: string) => {
  const i = findSettlement(sid);
  if (i < 0) throw new ApiError(409, "SETTLEMENT_NOT_FOUND", "Settlement not found");
  return i;
};
// 미유올 제출 확정 (SettlementSubmitted). 빌라 1동은 미유올 화면에서 제출, 나머지는 11.01 제출
function submissionOf(i: number): SettlementSub | null {
  const f = settlementFixture(i);
  if (!f) return null;
  if (f.stage === "draft") return S().settlements[f.sid] ?? null;
  return { tx: fakeHash(`submit-${f.sid}`), at: tsOf(settlementSubmittedAt(i)), job_id: uuidOf(`submit-${f.sid}`), evidence_reference: `demo-parking-oct-${i + 1}` };
}
// 처리 중이거나 확정된 제출 Job (사전 거절·실패 제외)
const liveSubmitJob = (sid: string) =>
  Object.values(S().jobs).find((j) => j.action === "submit_settlement" && j.payload.settlement_id === sid && j.status !== "PRECHECK_FAILED" && j.status !== "REVERTED");
function depositOf(i: number): DepositConfirmationResponse | null {
  const f = settlementFixture(i);
  if (!f) return null;
  if (f.stage !== "draft")
    return {
      source: "database",
      confirmation_kind: "demo_evidence_only",
      settlement_id: f.sid,
      amount: f.building,
      reference: `demo-deposit-${f.sid.toLowerCase()}`,
      actor_role: "bankH",
      recorded_at: `2026-11-0${2 + (i % 3)}T10:${String(10 + i).padStart(2, "0")}:00+09:00`,
    };
  return S().deposits[f.sid] ?? null;
}
function conversionOf(i: number) {
  const f = settlementFixture(i);
  if (!f) return null;
  if (f.stage === "converted") return { tx: fakeHash(`convert-${f.sid}`), at: tsOf(`2026-11-0${3 + (i % 4)}T09:${String(10 + i).padStart(2, "0")}:00+09:00`), job_id: uuidOf(`convert-${f.sid}`) };
  return S().converted[f.sid] ?? null;
}

// ── 지급 요청 ──

type Req = RequestFixture & { key: string };
function requestsOf(i: number): Req[] {
  const today = dayOf(S().clock);
  const list: Req[] = REQUESTS.filter((r) => r.building === i && dayOf(tsOf(r.created)) <= today).map((r) => ({ ...r, key: `${i}:${r.id}` }));
  // 9월분 운영보전금의 10월 사용 = 업체 지급 요청 (이미 지급)
  const sept = septIssued(i);
  const spend = sept[0] + sept[1] - octoberKeep(i, sept[0] + sept[1]);
  if (spend > 0) {
    const vendor = OCT_VENDORS[i % OCT_VENDORS.length];
    const purpose = ["PARKING_PAINTING", "CLEANING", "GATE_REPAIR", "SPACE_MARKING"][i % 4];
    const day = 18 + (i % 10);
    list.push({ building: i, id: 101, purpose, vendor, amount: spend, source: 1, created: `2026-10-${day - 2}T10:00:00+09:00`, paidAt: `2026-10-${day}T10:${String(10 + i).padStart(2, "0")}:00+09:00`, key: `${i}:101` });
  }
  return list;
}
function septIssued(i: number) {
  const s = { 0: 0, 1: 0 } as Record<ProgramId, number>;
  for (const program of [0, 1] as ProgramId[]) {
    const c = claimOf(i, program, PRIOR_PERIODS[4]);
    if (c.status === "Issued") s[program] = c.amount;
  }
  return s;
}
// 운영보전금 먼저 (12절 사용 순서)
function splitVoucher(amount: number, bal: Record<ProgramId, number>): Split {
  const op = Math.min(amount, bal[0]);
  return { 0: op, 1: Math.min(amount - op, bal[1]), parking: 0 };
}
function paidOf(r: Req, bal: Record<ProgramId, number>): { tx: string; at: number; split: Split; job_id: string | null } | null {
  const live = S().paid[r.key];
  if (live) return live;
  if (!r.paidAt) return null;
  const split = r.source === 0 ? { 0: 0, 1: 0, parking: r.amount } : splitVoucher(r.amount, bal);
  return { tx: fakeHash(`pay-${r.key}`), at: tsOf(r.paidAt), split, job_id: null };
}

// ── 건물 지갑: 세 재원 잔액과 장부 activity (시간 순으로 계산) ──

type Flow = { parking: number; bal: Record<ProgramId, number>; entries: ActivityEntry[] };
function flowOf(i: number): Flow {
  const st = S();
  const entries: ActivityEntry[] = [];
  const entry = (e: Partial<ActivityEntry> & Pick<ActivityEntry, "entry_key" | "action" | "effect">): ActivityEntry => ({
    category: "voucher",
    funds: [],
    amount: null,
    amount_source: null,
    program: null,
    period: null,
    request_id: null,
    settlement_id: null,
    job_id: null,
    job_status: "CONFIRMED",
    chain_status: null,
    proof_status: "confirmed",
    tx_hash: null,
    receipt: null,
    source: "chain+database",
    stage: null,
    reason_code: null,
    demo_timestamp: null,
    demo_time_source: "receipt_block",
    ...e,
  });
  const receipt = (n: number) => ({ status: 1, block_number: n, confirmations: 60, gas_used: 182_000 });
  // 시간 순 사건 목록
  type Ev = { at: number; run: () => void };
  const evs: Ev[] = [];
  let parking = parkingBase(i);
  const bal = { 0: 0, 1: 0 } as Record<ProgramId, number>;

  // 9월분 발행 (10.10)
  const sept = septIssued(i);
  for (const program of [0, 1] as ProgramId[])
    if (sept[program])
      evs.push({
        at: Date.UTC(2026, 9, 10, 1) / 1000,
        run: () => {
          bal[program] += sept[program];
          entries.push(
            entry({ entry_key: `issue-${i}-${program}-202609`, action: "issue_claim", effect: "issue", funds: [VOUCHER_FUND[program]], amount: sept[program], amount_source: "chain_event", program, period: 202609, chain_status: "Issued", tx_hash: fakeHash(`issue-${i}-${program}-202609`), receipt: receipt(900 + i), demo_timestamp: Date.UTC(2026, 9, 10, 1) / 1000 }),
          );
        },
      });
  // 10월분 발행 (은행 A issue_claim)
  for (const program of [0, 1] as ProgramId[]) {
    const iss = st.issued[`${i}:${program}`];
    if (!iss) continue;
    const amount = claimOf(i, program, REVIEW_PERIOD).amount;
    evs.push({
      at: iss.at,
      run: () => {
        bal[program] += amount;
        entries.push(
          entry({ entry_key: `issue-${i}-${program}-202610`, action: "issue_claim", effect: "issue", funds: [VOUCHER_FUND[program]], amount, amount_source: "chain_event", program, period: REVIEW_PERIOD, chain_status: "Issued", job_id: iss.job_id, tx_hash: iss.tx, receipt: receipt(block()), demo_timestamp: iss.at }),
        );
      },
    });
  }
  // 10월 정산 전환 (은행 A convert_settlement)
  const f = settlementFixture(i);
  const conv = conversionOf(i);
  if (f && conv)
    evs.push({
      at: conv.at,
      run: () => {
        parking += f.building;
        entries.push(
          entry({ entry_key: `convert-${f.sid}`, action: "convert_settlement", category: "settlement", effect: "conversion", funds: ["parking_revenue"], amount: f.building, amount_source: "chain_event", period: REVIEW_PERIOD, settlement_id: f.sid, chain_status: "Converted", job_id: conv.job_id, tx_hash: conv.tx, receipt: receipt(1000 + i), demo_timestamp: conv.at }),
        );
      },
    });
  // 지급 (주민 승인 → 은행 A execute_payment). 은행 간 결제와 같은 거래
  for (const r of requestsOf(i)) {
    const live = st.paid[r.key];
    const at = live ? live.at : r.paidAt ? tsOf(r.paidAt) : null;
    if (at === null) continue;
    evs.push({
      at,
      run: () => {
        const p = paidOf(r, bal)!;
        const parts: [string, number, ProgramId | null][] =
          r.source === 0 ? [["parking_revenue", p.split.parking, null]] : [[VOUCHER_FUND[0], p.split[0], 0], [VOUCHER_FUND[1], p.split[1], 1]];
        if (r.source === 0) parking -= p.split.parking;
        else {
          bal[0] -= p.split[0];
          bal[1] -= p.split[1];
        }
        for (const [fund, amount, program] of parts)
          if (amount)
            entries.push(
              entry({ entry_key: `pay-${r.key}-${fund}`, action: "execute_payment", category: r.source === 0 ? "parking_payment" : "voucher_payment", effect: "payment", funds: [fund], amount, amount_source: "chain_event", program, request_id: String(r.id), chain_status: "Paid", job_id: p.job_id, tx_hash: p.tx, receipt: receipt(1100 + i), demo_timestamp: p.at }),
            );
      },
    });
  }
  // 사전 거절된 지급 시도 (DB 기록. TX 없음, 잔액 불변)
  const rejects: { key: string; r: Req; at: number; code: string; job_id: string | null }[] = [];
  for (const j of Object.values(st.jobs))
    if (j.action === "execute_payment" && j.status === "PRECHECK_FAILED" && j.building_id === bIdOf(i)) {
      const r = requestsOf(i).find((x) => String(x.id) === String(j.target_request_id));
      if (r) rejects.push({ key: j.id, r, at: j.demo_ts, code: j.error_code ?? "PRECHECK_FAILED", job_id: j.id });
    }
  for (const x of rejects)
    evs.push({
      at: x.at,
      run: () =>
        entries.push(
          entry({ entry_key: `reject-${x.key}`, action: "execute_payment", category: x.r.source === 0 ? "parking_payment" : "voucher_payment", effect: "none", amount: x.r.amount, amount_source: "database", request_id: String(x.r.id), job_id: x.job_id, job_status: "PRECHECK_FAILED", proof_status: "database_only", source: "database", stage: "precheck", reason_code: x.code, demo_timestamp: x.at, demo_time_source: "database_snapshot" }),
        ),
    });
  // 구청 심사 (자금 이동 없음, effect=none). 은행 A는 구청 Job을 볼 수 없어 승인 시각을 장부에서 읽음
  for (const program of [0, 1] as ProgramId[]) {
    const fr = fixtureReviewOf(i, program);
    if (!fr) continue;
    evs.push({
      at: fr.ts,
      run: () =>
        entries.push(
          entry({ entry_key: `review-${i}-${program}-${REVIEW_PERIOD}`, action: fr.action, category: "claim_review", effect: "none", amount: claimOf(i, program, REVIEW_PERIOD).amount, amount_source: "chain_event", program, period: REVIEW_PERIOD, chain_status: fr.status, tx_hash: fr.tx, receipt: receipt(980 + i), demo_timestamp: fr.ts }),
        ),
    });
  }
  for (const j of Object.values(st.jobs)) {
    if (!["approve_claim", "hold_claim", "reject_claim"].includes(j.action) || j.status !== "CONFIRMED" || j.building_id !== bIdOf(i)) continue;
    evs.push({
      at: j.demo_ts,
      run: () =>
        entries.push(
          entry({ entry_key: `review-${j.id}`, action: j.action, category: "claim_review", effect: "none", amount: claimOf(i, j.program ?? 0, REVIEW_PERIOD).amount, amount_source: "chain_event", program: j.program, period: j.claim_period, job_id: null, chain_status: j.action === "approve_claim" ? "Approved" : j.action === "hold_claim" ? "Held" : "Rejected", tx_hash: j.tx_hash, receipt: receipt(block()), demo_timestamp: j.demo_ts }),
        ),
    });
  }
  // 모바일 쪽 지급 요청 사전 거절 (예시 데이터. 요청 ID 없음, 잔액 불변)
  for (const [n, m] of MOBILE_REJECTS.entries()) {
    if (m.building !== i) continue;
    const at = tsOf(m.at);
    evs.push({
      at,
      run: () =>
        entries.push(
          entry({ entry_key: `mobile-reject-${i}-${n}`, action: m.action, category: m.source === 0 ? "parking_payment" : "voucher_payment", effect: "none", amount: m.amount, amount_source: "database", job_status: "PRECHECK_FAILED", proof_status: "database_only", source: "database", stage: "precheck", reason_code: m.code, demo_timestamp: at, demo_time_source: "database_snapshot" }),
        ),
    });
  }
  // 미유올 제출 (자금 이동 없음): 정산 제출, 월 실적 제출
  const sub = submissionOf(i);
  if (f && sub)
    evs.push({
      at: sub.at,
      run: () =>
        entries.push(
          entry({ entry_key: `submit-${f.sid}`, action: "submit_settlement", category: "settlement", effect: "none", amount: f.building, amount_source: "database", period: REVIEW_PERIOD, chain_status: "Submitted", job_id: sub.job_id, tx_hash: sub.tx, receipt: receipt(950 + i), demo_timestamp: sub.at }),
        ),
    });
  for (const program of [0, 1] as ProgramId[]) {
    const rec = recordOf(i, program);
    if (!rec) continue;
    evs.push({
      at: rec.at,
      run: () =>
        entries.push(
          entry({ entry_key: `record-${i}-${program}-${REVIEW_PERIOD}`, action: "submit_record", category: "claim_record", effect: "none", program, period: REVIEW_PERIOD, chain_status: "Recorded", job_id: rec.job_id, tx_hash: rec.tx, receipt: receipt(940 + i), demo_timestamp: rec.at }),
        ),
    });
  }
  // 시연 운영 (설정 건물 장부): 안건 마감, 시계 넘기기
  if (i === 0) {
    if (st.closed) {
      const c = st.closed;
      evs.push({ at: c.at, run: () => entries.push(entry({ entry_key: `close-${PROPOSAL.id}`, action: "close_proposal", category: "governance", effect: "none", chain_status: "Passed", job_id: c.job_id, tx_hash: c.tx, receipt: receipt(block()), demo_timestamp: c.at })) });
    }
    for (const m of st.clockMoves)
      evs.push({ at: m.at, run: () => entries.push(entry({ entry_key: `clock-${m.job_id}`, action: "advance_clock", category: "clock", effect: "none", job_id: m.job_id, tx_hash: m.tx, receipt: receipt(block()), demo_timestamp: m.at })) });
  }
  // 기한 경과 반납 (return_expired)
  for (const program of [0, 1] as ProgramId[]) {
    const r = st.returned[`${bIdOf(i)}:${program}`];
    if (!r) continue;
    evs.push({
      at: r.at,
      run: () => {
        bal[program] -= r.amount;
        entries.push(
          entry({ entry_key: `return-${i}-${program}`, action: "return_expired", effect: "return", funds: [VOUCHER_FUND[program]], amount: r.amount, amount_source: "chain_event", program, tx_hash: r.tx, receipt: receipt(block()), demo_timestamp: r.at }),
        );
      },
    });
  }
  evs.sort((a, b) => a.at - b.at).forEach((e) => e.run());
  entries.sort((a, b) => (b.demo_timestamp ?? 0) - (a.demo_timestamp ?? 0));
  return { parking, bal, entries };
}

function balancesOf(i: number): Balance[] {
  const { parking, bal } = flowOf(i);
  return [
    { fund: "parking_revenue", amount: parking, unit: "KRW", custody: "MockDepositToken (은행 A) / SettlementVault", source: "chain" },
    { fund: "operating_voucher", amount: bal[0], unit: "KRW", custody: "VoucherIssuer program 0", source: "chain" },
    { fund: "incentive_voucher", amount: bal[1], unit: "KRW", custody: "VoucherIssuer program 1", source: "chain" },
  ];
}

// mock 내부 필드를 뺀 Job 응답
function publicJob(j: MockJob): Job {
  return {
    id: j.id,
    action: j.action,
    status: j.status,
    tx_hash: j.tx_hash,
    error_code: j.error_code,
    error_name: j.error_name,
    precheck_selector: j.precheck_selector,
    program: j.program,
    claim_period: j.claim_period,
    claim_id: j.claim_id,
    approval_job_id: j.approval_job_id,
    request_id: j.request_id,
    target_request_id: j.target_request_id,
    recorded_at: j.recorded_at,
    audit_url: j.audit_url,
  };
}

// 시작 상태에 이미 확정돼 있던 Job (이력 응답용)
function fixedJob(id: string, action: string, recorded_at: string, tx_hash: string, extra: Partial<Job> = {}): Job {
  return {
    id,
    action,
    status: "CONFIRMED",
    tx_hash,
    error_code: null,
    error_name: null,
    precheck_selector: null,
    program: null,
    claim_period: null,
    claim_id: null,
    approval_job_id: null,
    request_id: null,
    target_request_id: null,
    recorded_at,
    audit_url: `/v1/jobs/${id}/audit`,
    ...extra,
  };
}

// 처리 중 → 결과. 시간이 지난 Job을 확정하고 효과를 반영
function tick() {
  const st = S();
  let changed = false;
  for (const j of Object.values(st.jobs)) {
    if (j.dispatched_at === null || !isPendingJob(j.status)) continue;
    const el = Date.now() - j.dispatched_at;
    if (el < 300) continue;
    if (el < j.delay) {
      if (j.status !== "SUBMITTED") {
        j.status = "SUBMITTED";
        j.tx_hash = fakeHash(`tx-${j.id}`);
        changed = true;
      }
      continue;
    }
    j.tx_hash = fakeHash(`tx-${j.id}`);
    if (j.force === "reverted") {
      j.status = "REVERTED";
      j.error_name = "ExecutionReverted";
    } else {
      j.status = "CONFIRMED";
      apply(j);
    }
    changed = true;
  }
  if (changed) save();
}

function apply(j: MockJob) {
  if (j.applied) return;
  j.applied = true;
  const st = S();
  const p = j.payload;
  const at = j.demo_ts;
  switch (j.action) {
    case "submit_settlement":
      st.settlements[String(p.settlement_id)] = { tx: j.tx_hash!, at, job_id: j.id, evidence_reference: String(p.evidence_reference) };
      break;
    case "submit_record":
      st.records[`${idxOfWallet(p.building_wallet)}:${p.program}`] = {
        tx: j.tx_hash!,
        at,
        job_id: j.id,
        first: Number(p.first),
        second: Number(p.second),
        evidence_reference: p.evidence_reference ? String(p.evidence_reference) : null,
      };
      break;
    case "approve_claim":
      st.reviews[`${idxOfWallet(p.building_wallet)}:${p.program}`] = { status: "Approved", reason_code: null };
      break;
    case "hold_claim":
    case "reject_claim":
      st.reviews[`${idxOfWallet(p.building_wallet)}:${p.program}`] = {
        status: j.action === "hold_claim" ? "Held" : "Rejected",
        reason_code: decodeReason(String(p.reason)),
      };
      break;
    case "fund_budget_approve":
      st.allowances[j.id] = { amount: Number(p.amount), used: false };
      break;
    case "fund_budget":
      st.allowances[String(p.approval_job_id)].used = true;
      st.budget[P[Number(p.program)]] += Number(p.amount);
      break;
    case "return_expired": {
      const i = idxOfWallet(p.building_wallet);
      const program = Number(p.program) as ProgramId;
      st.returned[`${bIdOf(i)}:${program}`] = { amount: flowOf(i).bal[program], tx: j.tx_hash!, at };
      break;
    }
    case "issue_claim": {
      const i = idxOfWallet(p.building_wallet);
      const program = Number(p.program) as ProgramId;
      st.budget[P[program]] -= claimOf(i, program, REVIEW_PERIOD).amount;
      st.issued[`${i}:${program}`] = { tx: j.tx_hash!, at, job_id: j.id };
      break;
    }
    case "convert_settlement":
      st.converted[String(p.settlement_id)] = { tx: j.tx_hash!, at, job_id: j.id };
      break;
    case "close_proposal":
      st.closed = { tx: j.tx_hash!, at, job_id: j.id };
      break;
    case "advance_clock":
      st.clockMoves.push({ tx: j.tx_hash!, at, job_id: j.id, from: st.clock, to: Number(p.next_timestamp) });
      st.clock = Number(p.next_timestamp);
      break;
    case "execute_payment": {
      const i = idxOf(j.building_id);
      const r = requestsOf(i).find((x) => String(x.id) === String(p.request_id))!;
      const { bal } = flowOf(i);
      const split = r.source === 0 ? { 0: 0, 1: 0, parking: r.amount } : splitVoucher(r.amount, bal);
      st.paid[r.key] = { tx: j.tx_hash!, at, job_id: j.id, split };
      break;
    }
  }
}

// 온체인 사전 점검 (eth_call 흉내). 실패면 [error_code, error_name]
function precheck(j: MockJob): [string, string] | null {
  const st = S();
  const p = j.payload;
  if (j.action === "submit_settlement") {
    // 11절: 근거 식별자 없이 dispatch하면 사전 거절
    if (!p.evidence_reference) return ["SETTLEMENT_EVIDENCE_REQUIRED", "SettlementEvidenceRequired"];
    if (submissionOf(idxOfSettlement(String(p.settlement_id)))) return ["DUPLICATE_SETTLEMENT", "DuplicateSettlement"];
  }
  if (j.action === "submit_record") {
    const i = idxOfWallet(p.building_wallet);
    const program = Number(p.program) as ProgramId;
    if (Number(p.period) !== REVIEW_PERIOD || !baseClaim(i, P[program], REVIEW_PERIOD)) return ["NOT_ENROLLED", "NotEnrolled"];
    if (recordOf(i, program)) return ["CLAIM_ALREADY_RECORDED", "ClaimAlreadyRecorded"];
  }
  if (["approve_claim", "hold_claim", "reject_claim"].includes(j.action)) {
    const c = claimOf(idxOfWallet(p.building_wallet), Number(p.program) as ProgramId, Number(p.period));
    if (c.status !== "Recorded") return ["CLAIM_NOT_RECORDED", "ClaimNotRecorded"];
    if (j.action === "approve_claim" && !c.amount) return ["CLAIM_NOT_ELIGIBLE", "ClaimNotEligible"];
  }
  if (j.action === "fund_budget") {
    const a = st.allowances[String(p.approval_job_id)];
    if (!a || a.used || a.amount !== Number(p.amount)) return ["EXACT_ALLOWANCE_REQUIRED", "ExactAllowanceRequired"];
  }
  if (j.action === "return_expired") {
    if (!isExpired()) return ["VOUCHER_NOT_EXPIRED", "VoucherNotExpired"];
    if (!flowOf(idxOfWallet(p.building_wallet)).bal[Number(p.program) as ProgramId]) return ["NOTHING_TO_RETURN", "NothingToReturn"];
  }
  if (j.action === "issue_claim") {
    const i = idxOfWallet(p.building_wallet);
    const program = Number(p.program) as ProgramId;
    const c = claimOf(i, program, Number(p.period));
    if (c.status !== "Approved") return ["CLAIM_NOT_APPROVED", "ClaimNotApproved"];
    if (st.budget[P[program]] < c.amount) return ["INSUFFICIENT_BUDGET", "InsufficientBudget"];
  }
  if (j.action === "convert_settlement") {
    const i = idxOfSettlement(String(p.settlement_id));
    if (conversionOf(i)) return ["ALREADY_CONVERTED", "AlreadyConverted"];
  }
  if (j.action === "execute_payment") {
    // 실행 때 다시 검사: 상태, 허용 범위, 기한, 월 한도, 잔액 (10절)
    const i = idxOf(j.building_id);
    const r = requestsOf(i).find((x) => String(x.id) === String(p.request_id));
    if (!r) return ["REQUEST_NOT_FOUND", "RequestNotFound"];
    const { parking, bal, entries } = flowOf(i);
    if (paidOf(r, bal)) return ["ALREADY_PAID", "AlreadyPaid"];
    if (r.source === 1 && !IN_SCOPE.includes(r.purpose)) return ["PURPOSE_NOT_ALLOWED", "PurposeNotAllowed"];
    if (r.source === 1 && isExpired()) return ["VOUCHER_EXPIRED", "VoucherExpired"];
    if (r.source === 0) {
      const limit = MONTHLY_LIMIT[i];
      const used = entries.filter((e) => e.effect === "payment" && e.funds.includes("parking_revenue") && (e.demo_timestamp ?? 0) >= Date.UTC(2026, 9, 31, 15) / 1000).reduce((s, e) => s + (e.amount ?? 0), 0);
      if (limit && used + r.amount > limit) return ["MONTHLY_LIMIT_EXCEEDED", "MonthlyLimitExceeded"];
      if (parking < r.amount) return ["INSUFFICIENT_BALANCE", "InsufficientBalance"];
    } else if (bal[0] + bal[1] < r.amount) return ["INSUFFICIENT_VOUCHER_BALANCE", "InsufficientVoucherBalance"];
  }
  if (j.action === "advance_clock") {
    // DemoClock은 앞으로만
    if (!Number.isInteger(p.next_timestamp) || Number(p.next_timestamp) <= st.clock) return ["CLOCK_NOT_FORWARD", "ClockNotForward"];
  }
  if (j.action === "close_proposal") {
    const g = proposalOf();
    if (String(p.proposal_id) !== g.proposal_id) return ["PROPOSAL_NOT_FOUND", "ProposalNotFound"];
    if (st.closed) return ["PROPOSAL_ALREADY_CLOSED", "ProposalAlreadyClosed"];
    if (!g.can_close) return ["VOTING_OPEN", "VotingOpen"];
  }
  return null;
}

// 안건 #1 (모바일 쪽 예시 데이터). 마감은 DemoClock >= deadline 또는 전원 투표 때만
function proposalOf(): Proposal {
  const st = S();
  const deadline = tsOf(PROPOSAL.deadline);
  const voters: Voter[] = PROPOSAL.votes.map((v, n) => ({ owner: `owner${n + 1}`, weight: 1, voted: v !== null, support: v }));
  const passed = st.clock >= deadline;
  const all = voters.every((v) => v.voted);
  const yes = voters.filter((v) => v.support === true);
  const total = voters.reduce((s, v) => s + v.weight, 0);
  const pass = yes.length * 2 > voters.length && yes.reduce((s, v) => s + v.weight, 0) * 2 > total;
  return {
    proposal_id: String(PROPOSAL.id),
    state: st.closed ? (pass ? "Passed" : "Failed") : "Open",
    created_at: tsOf(PROPOSAL.created),
    deadline,
    voters,
    voting_open: !st.closed && !passed,
    deadline_passed: passed,
    can_close: !st.closed && (passed || all),
    close_event: st.closed ? { tx_hash: st.closed.tx, block_number: block(), block_hash: fakeHash(`close-${st.closed.tx}`), log_index: 1, source: "chain_log" } : null,
  };
}

function settlementRead(i: number): SettlementReadResponse {
  const f = settlementFixture(i)!;
  const sub = submissionOf(i);
  // 제출 Job 확정 전(또는 거절)은 DRAFT. 가장 최근 제출 Job을 참조
  const pending = sub ? null : (Object.values(S().jobs).filter((j) => j.action === "submit_settlement" && j.payload.settlement_id === f.sid).pop() ?? null);
  const dep = depositOf(i);
  const conv = conversionOf(i);
  const convJob = Object.values(S().jobs).find((j) => j.action === "convert_settlement" && j.payload.settlement_id === f.sid);
  const { parking } = flowOf(i);
  const verified = !!conv;
  return {
    source: "chain+database",
    record: {
      record_id: uuidOf(`record-${f.sid}`),
      period: REVIEW_PERIOD,
      settlement_id: f.sid,
      gross_amount: f.gross,
      pg_fee: f.pg,
      net_amount: f.net,
      building_amount: f.building,
      operator_amount: f.operator,
      state: conv ? "CONVERTED" : sub ? "SUBMITTED" : "DRAFT",
      submitter_role: "platform",
      source_reference: sub?.evidence_reference ?? (pending?.payload.evidence_reference as string | undefined) ?? null,
      submit_job_id: sub?.job_id ?? pending?.id ?? null,
      convert_job_id: conv?.job_id ?? convJob?.id ?? null,
      deposit_confirmation: dep,
    },
    chain: { ...chainRead(bIdOf(i)), settlement_id: f.sid, settlement_id_hex: toBytes32(f.sid), exists: !!sub, converted: !!conv, building_share: f.building, vault_balance: parking },
    amount_matches: true,
    submission_event: sub ? { tx_hash: sub.tx, block_number: 950 + i, block_hash: fakeHash(`sb-${f.sid}`), log_index: 1, source: "chain_log" } : null,
    conversion_event: conv ? { tx_hash: conv.tx, block_number: 1000 + i, block_hash: fakeHash(`cb-${f.sid}`), log_index: 2, source: "chain_log" } : null,
    conversion_verified: verified,
    unsupported: [],
  };
}

function requestRead(i: number, r: Req): PaymentReadResponse {
  const { bal } = flowOf(i);
  const p = paidOf(r, bal);
  const jobs = Object.values(S().jobs).filter((j) => j.action === "execute_payment" && j.building_id === bIdOf(i) && String(j.target_request_id) === String(r.id));
  return {
    ...chainRead(bIdOf(i)),
    request_id: String(r.id),
    amount: r.amount,
    recipient: addrOf(r.vendor),
    purpose: toBytes32(r.purpose),
    payment_source: r.source,
    service_confirmed: true,
    approvals: 2,
    approvals_required: 2,
    chain_status: p ? "Paid" : "Ready",
    creation_event: ev(`req-${r.key}`, 800 + i),
    execution_event: p ? { tx_hash: p.tx, block_number: 1100 + i, block_hash: fakeHash(`eb-${r.key}`), log_index: 3, source: "chain_log" } : null,
    related_jobs: jobs.map((j) => ({ job_id: j.id, status: j.status, source: "database", recorded_at: j.recorded_at })),
  };
}

// ── 은행 간 결제 (지급 1건 = 거래 1건). 장부 activity의 지급 항목을 거래 해시로 묶음 ──
function interbankMoves() {
  return BUILDINGS.flatMap((_, i) => {
    const byTx = new Map<string, { at: string; amount: number }>();
    for (const e of flowOf(i).entries) {
      if (e.effect !== "payment" || !e.tx_hash) continue;
      const cur = byTx.get(e.tx_hash) ?? { at: isoOf(e.demo_timestamp ?? 0), amount: 0 };
      cur.amount += e.amount ?? 0;
      byTx.set(e.tx_hash, cur);
    }
    return [...byTx].map(([tx_hash, v]) => ({ at: v.at, amount: v.amount, tx_hash }));
  });
}
// 업체가 은행 B에서 받은 일반 예금토큰 합계 (지급 요청의 수취 업체 기준)
function vendorReceived(vendor: string) {
  return BUILDINGS.reduce((sum, _, i) => {
    const reqs = requestsOf(i);
    return sum + flowOf(i).entries.filter((e) => e.effect === "payment" && reqs.find((r) => String(r.id) === e.request_id)?.vendor === vendor).reduce((s, e) => s + (e.amount ?? 0), 0);
  }, 0);
}
// 처리 중인 예금 전환을 시간이 지나면 완료로
function settleConversions() {
  let changed = false;
  for (const c of S().conversions)
    if (c.status === "PROCESSING" && Date.now() - c.created_ms >= 1000) {
      c.status = "DONE";
      c.done_at = isoOf(nextTs());
      changed = true;
    }
  if (changed) save();
}
const stripMs = ({ created_ms, ...c }: VendorConversion & { created_ms: number }): VendorConversion => (void created_ms, c);

const mock = {
  async listBuildings(): Promise<BuildingInfo[]> {
    return BUILDINGS.map((b, i) => ({ building_id: bIdOf(i), building_wallet: walletOf(i), name: b.name, dong: b.dong }));
  },
  // 은행 A가 보는 정산: 미유올 제출이 확정된 것만
  async listSettlements(): Promise<SettlementRef[]> {
    tick();
    return BUILDINGS.flatMap((_, i) => (submissionOf(i) ? [{ building_id: bIdOf(i), settlement_id: settlementIdOf(i) }] : []));
  },
  async listPlatformSettlements(period: number): Promise<PlatformSettlement[]> {
    if (period !== REVIEW_PERIOD) return [];
    return BUILDINGS.flatMap((_, i) => {
      const f = settlementFixture(i);
      if (!f) return [];
      return [{ building_id: bIdOf(i), settlement_id: f.sid, period, sold: f.sold, monthly_fee: MONTHLY_FEE, gross_amount: f.gross, pg_fee: f.pg, net_amount: f.net, building_amount: f.building, operator_amount: f.operator, evidence_reference: `demo-parking-oct-${i + 1}` }];
    });
  },
  async listPlatformRecords(period: number): Promise<PlatformRecord[]> {
    if (period !== REVIEW_PERIOD) return [];
    return BUILDINGS.flatMap((_, i) =>
      ([0, 1] as ProgramId[]).flatMap((program) => {
        const base = baseClaim(i, P[program], period);
        return base ? [{ building_id: bIdOf(i), building_wallet: walletOf(i), program, period, first: base.first, second: base.second, evidence_reference: evidenceOf(i, P[program], period) }] : [];
      }),
    );
  },
  async listPaymentRequests(): Promise<RequestRef[]> {
    tick();
    return BUILDINGS.flatMap((_, i) =>
      requestsOf(i).map((r) => ({ building_id: bIdOf(i), request_id: String(r.id), purpose_code: r.purpose, recipient_label: r.vendor, created_at: r.created })),
    );
  },
  async getClock(): Promise<ClockResponse> {
    tick();
    return { timestamp: S().clock, period: periodOf(S().clock), timezone: "Asia/Seoul", operator: fakeHash("operator").slice(0, 42), operator_visible: true };
  },
  async getGovernance(buildingId: string): Promise<GovernanceResponse> {
    tick();
    const g = proposalOf();
    return { ...chainRead(buildingId), current_proposal_id: g.proposal_id, current_proposal: g, owner_count: g.voters.length, total_weight: g.voters.reduce((s, v) => s + v.weight, 0) };
  },
  async getActions(): Promise<ActionsResponse> {
    return {
      actions: Object.keys(ACTION_ROLE).map((a) => ({ action: a, allowed_roles: a === "execute_payment" ? ["bankH","bankA"] : [ACTION_ROLE[a]], contract: ACTION_CONTRACT[a], function: a, signer_role: a === "execute_payment" ? null : ACTION_ROLE[a], execution: "job" })),
      chain_writes_enabled: query("mock_writes") !== "off",
    };
  },
  async getSupport(buildingId: string): Promise<SupportResponse> {
    tick();
    const i = idxOf(buildingId);
    const b = BUILDINGS[i];
    const { bal } = flowOf(i);
    const R = FIXTURE_RULES;
    return {
      ...chainRead(buildingId),
      building_wallet: walletOf(i),
      support_mode: (b.support ?? "op") === "op" ? "operating_subsidy" : "management_fee",
      enrolled: true,
      programs: ([0, 1] as ProgramId[]).map((program) => ({
        program,
        scope: VOUCHER_SCOPE,
        expiry: VOUCHER_EXPIRY,
        expired: isExpired(),
        voucher_balance: bal[program],
        unallocated_budget: S().budget[P[program]],
        budget_scope: "program_global_unallocated",
        rule:
          program === 0
            ? { min_open_spaces: R.op.minOpen, amount_per_space: R.op.perSpace }
            : { usage_threshold_bps: R.inc.threshold * 10_000, amount_per_used_space: R.inc.perSold },
      })),
      balances: balancesOf(i),
    };
  },
  async getClaim(buildingId: string, program: ProgramId, period: number): Promise<ClaimResponse> {
    tick();
    return claimOf(idxOf(buildingId), program, period);
  },
  async getClaimHistory(buildingId: string, program: ProgramId, period: number): Promise<ClaimHistoryResponse> {
    tick();
    const i = idxOf(buildingId);
    const claim = claimOf(i, program, period);
    const jobs: Job[] = [];
    const claimRef = { program, claim_period: period, claim_id: claim.claim_id };
    if (period === REVIEW_PERIOD) {
      // 지금 처리한 Job (시연 건물 제출·심사, 은행 A 발행) + 10.31 제출·11.09 심사 Job (확정)
      for (const j of Object.values(S().jobs)) if (j.claim_id && j.claim_id === claim.claim_id) jobs.push(publicJob(j));
      const rec = recordOf(i, program);
      if (rec && !isDemo(i)) jobs.push(fixedJob(rec.job_id, "submit_record", recordSubmittedAt(i), rec.tx, claimRef));
      const fr = fixtureReviewOf(i, program);
      if (fr) jobs.push(fixedJob(fr.job_id, fr.action, fr.at, fr.tx, claimRef));
    } else if (claim.exists) {
      // 5~9월 구청 심사 Job (확정)
      const m = period % 100;
      const action = claim.status === "Held" ? "hold_claim" : claim.status === "Rejected" ? "reject_claim" : "approve_claim";
      const at = `2026-${String(m + 1).padStart(2, "0")}-${String(4 + (i % 6)).padStart(2, "0")}T10:00:00+09:00`;
      jobs.push(fixedJob(uuidOf(`job-${i}-${program}-${period}`), action, at, fakeHash(`review-${i}-${program}-${period}`), claimRef));
    }
    jobs.sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at));
    return { source: "chain+database", business_kind: "claim", business_id: claim.claim_id ?? "", state: claim, jobs, limit: 50, offset: 0, has_more: false };
  },
  async getLedger(buildingId: string, include_activity: boolean): Promise<LedgerResponse> {
    tick();
    const i = idxOf(buildingId);
    const { entries } = flowOf(i);
    return {
      building_id: buildingId,
      chain_id: CHAIN_ID,
      block_number: block(),
      balances: balancesOf(i),
      settlements: [],
      source: "chain+database",
      activity: include_activity ? { source: "chain+database", audience: "institution", entries, has_more: false } : null,
    };
  },
  async getSettlement(buildingId: string, settlementId: string): Promise<SettlementReadResponse> {
    tick();
    const i = idxOfSettlement(settlementId);
    if (bIdOf(i) !== buildingId) throw new ApiError(404, "SETTLEMENT_NOT_FOUND", "Settlement not found");
    // 제출 Job을 만든 적이 없으면 기록 없음 (만들었으면 확정 전까지 DRAFT)
    if (!submissionOf(i) && !Object.values(S().jobs).some((j) => j.action === "submit_settlement" && j.payload.settlement_id === settlementId))
      throw new ApiError(409, "SETTLEMENT_NOT_FOUND", "Settlement not found");
    return settlementRead(i);
  },
  async getSettlementHistory(buildingId: string, settlementId: string): Promise<SettlementHistoryResponse> {
    const state = await mock.getSettlement(buildingId, settlementId);
    const i = idxOfSettlement(settlementId);
    const jobs = Object.values(S().jobs)
      .filter((j) => (j.action === "submit_settlement" || j.action === "convert_settlement") && j.payload.settlement_id === settlementId)
      .map(publicJob);
    // 시작 상태에 이미 확정된 제출·전환 Job
    const sub = submissionOf(i);
    if (sub && !jobs.some((j) => j.id === sub.job_id)) jobs.push(fixedJob(sub.job_id, "submit_settlement", isoOf(sub.at), sub.tx));
    const conv = conversionOf(i);
    if (conv && !jobs.some((j) => j.id === conv.job_id)) jobs.push(fixedJob(conv.job_id, "convert_settlement", isoOf(conv.at), conv.tx));
    jobs.sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at));
    return { source: "chain+database", business_kind: "settlement", business_id: settlementId, state, jobs, limit: 50, offset: 0, has_more: false };
  },
  async confirmDeposit(buildingId: string, body: { settlement_id: string; amount: number; reference: string; simulation_only: true }): Promise<DepositConfirmationResponse> {
    const st = S();
    const i = idxOfSettlement(body.settlement_id);
    if (bIdOf(i) !== buildingId) throw new ApiError(409, "SETTLEMENT_NOT_FOUND", "Settlement not found");
    // 11절: DB 제출 상태 SUBMITTED 이후에만
    if (!submissionOf(i)) throw new ApiError(409, "SETTLEMENT_SUBMISSION_NOT_CONFIRMED", "Settlement submission is not confirmed");
    if (!body.simulation_only) throw new ApiError(422, "INVALID_DEPOSIT_CONFIRMATION", "simulation_only must be true");
    const f = settlementFixture(i)!;
    if (body.amount !== f.building) throw new ApiError(409, "SETTLEMENT_AMOUNT_MISMATCH", "Amount does not match building share");
    const existing = depositOf(i);
    if (existing) return existing; // 같은 근거 재요청은 기존 기록
    const rec: DepositConfirmationResponse = {
      source: "database",
      confirmation_kind: "demo_evidence_only",
      settlement_id: f.sid,
      amount: f.building,
      reference: body.reference,
      actor_role: "bankH",
      recorded_at: isoOf(nextTs()),
    };
    st.deposits[f.sid] = rec;
    save();
    return rec;
  },
  async getRequest(buildingId: string, requestId: string): Promise<PaymentReadResponse> {
    tick();
    const i = idxOf(buildingId);
    const r = requestsOf(i).find((x) => String(x.id) === requestId);
    if (!r) throw new ApiError(404, "ONCHAIN_RECORD_NOT_FOUND", "Request not found");
    return requestRead(i, r);
  },
  async getRequestHistory(buildingId: string, requestId: string): Promise<PaymentHistoryResponse> {
    const state = await mock.getRequest(buildingId, requestId);
    const jobs = Object.values(S().jobs).filter((j) => j.action === "execute_payment" && j.building_id === buildingId && String(j.target_request_id) === requestId).map(publicJob);
    return { source: "chain+database", business_kind: "payment", business_id: requestId, state, jobs, limit: 50, offset: 0, has_more: false };
  },
  async getAudit(buildingId: string): Promise<AuditResponse> {
    tick();
    const i = idxOf(buildingId);
    const entries: AuditEntry[] = [];
    const f = settlementFixture(i);
    if (f) {
      // 시작 상태의 제출 (미유올 화면에서 제출한 건은 아래 Job 목록에서)
      if (f.stage !== "draft")
        entries.push({ id: uuidOf(`a-submit-${f.sid}`), job_id: uuidOf(`submit-${f.sid}`), actor_role: "platform", action: "submit_settlement", outcome: "CONFIRMED", reason_code: null, tx_hash: fakeHash(`submit-${f.sid}`), recorded_at: settlementSubmittedAt(i), details: { contract: "SettlementVault", function: "submitSettlement", business_kind: "settlement", business_id: f.sid, stage: "receipt" } });
      const dep = depositOf(i);
      if (dep) entries.push({ id: uuidOf(`a-dep-${f.sid}`), job_id: null, actor_role: "bankH", action: "deposit_confirmation", outcome: "RECORDED", reason_code: null, tx_hash: null, recorded_at: dep.recorded_at, details: { business_kind: "settlement", business_id: f.sid, stage: "demo_evidence_only" } });
    }
    for (const j of Object.values(S().jobs)) {
      if (j.building_id !== buildingId || isPendingJob(j.status)) continue;
      entries.push({
        id: uuidOf(`a-${j.id}`),
        job_id: j.id,
        actor_role: j.actor_role,
        action: j.action,
        outcome: j.status as AuditEntry["outcome"],
        reason_code: j.status === "PRECHECK_FAILED" ? j.error_code : null,
        tx_hash: j.status === "PRECHECK_FAILED" ? null : j.tx_hash,
        recorded_at: j.recorded_at,
        details: { contract: ACTION_CONTRACT[j.action], function: j.action, business_kind: j.claim_id ? "claim" : j.target_request_id ? "payment" : j.payload.settlement_id ? "settlement" : "budget", business_id: j.claim_id ?? j.target_request_id ?? String(j.payload.settlement_id ?? ""), stage: j.status === "PRECHECK_FAILED" ? "precheck" : "receipt" },
      });
    }
    entries.sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at));
    return { source: "database", building_id: buildingId, chain_id: CHAIN_ID, limit: 100, offset: 0, has_more: false, entries };
  },
  async getSettlementAccount(): Promise<SettlementAccount> {
    return (await mock.getSettlementAccounts()).accounts[0];
  },
  // 은행 A·B 결제 계정. 지급 1건 = 은행 간 결제 1건 (업체는 은행 B 고객), 같은 거래 해시
  async getSettlementAccounts(): Promise<SettlementAccounts> {
    tick();
    const moves = interbankMoves();
    const sum = moves.reduce((s, o) => s + o.amount, 0);
    const byTime = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);
    const a: SettlementAccount = {
      bank: "은행 A",
      balance: CBDC_OPENING.amount - sum,
      entries: [{ at: CBDC_OPENING.at, kind: "mint" as const, counterparty: "한국은행", amount: CBDC_OPENING.amount, tx_hash: fakeHash("cbdc-opening") }, ...moves.map((m) => ({ ...m, kind: "interbank_out" as const, counterparty: "은행 B" }))].sort(byTime),
      source: "demo_setting",
    };
    const b: SettlementAccount = {
      bank: "은행 B",
      balance: CBDC_OPENING_B.amount + sum,
      entries: [{ at: CBDC_OPENING_B.at, kind: "mint" as const, counterparty: "한국은행", amount: CBDC_OPENING_B.amount, tx_hash: fakeHash("cbdc-opening-b") }, ...moves.map((m) => ({ ...m, kind: "interbank_in" as const, counterparty: "은행 A" }))].sort(byTime),
      source: "demo_setting",
    };
    return { issued: CBDC_OPENING.amount + CBDC_OPENING_B.amount, accounts: [a, b], source: "demo_setting" };
  },
  async listVendors(): Promise<VendorAccount[]> {
    tick();
    settleConversions();
    return VENDORS.map((v) => ({
      vendor: v.name,
      bank: "은행 B" as const,
      opening_balance: v.opening,
      conversions: S().conversions.filter((c) => c.vendor === v.name).map(stripMs),
      source: "demo_setting" as const,
    }));
  },
  // 예금 전환: 처리 중(1~2초) → 완료. 잔액보다 크면 거절
  async convertVendorDeposit(vendor: string, amount: number): Promise<VendorConversion> {
    const v = VENDORS.find((x) => x.name === vendor);
    if (!v) throw new ApiError(404, "VENDOR_NOT_FOUND", "Unknown vendor");
    if (!Number.isInteger(amount) || amount <= 0) throw new ApiError(422, "INVALID_AMOUNT", "Amount must be a positive integer");
    const converted = S().conversions.filter((c) => c.vendor === vendor).reduce((s, c) => s + c.amount, 0);
    if (v.opening + vendorReceived(vendor) - converted < amount) throw new ApiError(422, "INSUFFICIENT_BALANCE", "Insufficient deposit token balance");
    const rec = { id: newIdempotencyKey(), vendor, amount, destination: "은행 B 예금 계좌", requested_at: isoOf(nextTs()), status: "PROCESSING" as const, done_at: null, created_ms: Date.now() };
    S().conversions.push(rec);
    save();
    await new Promise((r) => setTimeout(r, 1200));
    settleConversions();
    return stripMs(S().conversions.find((c) => c.id === rec.id)!);
  },
  async createAction(action: string, payload: Record<string, unknown>, key: string, buildingId: string): Promise<Job> {
    const st = S();
    if (!ACTION_ROLE[action]) throw new ApiError(404, "ACTION_NOT_ALLOWED", `${action} is not allowed`);
    if (query("mock_writes") === "off") throw new ApiError(503, "CHAIN_WRITES_DISABLED", "Chain writes are disabled");
    if (st.idem[key]) return publicJob(st.jobs[st.idem[key]]);
    if (action === "fund_budget") {
      const a = st.allowances[String(payload.approval_job_id)];
      if (!payload.approval_job_id) throw new ApiError(409, "BUDGET_APPROVAL_JOB_REQUIRED", "approval_job_id required");
      if (!a) throw new ApiError(409, "BUDGET_APPROVAL_NOT_CONFIRMED", "Budget approval job is not confirmed");
      if (a.used) throw new ApiError(409, "BUDGET_APPROVAL_ALREADY_RESERVED", "Budget approval already used");
    }
    const ev = payload.evidence_reference;
    if (ev !== undefined && !EVIDENCE_PATTERN.test(String(ev))) throw new ApiError(422, "INVALID_ACTION_PAYLOAD", "evidence_reference must match [A-Za-z0-9_.:-]{1,128}");
    if (action === "submit_settlement") {
      // 11절: 같은 정산 ID는 다른 key로 다시 만들 수 없음. mock은 건물별 정해진 정산 ID만
      const sid = String(payload.settlement_id ?? "");
      const bytes = new TextEncoder().encode(sid).length;
      if (bytes < 1 || bytes > 32) throw new ApiError(422, "INVALID_ACTION_PAYLOAD", "settlement_id must be 1-32 UTF-8 bytes");
      const i = findSettlement(sid);
      if (i < 0) throw new ApiError(422, "INVALID_SETTLEMENT", "Unknown settlement in mock");
      const f = settlementFixture(i)!;
      const taken = !!submissionOf(i) || !!liveSubmitJob(sid);
      const same = Number(payload.period) === REVIEW_PERIOD && Number(payload.gross_amount) === f.gross;
      if (taken) throw new ApiError(409, same ? "DUPLICATE_SETTLEMENT" : "SETTLEMENT_CONTENT_CONFLICT", "Settlement already submitted");
      if (!same) throw new ApiError(422, "INVALID_SETTLEMENT", "Settlement content does not match");
      buildingId = bIdOf(i);
    }
    if (action === "submit_record") idxOfWallet(payload.building_wallet); // 403 BUILDING_WALLET_FORBIDDEN
    if (action === "convert_settlement") {
      // 11절: 제출 미확정·입금 근거 없음·금액 불일치·이미 전환 Job 있음은 Job 생성 전 409
      const i = idxOfSettlement(String(payload.settlement_id));
      if (!submissionOf(i)) throw new ApiError(409, "SETTLEMENT_SUBMISSION_NOT_CONFIRMED", "Settlement submission is not confirmed");
      if (!depositOf(i)) throw new ApiError(409, "DEPOSIT_CONFIRMATION_REQUIRED", "Deposit confirmation required");
      if (Number(payload.amount) !== settlementFixture(i)!.building) throw new ApiError(409, "SETTLEMENT_AMOUNT_MISMATCH", "Amount mismatch");
      const prev = Object.values(st.jobs).find((j) => j.action === "convert_settlement" && j.payload.settlement_id === payload.settlement_id && j.status !== "PRECHECK_FAILED" && j.status !== "REVERTED");
      if (prev || conversionOf(i)) throw new ApiError(409, "CONVERSION_ALREADY_CREATED", "Conversion job already exists");
      buildingId = bIdOf(i);
    }
    const program = typeof payload.program === "number" ? (payload.program as ProgramId) : null;
    const period = typeof payload.period === "number" ? payload.period : null;
    const id = newIdempotencyKey();
    const at = nextTs(); // 시연 시계 날짜 기준
    const job: MockJob = {
      id,
      action,
      status: "CREATED",
      tx_hash: null,
      error_code: null,
      error_name: null,
      precheck_selector: null,
      program,
      claim_period: period,
      claim_id: payload.building_wallet && program !== null && period ? `${String(payload.building_wallet).toLowerCase()}:${program}:${period}` : null,
      approval_job_id: (payload.approval_job_id as string) ?? null,
      request_id: null,
      target_request_id: payload.request_id !== undefined ? String(payload.request_id) : null,
      recorded_at: isoOf(at),
      audit_url: `/v1/jobs/${id}/audit`,
      building_id: buildingId,
      actor_role: action === "execute_payment" && requestsOf(idxOf(buildingId)).find(r=>r.id===Number(payload.request_id))?.source === 0 ? "bankH" : ACTION_ROLE[action],
      payload,
      dispatched_at: null,
      delay: 1000 + Math.round(Math.random() * 1000),
      force: query("mock_job"),
      applied: false,
      demo_ts: at,
    };
    st.jobs[id] = job;
    st.idem[key] = id;
    save();
    return publicJob(job);
  },
  async dispatchJob(id: string): Promise<Job> {
    const j = S().jobs[id];
    if (!j) throw new ApiError(404, "JOB_NOT_FOUND", "Job not found");
    if (j.status === "CREATED") {
      const fail: [string, string] | null = j.force === "precheck" ? ["MOCK_PRECHECK_REJECTED", "MockPrecheckRejected"] : precheck(j);
      if (fail) {
        j.status = "PRECHECK_FAILED";
        [j.error_code, j.error_name] = fail;
        j.precheck_selector = fakeHash(fail[1]).slice(0, 10);
      } else {
        j.status = "SIGNED";
        j.dispatched_at = Date.now();
      }
      save();
    }
    return publicJob(j);
  },
  async pollJob(id: string): Promise<Job> {
    tick();
    const j = S().jobs[id];
    if (!j) throw new ApiError(404, "JOB_NOT_FOUND", "Job not found");
    return publicJob(j);
  },
};

// mock 전용: 처리 내용 초기화 (시연 운영 화면). 시계는 advance_clock Job으로만 바뀜
export const mockControls = {
  get enabled() { return getApiMode() === "mock"; },
  reset() {
    actionAttempts.clear();
    state = fresh();
    save();
  },
  // 서명 대기 중인 Job 수 (시스템 상태용)
  pendingJobs: () => Object.values(S().jobs).filter((j) => isPendingJob(j.status)).length,
};

// mock 전용: 미유올 일별 개방 면수. API에 없음 (증빙 원문은 비공개, 참조 ID만 체인 밖 DB에 보관)
export function getRecordEvidence(buildingId: string, program: ProgramId, period: number): number[] | null {
  if (isHttp() || program !== 0 || period !== REVIEW_PERIOD) return null;
  const i = idxOf(buildingId);
  return dailyOpen(BUILDINGS[i], i);
}
