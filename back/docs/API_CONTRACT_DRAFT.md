# FastAPI REST API 계약 초안

> Phase 5-B: 기존 endpoint와 payload를 유지했다. 장부 purpose에 lighting, 지원금의 안전한 거부 코드6개를 추가했다. 실제 A→C/D 지급·발행·반납·실패 Job·UNKNOWN 복구 검증은 [PHASE5_VOUCHER_EVM_REPORT.md](PHASE5_VOUCHER_EVM_REPORT.md), 프론트 상태 처리·예산 승인 의존성은 [FE_API_GUIDE.md](FE_API_GUIDE.md)의 Phase 5-B 절을 따른다. 과거 단계 기록은 아래에 보존한다. GIWA는 미검증이다.

> Phase 5-A: 기존 action 경로에 대표 전용 record_agreement(proposal_id/yes_count/yes_weight/evidence)를 추가했다. 응답은 기존 Job 및 target_proposal_id다. 5은행 주차 전환·지급은 H, 지원금 지급·발행은 A이며 실제 request.source로 생성 시 signer를 저장한다. 구 2은행은 A를 유지한다. JSON·오류·권한은 [FE_API_GUIDE.md](FE_API_GUIDE.md)의 Phase 5-A 절, 최신 검증은 [PHASE5_MULTIBANK_BACKEND_REPORT.md](PHASE5_MULTIBANK_BACKEND_REPORT.md)를 우선한다. 아래 Phase 4 내용은 이력이다.

> Phase 4-5: 기존 GET ledger에 선택 include_activity 및 명시적 view=public을 추가했다. 기본 Bearer/기존 잔액·정산 필드는 유지한다. activity는 허용 필드 투영이며 감사 원문을 공개하지 않는다. 기관의 타인 Job ID도 기존 admin/auditor 정책을 따른다. 상세 계약은 FE_API_GUIDE 13절, 현재 검증·제한은 [최종 보고서](PHASE4_FINAL_INTEGRATION_REPORT.md)를 따른다. PostgreSQL 24건 전체+신규 장부 1건은 통과했고 운영 public 0003은 적용하지 않았다.

> Phase 4-4: 기존 action을 통해 예산 승인/충전·신청·등록·월 실적·심사·발행·조건부 지급·반납을 연결했다. 추가 GET은 support/history, claims/{program}/{period}/history다. fund_budget은 확정 승인 Job 참조와 현재 allowance를 요구한다. 상세·실제 제한은 FE_API_GUIDE 12절과 [지원금 보고서](PHASE4_VOUCHER_SUPPORT_REPORT.md)를 따른다. 최초 PostgreSQL 터널 실패는 이력으로 남기며 최신 24건 통과와 구분한다.

> **구현 상태 업데이트:** `/health`, `/v1/actions`, `/v1/ledger/{building_id}`,
> `/v1/actions/{action}`, `/v1/jobs/{id}` 및 `/v1/jobs/{id}/dispatch`가 구현됐다.
> Action 생성은 DB job만 만들며 dispatch는 쓰기 안전장치가 모두 켜진 환경에서만
> 수행한다. 아래 정책/조회/precheck 표에서 구현되지 않은 경로와 제안 필드는 계속 초안이다.

> Phase 4-1: clock, policy, proposals/{proposal_id}, policy/rules/{purpose}, requests/{request_id}, support, claims/{program}/{period}의 GET 7개가 구현됐다. 정확한 경로·실제 필드는 [FE_API_GUIDE.md](FE_API_GUIDE.md#9-phase-4-1-업무-조회-모바일pc-공통)와 runtime OpenAPI를 우선한다. 아래의 과거 초안 경로·필드를 모두 구현한 것은 아니다.

> Phase 4-2는 기존 action Job을 사용하며 안건/지급 요청의 `/history`, `/v1/jobs/{job_id}/audit`, `/v1/buildings/{building_id}/audit` GET을 추가했다. 정확한 모델·권한·예시는 FE_API_GUIDE 10절과 runtime OpenAPI를 따른다. 아래 과거 `/v1/audit` 초안 경로를 구현한 것은 아니다.

> Phase 4-3는 기존 submit_settlement/convert_settlement를 유지하며 `/v1/buildings/{building_id}/settlement` GET, `/settlement/history` GET, `/settlement/deposit-confirmation` POST를 추가했다. GET은 settlement_id query를 사용한다. 상세는 FE_API_GUIDE 11절과 runtime OpenAPI가 정본이다. 아래 과거 close/tokenization API를 별도로 구현한 것은 아니다. 배포 전에 migration 0003이 필요하며 운영 public에는 적용하지 않았다.

## 1. 공통 규칙

- Base path `/v1`; JSON UTF-8; 쓰기는 인증 필수, TLS; Job 생성에 `Idempotency-Key` 필수. dispatch 재시도는 기존 Job UUID를 사용한다.
- `building_id`는 backend DB 식별자이며 계약 인자로 전달하지 않는다. 서버에서 deployment의 vault/governance/issuer address로 매핑한다.
- request body에는 임의 `contractAddress`, ABI method, signer/private key를 받지 않는다. 아래 허용 action 이름만 서버 mapping으로 고정 호출한다.
- 비동기 transaction endpoint는 `job_id`를 돌려주고 `GET /v1/jobs/{job_id}` 상태 폴링. 구현 상태는 `CREATED`, `SIGNED`, `SUBMITTED`, `CONFIRMED`, `REVERTED`, `PRECHECK_FAILED`, `SUBMISSION_UNKNOWN`이며 완료는 receipt와 설정된 confirmations 이후에만 반환.
- 구현 job response는 `{id, building_id, action, status, execution, actor_role, chain_id, contract, function, contract_address, signer_role, signer_address, nonce, tx_hash, request_id, precheck_selector, error_selector, error_name, error_code, receipt_status, block_number, block_hash, confirmations, receipt, events, created_at, signed_at, submitted_at, confirmed_at}`이다. 해당 없는 값은 `null`; `request_id`는 confirmed `PaymentRequested` receipt 전 `null`.
- 공통 오류: `401 UNAUTHENTICATED`, `403 ROLE_FORBIDDEN`, `404 NOT_FOUND`, `409 IDEMPOTENCY_CONFLICT|SIGNER_BUSY`, `422 INVALID_ACTION_PAYLOAD`, `503 CHAIN_NOT_CONFIGURED|CHAIN_WRITES_DISABLED|CHAIN_MISCONFIGURED|CHAIN_UNAVAILABLE|SIGNER_MISCONFIGURED`. Precheck 거절은 HTTP 오류 대신 `200` job 응답의 `PRECHECK_FAILED` 상태로 보존하며 `tx_hash:null`.
- 아래 **호출 역할**은 API 인증 역할이다. chain caller는 매핑된 주소이며 `precheck*` 인자 `caller`도 서버가 넣는다.

## 2. 인증·상태·조회 API

| Method / path | 호출 역할 | 입력 | 출력 | 오류 | 실제 contract 호출 | DB |
|---|---|---|---|---|---|---|
| `GET /health` | 공개 | 없음 | liveness, readiness 및 DB/RPC/ABI 연결 상태 (주소·비밀 없음) | degraded 상태를 200 응답 | `eth_chainId`, 배포 ABI/연결 검증 | readiness query |
| `GET /v1/me` | 인증 사용자 | 없음 | subject, role grants, building ids, 연결된 wallet address 목록(제안) | 401 | 조회 필요 시 `owners(address)`, role getter들 | users/roles/wallets |
| `GET /v1/actions` | 인증 사용자 | 없음 | 역할 allowlist와 `chain_writes_enabled` | 401 | action 목록은 서버 allowlist; 쓰기 활성 상태는 설정으로 표시 | identity/role mapping |
| `GET /v1/buildings/{building_id}/policy` | VIEWER/건물 role | 없음 | `activePolicy`, proposals/active rules/recipients/supportMode, `source=chain` | 403/404/RPC | `activePolicy`, `proposals`, `rule`, `isRecipient` | building map; optional cache labeled chain block |
| `GET /v1/buildings/{building_id}/balances` | VIEWER/건물 role | 없음 | `parking_revenue`(bankA token `balanceOf(vault)`), `operating_voucher`(`voucherBalance(vault,0)`), `incentive_voucher`(`voucherBalance(vault,1)`), 각각 `custody`, `source=chain`, `block_number`; 합계는 선택적 display-only, unrestricted total 아님 | 403/404/RPC | `MockDepositToken.balanceOf`, `VoucherIssuer.voucherBalance` x2 | building/address config; optional read cache |
| `GET /v1/buildings/{building_id}/ledger` | VIEWER/건물 role | `cursor`, `limit` | event ledger rows (kind, amount, fund, tx hash, block/log, source), database audit rows 별도 분류 | 403/404/422 | 이벤트 fetch 및 잔액 읽기 | chain_events, audit_records, settlements |
| `GET /v1/buildings/{building_id}/proposals/{proposal_id}` | VIEWER/건물 role | uint proposal id | proposal tuple, votes/active policy 정보 | 403/404/RPC | `proposals`, `voted`, `owners`, `weightOf` | building map |
| `GET /v1/buildings/{building_id}/requests/{request_id}` | VIEWER/건물 role | uint request id | request tuple, `requestStatus` 0/1/2, source, chain source/block | 403/404/RPC | `getRequest`, `requestStatus`, `approved`, `rule` | chain job/event cross reference |
| `GET /v1/buildings/{building_id}/claims/{program}/{period}` | VIEWER/구청/건물 role | program 0/1, `period:uint32` | claim tuple/status/issuer balance and DB source annotation | 403/404/422/RPC | `getClaim`, `voucherBalance`; optional `precheckApproval` | building map, job/event |
| `GET /v1/buildings/{building_id}/clock` | 인증 VIEWER | 없음 | `timestamp:uint256`, `period:uint32`, timezone `UTC+09:00`, `source=chain` | 403/404/RPC | `DemoClock.timestamp`, `period` | chain_events optional |
| `GET /v1/jobs/{job_id}` | 소유 사용자, 건물 관리자 또는 auditor | UUID | 구현 job response, receipt/event info | 403/404/RPC unavailable | `eth_getTransactionReceipt`; ABI logs decoded | chain_jobs, audit_records |
| `GET /v1/audit` | 감사 role | `building_id`, `job_id`, `cursor`, `limit` | 허용/거부/precheck/revert 감사; TX hash nullable | 403/422 | 필요한 경우 체인 상태 | audit_records, chain_jobs |

## 3. 표준 쓰기 envelope

### `POST /v1/actions/{action}`

구현: authenticate → role/building 검증 → idempotency 조회 → payload validation → job/audit 저장. 이 경로에서는 chain precheck와 서명을 하지 않는다. 디스패치는 별도 `POST /v1/jobs/{job_id}/dispatch`에서 수행한다. 같은 idempotency key/payload는 같은 job을 반환한다.

공통 입력 headers: `Authorization`, `Idempotency-Key`. body의 action별 payload는 아래 참조. 공통 생성 응답은 `202` job envelope; 로컬 validation/RBAC 오류는 4xx. read precheck method가 없는 actions는 state-changing TX 전에 동일 calldata `eth_call` simulation을 수행하는 것을 제안한다. 이는 실제 transaction 성공을 보장하지 않는다.

### `POST /v1/jobs/{job_id}/dispatch` (구현)

| 역할 | 입력 | 출력 | 오류 | contract | DB |
|---|---|---|---|---|---|
| 해당 job action 허용 역할 및 실행 권한 | 없음; job은 path로 선택 | `200` 현재 job status, signer, nonce, hash, receipt/event | 403, 404, 409 signer busy, 503 chain/config; precheck/revert는 job 상태 | 고정 ABI transaction (아래 mapping) | chain_jobs + audit_records + signer nonce state |

이미 signed/dispatched인 작업은 새 nonce/재서명으로 실행하지 않는다. signed raw transaction은 Fernet 암호화해 DB commit한 뒤 제출한다. `SUBMISSION_UNKNOWN` 재시도는 동일 bytes/hash를 rebroadcast한다. PostgreSQL row lock과 unique constraints로 signer nonce를 직렬화하고, 한 signer는 receipt 종결까지 한 job만 활성화한다. approval/fund 같은 multi-step은 별도 job 간 순서 의존성으로 orchestration한다.

## 4. P0 action 상세

`Inputs`는 body 필드와 타입이다. 출력은 공통 job response이며 receipt 이후 event 결과가 추가된다. `DB`의 `Y`는 해당 작업에 반드시 사용하는 것이다.

| API action / 입력 | 호출 역할 → chain signer | 예상 출력/영수증 | precheck/revert 및 사용자 오류 | contract 함수 | DB |
|---|---|---|---|---|---|
| `propose_policy`: `{rules:[{purpose:bytes32,scope:bytes32,recipients:address[],limit:uint256,approvalsRequired:uint256}],mode:uint8,opening_terms:bytes32}` | 대표 → representative | `ProposalRegistered`에서 proposal id; job 완료는 receipt 후 | `ForbiddenRole`, `NotWired`, `InvalidConfiguration`; proposal 내용/RPC simulation | `BuildingGovernance.propose` | Y, proposal ID event link |
| `vote`: `{proposal_id:uint256,support:boolean}` | owner, VIEWER 금지 → 해당 owner address | `VoteCast` owner/weight | `ForbiddenRole`, `ProposalMissing/Closed`, `VotingClosed`, `DuplicateVote` | `BuildingGovernance.vote` | Y |
| `close_proposal`: `{proposal_id:uint256}` | 인증 시연 operator/admin policy role [확인 필요]; chain permissionless | `ProposalClosedEvent`, optional `PolicyActivated` | `ProposalMissing`, `ProposalClosed`, `VotingOpen` | `BuildingGovernance.close` | Y |
| `submit_settlement`: `{settlement_id:string,period:uint32,gross_amount:uint256,refund_amount:uint256,source_reference:string}` | platform → platform | 계산 breakdown(`pg_fee=3%`, `net`, `building_share=net×60%`, `operator_share=net×40%`) + `SettlementSubmitted` job. 산출값은 서버가 계산해 응답·DB 보존 | settlement ID bytes UTF-8 길이/중복, 입금 대사/산식 입력 확인. onchain `DuplicateSettlement`, `InvalidAmount` | `SettlementVault.submitSettlement(bytes32,uint256)` | Y; gross/refund source, computed fee/net/split and submit/convert jobs |
| `convert_settlement`: `{settlement_id:string,amount:uint256,deposit_reconciliation_ref:string}` | bankA → bankA | `SettlementConverted`, DepositRecorded/Issued, Transfer; vault balance 확인 | `SettlementMissing`, `AlreadyConverted`, `SettlementAmountMismatch`, `DuplicateDeposit`, `DepositMissing`, `InsufficientBalance`, `ForbiddenRole` | `MockDepositToken(A).convertSettlement(vault,bytes32,uint256)` | Y; submit/convert job pair |
| `request_payment`: `{amount:uint256,recipient:address,purpose:bytes32,source:uint8}` | representative | receipt `PaymentRequested` indexed `requestId`, response request id initially null until receipt | `precheckRequest(server caller,..)`; selector `PolicyMissing`, `UnregisteredRecipient`, `MonthlyLimit`, `InsufficientBalance`, voucher reason etc. | `SettlementVault.requestPayment` | Y, later map requestId |
| `confirm_service`: `{request_id:uint256}` | mapped owner | `ServiceConfirmed` | role, request missing/paid/already confirmed. Contract's `DuplicateServiceConfirmation` is used when already confirmed | `SettlementVault.confirmService` | Y |
| `approve_payment`: `{request_id:uint256}` | mapped owner | `PaymentApproved` approvalCount | `ForbiddenRole`, `RequestMissing`, `AlreadyPaid`, `ServiceIncomplete`, `DuplicateApproval` | `SettlementVault.approvePayment` | Y |
| `execute_payment`: `{request_id:uint256}` | bankA → bankA | `PaymentExecuted`, when cross-bank also `InterbankSettled`, same-tx `Transfer` events; request status Paid after receipt | `precheckExecution(bankA,id)`; `ApprovalsMissing`, `ServiceIncomplete`, `MonthlyLimit`, `InsufficientBalance/VoucherBalance/Wholesale`, `ScopeNotAllowed`, `VoucherExpired`, registration/connection errors; precheck-revert race retained | `SettlementVault.executePayment` → internal `InterbankSettlement.pay` or `VoucherIssuer.spend` | Y |
| `fund_budget_approve`: `{program:uint8,amount:uint256}` | district → district | ERC20 Approval | Exact amount, address/config checks; allowance race/state error | `MockDepositToken(A).approve(VoucherIssuer,amount)` | Y, dependency on `fund_budget` |
| `fund_budget`: `{program:uint8,amount:uint256}` | district → district | `BudgetFunded`; token Transfer; verify `budget(program)` | `ForbiddenRole`, `InvalidProgram`, `InvalidAmount`, `NotRegisteredCustomer`, `ExactAllowanceRequired`, insufficient balance/allowance | `VoucherIssuer.fundBudget` | Y |
| `apply_for_support`: `{}` | permitted building delegate; chain relay permissionless | `SupportApplicationSent(policy,mode)` | `NotWired`, `PolicyMissing`, `SupportModeMismatch`, enrollment conflict | `SettlementVault.applyForSupport` → `VoucherIssuer.applySupport` | Y |
| `enroll`: `{building_wallet:address,spaces:uint256,start:uint256,end:uint256}` | district | `BuildingEnrolled` | `ForbiddenRole`, `AlreadyEnrolled`, `ApplicationMissing`, `NotRegisteredCustomer`, `SupportModeMismatch`, `InvalidConfiguration` | `VoucherIssuer.enroll` | Y |
| `submit_record`: `{building_wallet:address,program:uint8,period:uint32,first:uint256,second:uint256}` | platform | `MonthRecorded` | role/program/enrollment, `DuplicateRecord`, `InvalidPeriod`, `FuturePeriod`, invalid record | `VoucherIssuer.submitRecord` | Y; raw evidence stays offchain |
| `approve_claim`: `{building_wallet:address,program:uint8,period:uint32}` | district | `ClaimApproved(amount)` | `precheckApproval(district,..)`: `ClaimMissing/Finalized`, enrollment/mode/commitment/threshold/expiry etc | `VoucherIssuer.approveClaim` | Y |
| `hold_claim`: `{building_wallet:address,program:uint8,period:uint32,reason:bytes32}` | district | `ClaimHeld(reason)` | role/program/claim reviewable; `ClaimMissing`, `ClaimFinalized` | `VoucherIssuer.holdClaim` | Y |
| `reject_claim`: `{building_wallet:address,program:uint8,period:uint32,reason:bytes32}` | district | `ClaimRejected(reason)` | role/program/claim reviewable; `ClaimMissing`, `ClaimFinalized` | `VoucherIssuer.rejectClaim` | Y |
| `issue_claim`: `{building_wallet:address,program:uint8,period:uint32}` | bankA | `VoucherIssued(amount)`; verify voucherBalance/budget | `ForbiddenRole`, `InvalidProgram`, `AlreadyIssued`, `ClaimNotApproved`, `SupportModeMismatch`, `VoucherExpired`, `BudgetExceeded` | `VoucherIssuer.issueClaim` | Y |
| `return_expired`: `{building_wallet:address,program:uint8}` | authenticated operator/district/admin; chain permissionless | `VoucherReturned` | `InvalidProgram`, `NotExpired`, `EmptyVoucherBalance`; `DemoClock.timestamp > expiry` needed | `VoucherIssuer.returnExpired` | Y |
| `return_budget_expired`: `{program:uint8}` | authenticated operator/district/admin; chain permissionless | `BudgetReturned` | `InvalidProgram`, `NotExpired`, `EmptyBudget` | `VoucherIssuer.returnBudgetExpired` | Y |
| `advance_clock`: `{next_timestamp:uint256}` | operator | `ClockAdvanced(previousTimestamp,timestamp)` then read current `period` | `ForbiddenRole`, `InvalidTime`; must be greater than current | `DemoClock.advance` | Y |

### 입력 필드 주의

- `gross_amount`/`refund_amount`는 계산 원문 제안이며, `pg_fee`, `net`, `building_share`, `operator_share`는 서버가 계산하고 클라이언트가 임의 지정하지 않는다. PG 3% 공제 후 60:40은 확정 규칙. PG 수수료 적용 기준(환불 반영 전/후)과 정수 rounding/잔여 원은 `[확인 필요]`; 그 정책·입력 데이터가 승인되지 않은 요청은 전송하지 않는다. ABI에는 최종 `building_share`만 전달한다.
- `settlement_id` bytes32 encode: UTF-8 bytes <=32, 오른쪽 0-padding. 해시로 대체하지 않는다. 원문과 encoded bytes를 저장한다.
- `request_id`는 client가 생성하지 않는다. `PaymentRequested` log에서 receipt-confirmed 후 읽는다. `nextRequestId` 응답으로 확정 ID처럼 반환 금지.
- `hold_claim`/`reject_claim`는 onchain 상태변경이지 실패 사유 precheck가 아니다. 지급 거부 precheck와 섞지 않는다.
- bank budget allowance는 two-step tx다. first receipt-confirmed `approve` 뒤에만 `fundBudget`를 생성/dispatch한다.

## 5. Precheck / 공개 감사 API

| Method/path | 역할 | 입력 | 출력 | 오류 | contract | DB |
|---|---|---|---|---|---|---|
| `POST /v1/prechecks/request` | representative | `{amount,recipient,purpose,source}` | `{selector,contract_error,reason_code,clock_timestamp,period,balances,tx_hash:null}` | validation/RPC failure; nonzero selector는 200 결과로 반환하거나 422 중 FE 합의 필요 | `precheckRequest(caller,amount,recipient,purpose,source)` | audit_records 필수 |
| `POST /v1/prechecks/execution` | bankA | `{request_id}` | 같은 필드 + request status | 해당 없음/selector 포함 | `precheckExecution(bankA,request_id)`; voucher path는 issuer `precheckSpend`를 통해 검사 | audit_records 필수 |
| `POST /v1/prechecks/approval` | district | `{building_wallet,program,period}` | 같은 필드 | selector 포함 | `precheckApproval(district,building,program,period)` | audit_records 필수 |
| `POST /v1/prechecks/spend` | allowed auditor/operator [확인 필요] | `{building_wallet,scope,amount,recipient}` | selector, error, source block, clock | role/RPC | `precheckSpend(building,scope,amount,recipient)` | audit_records 필수 |

각 사전 조회는 특정 state/block의 스냅샷이다. 그 뒤 다른 tx/시계/정책 변경으로 실제 쓰기가 revert될 수 있다. Selector → FE `reason_code`의 미합의 오류는 임시/unknown으로 보존하며 새로운 selector를 추측해 사유를 만들지 않는다.

## 6. 반환 상태 및 HTTP 규약 제안

| 상황 | job 상태 | HTTP 제안 | tx hash |
|---|---|---:|---|
| 입력/권한 오류 | job 생성 전 실패 또는 감사 거부 | 4xx | null |
| precheck bytes4 != 0 | `PRECHECK_FAILED` | dispatch `200` | null |
| eth_call 시뮬레이션 revert | `PRECHECK_FAILED` + selector/reason | dispatch `200` | null |
| 서명/nonce 영속 성공, 제출 전 | `SIGNED` | 이후 `200` job 응답 | 존재 |
| RPC 제출 승인 | `SUBMITTED` | `200` job 응답 | 존재 |
| 응답 timeout, chain 판단 불가 | `SUBMISSION_UNKNOWN` | `200` job 응답 | locally computed hash 보존 |
| receipt status=0 | `REVERTED` | 조회에서 200 상태 | 존재 |
| receipt status=1 + finality 기준 통과 | `CONFIRMED` | 조회에서 200 상태 | 존재 |

## 7. OpenAPI 확정 전 항목

로그인 발급/세션 방식, owner/대표 wallet custody, viewer 계정 가입, 두 FE 정확한 origin, HTTP 오류 envelope 및 selector mapping, dispatch 자동/수동, confirmations/finality, pagination cursor, public ledger 개인정보 정책, 정산 계산 input/rounding은 `[확인 필요]`다.
