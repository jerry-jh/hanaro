# FastAPI OpenAPI and GIWA dispatch

## Deck8 매니페스트와 권한

- `GET /v1/deployment`는 매니페스트의 은행 문자·이름·역할, 건물 유형·은행·지갑, 업체 은행을 반환합니다. Bearer의 `building_ids`에 포함된 건물만 표시합니다.
- `GET /v1/buildings`과 건물별 업무 조회 API에서 매니페스트에 등록된 세 건물을 조회할 수 있습니다. `GET /v1/banks/{bank_role}/activity?building_id=building-3`으로 특정 건물의 은행 활동을 선택합니다.
- `GET /v1/support/outcomes`는 건물·프로그램별 청구와 지급 결과를 조회합니다. 기본 기간은 매니페스트의 `scenarioPeriod`이며 `period=YYYYMM`으로 선택할 수 있습니다. 미등록 업체 사전 거부는 발행 블록에서 `precheckRequest`의 `UNREGISTERED_RECIPIENT`를 재확인하며 해당 행의 `tx_hash`는 `null`입니다.
- Deck8의 은행 Bearer principal은 `bankA`부터 `bankH`까지를 사용합니다. 실연동 시연 쓰기와 주민 102·103·104호는 매니페스트 기본 건물인 `building-2`에 연결됩니다. 건물 2의 정산 전환·주차 지급 은행은 `bankD`, 청소업체 은행은 `bankF`입니다. 운영보전금·인센티브 지급의 실행자는 `bankA`입니다.

은행 역할 ID는 배포별로 문자와 일치합니다. 기존 다섯 은행 매니페스트는 기존 ID의 의미를 유지합니다. Deck8로 전환할 때는 기능에 따라 Bearer principal을 새로 구성하고 서명 환경의 역할 키도 맞춥니다.

| 종전 역할과 기능 | Deck8 역할 |
| --- | --- |
| `bankH` 주차수익 정산 전환·지급 | `bankD` |
| `bankA` 구금고·지원 재원 | `bankA` |
| `bankB` 청소업체 | `bankF` |
| `bankC` 수선·도색업체 | `bankG` |
| `bankD` 조명업체 | `bankH` |

## Phase 5-D deployed contract — 2026-11-21

The deployed GitHub main commit is `49cae6f`: HTTPS `/health` and
`/openapi.json` return 200, while `/ready` returns 404. The C-2 readiness and
bounded RPC changes described below exist in the local working tree and are not
in that deployed commit. Production DB revision remains 0002. Authentication
principals and production CORS origins are not configured. See the current
[Railway report](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md) and
[screen integration plan](FRONTEND_BACKEND_INTEGRATION_PLAN.md) for measured
results, migration approval gates, and the distinction between local and deployed
schemas. No production upgrade or GIWA write was performed.

## Phase 5-C-2 readiness and deployment preparation

`GET /health` retains its existing HTTP 200 diagnostic response. New anonymous
`GET /ready` returns `ReadinessResponse`: the existing health fields plus
`schema_status: ok | outdated | unavailable`, with HTTP 200 only when DB, chain,
revision `0003_settlement_workflow`, and required model columns are available;
otherwise HTTP 503. Both statuses are included in `/openapi.json`. Responses use
`Cache-Control: no-store`. Authentication secrets, actual CORS domains and key
custody still require a separate deployment check.

All action/Job/read/ledger contracts remain compatible. Read-only RPC transport
retries do not retry submission, nonce, receipt, transaction lookup or gas
estimation. Writes remain disabled. Actual Railway HTTPS is not yet verified;
see [Phase 5-C-2 report](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md) and the updated
[frontend guide](FE_API_GUIDE.md).

## Phase 5-B verification and schema

Current report: [PHASE5_VOUCHER_EVM_REPORT.md](PHASE5_VOUCHER_EVM_REPORT.md). Existing HTTP paths/action payloads remain unchanged. LedgerActivityRead.purpose now permits lighting. Five-bank source=1 proof requires VoucherSpent, matching draw sum and all atomic Transfer legs; incomplete proof remains missing_event with no completed financial effect and retains voucher source classification.

Additional safe rejection codes: BUDGET_EXCEEDED, ALREADY_ISSUED, DUPLICATE_RECORD, NOT_EXPIRED, EMPTY_VOUCHER_BALANCE, EMPTY_BUDGET. Existing Job states are unchanged. Real Anvil voucher issuance/A→C/D/expiry return, actual REVERTED Job and locally injected SUBMISSION_UNKNOWN recovery passed; actual GIWA remains unverified. Public ledger uses view=public, not a public=true query parameter.

## Phase 5-A current API

See [PHASE5_MULTIBANK_BACKEND_REPORT.md](PHASE5_MULTIBANK_BACKEND_REPORT.md). Phase 4 counts below are historical.

- `CONTRACT_ROOT` defaults to the sibling `../contracts` directory. `CHAIN_ABI_ROOT` defaults to its `abi/` subdirectory and can be overridden. Chain ID remains 91342. Seven ABIs bind eleven contract instances and twenty-five roles.
- New representative action: record_agreement with `{proposal_id:uint256,yes_count:uint256,yes_weight:uint256,evidence:bytes32}`. The contract checks nonzero evidence, bounds and absence of prior votes. Job UUID and target_proposal_id differ. VotesAlreadyCast maps to VOTES_ALREADY_CAST.
- 22 action specifications. Legacy two-bank profiles hide record_agreement and return 501 ACTION_NOT_SUPPORTED on direct requests. vote/close remain.
- Five-bank convert_settlement uses bankH/MockDepositTokenH. execute_payment reads actual request.source: parking bankH, vouchers bankA. Wrong role=403 ROLE_FORBIDDEN, missing request=404 REQUEST_MISSING, RPC/link error=503. Client signer/function/contract overrides are forbidden.
- Binding is persisted after idempotency lookup. Existing signed/submission-unknown Jobs retain target/signer/nonce/bytes. Dispatch repeats prechecks.
- ProposalRead adds agreement_recorded and decision_method (onchain_votes/representative_reported_agreement/unknown). Public projections exclude evidence.
- Five-bank payment confirmation requires actual banks/tokenOf and atomic Transfer legs. Missing ledger evidence is not a completed financial effect.
- New role strings bankH/bankC/bankD; C/D gain no privileged write actions here. No new HTTP route or DB migration. Runtime /openapi.json is the schema reference; GIWA is unverified.

Latest API and verification status: [PHASE4_FINAL_INTEGRATION_REPORT.md](PHASE4_FINAL_INTEGRATION_REPORT.md).
Phase 4-4's complete 24-test PostgreSQL regression passed in one invocation;
an additional ledger test passed separately after the read API extension.
Public revision/data/schema remain unchanged. Earlier failure/pass counts below
are historical; actual GIWA reads/writes remain unverified.

Frontend endpoint, payload, role, job-state, and error guidance: [FE_API_GUIDE.md](./FE_API_GUIDE.md).

The application generates its OpenAPI 3 description at runtime:

- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`
- JSON: `http://localhost:8000/openapi.json`

## Run locally

Run the commands below from `backend/`.

The migration below is for a new local/development database. Do not run it against
the preserved Railway public schema: applying operational revision 0003 is a
separate task described in PHASE4_FINAL_INTEGRATION_REPORT, section 7.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
alembic upgrade head
uvicorn app.main:app --reload
```

Configure PostgreSQL in `.env`. Authentication uses the SHA-256 digest of an externally
issued bearer token in `AUTH_TOKEN_HASHES_JSON`; never store the token itself.
The example environment leaves RPC, deployment, and signing settings empty and
shows the pair of settings for read-only evidence.

## GIWA chain configuration

`CHAIN_ID` must be `91342`. From `backend/`, set `CHAIN_DEPLOYMENT_FILE` to
`../contracts/deployments/giwa-sepolia-grant.json` for the read-only demo. The manifest's
addresses and role addresses are verified against all checked-in ABIs and deployed
contract links. `CHAIN_RPC_URL` must resolve to GIWA Sepolia. Read-only ledger calls
are enabled once the chain endpoint and manifest pass these checks.

Transaction writes remain disabled unless all of the following are true:

1. `CHAIN_WRITES_ENABLED=true`.
2. `CHAIN_WRITE_CONFIRMATION=I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES`.
3. The deployment manifest explicitly contains `"writeEnabled": true`.
4. `DATABASE_URL` is PostgreSQL.
5. Role keys are configured in `ROLE_SIGNER_PRIVATE_KEYS_JSON`, match manifest
   addresses, and pass their on-chain role getter checks.
6. `TRANSACTION_ENCRYPTION_KEY` is a valid Fernet key.

The checked-in `../contracts/deployments/giwa-sepolia-grant.json` is evidence-only and
disables writes. Do not copy its
addresses into a new write-enabled manifest. Use an independently deployed disposable
test environment for transaction tests.

## Implemented API

- `GET /health`: PostgreSQL query and GIWA RPC/deployment validation status.
- `GET /v1/actions`: authenticated allowlist for the caller's roles, with a
  `chain_writes_enabled` capability flag.
- `GET /v1/ledger/{building_id}`: reads bank A token balance in the vault and both
  voucher balances from contracts; settlement records are explicitly identified as
  database-sourced.
- `POST /v1/actions/{action}`: authenticates role and building, validates the fixed
  payload schema, applies the idempotency key, then persists a `CREATED` job and audit
  row. It does not sign or send a transaction.
- `POST /v1/jobs/{id}/dispatch`: validates the write gates, chain id, deployment
  links, signer address and role; runs the actual contract precheck where one exists
  or an `eth_call` simulation otherwise; reserves the signer nonce under a PostgreSQL
  row lock; encrypts and persists signed raw transaction bytes and hash before
  submitting.
- `GET /v1/jobs/{id}`: returns persisted job state and refreshes the receipt when a
  transaction hash exists. `CONFIRMED` and `REVERTED` require an observed receipt and
  the configured confirmation count. An RPC acknowledgment alone is only
  `SUBMITTED`.

Dispatch is restricted to the job creator, whose current authorized actor role must
still match the stored job. Admin/auditor access to another user's job is read-only.
Row-lock queries reload existing ORM objects so concurrent requests cannot sign the
same job twice. Job insertion, flush and commit share the idempotency-conflict handler.

Three fund balances are read at one fixed block. Receipt confirmations are counted
only after comparing the receipt block hash with the current block at that height.
Terminal jobs are not revalidated after later reorgs; deep-reorg/finality policy is
still an operational limitation, not a verified guarantee.

The error decoder supplements ABI errors with eight selector-only declarations from
`contracts/src/Errors.sol`: ApprovalsMissing, CommitmentMissing,
InsufficientVoucherBalance, MinimumOpenSpacesNotMet, MonthlyLimit, ScopeNotAllowed,
UnregisteredRecipient and UsageBelowThreshold. The compiler omits these from the
exported error ABI. Their names/selectors are source-derived; new public reason codes
still require FE/BE agreement.

The request for `fund_budget_approve` accepts only `{ "amount": 100000 }`. The spender
is fixed server-side to the configured VoucherIssuer address; clients cannot choose
an arbitrary approval target.

## Example responses

Created job, before dispatch:

```json
{
  "id": "ef8b79ef-5a3e-4e15-8c68-4f4cf4bb2fd2",
  "building_id": "building-1",
  "action": "request_payment",
  "status": "CREATED",
  "execution": "dispatch",
  "actor_role": "representative",
  "chain_id": 91342,
  "contract": "SettlementVault",
  "function": "requestPayment",
  "contract_address": null,
  "signer_role": "representative",
  "signer_address": null,
  "nonce": null,
  "tx_hash": null,
  "request_id": null,
  "precheck_selector": null,
  "error_selector": null,
  "error_name": null,
  "error_code": null,
  "receipt_status": null,
  "block_number": null,
  "block_hash": null,
  "confirmations": 0,
  "receipt": null,
  "events": [],
  "created_at": "2026-11-15T12:00:00Z",
  "signed_at": null,
  "submitted_at": null,
  "confirmed_at": null
}
```

Precheck rejection has `status: "PRECHECK_FAILED"`, the selector/error fields populated,
and no nonce or transaction hash. If submission times out after signing, the job is
`SUBMISSION_UNKNOWN` and keeps the same hash, nonce and encrypted signed transaction.

Job GET can recover `SIGNED` or `SUBMISSION_UNKNOWN` when the original actor still
has dispatch permission and writes are enabled. Dispatch uses the same recovery for
a previous job holding the signer's nonce reservation. Recovery checks the receipt
and transaction hash first. If the nonce is available, it sends the original bytes
and checks the receipt. If a different transaction already consumed the nonce on
chain, the job ends in `NONCE_CONFLICT` with the original hash and no receipt. A
`SUBMITTED` job missing from both lookups can also recover on explicit dispatch.
Rebroadcast validates the stored target and signer and uses the existing job lock. Old unsigned
jobs without a stored target should not be carried across deployments; use a dedicated
database per deployment until deployment identity is modeled explicitly.

## Tests

`pytest tests` covers unit/API behavior without RPC writes. GIWA read-only integration
tests are skipped unless `GIWA_RPC_URL` and `GIWA_DEPLOYMENT_FILE` are explicitly set.
Real submission tests require `CHAIN_SUBMISSION_TESTS=1`, a distinct
`GIWA_DISPOSABLE_DEPLOYMENT_FILE` with `writeEnabled: true`, a dedicated migrated
PostgreSQL database, an operator key, and encryption configuration.

PostgreSQL concurrency, receipt transitions, commit-failure recovery and empty-schema
upgrade/downgrade tests are in `tests/integration/test_postgres.py`. Set
`POSTGRES_TESTS=1` and keep the local tunnel open. The tests read DATABASE_URL from
`.env`, create isolated UUID-named schemas, and remove only their own schemas.
Public application tables are untouched and no blockchain transactions are sent.
See [PHASE3_VERIFICATION.md](PHASE3_VERIFICATION.md) for current results and limits.

## Phase 4-1 business GETs

All routes require the existing bearer authentication, a configured read role and
building membership. They do not create jobs, sign, broadcast, poll/update jobs or
write caches. Existing routes and action payloads remain compatible.

| Path (GET) | Response model | Actual ABI getters / evidence |
|---|---|---|
| `/v1/demo/clock` | ClockResponse | DemoClock.timestamp, period, operator |
| `/v1/buildings/{building_id}/policy` | GovernanceResponse | BuildingGovernance.activePolicy, nextProposalId, proposals, ownerCount, totalWeight, owners, weightOf, voted; proposal/rule/recipient/vote events |
| `/v1/buildings/{building_id}/proposals/{proposal_id}` | ProposalResponse | Same governance getters and bounded events |
| `/v1/buildings/{building_id}/policy/rules/{purpose}` | RuleResponse | BuildingGovernance.rule, activePolicy, isRecipient; SettlementVault.paidByPeriod; registration events |
| `/v1/buildings/{building_id}/requests/{request_id}` | PaymentReadResponse | SettlementVault.getRequest, requestStatus, approved; BuildingGovernance.rule; confirmed PaymentRequested / PaymentExecuted |
| `/v1/buildings/{building_id}/support` | SupportResponse | SettlementVault.activeSupportMode; VoucherIssuer.application, enrollment, registeredVault, programs, voucherBalance, budget; A token.balanceOf; program events |
| `/v1/buildings/{building_id}/claims/{program}/{period}` | ClaimResponse | VoucherIssuer.getClaim, expiry, voucherBalance, budget |

The clock accepts optional `building_id`, defaulting to the configured building.
All event-backed routes accept optional `from_block`/`to_block` (maximum 2,000
confirmed blocks, 200 returned logs; default last 2,000). Rule lookup accepts an
optional recipient address. Program is 0/1; period is valid YYYYMM >=197002;
purpose is bytes32 hex; proposal/request IDs are positive uint256 decimal paths.
Identifier fields in new response models are decimal strings. Existing action
inputs and job responses retain their previous types.

Every new response includes `source=chain`, `chain_id`, `building_id`, `block_number`,
`block_hash`, `confirmations`, `demo_timestamp`, `demo_period`, `unit=KRW`,
`unsupported`. All getter calls in one response use the same block:
`head - CHAIN_CONFIRMATIONS + 1`. Snapshot hash is checked again before returning.
Deadline/month/expiry decisions use DemoClock, never server time. Events are
canonical, bounded historical evidence at or before that block, not a full index.

Missing enumeration getters are represented by nullable lists, completeness flags
and unsupported reasons. Clock operator is visible to admin/auditor/operator only
under the provisional PoC policy. Payment request ID requires PaymentRequested
evidence. A stored confirmed job receipt may supply a lookup reference, but its
receipt/status/block/log are revalidated through RPC before use. Related jobs are
separately database-sourced and limited to the creator or admin/auditor. They are
creation jobs only. `CONFIRMED` does not imply payment `Paid`; `Ready` does not
guarantee precheckExecution success. Execution TX evidence outside the window is
null, never fabricated. A missing creation event produces 409 rather than an
invented request ID.

Claim states are Missing/Recorded/Held/Rejected/Approved/Issued; Missing returns
200 with `exists=false`. A voucher is program accounting, not an individually
enumerable token. `issued_amount` is the selected month's issued claim amount;
`voucher_balance` is the building's current program balance.
`unallocated_budget` is global program budget, explicitly distinct from all three
building fund balances. `timestamp == expiry` remains valid.

Errors use the existing envelope: 401/403 authentication/scope, 404
ONCHAIN_RECORD_NOT_FOUND, 409 REQUEST_EVENT_REQUIRED, 422 INVALID_EVENT_WINDOW or
input validation, 501 READ_NOT_SUPPORTED, 503 CHAIN_NOT_CONFIGURED /
CHAIN_UNAVAILABLE / CHAIN_MISCONFIGURED. No stale chain cache fallback exists.
Full field descriptions and FE handling are in [FE_API_GUIDE.md](FE_API_GUIDE.md#9-phase-4-1-업무-조회-모바일pc-공통);
generated `/openapi.json` contains the Pydantic schemas.

Phase 4-1 local regression: **117 passed, 3 skipped** (39 new read tests).
Actual PostgreSQL regression: **14 passed** after restoring the SSH tunnel
(455.81 seconds). The initial 14 connection setup errors are retained as history.
ORM/public schema differences: zero. Actual
GIWA read/write and Foundry EVM tests remain unverified. See
[PHASE4_READ_API_REPORT.md](PHASE4_READ_API_REPORT.md).

## Phase 4-2 governance/payment workflow

Reuse the existing action/create/dispatch/poll API for propose_policy, vote,
close_proposal, request_payment, confirm_service, approve_payment, execute_payment.
No new write routes or transaction framework were added. Bank A executePayment
is one transaction; its internal InterbankSettlement.pay burns A, transfers
wholesale CBDC and mints B atomically. The server never submits three separate legs.

JobResponse adds nullable `proposal_id`, `target_proposal_id`, `target_request_id`
and `audit_url`. Proposal/payment creation IDs require a unique, contract-matching
ProposalRegistered/PaymentRequested event from a successful confirmed receipt.
Target fields are input references, not newly allocated IDs. A malformed creation
receipt fails closed with CHAIN_MISCONFIGURED. Existing request_id remains specific
to creation jobs. Job UUID, transaction state and on-chain business state remain
separate; CONFIRMED creation is not Paid.

New authenticated GETs (same building membership, own records or admin/auditor):

| Path | Model |
|---|---|
| `/v1/buildings/{building_id}/proposals/{proposal_id}/history` | BusinessHistoryResponse |
| `/v1/buildings/{building_id}/requests/{request_id}/history` | BusinessHistoryResponse |
| `/v1/jobs/{job_id}/audit` | AuditResponse |
| `/v1/buildings/{building_id}/audit` | AuditResponse |

All accept limit 1..100 (default 50) and offset >=0. History also accepts the
existing from_block/to_block range and returns current chain `state`, visible
database `jobs`, `business_kind`, `business_id`, `source=chain+database`, pagination.
It performs no job refresh or dispatch. Audit returns source=database and persisted
entries (id/job_id/actor_role/action/outcome/reason_code/tx_hash/details/recorded_at),
and remains readable without RPC. History requires current chain reads.

Existing audit JSON stores business references (decimal strings), ABI function,
stage and optional clock/three-fund evidence. No migration is needed. Failed
authorization can precede job creation, so job_id/hash are null. PRECHECK_FAILED
is pre-submission; REVERTED requires a real failed receipt. Snapshot availability
and block numbers are explicit. Receipt-boundary balance equality is observational,
not transaction-isolated proof. Submission audit may reference the persisted signing
snapshot, explicitly marked historical. Errors never include provider exception text.
Legacy records are not backfilled; old creation request_id remains queryable.

Rules, role mapping and DemoClock checks follow Solidity; Ready does not bypass
precheckExecution/eth_call. Repeated dispatch/idempotent replay uses the original
signed bytes. Different idempotency keys may create distinct requests with identical
terms, as Solidity allows; Paid prevents subsequent executions.

FE examples and schemas: [FE_API_GUIDE.md](FE_API_GUIDE.md#10-phase-4-2-주민-거버넌스조건부-지급).
Latest results/limits: [PHASE4_GOVERNANCE_PAYMENT_REPORT.md](PHASE4_GOVERNANCE_PAYMENT_REPORT.md).

Phase 4-2 verification: **130 local passed, 3 skipped; 15 PostgreSQL passed**
(14 existing regressions plus one full governance/payment/history workflow).
The initial 15 SSH-tunnel setup errors were resolved after restoring the tunnel.
PostgreSQL checks use isolated UUID schemas and synthetic ABI/RPC chain state;
actual GIWA/Foundry validation is still incomplete.

## Phase 4-3 settlement workflow

Reuse POST actions/submit_settlement and actions/convert_settlement, dispatch and
job polling. Submit accepts optional evidence_reference (opaque demo source ID);
dispatch requires it. Existing exact-integer PG 3% and net 60:40 calculation is
unchanged. The demo gross 160000 produces building share 93120. No new PG/refund
system or real deposit verification was added.

New routes:

- POST `/v1/buildings/{building_id}/settlement/deposit-confirmation`: bankA, body
  `{settlement_id, amount, reference, simulation_only:true}`. Immutable, idempotent
  demo evidence after confirmed DB submission. Response source=database and
  confirmation_kind=demo_evidence_only. No transaction/signing/job is created here.
- GET `/v1/buildings/{building_id}/settlement?settlement_id=...`: SettlementReadResponse
  with database record, fixed-block chain state/balance, verified receipt references,
  amount_matches and conversion_verified. Original ID uses UTF-8/right-padding to
  bytes32, not hashing. Query encoding supports non-ASCII and slash-containing IDs.
- GET `/v1/buildings/{building_id}/settlement/history?settlement_id=...`: state and
  submit/conversion jobs under the existing owner/admin/auditor visibility policy.

Conversion creation locks the settlement row and binds exactly one convert_job_id.
Concurrent same-key requests replay the canonical Job; other keys are rejected.
Submission receipt/SettlementSubmitted and getSettlement must agree before signing
or rebroadcast. A successful conversion requires receipt, SettlementConverted,
DepositRecorded/DepositIssued/mint Transfer and receipt-block getter/balance evidence.
Current balance may already reflect later payments; it is not the original settlement
amount. Chain errors do not fall back to database CONVERTED as current truth.

**Deployment prerequisite:** migration `0003_settlement_workflow` adds one nullable
conversion-job FK/unique column. This task does not apply it to public. Upgrade the
application database before deploying this code. Existing legacy fields are preserved;
legacy signed conversions without verified linkage/evidence fail closed, keeping
their original bytes/hash/nonce for review. No automatic operational backfill exists.

FE examples, errors and full models: [FE_API_GUIDE.md](FE_API_GUIDE.md#11-phase-4-3-월말-정산예금토큰-전환).
Actual validation status: [PHASE4_SETTLEMENT_REPORT.md](PHASE4_SETTLEMENT_REPORT.md).

Phase 4-3 historical verification: 146 local passed/3 skipped; **21 PostgreSQL passed in one
full invocation** (1242.48 seconds). Earlier tunnel failures are retained as history.
The known leftover schema was cleaned and post-run isolated schema count is zero.
Public revision remains 0002, its four business tables remain empty, and migration
0003 is unapplied to public. Actual GIWA/Foundry verification is still incomplete.

## Phase 4-4 support workflows

Existing action endpoints remain the write interface. fund_budget adds an optional
schema field approval_job_id (canonical lowercase UUID string), required by its
workflow validation. submit_record adds optional opaque evidence_reference. Both
are DB/audit metadata and are not extra Solidity arguments. Existing action names,
including submit_record, are unchanged. Unknown wallet targets are rejected.

New GETs, using existing Bearer/building authorization:

- `/v1/buildings/{building_id}/support/history`
- `/v1/buildings/{building_id}/claims/{program}/{period}/history`

Both return SupportHistoryResponse with chain state and DB jobs separately, and
limit/offset/has_more pagination. Only own jobs are visible except to admin/auditor.
JobResponse adds nullable program, claim_period, claim_id and approval_job_id.
ClaimResponse adds nullable reason_code for explicitly supported application
reasons; this is not a new Solidity enum. Existing fields remain compatible.

Confirmed approval receipts and exact live allowance precede funding; confirmed
application/enrollment/month/approval/funding Jobs precede their dependent actions.
Approval is not issuance, issuance is not payment, and Issued survives spending or
returning. Program budget is global unallocated money, not a building balance.
Return expiry is strictly DemoClock.timestamp > expiry. A failed reservation needs
a new approval Job before creating a different funding Job; retries use the same
signed bytes/hash/nonce. No new migration or public schema update was performed.

Payloads, roles, error codes and examples: [FE_API_GUIDE.md](FE_API_GUIDE.md#12-phase-4-4-지원금바우처).

## Phase 4-5 ledger extension

GET `/v1/ledger/{building_id}` retains its existing authenticated balance and
settlement response. Optional `include_activity=true` adds LedgerActivityPage.
Only explicit `view=public` permits anonymous disclosure, automatically includes
activity, and hides settlements and Job/business identifiers. Invalid supplied
credentials still return 401. Other endpoints retain existing Bearer protection.

Member/institution audience is derived from server roles. Only own Job IDs are
visible except to scoped admin/auditor. No caller-provided role can elevate this.
All activity projections whitelist fields; addresses, arbitrary bytes32 text,
evidence/user identifiers, signed bytes, tokens and raw Audit JSON are excluded.

Parameters: limit 1..100 (default 20), offset 0..1000, nonnegative from_block and
to_block. Public reads with no from_block start at the manifest's deploymentBlock
when defined at or before the requested snapshot. They scan through the latest
confirmed block or the specified to_block. Pass the first page's block_number
as to_block with each subsequent offset to keep the chain snapshot fixed.
Member reads, explicit start blocks, and manifests without deploymentBlock use
the 2,000-block, 200-events-per-contract limit.

DB Job/denial scans are capped at 201 rows each and are labeled as live DB data.
The public projection orders chain transactions by block and places rows without
a transaction hash at the end. has_more refers to this merged event window.
The public ledger only projects supported events and DB evidence, so
event_window.full_history stays false.

Entries separate database job_status, fixed-block chain_status, verified receipt
proof_status, source, amount_source, effect and per-fund allocation. Missing receipt
or required atomic/issuance/funding events never reuse DB CONFIRMED as proof.
Precheck refusals carry no invented hash. Gas units are distinct from KRW assets.
RPC/DB failures return sanitized 503s, without stale balance fallback.

Runtime OpenAPI includes LedgerActivityRead/EventRead/ReceiptRead/FundRead/Page.
Examples, screen mapping and Mock replacement: [FE_API_GUIDE.md](FE_API_GUIDE.md#13-phase-4-5-공개장부화면-통합).
