# Phase 4-1 — P0 온체인 업무 조회 API 검증

작업일: 2026-11-17 KST. 기존 FastAPI·Gateway·Bearer 인증·Job/nonce/서명/receipt 구조를 유지하고 업무 GET 7개를 추가했다. 신규 쓰기 흐름, 실제 체인 제출, 계약/ABI/manifest 변경, DB schema 변경은 없다.

판정: **조회 구현·로컬 회귀 및 실제 PostgreSQL 회귀 14건이 통과했다. Phase 4-2 개발 착수는 가능하다. GIWA RPC 검증·시연 인수는 완료되지 않았다.**

## 1. 확인 자료 및 변경 파일

요구사항 v1.1/v1 원본, PHASE3/POSTGRES 검증 기록, OPEN_ISSUES, IMPLEMENTATION_PLAN, CONTRACT_INTERFACE_AUDIT, REQUIREMENTS_TRACEABILITY, BACKEND_ARCHITECTURE, API_CONTRACT_DRAFT, FE_API_GUIDE, OPENAPI, DB_SCHEMA_DRAFT와 app/tests/Alembic을 확인했다. 실제 Solidity/7종 ABI/배포 manifest를 함수·타입·이벤트 정본으로 사용했다. 입력 요청에 나열된 요구사항 파일명 그대로 루트에 존재한다.

| 파일 | 변경 |
|---|---|
| `app/read_api.py` | 신규 라우터. Bearer/역할/건물 검증, 조회 오류 변환, 기존 요청 Job의 읽기 전용 증거 연결 |
| `app/chain.py` | 기존 Gateway에 ReadPoint, 고정 블록 view getter, 제한 이벤트·canonical hash 검증 및 업무별 조회 추가. 서명/제출 로직은 유지 |
| `app/schemas.py` | 공통 출처·블록 모델과 Clock/Governance/Proposal/Rule/Payment/Support/Claim 응답 추가 |
| `app/main.py` | 조회 라우터 등록 |
| `tests/test_read_api.py` | 실제 ABI 인코딩/디코딩을 거치는 합성 JSON-RPC 조회/API 테스트 39개 |
| `tests/integration/test_giwa_readonly.py` | 기존 opt-in 실제 체인 테스트에 clock/policy/support/claim getter 확인 추가 |
| `docs/FE_API_GUIDE.md`, `docs/OPENAPI.md` | 정확한 API/스키마·오류·FE 상태 처리·제한 |
| `docs/IMPLEMENTATION_PLAN.md`, `docs/OPEN_ISSUES.md`, `docs/REQUIREMENTS_TRACEABILITY.md` | 구현 상태·검증 이력·정책 확정/미결·후속 작업 |
| `docs/POSTGRES_VERIFICATION.md` | 최초 실패 이력 보존, Phase 3 해결·14 passed, Phase 4-1 터널 장애 후 재검증 14 passed |
| `docs/BACKEND_ARCHITECTURE.md`, `docs/API_CONTRACT_DRAFT.md`, `docs/DB_SCHEMA_DRAFT.md`, `README.md` | 조회 구현 반영, 초안/실제 구현 구분 |
| `docs/PHASE4_READ_API_REPORT.md` | 이 보고서 |

`contracts/`, ABI, 배포 주소, ORM 모델, migration, transactions.py, 인증/쓰기 allowlist는 변경하지 않았다. 작업 시작 전 존재한 미추적 `docs.zip`은 작업 대상에서 제외했다.

## 2. 구현 API와 실제 계약 연결

| GET 경로 | 실제 함수 / 이벤트 |
|---|---|
| `/v1/demo/clock` | DemoClock.timestamp(), period(), operator() |
| `/v1/buildings/{building_id}/policy` | BuildingGovernance.activePolicy(), nextProposalId(), proposals(uint256), ownerCount(), totalWeight(), owners(address), weightOf(address), voted(uint256,address); ProposalRegistered/RuleRegistered/RecipientRegistered/VoteCast |
| `/v1/buildings/{building_id}/proposals/{proposal_id}` | 위 getter와 이벤트로 지정 안건 조회 |
| `/v1/buildings/{building_id}/policy/rules/{purpose}` | BuildingGovernance.rule(bytes32), activePolicy(), isRecipient(bytes32,address); SettlementVault.paidByPeriod(bytes32,uint32); 생성·업체 이벤트 |
| `/v1/buildings/{building_id}/requests/{request_id}` | SettlementVault.getRequest(uint256), requestStatus(uint256), approved(uint256,address); BuildingGovernance.rule(bytes32); PaymentRequested/PaymentExecuted |
| `/v1/buildings/{building_id}/support` | SettlementVault.activeSupportMode(); VoucherIssuer.application(address), enrollment(address), registeredVault(address), programs(uint8), voucherBalance(address,uint8), budget(uint8); MockDepositToken(A).balanceOf(vault); ProgramConfigured/ProgramScopeRegistered |
| `/v1/buildings/{building_id}/claims/{program}/{period}` | VoucherIssuer.getClaim(address,uint8,uint32), expiry(uint8), voucherBalance(address,uint8), budget(uint8) |

enum은 실제 ABI uint8, period는 uint32, 금액·식별자는 uint256, 목적·scope·사유는 bytes32다. 은행 A/B는 같은 MockDepositToken ABI를 사용하지만 manifest의 별도 주소로 바인딩한다. 주차 재원 조회는 A 주소만 사용한다. Chain ID 91342 및 기존 contract-link 검사 경로를 재사용한다. 이번 단계에 새 custom error 또는 이벤트 이름을 만들지 않았다. 기존 60종 ABI/source-derived selector 해석을 유지했다.

## 3. 응답 스키마와 출처

모든 신규 응답: `source=chain`, `chain_id`, `building_id`, `block_number`, `block_hash`, `confirmations`, `demo_timestamp`, `demo_period`, `unit=KRW`, `unsupported`.

| 모델 | 핵심 스키마 |
|---|---|
| ClockResponse | timestamp:int, period:int(YYYYMM), timezone:UTC+09:00, operator:address 또는 null, operator_visible:bool |
| GovernanceResponse | current_proposal_id/active_policy_id:십진 문자열 또는 null, current_proposal/active_policy:ProposalRead 또는 null, owner_count/total_weight:int, caller_voting_eligible:bool, event_window |
| ProposalResponse / ProposalRead | proposal_id:문자열, deadline/votes/yes_count/yes_weight, support_mode, opening_terms, closed/passed/deadline_passed/voting_open/can_close, voters, rules 또는 null, rules_complete |
| RuleResponse | active_policy_id, purpose/scope, registered, monthly_limit/paid_this_period/approvals_required, recipient/recipient_allowed, recipients 또는 null, recipients_complete, event_window |
| PaymentReadResponse | request_id:문자열, request_id_source:PaymentRequested, amount/recipient/purpose/payment_source/created_period, approval_count/approvals_required/service_confirmed/paid, chain_status/code, approvals, request_event/execution_event, related_jobs, event_window |
| SupportResponse | building_wallet, active_support_mode/application_mode, registered_vault, enrollment(mode/spaces/start/end/enrolled), programs(0/1 조건·expiry/expired·voucher_balance/unallocated_budget·allowed_scopes/scopes_complete), 세 balances, event_window |
| ClaimResponse | building_wallet, program/period, exists, first/second 및 의미, amount, status/code, reason, issued_amount, voucher_balance, unallocated_budget/budget_scope, expiry/expired |

`EventReference`는 실제 tx_hash/block_number/block_hash/log_index와 chain_log 또는 database_receipt 출처를 갖는다. 후자는 DB recorded_at과 함께 실제 RPC receipt를 재검증한 증거다. `RelatedJobRead`의 job_id는 UUID, source는 database, status는 거래 처리 상태이며 recorded_at을 별도 제공한다. 신규 응답 ID는 JS uint256 정밀도 손실을 막기 위해 문자열이고 기존 입력/응답의 타입은 바꾸지 않았다.

한 응답의 getter는 `head - confirmations + 1` 블록에 고정한다. 응답 직전 같은 높이의 hash를 다시 검사하고 조회 로그의 canonical block도 검사한다. RPC 실패·snapshot 변경은 503이다. 이전 값을 최신 chain 값처럼 반환하거나 읽기 결과를 DB 캐시에 저장하지 않는다. DemoClock 외 서버 시각으로 마감·월·만료를 판정하지 않는다.

이벤트는 기본 최근 최대 2,000블록/200로그다. 명시 from_block/to_block도 같은 제한을 적용한다. getter 없는 목록은 생성 이벤트가 범위 안에 있을 때만 complete로 제공한다. 생성 거래에 규칙/업체 및 프로그램 scope 등록이 함께 포함되는 실제 Solidity 구조를 이용한다. 범위 밖 목록은 null/complete false/unsupported이며 무제한 스캔이나 임의 Mock 업무 값은 없다.

## 4. 역할별 열람 권한 및 보안

| 주체 | 허용 |
|---|---|
| 미인증 | 401 |
| 역할 없음 / 건물 범위 없음 | 403 |
| viewer 및 기존 설정 역할, 해당 건물 membership | 7개 업무 조회 |
| owner1~8 역할 | 열람 외에 자신의 manifest 주소가 owners getter에 등록된 경우 caller_voting_eligible=true; 신규 쓰기 권한 부여 없음 |
| admin/auditor/operator | operator 주소 열람 |
| Job 생성자 또는 admin/auditor | 지급 조회의 관련 생성 Job metadata 열람; 타인 dispatch 권한 추가 없음 |

건물은 서버 단일 deployment 설정값으로 제한하고 client의 임의 계약·함수·signer 입력을 받지 않는다. 입력 recipient는 고정 정책 isRecipient getter의 조회 대상일 뿐 계약 주소가 아니다. 키·raw transaction·암호화 키·개인정보 원문을 응답에 포함하지 않는다. 주소/개인 투표 선택 공개 범위와 로그인 운영 정책은 OI-16에 남긴 PoC 임시 정책이다. 기존 인증 체계를 교체하지 않았다.

## 5. 업무 의미와 미지원 항목

- Job CONFIRMED와 지급 Paid를 구분한다. getRequest/requestStatus가 업무 정본이고 저장 Job은 별도 metadata다. 요청 ID는 확인된 PaymentRequested에서만 사용한다. Job UUID/nextRequestId로 ID를 대신하지 않는다. 생성 이벤트 증거가 없으면 409다.
- Ready는 실제 계약 getter의 상태이며 잔액·월 한도·expiry 등을 포함한 실행 성공 보장이 아니다. 용역 확인·승인 수·주소별 승인은 getter로 제공한다. 실행 TX가 범위 밖이면 null/unsupported다.
- 현재 안건은 nextProposalId-1로 찾는 가장 최근 생성 안건이다. 현재 활성 정책은 activePolicy다. 주민 목록은 manifest owner1~8에 제한되며 실제 owners/weightOf/voted를 검증한다. 투표 선택은 이벤트가 있을 때만 제공한다.
- 사설 mapping의 모든 정책/수취인/규칙/scope/과거 월 목록을 직접 열거할 getter가 없다. 제한된 생성 이벤트 없이 전체 이력 완료를 주장하지 않는다. 개별 활성 규칙·수취인 허용 조회는 직접 getter를 사용한다.
- VoucherIssuer 프로그램은 현재 계약의 0/1이다. 바우처는 개별 NFT가 아니라 프로그램 잔액/월 청구 발행 상태다. issued_amount는 해당 월 Issued claim의 금액, voucher_balance는 사용·반납 후 현재 건물 잔액이다.
- `budget(program)`은 구청 미배정 예산이며 `budget_scope=program_global_unallocated`로 구분한다. 세 건물 재원(A 토큰 Vault/Issuer 0/Issuer 1)과 합산하지 않는다.
- getClaim의 first/second를 월 실적으로 제공하지만 원문 증빙·전체 월 집계·개별 발행 TX 이력은 제공하지 않는다. Missing은 정상 온체인 기본 상태이며 exists=false다.
- 기한은 `DemoClock.timestamp > expiry`일 때만 만료이며 equality는 유효하다. 새 조회가 기존 transaction의 감사용 시계/잔액 snapshot 저장까지 완성한 것은 아니다.
- 지원되지 않는 건물/배포의 과거 Job, 범용 indexer, 전체 감사 장부, 업무 쓰기 orchestration은 범위 밖이다.

## 6. 테스트 결과 및 재실행

| 검증 | 결과 / 실제 검증 범위 |
|---|---|
| 신규 조회 API 테스트 | 39 passed, 실제 저장소 ABI 인코딩/디코딩 + 합성 JSON-RPC + SQLite 격리 Job metadata |
| 기존 전체 로컬 회귀(POSTGRES 모듈 제외) | **117 passed, 3 skipped**, websockets.legacy 외부 패키지 deprecation warning 1건 |
| 기존 PostgreSQL 격리 테스트 재실행 | **14 passed, 1 warning, 455.81초**. 사용자 제공 터널 포트 51874로 `.env` 포트만 갱신 후 실행. SELECT 1=1, dialect PostgreSQL, revision 0002_chain_submission, 모델/실제 public 스키마 차이 0건 |
| PostgreSQL 장애/해결 이력 | 최초 **14 setup errors**는 터널 연결 timeout/refused로 본문 진입 전 실패. 이후 연결 복구로 해결. 이전 Phase 3 **14 passed**도 별도 이력으로 유지 |
| 실제 GIWA 읽기 | skipped: GIWA_RPC_URL 및 GIWA_DEPLOYMENT_FILE 미제공. 확장한 opt-in 테스트도 실실행 안 됨 |
| 실제 GIWA 쓰기 | skipped, 이번 작업에서 제출 금지. 새 온체인 transaction 없음 |
| Foundry EVM/subprocess | skipped: cast/forge 실행파일 없음. Solidity 전체 suite 통과를 주장하지 않음 |

새 테스트는 clock/UTC+9 경계 전달/서버 시각 비의존, 조회 실패, 안건/투표/정책/owner 자격, getter 미지원, 이벤트 목록 누락, 승인 대기/Ready/Paid, UUID와 requestId 분리, Job 확정/미지급 불일치, DB receipt 실시간 재검증, 없는 요청/증거, 세 재원·예산, 프로그램 0/1 청구 6상태·만료, 인증/건물 범위, 입력/이벤트 제한, reorg 감지, 타인 Job 비노출을 검증한다. 월 경계는 합성 RPC가 반환한 ABI 값을 확인하는 테스트이며 Solidity calendar 알고리즘 실행 검증으로 과장하지 않는다.

```powershell
$env:PYTHONDONTWRITEBYTECODE='1'
$env:POSTGRES_TESTS='0'
$env:CHAIN_SUBMISSION_TESTS='0'
python -B -m pytest -q -rs -p no:cacheprovider --ignore=tests/integration/test_postgres.py --tb=line

# 현재 터널을 .env에 맞춘 뒤에만 재실행. 각 테스트의 UUID 스키마만 사용/정리.
$env:POSTGRES_TESTS='1'
python -B -m pytest tests/integration/test_postgres.py -q -rs -p no:cacheprovider --tb=line
```

이번 환경에서는 FastAPI가 설치된 Python310 인터프리터를 명시 사용했다. public 업무 테이블은 읽기 전용으로 행 수·스키마만 확인했다. public 데이터 변경·downgrade·초기화는 없으며 upgrade/downgrade 왕복과 데이터 삽입은 UUID 격리 테스트 스키마에만 수행했다. 기존 인덱스·고유 제약조건을 확인했고 ORM/스키마 차이는 0건이다. 연결 문자열·비밀번호·키는 출력하지 않았다.

테스트 종료 후 public 업무 테이블 4개의 행 수는 시작 전과 동일하게 모두 0건, 잔여 테스트 스키마는 0개, revision은 `0002_chain_submission`으로 유지됐다.

## 7. 요구사항과의 차이 및 이력 정리

사용자가 확정한 시연 gross 160,000→PG 4,800→net 155,200→건물 93,120/운영사 62,080을 문서에 반영했다. 원본 문서의 92,160 충돌은 이 정책으로 해결하되 원본 기록은 보존한다. 청소비 80,000/잔액 13,120, 운영보전금 100,000, 인센티브 40,000, 바우처 지급 120,000/반환 20,000은 후속 시연 수용 기준이며 응답에 고정 Mock 값으로 구현하지 않았다.

POSTGRES 문서의 최초 5 passed/2 failed는 역사로 보존하고 Phase 3 수정·14 passed를 추가했다. OPEN_ISSUES의 PostgreSQL 미검증, selector 누락, confirmation 기본값, REQUIREMENTS_TRACEABILITY의 FastAPI/README 부재 등 오래된 상태를 실제 코드와 맞췄다. 일반 거래 rounding·원천 대사·인증 운영·finality 결정은 여전히 미결이다.

## 8. 남은 P0 및 Phase 4-2 진입

개발 착수는 가능하다. 기존 조회·거래 infra를 재사용한다. PostgreSQL 회귀 재검증은 완료했으며 실제 체인 인수 전에는 GIWA 읽기, disposable deployment/키/ETH, Foundry 전체 테스트 환경이 필요하다.

Phase 4-2 세부 작업:

1. 제안→주민 투표→DemoClock 마감→정책 활성화의 업무 경로를 기존 action Job에 연결하고 ProposalRegistered 식별자를 보존한다.
2. 대표 지급 요청→주민 용역 확인→필요 승인 수→은행 A 실행을 연결한다. 요청 시 정책과 실행 시 현재 정책의 차이를 UI/API에 명확히 한다.
3. 확정 PaymentRequested requestId를 생성 Job에 연결하고 승인·실행 Job/receipt를 요청 이력으로 추적한다. Paid는 업무 getter로 재조회한다.
4. 중복 투표/서비스 확인/승인, 승인 부족, 미등록 업체, 한도 초과, 잔액 부족, 정책/period 경합, 동시 열린 요청, precheck 이후 revert 및 RPC timeout을 검증한다.
5. 기존 멱등성·단일 서명·동일 bytes 재전송을 유지하고 실패 전후 잔액/시계 감사 snapshot 및 개인정보 없는 거부 사유 조회를 보완한다.
6. 두 Next.js에서 조회→Job 생성→dispatch→poll→업무 조회 흐름을 통합한다. 실제 쓰기 검증은 별도 disposable GIWA 설정과 명시적 허용 후 수행한다.

후속 P0: 정산 입금 대사/제출·전환, 지원 신청/가입/월 실적/심사/발행, allowance→예산 funding 의존성, 바우처 지출·만료 반납, 세 재원 공개장부·은행 간 단일 TX 증거, 장면 0~6 E2E. P1 후불/선충전/환불은 추가하지 않는다.
