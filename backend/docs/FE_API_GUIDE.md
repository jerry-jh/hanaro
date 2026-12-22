# 프론트엔드 API 연동 가이드

<!-- PHASE5D-CURRENT -->
## Phase 5-D 실제 HTTPS 계약 — 2026-11-21

API_BASE_URL=`https://hanaro-api-production.up.railway.app` (기본 주소에 /v1을 붙이지 않음). 모바일·PC 공통이다. [화면별 구현 목록](FRONTEND_BACKEND_INTEGRATION_PLAN.md), [실측 보고서](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md)를 최신 기준으로 사용한다.

- 실제 배포는 main49cae6f / Railpack. `/health`200·DB/chain ok, `/openapi.json`200, 익명 `GET /v1/ledger/building-1?view=public`200. **현재 `/ready`는404**이고 아래 C-2의 /ready503/200은 아직 로컬 계약이다.
- 실제 장부 block41,893,537에서 H 주차수익·운영보전금·인센티브는 각0, activity0이다. 과거 Anvil 시연의 93,120/13,120/100,000/40,000을 GIWA 현재 값으로 채우지 않는다. chain91342가 같아도 source 환경과 실제 API/manifest를 확인한다.
- 현재 AUTH_TOKEN_HASHES_JSON 미등록: 정상 인증 principal0. 인증 API의401을 정상 빈 데이터로 처리하지 않는다. 대표/주민/기관은 서버가 제공한 별도 principal로 검증하며 UI 역할 선택은 권한이 아니다. 토큰 원문은 보안 경로로 지급하고 공개 NEXT_PUBLIC 변수에 배포하지 않는다.
- CORS_ORIGINS 미등록: localhost3000/3001 preflight만 성공했다. 실제 모바일·PC HTTPS Origin은 미제공이다. 확정 후 scheme/host/port만 쉼표로 등록하는 별도 설정 작업과 실브라우저 검증이 필요하다. Authorization, Content-Type, Idempotency-Key는 preflight 허용 대상이다. OPTIONS POST는 실제 업무 POST를 실행하지 않는다.
- CHAIN_WRITES_ENABLED=false 유지. 이번 단계는 POST/dispatch와 `GET /v1/jobs/{id}` polling을 실행하지 않는다. Job GET은 DB receipt 상태를 갱신할 수 있다. 기관 정산 조회는 migration0003 이후 인수한다.
- 0003/backup/auth/CORS/승인된 release가 준비되면 읽기 화면부터 연결한다. 거래 상태·업무 상태·HTTP 오류·체인 시연 데이터는 별도 표시하며 자세한 순서는 연동 계획을 따른다.

<!-- /PHASE5D-CURRENT -->

## 실연동 시연 API

PC와 모바일의 Next 서버가 선택된 시연 역할의 Bearer를 붙인다. 브라우저는 역할 이름을 보내며, 백엔드는 기존 역할과 건물 범위를 검사한다. `GET /v1/actions`의 `chain_writes_enabled`가 true이고 해당 역할에 허용된 액션일 때 거래 버튼을 켠다. 환경변수와 실행 순서는 [실연동 시연 운영 안내](../../docs/integration/LIVE_WRITES.md)를 따른다.

`GET /v1/demo/live-writes`는 Bearer와 설정된 건물에 대한 열람 권한을 요구한다. `LiveWritesResponse`는 공통 체인 조회 메타데이터와 `vault_address`, `recipient`, `parking_scope`, `paid_this_period`, `vault_balance`, `recipient_balance`를 제공한다. 같은 확인 블록에서 해당 시연 월의 청소비 지급액, 은행 H의 건물 주차수익 잔액, 은행 B의 업체 잔액을 읽는다. 이 조회는 5은행 배포를 사용하며, 거래 확정 후 다시 호출해 실제 잔액을 표시한다.

입금 확인 응답의 `actor_role`은 필수 필드다. 5은행 배포에서는 `bankH`, 2은행 배포에서는 `bankA`가 기록된다. 기존 요청 형식과 Job 흐름을 사용한다.

## Phase 5-C-2 — 공통 HTTPS API 연결 준비

2026-11-21: [Railway 준비 보고서](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md). 앱의 새 읽기 Provider로 실제 GIWA smoke는 통과했지만 **Railway HTTPS 배포와 모바일/PC 외부 연동은 아직 미검증**이다. API 도메인과 두 Vercel origin이 확정되면 아래 절차를 적용한다. 이전 Anvil 결과를 GIWA 쓰기 성공으로 표시하지 않는다.

`API_BASE_URL=https://<확정된 Railway API 도메인>`이며 경로에 /v1을 중복 붙이지 않는다. 인증이 필요한 요청은 `Authorization: Bearer <각 주체의 토큰>`을 전송한다. 토큰은 별도 보안 경로로 제공하며 아래 예시는 실제 인증정보가 아니다. 모바일/PC 모두 동일한 스키마와 API를 사용한다. 프론트의 역할 전환 버튼은 서버 역할을 변경하지 않는다.

| 화면/역할 | API | 준비·주의 |
|---|---|---|
| 배포 상태/모든 클라이언트 | GET /health, GET /ready, GET /openapi.json | health는 진단200, ready는 DB/chain/스키마 미준비503. Bearer 불필요 |
| 공통 로그인 이후 | GET /v1/actions | Bearer, 서버 allowlist 및 chain_writes_enabled 확인. false면 업무 전송 UI 비활성화 |
| 대표·주민 | GET /v1/demo/clock, GET /v1/buildings/{id}/policy, /proposals/{proposal_id} | 건물 범위와 역할 검사. DemoClock을 마감/만료 기준으로 표시 |
| 대표·주민·기관 | GET /v1/buildings/{id}/requests/{request_id}, /support, /claims/{program}/{period} | H 주차수익, 프로그램0/1 배정액, A 기반 미배정 예산을 구분 |
| 공개/회원 장부 | GET /v1/ledger/{id}?view=public 또는 ?include_activity=true | 익명 최소 투영/인증 회원 투영 구분. 이벤트 조회창 제한·출처·블록 확인 |
| 기관 정산 화면 | GET /v1/buildings/{id}/settlement?settlement_id={settlement_id} | 기존 정산 계약을 따름. 아래 정산 섹션의 입금확인 경로 참조 |
| 후속 승인된 쓰기 | POST /v1/actions/{action}, POST /v1/jobs/{id}/dispatch, GET /v1/jobs/{id} | 이번 단계에서는 전송 금지. 마지막 GET도 receipt refresh로 DB를 갱신할 수 있음 |

준비된 응답 형태 예시(문서 예시이며 실제 HTTPS 관측값 아님):

```http
GET /ready
```

```json
{"status":"degraded","ready":false,"database":"ok","chain":"ok","chain_id":91342,"schema_status":"outdated"}
```

위 응답은503이다. migration0003·필수 컬럼과 DB/chain이 모두 정상이면 schema_status=ok, ready=true, status=ok, HTTP200이다. 인증 secret/CORS/Fernet 준비 완료까지 의미하지는 않는다.

```http
GET /v1/demo/clock
Authorization: Bearer <주체 토큰>
```

시계·정책·지원금의 성공 응답은 기존 아래 스키마를 유지하며 source=chain, chain_id, block_number, block_hash 및 실제 getter 상태를 사용한다. RPC 재시도 소진 시503 예시:

```json
{"error":{"code":"CHAIN_UNAVAILABLE","message":"Current chain data could not be read","details":null}}
```

프론트는 code로 분기하며 message 문구를 고정 문자열로 매칭하지 않는다. 401은 인증 갱신/로그인, 403은 역할/건물 범위, 404는 미존재, 409는 업무/멱등 충돌, 422는 입력, 503은 의존 서비스 장애로 구분한다. RPC 장애를 체인 업무의 거절/실패 receipt로 바꾸지 않는다. 과거 표시를 유지하면 캐시·조회 시점을 명시하고 최신 체인 값처럼 표시하지 않는다.

후속 쓰기 승인 후에도 한 업무 요청의 Idempotency-Key를 재시도 동안 유지한다. CREATED→같은 Job dispatch→SIGNED/SUBMITTED 폴링→CONFIRMED 후 실제 업무 조회(Paid/Issued/Converted)를 수행한다. PRECHECK_FAILED/REVERTED는 해당 Job 폴링 종료, CONFIRMED도 업무 완료와 분리한다. SUBMISSION_UNKNOWN은 성공·실패 종료 상태가 아니며 새 Job을 만들지 않고 같은 Job 복구 절차를 따른다. 브라우저 대기시간 초과는 거래 실패를 뜻하지 않는다. 폴링은 초기2~3초 수준에서 제한된 backoff로 조절하고 탭 비활성/오류 시 중단·재연결하며, 최종 Job 종료 후 중복 dispatch하지 않는다.

Mock 교체 순서: API_BASE_URL 확정→정확한 두 HTTPS origin CORS 등록→주체 Bearer 주입→ready/actions→시계/정책/재원/장부 실제 GET 교체→source/chain_id/TX 탐색기 구분→읽기 인수→별도 쓰기 승인 후 Job 흐름 교체. CORS는 scheme/host/port가 일치하는 origin만 허용하고 Authorization/Content-Type/Idempotency-Key preflight를 확인한다. 프론트에 Solidity ABI·DB 컬럼·서명 키를 배포하지 않는다.

## Phase 5-B — 실제 지원금 EVM 검증

최신 검증·한계는 [PHASE5_VOUCHER_EVM_REPORT.md](PHASE5_VOUCHER_EVM_REPORT.md)를 우선한다. 기존 action/Job API를 재사용해 운영보전금100,000·인센티브40,000 발행, A→C100,000·A→D20,000 지급, 잔여20,000 만료 반납과 공개장부를 실제 Anvil에서 검증했다. 아래 Phase 5-A/4 기록은 당시 이력이며 GIWA 성공을 뜻하지 않는다.

- 예산: district의 fund_budget_approve(amount) Job을 확정하고 실제 allowance를 확인한 뒤 fund_budget(program,amount,approval_job_id)를 요청한다. 승인 본문에는 program이 없으며 프로그램 선택은 충전 본문에서 한다. 미확정 승인 ID는409 BUDGET_APPROVAL_NOT_CONFIRMED다. 프로그램별로 각각 대응되는 한 번용 승인 Job을 사용한다.
- 신청·enroll·submit_record·approve_claim·issue_claim은 기존 계약이다. 승인 CONFIRMED 직후 voucher_balance는0이고, 발행 receipt/getClaim/voucherBalance로 실제 발행을 확인한다. 발행 signer는 A다.
- 지급 source=1: painting/parking-maintenance100,000(A→C), lighting/parking-lighting20,000(A→D). 주민 용역 확인·2인 승인 후 A의 execute_payment를 보낸다. H 주차수익은 별도다.
- 공개장부 purpose enum에 **lighting**이 추가됐다. 프론트의 생성 타입·목적 표시를 갱신한다. 세 Transfer 또는 VoucherSpent가 없거나 금액/은행이 다르면 missing_event/effect=none이며 성공 표시하면 안 된다. 누락된 지원금 증거를 주차수익으로 표시하지 않는다.
- 추가 거부 코드: BUDGET_EXCEEDED, ALREADY_ISSUED, DUPLICATE_RECORD, NOT_EXPIRED, EMPTY_VOUCHER_BALANCE, EMPTY_BUDGET. 기존 selector 해석을 프론트에서 새로 만들 필요가 없다.
- expiry와 같은 시각은 반납 불가, 그 이후는 가능하다. return_expired는 건물 배정액, return_budget_expired는 구청 미배정 예산이다. Job CONFIRMED를 청구 승인·발행·지급 상태와 혼동하지 않는다.
- REVERTED는 실제 TX/실패 receipt, PRECHECK_FAILED는 TX 없음, SUBMISSION_UNKNOWN은 결과 불명이다. UNKNOWN이면 같은 Job을 재dispatch하고 새 지급 Job/nonce를 만들지 않는다. 실제 테스트에서 시계 만료 경쟁 후 Job REVERTED이지만 요청은 주민 조건상 Ready/Paid=false였다.
- 익명 장부는 기존 `GET /v1/ledger/{building_id}?view=public`, 회원은 `?include_activity=true`다. 증빙 원문·주소·감사 JSON은 공개하지 않는다. Anvil TX를 GIWA 탐색기로 연결하지 않는다.

## Phase 5-A 최신 5은행 API

[PHASE5_MULTIBANK_BACKEND_REPORT.md](PHASE5_MULTIBANK_BACKEND_REPORT.md)를 최신 계약·검증 범위로 사용한다. 아래 Phase 4 기록은 이력이다. 모바일·PC의 공통 API·Bearer·건물 범위·Job 생성→dispatch→polling은 유지한다.

- 주차수익 전환·입금확인·지급은 bankH, 지원금 발행·지급은 bankA다. 기존 2은행은 주차수익도 A다. 서버 설정은 CONTRACT_ROOT=contracts-main, 선택 CHAIN_ABI_ROOT다.
- GET /v1/actions로 역할별 액션을 확인한다. 5은행 전환 Job의 contract는 MockDepositTokenH, signer_role은 bankH다. 클라이언트 signer/contract/function 입력은 금지한다.

대표는 propose_policy의 확정된 proposal_id로 아래 요청을 보낸다. 기존 Bearer와 Idempotency-Key가 필수다.

```http
POST /v1/actions/record_agreement
Authorization: Bearer <대표 토큰>
Idempotency-Key: agreement-1
Content-Type: application/json
```

```json
{"building_id":"building-1","payload":{"proposal_id":1,"yes_count":6,"yes_weight":6,"evidence":"0x1111111111111111111111111111111111111111111111111111111111111111"}}
```

응답 id는 Job UUID, target_proposal_id는 "1"이다. `/v1/jobs/{id}/dispatch` 후 같은 Job을 폴링하고 CONFIRMED/receipt_status=1이면 `/v1/buildings/building-1/policy` 또는 `/proposals/1`을 재조회한다. `decision_method=representative_reported_agreement`는 대표 집계이며 개별 동의 진위의 체인 입증이 아니다. agreement_recorded는 조회창의 이벤트 확인 여부이며 창 밖 방식은 unknown일 수 있다. evidence는 원문 문서가 아닌 bytes32 참조로 공개장부에서는 제외한다.

vote·close_proposal은 유지한다. 이미 체인 투표가 있으면 합의 등록은 PRECHECK_FAILED/VOTES_ALREADY_CAST/tx_hash=null이다. 구 2은행 프로필은 이 액션을 목록에서 제외하며 직접 요청은 501 ACTION_NOT_SUPPORTED다.

지급 실행은 기존 `POST /v1/actions/execute_payment` 본문을 사용한다.

```json
{"building_id":"building-1","payload":{"request_id":1}}
```

서버가 실제 request.source로 H/A를 선택한다. 잘못된 은행은 403 ROLE_FORBIDDEN, 없는 요청은 404 REQUEST_MISSING, RPC/연결 장애는 503이다. source/signer/contract를 추가하지 않는다. 동일 멱등 키는 RPC 장애에도 기존 Job을 반환하며 이미 서명된 Job은 재바인딩하지 않는다.

입금확인은 기존 `/v1/buildings/{building_id}/settlement/deposit-confirmation`에 H Bearer를 사용한다. 실제 계좌 검증이 아닌 시연 근거이며 recorded_at은 최초·재조회 모두 UTC다. H Vault 주차수익 / 배정 프로그램0·1 / A 기반 미배정 예산을 구분한다.

Ready는 주민 조건 상태로 지급 보장이 아니다. Job CONFIRMED 후 요청 Paid와 기존 `/v1/ledger/{building_id}?include_activity=true`의 proof_status=confirmed를 확인한다. missing_event/missing_receipt를 성공 표시로 바꾸지 않는다. PRECHECK_FAILED는 TX가 없고 REVERTED는 실제 실패 receipt가 있다.

최신 도색100,000(A→C)·조명20,000(A→D)은 기존 도색120,000과 달라 팀 확정이 필요하다. 실제 H→B 경로는 검증했고 A→C/D 전체 업무와 GIWA는 후속이다.

> 최신 Phase 4-5 범위는 13절과 [최종 통합 보고서](PHASE4_FINAL_INTEGRATION_REPORT.md)를 따른다. Phase 4-4 PostgreSQL 24건 전체와 추가 공개장부 PostgreSQL 1건이 통과했다. 기존 12절의 업무 계약은 유지한다. 실제 GIWA는 미검증이다.

> API 요청·응답, 액션 allowlist, 상태 또는 오류를 변경할 때마다 이 문서를 같은 변경에서 갱신한다. 구현 사실은 실행 중인 OpenAPI(`/openapi.json`)와 현재 백엔드 코드를 기준으로 확인하고, 이 가이드의 함수명/필드명이 실제 ABI와 다르면 ABI를 정본으로 한다.

## 1. 환경 및 인증

- 로컬 API 기본 주소: `http://localhost:8000`
- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`
- 두 프론트엔드는 같은 FastAPI를 사용한다. 로컬 허용 origin은 기본 `http://localhost:3000`, `http://localhost:3001`이다. 배포 origin은 `CORS_ORIGINS` 운영 설정과 일치해야 한다.
- 보호된 API는 `Authorization: Bearer <access-token>`을 요구한다. 토큰 발급/갱신은 이 API에서 제공하지 않는다. 프론트엔드 번들에 토큰이나 signer private key를 넣지 않는다.
- 쓰기 요청은 `Idempotency-Key: <unique-key>`를 포함한다. 액션 생성 응답을 받은 뒤에는 동일한 `job id`로 dispatch/poll한다. 재시도할 때 같은 요청이면 같은 idempotency key를 사용한다.

공통 오류:

```json
{
  "error": {
    "code": "INVALID_ACTION_PAYLOAD",
    "message": "Action payload does not match the allowlisted schema",
    "details": {}
  }
}
```

`details`는 생략되거나 `null`일 수 있다. HTTP 오류의 `code`를 기준으로 처리하고, 오류 메시지 문자열을 분기 조건으로 쓰지 않는다.

## 2. 공통 규칙

- 액션 입력의 금액, proposal/request ID, period, timestamp는 JSON 정수로 보낸다. 숫자 문자열은 허용하지 않는다. 신규 조회 응답의 uint256 식별자는 JS 정밀도 손실 방지를 위해 십진 문자열이다. URL 식별자는 십진수다.
- `address`는 `0x` + 40자리 hex, `bytes32`는 `0x` + 64자리 hex이다.
- Action payload는 strict schema다. 문서에 없는 필드는 거부된다.
- `building_id`는 로그인 주체에 허용돼야 하며 현재 배포에서 설정한 building ID와 일치해야 한다.
- FE가 ABI 함수명이나 contract 주소, signer 주소, private key를 요청 body로 지정하지 않는다.
- `GET /v1/ledger/{building_id}` 잔액은 온체인 값이며 `source: "chain"`으로 표시된다. settlement 항목은 오프체인 DB 값이며 `source: "database"`로 표시된다. 서로 다른 재원을 하나의 사용 가능 잔액으로 취급하지 않는다.
- Job 상태는 transaction 처리 상태다. 업무 상태·잔액의 정본은 온체인 컨트랙트 및 chain-sourced 조회 결과다.
- dispatch는 Job 생성자만 호출할 수 있으며, 현재 역할도 생성 당시 actor 역할과 일치해야 한다. 관리자·감사자의 타인 Job 접근은 조회용이다.

## 3. API 목록

| Method / path | 인증 | 용도 | 주요 성공 응답 |
|---|---|---|---|
| `GET /health` | 없음 | DB/RPC readiness | `200`, `status: ok | degraded` |
| `GET /v1/actions` | Bearer | 현재 주체가 호출할 수 있는 액션과 쓰기 capability | `200`, `{ actions, chain_writes_enabled }` |
| `GET /v1/ledger/{building_id}` | Bearer | 세 재원 잔액 및 정산 기록 | `200`, `{ building_id, chain_id, block_number, balances, settlements, source }` |
| `POST /v1/actions/{action}` | Bearer + `Idempotency-Key` | 검증된 액션 job 생성; 여기서는 거래를 서명/제출하지 않음 | `202`, `status: CREATED` |
| `POST /v1/jobs/{id}/dispatch` | Bearer | 해당 job의 precheck, 서명 및 제출 시도 | `200`, 현재 job 상태 |
| `GET /v1/jobs/{id}` | Bearer | job 조회 및 가능한 경우 receipt 갱신 | `200`, job 상태/receipt/events |

`GET /v1/actions`의 항목은 `{action, allowed_roles, contract, function, signer_role, execution}` 형태다. 응답 목록은 사용자 역할 allowlist이며, 임의 액션을 호출해 권한을 확인하는 용도로 사용하지 않는다.
목록의 `signer_role: null`은 FE가 signer를 지정하라는 뜻이 아니다. job 생성 시 선택된 호출 역할이 signer 역할로 저장된다(주민 owner 액션과 `apply_for_support`).

`GET /health`는 chain이나 DB가 준비되지 않아도 진단을 위해 `200`과 `status: "degraded"`를 반환할 수 있다. 실제 쓰기 가능 여부는 `GET /v1/actions`의 `chain_writes_enabled`와 dispatch 응답을 확인한다.

Ledger의 `balances`는 다음 세 항목을 포함한다. `custody` 문자열은 설명용이며, 잔액 조회의 근거는 각 항목의 `source: "chain"`이다.

```json
{
  "fund": "parking_revenue",
  "amount": 123000,
  "unit": "KRW",
  "custody": "MockDepositToken (은행 A) / SettlementVault",
  "source": "chain"
}
```

나머지 `fund`는 `operating_voucher`(VoucherIssuer program 0), `incentive_voucher`(VoucherIssuer program 1)다. 응답에는 `chain_id`, `block_number`, DB에서 읽은 `settlements`, 전체 응답의 `source: "chain+database"`도 포함된다.

## 4. 액션 allowlist 및 입력

`allowed_roles`는 인증 주체의 역할이다. `signer_role`은 서버가 서명할 역할이며 주민 액션은 job 생성 시 선택된 owner 역할로 결정된다.

| Action | 호출 역할 | `payload` 필드 | 실제 ABI 함수 |
|---|---|---|---|
| `propose_policy` | `representative` | `rules: [{purpose: bytes32, scope: bytes32, recipients: address[], limit: uint256, approvalsRequired: uint256}]`, `mode: 0..2`, `opening_terms: bytes32` | `BuildingGovernance.propose` |
| `vote` | `owner1`…`owner8` | `proposal_id: uint256`, `support: boolean` | `BuildingGovernance.vote` |
| `close_proposal` | `admin`, `operator` | `proposal_id: uint256` | `BuildingGovernance.close` |
| `submit_settlement` | `platform` | `settlement_id: string`, `period: YYYYMM integer`, `gross_amount: uint256` | `SettlementVault.submitSettlement` |
| `convert_settlement` | `bankA` | `settlement_id: string`, `amount: uint256` | `MockDepositToken(A).convertSettlement` |
| `request_payment` | `representative` | `amount: uint256`, `recipient: address`, `purpose: bytes32`, `source: 0 | 1` | `SettlementVault.requestPayment` |
| `confirm_service` | `owner1`…`owner8` | `request_id: uint256` | `SettlementVault.confirmService` |
| `approve_payment` | `owner1`…`owner8` | `request_id: uint256` | `SettlementVault.approvePayment` |
| `execute_payment` | `bankA` | `request_id: uint256` | `SettlementVault.executePayment` |
| `fund_budget_approve` | `district` | `amount: uint256` | `MockDepositToken(A).approve` |
| `fund_budget` | `district` | `program: 0 | 1`, `amount: uint256` | `VoucherIssuer.fundBudget` |
| `apply_for_support` | `representative` | `{}` | `SettlementVault.applyForSupport` |
| `enroll` | `district` | `building_wallet: address`, `spaces: uint256`, `start: uint256`, `end: uint256` | `VoucherIssuer.enroll` |
| `submit_record` | `platform` | `building_wallet: address`, `program: 0 | 1`, `period: YYYYMM integer`, `first: uint256`, `second: uint256` | `VoucherIssuer.submitRecord` |
| `approve_claim` | `district` | `building_wallet: address`, `program: 0 | 1`, `period: YYYYMM integer` | `VoucherIssuer.approveClaim` |
| `hold_claim` | `district` | `building_wallet: address`, `program: 0 | 1`, `period: YYYYMM integer`, `reason: bytes32` | `VoucherIssuer.holdClaim` |
| `reject_claim` | `district` | `building_wallet: address`, `program: 0 | 1`, `period: YYYYMM integer`, `reason: bytes32` | `VoucherIssuer.rejectClaim` |
| `issue_claim` | `bankA` | `building_wallet: address`, `program: 0 | 1`, `period: YYYYMM integer` | `VoucherIssuer.issueClaim` |
| `return_expired` | `district`, `operator`, `admin` | `building_wallet: address`, `program: 0 | 1` | `VoucherIssuer.returnExpired` |
| `return_budget_expired` | `district`, `operator`, `admin` | `program: 0 | 1` | `VoucherIssuer.returnBudgetExpired` |
| `advance_clock` | `operator` | `next_timestamp: uint256` | `DemoClock.advance` |

추가 입력 규칙:

- `period`는 `YYYYMM` 정수이며 유효한 달(01–12)이어야 한다.
- 정산 ID는 UTF-8 기준 1–32 bytes여야 한다. 서버가 원문을 오른쪽 0-padding해 `bytes32`로 인코딩한다.
- `request_payment.source`는 Solidity enum 값 `0`(주차 수익) 또는 `1`(바우처)이다.
- `fund_budget_approve`는 spender를 받지 않는다. 서버가 spender를 설정된 VoucherIssuer 주소로 고정하므로 FE에서 주소를 전달하지 않는다.
- 정산 제출은 서버의 정산 계산 정책을 통과해야 한다. 계산 결과에 소수 원이 생기고 반올림 정책이 정의되지 않은 경우 요청은 `ROUNDING_POLICY_REQUIRED`로 거절된다.

## 5. 권장 쓰기 흐름

1. `GET /v1/actions`로 현재 역할에 허용된 액션을 확인한다.
2. `POST /v1/actions/{action}`으로 액션 job을 만든다. 생성만으로 체인 거래가 발생하지 않는다.
3. 저장된 `id`로 `POST /v1/jobs/{id}/dispatch`를 호출한다.
4. 응답이 `SUBMITTED` 또는 `SUBMISSION_UNKNOWN`이면 같은 job ID를 `GET /v1/jobs/{id}`로 조회한다. `SUBMISSION_UNKNOWN`에서 새 job이나 새로운 idempotency key로 같은 거래를 재생성하지 않는다.
5. UI에서 체인 성공 완료로 표시하는 것은 `CONFIRMED`일 때만 한다. `REVERTED`는 실제 제출 후 receipt status가 0인 경우고, `PRECHECK_FAILED`는 transaction hash/nonce가 없는 사전 거절이다.

액션 생성 요청 예시:

```http
POST /v1/actions/request_payment
Authorization: Bearer <access-token>
Idempotency-Key: 8e19ea9a-...
Content-Type: application/json
```

```json
{
  "building_id": "building-1",
  "payload": {
    "amount": 80000,
    "recipient": "0x1111111111111111111111111111111111111111",
    "purpose": "0x2222222222222222222222222222222222222222222222222222222222222222",
    "source": 0
  }
}
```

생성 응답의 `status`는 `CREATED`, `tx_hash`와 `request_id`는 `null`이다. `request_id`는 `PaymentRequested`가 포함된 receipt가 설정된 confirmation 수를 통과한 뒤 job 응답에 나타난다. `nextRequestId`를 확정 ID처럼 표시하지 않는다.

## 6. Job 상태 처리

| 상태 | FE 처리 |
|---|---|
| `CREATED` | 생성됨; dispatch 전 |
| `SIGNED` | 서명 거래를 DB에 안전하게 저장함; 아직 제출 완료가 아님 |
| `SUBMITTED` | RPC가 거래를 수락했거나 체인에서 확인됨; receipt finality 전 완료 아님 |
| `SUBMISSION_UNKNOWN` | 전송 결과를 판별할 수 없음; 같은 job을 다시 dispatch하거나 poll |
| `PRECHECK_FAILED` | 온체인 precheck 또는 `eth_call`에서 거절; nonce/TX hash 없음; `error_code`, `error_name`, `precheck_selector` 표시 |
| `REVERTED` | 제출된 거래 receipt의 status가 0; `tx_hash`, 가능하면 error selector/name 표시 |
| `CONFIRMED` | receipt status 1 및 설정된 confirmation 수 충족; 완료 상태로 표시 가능 |

`receipt`는 거래/블록 요약이고 `events`는 실제 receipt log를 ABI로 디코딩한 값이다. 이벤트에 기반한 화면 데이터는 해당 이벤트와 job의 chain status가 확인됐는지 표시한다. TX hash가 있다고 해서 성공으로 가정하지 않는다.

## 7. HTTP 오류 및 사용자 피드백

| HTTP / code 예 | FE 동작 |
|---|---|
| `401 UNAUTHENTICATED` | 인증 갱신/로그인 화면으로 이동 |
| `403 ROLE_FORBIDDEN`, `AMBIGUOUS_OWNER_ROLE`, `BUILDING_FORBIDDEN` | 권한 없음 표시; 역할을 FE에서 변경해 재시도하지 않음 |
| `404 ACTION_NOT_ALLOWED`, `BUILDING_NOT_CONFIGURED`, `JOB_NOT_FOUND` | 지원되지 않거나 찾을 수 없는 리소스로 처리 |
| `409 IDEMPOTENCY_CONFLICT`, `DUPLICATE_SETTLEMENT`, `SIGNER_BUSY` | job/정산 상태를 다시 조회하고 중복 생성 금지 |
| `422 INVALID_ACTION_PAYLOAD`, `INVALID_SETTLEMENT`, `ROUNDING_POLICY_REQUIRED` | 필드 오류 또는 정산 계산 정책 안내 |
| `503 CHAIN_NOT_CONFIGURED`, `CHAIN_WRITES_DISABLED`, `CHAIN_MISCONFIGURED`, `CHAIN_UNAVAILABLE`, `SIGNER_MISCONFIGURED`, `TRANSACTION_ENCRYPTION_MISCONFIGURED` | 일시/운영 오류 표시; 자동으로 새로운 job을 만들지 않음 |

`/v1/jobs/{id}/dispatch`는 처리된 job 상태를 `200` 응답으로 반환할 수 있으며, `PRECHECK_FAILED`도 job 결과다. 이 경우 HTTP `422`만으로 사전 거절이라고 판단하지 말고 response body의 `status`를 확인한다.

## 8. 현재 제한 및 유지보수

- 현재 API는 단일 설정 building과 GIWA Sepolia chain ID `91342`를 대상으로 한다.
- 저장소의 deployment manifest는 evidence-only이며 `writeEnabled`가 없어 dispatch는 차단된다. 프론트엔드는 `chain_writes_enabled: false`를 보고 거래 제출 버튼을 비활성화해야 한다.
- 정책/요청/claim/DemoClock 전용 조회는 아래 Phase 4-1 API를 사용한다. 범용 공개장부/event indexer와 업무 실행 orchestration은 후속 범위다.
- 실제 GIWA RPC와 disposable write deployment에서 읽기/쓰기 통합 테스트는 별도 설정이 필요하다. 테스트가 skip된 경우 실체인 동작이 확인된 것으로 간주하지 않는다.
- 새 API 추가, 필드/role/payload/error/status 변경 시 이 문서와 runtime OpenAPI 및 관련 API 계약 문서를 같은 변경으로 갱신하고, API 테스트 결과를 확인한다.

## 9. Phase 4-1 업무 조회 (모바일·PC 공통)

모두 Bearer 인증, 비어 있지 않은 기존 역할, 해당 `building_id`의 열람 범위를 요구한다. `viewer`도 열람할 수 있고 쓰기 권한은 추가되지 않는다. 현재는 서버에 설정한 단일 건물만 지원한다.

| GET | 응답 모델 / 주요 필드 |
|---|---|
| `/v1/demo/clock?building_id=building-1` | `ClockResponse`: `timestamp`, `period`, `timezone`, `operator`, `operator_visible` (building 생략 시 서버 설정값) |
| `/v1/buildings/{building_id}/policy` | `GovernanceResponse`: `current_proposal_id`, `current_proposal`, `active_policy_id`, `active_policy`, `owner_count`, `total_weight`, `caller_voting_eligible` |
| `/v1/buildings/{building_id}/proposals/{proposal_id}` | `ProposalResponse`: `proposal` 및 인원·가중치·조회자 투표 자격 |
| `/v1/buildings/{building_id}/policy/rules/{purpose}` | `RuleResponse`: 활성 정책의 `monthly_limit`, `paid_this_period`, `approvals_required`, `scope`, `registered`, `recipients`; 선택 query `recipient`의 `recipient_allowed` |
| `/v1/buildings/{building_id}/requests/{request_id}` | `PaymentReadResponse`: 금액·수취인·목적·`payment_source`·용역 확인·승인 수/주소별 승인·`chain_status`·이벤트 참조·관련 Job |
| `/v1/buildings/{building_id}/support` | `SupportResponse`: 현재 지원 방식·신청·가입, 프로그램 0/1 조건·범위·만료·잔액·미배정 예산, 세 재원 `balances` |
| `/v1/buildings/{building_id}/claims/{program}/{period}` | `ClaimResponse`: 월 실적·청구 결과·사유·발행액·잔액·미배정 예산·만료 |

공통 응답은 `source: chain`, `chain_id: 91342`, `building_id`, `block_number`, `block_hash`, `confirmations`, `demo_timestamp`, `demo_period`, `unit: KRW`, `unsupported: []`다. 한 응답의 getter는 `head - CHAIN_CONFIRMATIONS + 1`로 고정한 같은 블록에서 읽는다. 종료 전 블록 hash를 재검증한다. 서로 다른 API 요청은 다른 블록일 수 있다. 확인 수는 설정상 확정 기준이며 최종 불변성 보장은 아니다. RPC 실패는 503이며 오래된 값을 현재 체인 응답으로 반환하지 않는다.

정책·안건·규칙·지급·지원 조회는 선택 query `from_block`, `to_block`을 받는다. 기본은 조회 블록까지 최근 최대 2,000블록이며 요청당 최대 200개 이벤트를 허용한다. 범위 초과·과밀 이벤트는 `422 INVALID_EVENT_WINDOW`로 거부하므로 범위를 좁힌다. `event_window.full_history`는 항상 false다. 클라이언트 입력은 과거 로그 범위만 지정하며 getter 조회 블록은 바꾸지 않는다.

- `purpose`는 bytes32 hex, `recipient`는 주소 hex, request/proposal ID는 1 이상 uint256, `program`은 0/1, `period`는 197002 이후 유효 YYYYMM이다.
- `current_proposal`은 가장 최근 생성된 안건이며 열려 있음을 보장하지 않는다. `active_policy`는 실제 `activePolicy()`다. `voting_open`, `deadline_passed`, `can_close`는 DemoClock으로 계산한다. 가결에는 전체 인원과 가중치 각각 과반 초과가 필요하다.
- `voters`는 배포 manifest의 owner1~8이며 `owners/weightOf/voted`를 직접 검증한다. 개인 투표 선택은 해당 VoteCast가 범위 안에 있을 때만 `support`로 제공하며 나머지는 null이다. `caller_voting_eligible`은 서버의 owner 역할과 체인 등록을 모두 확인한 값이다.
- 규칙과 업체 목록은 조회 범위에서 `ProposalRegistered`와 같은 생성 거래의 로그로 구성한다. 생성 거래를 확인할 수 없으면 목록은 null이며 `rules_complete` 또는 `recipients_complete`는 false다. 활성 규칙 단건 및 recipient 허용 여부는 getter로 확인할 수 있다.
- 지원 조회는 매니페스트의 `deploymentBlock`이 있으면 그 블록부터 최대 2,000블록에서 사업 설정 로그를 읽는다. 이 경우 응답의 `event_window`는 사업 설정을 읽은 범위다. 배포 블록이 없는 매니페스트는 요청의 이벤트 범위를 사용한다. 확정된 로그는 캐시하고 각 scope를 응답 블록의 `allowedScope`로 확인한다. 허용 용도가 없으면 빈 배열을 반환한다. 설정 로그나 허용 여부를 확인할 수 없으면 `allowed_scopes`는 null이며 `scopes_complete`는 false다.
- DemoClock operator 주소는 현 PoC 정책상 `admin/auditor/operator`에만 보이고 나머지는 null이다. 주소 자체는 체인 공개 데이터다. 최종 제품 공개 정책은 OI-16에 남겼다.

지급의 `chain_status`는 `AwaitingApproval(0)`, `Ready(1)`, `Paid(2)`다. **Ready는 전체 실행 사전 점검 통과를 뜻하지 않는다.** 월 한도·잔액·만료·현재 정책은 실행 시 다시 검사된다. `CONFIRMED`는 요청 생성 Job의 거래 확정일 수 있으므로 Paid로 표시하지 않는다.

`request_id`는 확인 수를 충족한 `PaymentRequested`의 실제 uint256(응답은 십진 문자열)이다. 생성 이벤트가 범위 안에 없으면 기존 CONFIRMED Job의 receipt를 RPC에서 재조회하고 canonical block/status/log를 검증한다. 둘 다 없으면 `409 REQUEST_EVENT_REQUIRED`다. 이벤트 참조에는 실제 `tx_hash`, `block_number`, `block_hash`, `log_index`, 출처 `chain_log` 또는 `database_receipt`가 있다. 후자는 `recorded_at`도 제공한다. 실행 이벤트를 찾지 못하면 `execution_event: null`이며 Paid 상태라면 unsupported 사유도 제공한다. 관련 Job은 생성 Job 중 본인 또는 admin/auditor에게만 `job_id`(UUID), `status`, `source: database`, `recorded_at`으로 별도 노출한다. 조회는 Job 상태를 갱신하지 않는다.

지원 조회의 `programs[].unallocated_budget` 및 claim의 같은 필드는 구청의 프로그램 전체 미배정 예산(`budget_scope: program_global_unallocated`)이다. 건물 자유 잔액과 합산하지 않는다. 건물 잔액은 A 토큰 Vault 잔액과 `voucherBalance(vault,0/1)` 세 항목이다. 디지털바우처는 개별 NFT가 아니라 프로그램별 잔액·월 청구의 발행 상태로 조회한다.

청구 상태: `Missing(0)/Recorded(1)/Held(2)/Rejected(3)/Approved(4)/Issued(5)`. 미등록 청구는 200과 `exists: false`다. `first/second`는 program 0의 등록 면수/최소 개방 면수, program 1의 사용 면수/개방 면수다. `amount`는 getter 값이며 `issued_amount`는 Issued에만 해당 월 amount를 반환한다. 현 잔액은 이미 사용·반납된 결과일 수 있다. `expired`는 DemoClock > expiry일 때만 true다. 이는 원시 기록과 현재 상태이며 월별 전체 이력·원문 증빙 조회는 후속 범위다.

추가 오류: `404 ONCHAIN_RECORD_NOT_FOUND`(안건/지급 부재), `501 READ_NOT_SUPPORTED`(필수 getter/event ABI 없음), `503 CHAIN_UNAVAILABLE/CHAIN_MISCONFIGURED`. 타입·경로 검증은 기존 공통 422 응답을 사용한다. 합성 ABI 검증과 실체인 검증 여부는 [PHASE4_READ_API_REPORT.md](PHASE4_READ_API_REPORT.md)를 확인한다.

## 10. Phase 4-2 주민 거버넌스·조건부 지급

기존 `POST /v1/actions/{action}` → `POST /v1/jobs/{id}/dispatch` → `GET /v1/jobs/{id}`를 재사용한다. 자동 일괄 실행이나 새 쓰기 endpoint는 없다. 각 역할이 자신의 Job을 생성/dispatch하고 확인된 결과를 다음 역할이 업무 조회 API로 확인한다. `/v1/actions`는 역할 allowlist이며 현재 상태에서의 실행 성공 보장이 아니다.

| 순서 | 액션 / 역할 | 확인할 업무 상태 |
|---|---|---|
| 1 | propose_policy / representative | 생성 Job CONFIRMED 후 `proposal_id`; ProposalRegistered 이벤트 |
| 2 | vote / owner1~8 | `target_proposal_id`, 주민별 voted/weight. 6 찬성·1 반대·1 미투표는 가결 기준 사례 |
| 3 | close_proposal / operator 또는 admin(API), signer는 operator | DemoClock >= deadline 또는 전원 투표 때만 close 가능. 정확한 deadline부터 투표 불가. 전체 인원·가중치 각각 과반 초과 및 activePolicy 확인 |
| 4 | request_payment / representative | 생성 Job CONFIRMED 후 `request_id`; PaymentRequested 이벤트. 아직 지급 완료 아님 |
| 5 | confirm_service / owner1~8 | service_confirmed=true (주민 한 명이 한 번 확인) |
| 6 | approve_payment / 서로 다른 owner | current policy의 필요한 승인 수 충족. 같은 주민 중복 승인 금지 |
| 7 | execute_payment / bankA | 실제 precheckExecution + eth_call 재검사, 서명·제출·receipt 확인 |
| 8 | GET requests/{id}, support 또는 ledger | requestStatus=Paid와 현재 세 재원 잔액 재조회. 실행 Job CONFIRMED만으로 화면 잔액을 차감하지 않음 |

Job 응답에 하위 호환 필드를 추가했다:

- `proposal_id`: 정책 생성 Job의 확정 ProposalRegistered uint256. 확정 전 null.
- `request_id`: 기존 필드 유지. 지급 요청 생성 Job의 확정 PaymentRequested uint256. 후속 Job에는 자동 복제하지 않는다.
- `target_proposal_id`: vote/close 입력 참조 ID. `target_request_id`: confirm/approve/execute 입력 참조 ID. 입력 참조는 존재·확정을 보증하지 않는다.
- `audit_url`: 해당 Job의 감사 조회 경로. 모든 uint256 응답 ID는 십진 문자열이며 Job `id`는 UUID다.

receipt가 status=1이어도 생성 액션의 단일 올바른 계약 이벤트가 없으면 503 CHAIN_MISCONFIGURED로 확정 처리를 거부한다. 기존 동일 멱등 키는 같은 Job이며 새로운 nonce로 다시 서명하지 않는다. 다른 멱등 키로 같은 지급 조건을 요청하면 별개의 정상 요청일 수 있다. 계약은 열린 요청의 잔액/월 한도를 예약하지 않으므로 실행 시 다시 검사한다. 이미 Paid인 요청은 새 실행 Job도 AlreadyPaid 사전 거절된다.

### 업무 이력·감사 GET

| GET | 용도 / 응답 |
|---|---|
| `/v1/buildings/{building_id}/proposals/{proposal_id}/history` | `BusinessHistoryResponse`: business_kind=proposal, business_id, state(ProposalResponse), jobs(JobResponse[]), limit/offset/has_more |
| `/v1/buildings/{building_id}/requests/{request_id}/history` | 동일 구조, business_kind=payment, state(PaymentReadResponse). 생성·용역 확인·승인·실행 및 거부 Job 연결 |
| `/v1/jobs/{job_id}/audit` | `AuditResponse`: source=database, building_id, chain_id, limit/offset/has_more, entries |
| `/v1/buildings/{building_id}/audit` | Job 생성 전 권한 거부를 포함한 건물 감사 내역 |

모두 Bearer/역할/건물 범위 필수다. 기본 limit=50, 범위 1~100, offset>=0. history는 from_block/to_block을 기존 업무 조회와 동일하게 지원한다. 최신 created_at/id 내림차순이며 새 기록 발생 시 offset 페이지는 이동할 수 있다. 본인 Job/감사만 보이며 admin/auditor만 건물 내 타인 이력까지 볼 수 있다. chain 업무 state는 DB Job visibility와 별개다. history는 DB 출처 Job과 현재 chain state를 결합한 `source=chain+database`이고 RPC 실패 시 503이다. audit은 RPC 장애 중에도 저장 증거를 제공하지만 현재 온체인 값이라고 표시하지 않는다. 이력 조회는 dispatch하거나 Job 상태를 refresh하지 않는다.

AuditEntry: `id`, `job_id`(생성 전 거부는 null), `actor_role`, `action`, `outcome`, `reason_code`, `tx_hash`(미서명/미제출은 null), `recorded_at`, `details`. details에는 contract/function, business_kind/business_id/business_id_source, stage가 있고 가능한 경우 DemoClock·잔액 증거가 있다. business_id_source=confirmed_event는 생성 이벤트, input_reference는 후속 액션의 참조 입력이다.

- PRECHECK_FAILED: stage=precheck, nonce/TX hash 없음, details.evidence의 before/after에 관측 시계·세 잔액. 전송 없음.
- REVERTED: stage=receipt, 실제 status=0 receipt/hash, receipt 블록 직전/해당 블록의 관측 증거. 실패 후 업무 상태를 재조회한다.
- SIGNED: 서명 시점 demo_context를 저장한다. SUBMITTED/SUBMISSION_UNKNOWN 감사의 demo_context_source=signed_audit_snapshot은 이 과거 관측값이며 최신 RPC 값이 아니다.
- 수집 실패는 available=false와 코드로 표시한다. balances_equal=null은 비교 미검증이다. balances_equal=true도 다른 거래가 포함될 수 있는 블록 경계 비교이며 transaction_isolation_proven=false다. 단독 거래 rollback의 실체인 증명으로 사용하지 않는다.
- 권한 거부는 DENIED이며 Job 미생성 시 job_id=null이다. 실제 키/RPC 부재 등 dispatch 운영 거부도 체인 revert와 다르다. 한도·업체·잔액·정책·월은 현재 실행 조건을 따른다.

요청 예시 (유효 bytes32 예제, 실제 배포 목적·scope와 대조 필요):

```json
{
  "building_id": "building-1",
  "payload": {
    "rules": [{
      "purpose": "0x636c65616e696e67000000000000000000000000000000000000000000000000",
      "scope": "0x6275696c64696e67000000000000000000000000000000000000000000000000",
      "recipients": ["0x1111111111111111111111111111111111111111"],
      "limit": 80000,
      "approvalsRequired": 2
    }],
    "mode": 1,
    "opening_terms": "0x0000000000000000000000000000000000000000000000000000000000000000"
  }
}
```

이를 representative가 `POST /v1/actions/propose_policy`에 Bearer와 Idempotency-Key로 보낸다. 생성 응답 발췌는 `{id: UUID, status: CREATED, proposal_id: null, tx_hash: null}`. dispatch/poll 후 CONFIRMED일 때만 proposal_id를 사용한다. vote payload는 `{proposal_id: 1, support: true}`, close는 `{proposal_id: 1}`다. 위 1은 예시이며 FE는 실제 확정 ID로 치환한다.

지급 생성은 기존 request_payment 예제를 따른다. 이후 owner의 confirm_service/approve_payment와 bankA의 execute_payment payload는 `{request_id: 실제확정ID}`다. 생성 Job CONFIRMED 후에도 state.chain_status는 AwaitingApproval일 수 있다. 각 단계 후 history 또는 업무 GET을 재조회하고 error_code/error_name/감사 증거를 표시한다. 기관 승인·주민 승인 버튼은 각 역할의 토큰으로만 수행하며 FE 역할 선택으로 권한을 부여하지 않는다.

기존 데이터에는 migration을 적용하지 않는다. 새 업무 참조는 기존 AuditRecord.details JSON에 저장한다. Phase 3/4-1 지급 생성 Job은 request_id로 연결하지만 이전 후속/제안 Job에 새 참조를 자동 backfill하지 않는다. 기존 `/v1/jobs/{id}`와 감사 조회는 유지된다. 실제 GIWA 및 PostgreSQL 최신 검증 여부는 [PHASE4_GOVERNANCE_PAYMENT_REPORT.md](PHASE4_GOVERNANCE_PAYMENT_REPORT.md)를 확인한다.

## 11. Phase 4-3 월말 정산·예금토큰 전환

**제출·입금 근거·토큰 전환·주민 지급은 별도 단계다.** PG 3%/순액 60:40 계산은 기존 구현을 사용한다. 확정 시연값은 gross 160,000 → PG 4,800 → net 155,200 → 건물 93,120 / 운영사 62,080이다. 일반 rounding/환불·미수 반영과 실제 PG·은행 연동은 구현하지 않는다. 계약은 확정 건물 귀속액만 받는다.

1. platform이 기존 `POST /v1/actions/submit_settlement`에 정산 ID·기간·gross 및 원천 근거 식별자를 전달한다.
2. 기존 dispatch/poll로 Job CONFIRMED와 SettlementSubmitted를 확인한다. 아직 Vault 토큰은 증가하지 않는다.
3. 주차수익 은행이 아래 입금 확인 API에 **시연용 증거**를 기록한다. 5은행 배포는 `bankH`, 2은행 배포는 `bankA`다.
4. 같은 은행이 `convert_settlement` Job을 생성하고 dispatch/poll한다. 요청 금액은 DB 건물 귀속액과 같아야 한다.
5. 신규 정산 GET에서 `conversion_verified=true`, 실제 getter 상태·발행 증거·현재 잔액을 확인한다.
6. 기존 Phase 4-2 청소비 80,000 지급을 실행하고 현재 Vault 잔액 13,120을 재조회한다. FE가 DB 금액만으로 잔액을 채우거나 차감하지 않는다.

제출 payload (Bearer, Idempotency-Key 및 building_id envelope는 기존 규칙):

```json
{
  "building_id": "building-1",
  "payload": {
    "settlement_id": "ST-202610-001",
    "period": 202610,
    "gross_amount": 160000,
    "evidence_reference": "demo-parking-oct"
  }
}
```

`evidence_reference`는 계좌번호/개인정보 원문이 아닌 시연용 원천 문서의 불투명한 식별자다. `[A-Za-z0-9_.:-]` 1~128자. 기존 payload 파싱 호환을 위해 필드는 선택적이지만 근거 없이 dispatch하면 `PRECHECK_FAILED/SETTLEMENT_EVIDENCE_REQUIRED`다. 생성 응답은 기존 JobResponse이며 기록은 DRAFT, TX hash는 null이다. 이미 서명된 Job 입력을 수정하지 않는다.

| 신규 API | 요청 / 응답 |
|---|---|
| `POST /v1/buildings/{building_id}/settlement/deposit-confirmation` | 주차수익 은행. 아래 body 사용. `DepositConfirmationResponse`로 DB 시연 근거 반환 |
| `GET /v1/buildings/{building_id}/settlement?settlement_id=...` | `SettlementReadResponse`: source=chain+database, record, chain, amount_matches, submission_event, conversion_event, conversion_verified, unsupported |
| `GET /v1/buildings/{building_id}/settlement/history?settlement_id=...` | `SettlementHistoryResponse`: 현재 정산 state와 생성/전환 jobs. 본인 또는 admin/auditor의 Job만 노출 |

```json
{
  "settlement_id": "ST-202610-001",
  "amount": 93120,
  "reference": "demo-deposit-oct",
  "simulation_only": true
}
```

입금 확인은 DB 제출 상태 SUBMITTED 이후에 가능하다. `amount`는 저장된 건물 귀속액과 같아야 하고 `simulation_only=true`가 필수다. 응답은 `source=database`, `confirmation_kind=demo_evidence_only`, `amount`, `reference`, `actor_role` (`bankH` 또는 `bankA`), `recorded_at`을 포함한다. 동일한 근거를 다시 요청하면 기존 기록을 반환하고, 다른 참조나 금액은 409로 거부한다. 이 단계는 DB에 기록하며 화면에는 시연용 입금 근거로 표시한다.

이후 전환 payload:

```json
{"building_id":"building-1","payload":{"settlement_id":"ST-202610-001","amount":93120}}
```

주차수익 은행이 POST `/v1/actions/convert_settlement`로 생성한다. 제출이 미확정이거나 입금 근거가 없으면 Job 생성 전 409다. dispatch 직전에 확정 제출 Job의 receipt·SettlementSubmitted와 현재 getSettlement를 다시 검증한다. 이미 서명한 거래를 재전송할 때도 검증하며, 실패 시 기존 SIGNED/SUBMISSION_UNKNOWN과 signed bytes/nonce를 보존하고 503으로 운영 검토를 요구한다.

조회 `record`는 DB 출처로 record_id(UUID), period, 원문 settlement_id, gross/PG/net/양측 배분, state, submitter_role, 원천 참조, submit_job_id/convert_job_id와 시연 입금 확인을 제공한다. 기간·PG 내역은 온체인 getter에 없다. `chain`은 기존 ChainReadResponse 메타데이터와 원문 ID/실제 bytes32 hex, exists, converted, building_share, vault_balance를 같은 확인 블록에서 제공한다. 월 정산액과 현재 잔액은 다르다. 이미 80,000을 지급했어도 converted는 true, 현재 잔액은 13,120일 수 있다.

두 이벤트 참조는 저장 Job의 receipt를 RPC에서 재조회·검증한 실제 hash/block/log_index만 제공한다. 전환 검증에는 SettlementConverted와 A 토큰 DepositRecorded/DepositIssued/0주소→Vault Transfer, receipt 블록의 getSettlement·balanceOf를 사용한다. `conversion_verified`는 이 증거 및 현재 getter의 converted/금액 일치가 모두 확인된 경우에만 true다. RPC 실패는 503이며 DB CONVERTED를 최신 체인 값으로 대체하지 않는다. 증거를 확인할 수 없으면 verified=false와 지원 제한을 표시한다.

원천/입금 reference는 platform/bankA/admin/auditor에만 공개하고 나머지 건물 열람자는 null을 받는다. TX 증거는 온체인 출처다. 관련 Job 전체는 기존 본인/admin/auditor 정책을 유지한다. 개인정보 원문을 reference에 넣지 않는다.

정산 ID는 원문 UTF-8 1~32바이트를 오른쪽 0 패딩한 bytes32이며 해시하지 않는다. Query로 조회하므로 `/`나 비ASCII ID도 URL 인코딩해 전달할 수 있다. PostgreSQL text가 저장할 수 없는 NUL 문자는 API에서 422로 거부한다. 중복 판정은 원문 표시가 아닌 실제 bytes32 기준이다. `period`는 유효 YYYYMM이며 온체인 마감 판단으로 서버 시각을 쓰지 않는다. 월말 날짜 자체를 임의로 강제하거나 금융기관 대사를 수행하지 않는다.

| 경우 | 결과 |
|---|---|
| 같은 Idempotency-Key·내용 | 기존 Job, 기존 signed bytes/nonce 유지 |
| 다른 key·같은 정산 ID/내용 | 409 DUPLICATE_SETTLEMENT; 기존 제출 Job을 사용 |
| 같은 ID·다른 기간/금액 | 409 SETTLEMENT_CONTENT_CONFLICT |
| 부재/미확정 정산·입금 근거 부재 | 409 SETTLEMENT_NOT_FOUND / SETTLEMENT_SUBMISSION_NOT_CONFIRMED / DEPOSIT_CONFIRMATION_REQUIRED |
| 금액 불일치 | 생성 시 409 SETTLEMENT_AMOUNT_MISMATCH; dispatch의 현재 체인 불일치는 PRECHECK_FAILED |
| 정산에 이미 전환 Job이 연결됨 | 다른 key도 409 CONVERSION_ALREADY_CREATED. 동시 같은 key는 같은 Job replay |
| 잘못된 제출 이벤트·발행 증거 | 503 CHAIN_MISCONFIGURED, 거짓 CONFIRMED/CONVERTED 처리 안 함 |
| RPC timeout | 기존 SUBMISSION_UNKNOWN 처리. 새 Job/key/nonce로 전환 재생성 금지 |
| 실제 실패 receipt | REVERTED, 실제 hash/status=0; 지급·잔액 증가로 표시하지 않음 |

정산의 convert_job_id는 nullable FK+unique 컬럼이다. 배포 전에 **Alembic 0003_settlement_workflow**가 필요하다. 이번 작업에서는 운영 public에 적용하지 않았다. 기존 금액/ID 행은 migration으로 유지되지만, 기존 전환 Job을 임의로 자동 연결하거나 입금 근거를 만들어 주지 않는다. terminal 거부/실패 Job의 정정·새로운 전환 재시도는 자동화하지 않고 운영 검토 대상으로 남긴다. 정산 단계의 검증과 제약은 [PHASE4_SETTLEMENT_REPORT.md](PHASE4_SETTLEMENT_REPORT.md)를 따른다.

## 12. Phase 4-4 지원금·바우처

기존 actions → Job dispatch → poll → 업무 GET 재조회를 사용한다. 추가 쓰기 엔드포인트는 없다. `record_month` 대신 실제 action **submit_record**를 사용한다. 아래 필드는 ActionCreateRequest의 payload 안에 넣는다.

| 순서 / 역할 | action | payload |
|---|---|---|
| 구청 승인 | fund_budget_approve | `{amount:100000}`. spender는 서버의 issuer로 고정 |
| 승인 Job 확정 후 구청 충전 | fund_budget | `{program:0,amount:100000,approval_job_id:"<confirmed-job-uuid>"}` |
| 지원 정책 활성화 후 대표 신청 | apply_for_support | `{}` |
| 구청 등록 | enroll | `{building_wallet,spaces,start,end}`. start/end는 Unix seconds |
| 플랫폼 월 실적 | submit_record | `{building_wallet,program,period,first,second,evidence_reference?}` |
| 구청 심사 | approve_claim / hold_claim / reject_claim | `{building_wallet,program,period}`; hold/reject는 `reason` bytes32 추가 |
| 은행 A 발행 | issue_claim | `{building_wallet,program,period}` |
| 조건부 지급 | 기존 request_payment → confirm_service → approve_payment → execute_payment | request_payment의 source=1, 나머지는 기존 계약 |
| 배정 바우처 반납 | return_expired | `{building_wallet,program}` |
| 미배정 예산 반납 | return_budget_expired | `{program}` |

building_wallet은 support 조회에서 받은 현재 배포 Vault만 허용한다. program은 정수 0/1, period는 유효 YYYYMM이다. evidence_reference는 영숫자와 `_.:-`로 된 1~128자 불투명 ID다. DB에 실적 first/second와 참조를 보관하며 개인정보·증빙 원문을 입력하지 않는다.

운영 5/5는 first=5,second=5, 감소 5→3은 first=5,second=3이다. 인센티브 4/5는 first=4,second=5다. 부적격 approve_claim은 PRECHECK_FAILED일 뿐 Held/Rejected로 자동 변경되지 않는다. 구청이 각각 hold/reject를 요청한다. 알려진 reason은 `CAPACITY_REDUCED`, `USAGE_BELOW_THRESHOLD`, `MANUAL_REVIEW`를 UTF-8 우측 0 패딩한 bytes32로 보낸다. 조회 reason_code가 있으면 FE는 hex를 해독하지 않아도 된다. 임의 다른 reason은 reason_code=null로 유지한다. 컨트랙트 enum이 아닌 응용 사유 코드다.

전달받은 Job의 program/claim_period/claim_id/approval_job_id를 사용한다. claim_id=`lowercaseVault:program:YYYYMM`은 복합 참조이며 uint256이나 Job UUID가 아니다. chain_id와 contract_address를 함께 보관한다. approve CONFIRMED ≠ Issued, issue CONFIRMED ≠ Paid다. 발행 후 소비/반납해도 claim.status=Issued이며 현재 가용 잔액은 voucher_balance에서 읽는다.

추가 조회:

- `GET /v1/buildings/{building_id}/support/history`
- `GET /v1/buildings/{building_id}/claims/{program}/{period}/history`

두 API는 `{source:"chain+database",business_kind,business_id,state,jobs,limit,offset,has_more}`를 반환한다. limit=1..100(기본50), offset>=0. state는 기존 SupportResponse/ClaimResponse이며 Job 상태와 분리된다. 본인 Job만 보이며 admin/auditor는 건물 전체 Job을 조회한다. 지급 이력은 기존 requests/{request_id}/history, 상세 증거는 Job.audit_url에 있다. 발행 청구별 소비액은 계약에서 제공하지 않으므로 임의로 표시하지 않는다.

예산 승인은 별도 Job이며 fund_budget에서 필수 참조다. 동일 승인 예약은 한 번, 동일 idempotency 요청은 기존 Job을 반환한다. 승인 금액과 현재 exact allowance가 다르면 전송하지 않는다. 이미 예약한 충전이 거부/실패해도 다른 Job에서 승인을 재사용하지 않으며 새 승인이 필요하다. 후속 업무는 이 백엔드에 확정 선행 Job이 있어야 한다. 외부 실행 거래의 증거 수입은 미지원이다.

새 오류: 생성 시 403 BUILDING_WALLET_FORBIDDEN, 409 BUDGET_APPROVAL_JOB_REQUIRED / BUDGET_APPROVAL_NOT_CONFIRMED / BUDGET_APPROVAL_ALREADY_RESERVED. dispatch 선행 증거 부재는 PRECHECK_FAILED(SUPPORT_PREREQUISITE_NOT_CONFIRMED), 현재 allowance 불일치는 ExactAllowanceRequired다. 잘못된 receipt는 503 CHAIN_MISCONFIGURED, RPC 장애는 503 CHAIN_UNAVAILABLE다. 서명 후 503/timeout에는 기존 Job을 사용하며 새 key/nonce로 바꾸지 않는다.

세 재원의 custody와 program-global budget은 기존 support 응답처럼 구분한다. 만료는 DemoClock의 timestamp > expiry이고 equality는 반납 불가다. API 반환 권한은 district/operator/admin, signer는 operator이며 실제 계약은 permissionless다. 검증 현황과 미완료 항목은 [PHASE4_VOUCHER_SUPPORT_REPORT.md](PHASE4_VOUCHER_SUPPORT_REPORT.md)를 따른다.

지원 금액·조건은 PoC 시연용이며 실제 인천시 지원금 제도를 의미하지 않는다.

## 13. Phase 4-5 공개장부·화면 통합

별도 중복 endpoint를 만들지 않고 **GET `/v1/ledger/{building_id}`**를 확장했다.

| 호출 | 인증 / 결과 |
|---|---|
| 기존 `/v1/ledger/building-1` | 기존 Bearer 필수, balances/settlements 유지, 추가 activity=null |
| `?include_activity=true` | Bearer·건물 범위 필수, 기존 필드와 activity 추가 |
| `?view=public` | 명시적 익명 축약 조회, activity 자동 포함, settlements=[] |

공개 보기에도 잘못된 Bearer를 보내면 401이다. 익명 공개 요청에는 인증 header를 생략한다. 기본 보기를 익명 조회로 바꾼 것은 아니다. 모든 activity 응답은 Cache-Control:no-store / Vary:Authorization이다. 다른 건물·임의 컨트랙트·함수·signer를 지정할 수 없다.

activity.audience는 서버가 public/resident/institution으로 판단한다. 클라이언트 역할 전환으로 권한을 얻을 수 없다. **기관 역할이라도 타인 Job ID 열람은 기존 admin/auditor 정책을 따른다.** 나머지는 본인 Job ID만 받고 공개는 모두 null이다. 공개 business_id도 null이다. 원문 증빙·user_id·지갑 주소·idempotency key·키/토큰·raw transaction·내부 감사 JSON은 activity에 포함하지 않는다. owner1~8은 권한 없는 조회에서 resident로 표시한다. 공개 범위는 최소 필드이며 실제 운영 공개·재식별/보존 정책은 미결이다.

activity는 다음을 제공한다.

- 현재 chain_id/block_number/block_hash/confirmations/demo_timestamp/demo_period, event_window 및 unsupported.
- entries의 action/category/effect/funds/amount/amount_source, program/period, 허용된 Job·업무 참조와 요청/서명 역할.
- job_status는 DB 작업 상태, chain_status는 같은 조회 블록의 실제 업무 getter 결과다. 서로 다를 수 있다.
- proof_status는 confirmed/reverted/pending/missing_receipt/missing_event/database_only다. 실제 receipt가 있어도 필수 이벤트가 없으면 missing_event이고 effect=none으로 표시한다. DB CONFIRMED만으로 증거를 대신하지 않는다.
- 실제 tx_hash, 축약 receipt(status/block/confirmations/gas_used), 허용된 숫자/불리언 이벤트 필드만 반환한다. 이벤트의 주소·자유 형식 bytes32는 제외한다.
- stage/reason_code는 알려진 단계·사유만 반환한다. DB 거부 시도는 source=database이며 TX/receipt가 없다. 이미 서명된 Job의 dispatch 거부는 관련 Job 조회로 추적하며 그 시도를 새 실패 TX로 표시하지 않는다.
- entry.demo_timestamp는 receipt 블록 끝의 DemoClock 관측값 또는 DB에 수집한 감사 스냅샷이다. demo_time_source로 구분하며 없으면 null이다. 서버 현재 시각으로 채우지 않는다.

effect=none인 안건/요청/심사 승인/실적은 자금 입출금이 아니다. issue는 바우처 배정, payment는 실제 지급, return은 배정 바우처 반납이다. budget_fund/budget_return의 fund=unallocated_budget_0/1은 **구청 미배정 예산**이며 건물 잔액으로 합산하지 않는다. VoucherSpent는 operating_voucher/incentive_voucher를 각각 표시한다. receipt.gas_used는 native 가스 단위이며 KRW 금액이 아니다. 실패 TX의 가스와 계약 자산 롤백을 구별한다.

### 조회 창과 페이지

`limit=1..100`(기본20), `offset=0..1000`, `from_block/to_block`은 음이 아닌 정수다. 로그 창은 최대 2,000개 확정 블록, 컨트랙트별 최대 200개 이벤트다. 응답의 block_number를 다음 요청 to_block에 고정할 수 있다. DB는 각 Job/거부 테이블 최근 201건을 읽고 database_window로 **체인 블록에 고정되지 않은 최신 DB 창**임을 표시한다. known Job hash의 receipt 조회와 로그 검색 창은 별개다.

has_more는 현재 결합 창 안의 다음 페이지다. 전체 체인 이력 완전성을 뜻하지 않는다. 창이 크면 422 INVALID_EVENT_WINDOW, 필수 getter/이벤트 ABI 미지원은 501 READ_NOT_SUPPORTED, RPC/증거 장애는 503 CHAIN_UNAVAILABLE/CHAIN_MISCONFIGURED, DB 장애는 503 DATABASE_UNAVAILABLE다. 이전 Mock/캐시를 최신 잔액으로 대체하지 않는다. 외부에서 실행된 실패 TX가 DB Job도 로그도 없으면 발견할 수 없으며 unsupported에 표시한다.

### 실제 JSON 예시

요청:

```http
GET /v1/ledger/building-1?view=public&limit=100
```

아래는 **GIWA가 아닌 로컬 Anvil에서 실제 조회한 응답의 일부**다. 전체 증거는 [phase45_ledger_anvil.json](verification/phase45_ledger_anvil.json)에 있다. 같은 chain ID 91342만으로 실제 네트워크를 구별하지 않는다.

```json
{
  "building_id": "building-1",
  "chain_id": 91342,
  "block_number": 55,
  "settlements": [],
  "activity": {
    "source": "chain+database",
    "audience": "public",
    "entries": [{
      "action": "execute_payment",
      "category": "parking_payment",
      "effect": "payment",
      "amount": 80000,
      "amount_source": "chain_event",
      "job_id": null,
      "job_status": "CONFIRMED",
      "chain_status": "Paid",
      "proof_status": "confirmed",
      "tx_hash": "0xdbdfe1406f3ca673b79b566bd4e5933a4d284025e192495761237bd7f2b302db",
      "receipt": {"status": 1, "block_number": 51, "confirmations": 5, "gas_used": 270377},
      "source": "chain+database"
    }]
  }
}
```

인증 조회 요청은 `GET /v1/ledger/building-1?include_activity=true&limit=20`에 기존 `Authorization: Bearer <access-token>`을 보낸다. 잔액·메타데이터 등 생략된 필드는 runtime OpenAPI를 따른다. entry_key는 불투명 화면 키이며 온체인 ID가 아니다. 안건·지급 ID는 decimal string이며 지급 생성 ID는 확정 PaymentRequested에서 나온다. 장부 청구 참조는 program:period이고 상세 청구 URL과 조합한다. 자유 형식 정산 ID는 activity에서 공개하지 않는다. 정책/요청 실행에는 관련 상세 조회의 ID를 사용하고 Job UUID·예상 next ID를 혼용하지 않는다.

### 화면별 공통 API

| 화면 / 역할 | 초기·결과 조회 | 업무 요청 |
|---|---|---|
| 익명 공개장부 | ledger?view=public | 없음 |
| 모바일 건물 대표 | clock, policy/proposals/rules, requests/history, support/claims/history, ledger?include_activity=true | propose_policy, request_payment, apply_for_support |
| 모바일 등록 주민 | policy/proposals, requests, support/claims, ledger | vote, confirm_service, approve_payment |
| PC 플랫폼 | settlement/history, claim/history, ledger | submit_settlement, submit_record |
| PC 은행 A | settlement/history, requests/history, claims/history, ledger | 시연 입금 근거 REST, convert_settlement, execute_payment, issue_claim |
| PC 구청 | support/claims/history, ledger | fund_budget_approve→fund_budget, enroll, approve_claim/hold_claim/reject_claim, 허용된 반환 |
| PC 은행 B/중앙은행 | ledger 및 허용된 요청 TX 증빙 | 이번 API에 신규 쓰기 없음. 은행 B 고객 현재 잔액 전용 API를 구현한 것은 아님 |
| PC operator/admin/auditor | clock, 정책·지원·장부·허용된 history/audit | operator의 시계/마감/반납만 해당 allowlist; auditor는 쓰기 권한 없음 |

### Mock에서 API로 교체

1. 환경별 API base URL과 CORS origin을 맞춘다. 토큰/개인키를 NEXT_PUBLIC 설정·프론트 번들에 넣지 않고 기존 신뢰된 로그인/PoC 토큰 공급 경로를 사용한다. 토큰 발급 API를 이번에 추가하지 않았다.
2. 페이지 초기 값은 위 GET으로 교체하고 source/block/DemoClock/재원 custody를 표시한다. API 오류를 Mock 성공·고정 잔액으로 대체하지 않는다.
3. GET actions의 allowlist와 chain_writes_enabled로 버튼을 구성한다. UI 역할 선택만으로 쓰기 권한이 생기지 않는다.
4. 클릭마다 동일 업무 재시도용 Idempotency-Key를 보존하고 기존 JSON payload로 action을 생성한다. 202의 id를 저장한 뒤 같은 소유자 토큰으로 dispatch한다.
5. CREATED/SIGNED/SUBMITTED/SUBMISSION_UNKNOWN은 대기 상태다. 같은 Job을 poll/재dispatch하고 새 key/nonce로 업무를 재생성하지 않는다. PRECHECK_FAILED는 전송 전 거부, REVERTED는 실제 실패 receipt다.
6. CONFIRMED 뒤 정책/지급/청구/정산 GET을 다시 읽는다. Paid/Issued/Converted 및 잔액으로 결과를 표시한다. 장부의 missing_event/missing_receipt를 성공 증빙으로 사용하지 않는다.
7. 정상·거부·대기·RPC/DB 장애 UX를 모바일/PC 공통 테스트에서 검증한다. 장면 3/4 부적격은 독립 fixture를 사용하고 enrollment/월 실적을 덮어쓰지 않는다. 실제 GIWA 시연은 별도 환경·승인 작업이다.
