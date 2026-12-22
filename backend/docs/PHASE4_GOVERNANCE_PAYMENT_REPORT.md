# Phase 4-2 — 주민 거버넌스·조건부 지급 업무 API

작업일: 2026-11-17 KST. 단일 FastAPI에서 기존 액션 생성·dispatch·nonce·서명 암호화·receipt·Phase 4-1 조회를 확장했다. 실제 온체인 쓰기, 계약/ABI/manifest 변경, 운영 데이터 삽입·삭제, PG 계산 추가는 수행하지 않았다.

**판정: 합성 ABI/RPC 기반 업무 흐름과 로컬 회귀 130건, 실제 PostgreSQL 회귀·업무 흐름 15건 통과. Phase 4-3 개발에 착수할 수 있다. 실제 GIWA 지급 및 전체 시연 완료를 주장하지 않는다.**

## 1. 확인 자료와 작업 범위

요청의 `_PG3수정` 접미사가 있는 요구사항 파일은 없으며 실제 `통합설계_요구사항_v1.1_PoC경량화.md`를 사용했다. PHASE4_READ_API_REPORT, PHASE3_VERIFICATION, CONTRACT_INTERFACE_AUDIT, REQUIREMENTS_TRACEABILITY, API_CONTRACT_DRAFT, FE_API_GUIDE, OPEN_ISSUES와 실제 app/tests, Solidity/ABI/deployment manifest를 대조했다. 실제 함수·권한·타입은 Solidity와 ABI를 우선했다.

작업 시작 시 Phase 4-1 변경이 미커밋 상태였다. 이를 유지하면서 확장했다. 사용자 미추적 `FE_requirements.md`, `docs.zip`은 수정하지 않았다. 새로운 transaction framework·worker·indexer·microservice는 없다.

## 2. 변경 파일 및 기능

| 파일 | Phase 4-2 변경 |
|---|---|
| `app/business.py` | 업무 액션 집합, 생성 이벤트 ID 검증, 기존 Job/감사 JSON 업무 참조, 선택적 시계·잔액 증거 구성 |
| `app/chain.py` | 고정 블록 DemoClock·세 재원·업무 상태 감사 snapshot. 기존 receipt request ID 추출에 계약/status 조건 명시 |
| `app/transactions.py` | 생성 성공 receipt의 유일한 올바른 이벤트 검사. precheck/서명/제출/receipt 감사에 업무 참조·stage·관측 증거 추가. nonce/암호화/재전송 처리 유지 |
| `app/main.py` | Job 응답에 확정 proposal_id·대상 참조 ID·audit_url 추가. 생성/권한/dispatch 감사에 실제 actor·함수·업무 참조·수집 가능한 DemoClock 연결 |
| `app/read_api.py` | 안건/지급 history 및 Job/건물 audit GET 4개. 기존 read API 유지 |
| `app/schemas.py` | JobResponse 호환 필드, AuditEntry/AuditResponse/BusinessHistoryResponse |
| `tests/workflow_kit.py` | 기존 ReadRPC와 Web3ChainGateway를 확장한 상태 변화 합성 fixture. 실제 ABI calldata/log 인코딩·디코딩. 유효 EVM 거래를 전송할 수 없는 합성 bytes 사용 |
| `tests/test_governance_payment.py` | 신규 로컬 13개: 정상 업무, 과반·마감, 거부·중복·정책/월 경합, revert/unknown, ID/권한·이력·감사 수집 실패 |
| `tests/integration/test_postgres.py` | 기존 14개 유지, 성공 receipt fixture에 실제 구조의 PaymentRequested 증거 추가. 신규 PostgreSQL 업무 흐름/이력 1개 (총 15개) |
| FE_API_GUIDE/OPENAPI/IMPLEMENTATION_PLAN/REQUIREMENTS_TRACEABILITY/OPEN_ISSUES/API_CONTRACT_DRAFT/README | 필드·경로·예제·권한·제한·Phase 4-3 순서 |

ORM·Alembic·Solidity·ABI·배포 주소·기존 인증/action allowlist·PG 산식은 변경하지 않았다.

## 3. 구현 업무 흐름 및 실제 계약 매핑

| 업무/액션 | 역할(API) | 함수 | 실제 이벤트·결과 |
|---|---|---|---|
| 정책 제안 / propose_policy | representative | BuildingGovernance.propose(RuleInput[],uint8,bytes32) | ProposalRegistered, RuleRegistered, RecipientRegistered |
| 투표 / vote | owner1~8, 실제 owners 등록 | BuildingGovernance.vote(uint256,bool) | VoteCast, voted/weightOf/proposals |
| 마감 / close_proposal | admin/operator, signer는 operator | BuildingGovernance.close(uint256) | ProposalClosedEvent, 통과 시 조건부 PolicyActivated; activePolicy getter |
| 지급 요청 / request_payment | representative | SettlementVault.requestPayment(uint256,address,bytes32,uint8) | PaymentRequested, getRequest/requestStatus |
| 용역 완료 / confirm_service | 등록 owner | SettlementVault.confirmService(uint256) | ServiceConfirmed |
| 주민 승인 / approve_payment | 등록 owner, 서로 다른 주소 | SettlementVault.approvePayment(uint256) | PaymentApproved |
| 지급 실행 / execute_payment | bankA | SettlementVault.executePayment(uint256) | PaymentExecuted; 타행이면 InterbankSettled와 A/CBDC/B Transfer |

액션 생성·dispatch·polling은 기존 endpoint와 입력을 그대로 쓴다. 제안·투표·마감·용역 확인·승인은 실제 함수 eth_call, 요청/실행은 실제 precheckRequest/precheckExecution과 추가 eth_call을 거친다. 실행 시점의 현재 정책/업체/한도/기간/잔액을 계약이 검사한다. DB가 정책이나 잔액을 대신 결정하지 않는다.

가결은 전체 8명 기준 인원 과반과 전체 weight 과반을 모두 초과해야 한다. 6 yes/1 no/1 abstain 사례를 검증했고 headcount만 넘고 weight가 부족한 경우도 부결로 확인했다. DemoClock timestamp==deadline부터 vote 불가, close 가능이다. 전원 투표 시 deadline 전 close도 실제 Solidity 규칙이다. 최근 생성 안건과 활성 정책은 별개이며 오래된 통과 안건이 더 최신 활성 정책을 덮지 않는 계약 동작을 유지한다.

실행 승인 수가 충족되어 Ready라도 모든 지급 조건이 충족됐다는 뜻은 아니다. 정책·월·잔액 변화로 precheck가 거부될 수 있다. 승인 후 자동 송금하지 않고 bankA 역할이 명시적으로 execute_payment Job을 실행한다.

은행 간 지급은 executePayment의 내부 InterbankSettlement.pay 한 경로다. A settlementBurn → wholesale.settle → B settlementMint가 단일 TX 안에서 실행된다. API가 burn/wholesale/mint 세 TX를 생성하는 경로는 추가하지 않았다.

## 4. API와 요청·응답 예시

기존 흐름:

1. GET /v1/actions 및 Phase 4-1 정책/안건/지급 조회.
2. POST /v1/actions/{action} (Bearer, Idempotency-Key, 기존 building_id/payload).
3. 반환 UUID로 POST /v1/jobs/{id}/dispatch.
4. 같은 UUID의 GET /v1/jobs/{id}로 receipt 확인.
5. 실제 업무 GET/history로 정책/지급 상태와 잔액 재조회.

Job 생성 응답 발췌 (설명용 UUID, 실제 거래 해시 아님):

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "action": "propose_policy",
  "status": "CREATED",
  "proposal_id": null,
  "request_id": null,
  "target_proposal_id": null,
  "target_request_id": null,
  "tx_hash": null,
  "audit_url": "/v1/jobs/11111111-1111-4111-8111-111111111111/audit"
}
```

확정 제안 이벤트를 받은 후에만 proposal_id가 십진 문자열이 된다. 투표 예:

```json
{"building_id":"building-1","payload":{"proposal_id":1,"support":true}}
```

주민이 POST /v1/actions/vote로 보내며 응답의 target_proposal_id는 "1"이고 proposal_id는 null이다. 위 1은 예시이며 실제 확정 ID로 대체한다. 지급 생성도 같은 패턴으로 request_id를 얻고 confirm_service/approve_payment/execute_payment는 `{"building_id":"building-1","payload":{"request_id":1}}`를 사용한다. 입력 ID는 JSON 정수, 새 응답 ID는 uint256 정밀도를 보존하는 문자열이다.

정책 제안의 전체 RuleInput[] 예제와 모든 기존 액션 입력은 FE_API_GUIDE 4절·10절에 있다. FE가 ABI를 직접 분석하거나 함수/계약/signer를 선택할 필요가 없다.

신규 GET:

| 경로 | 필요성 / 응답 |
|---|---|
| /v1/buildings/{building_id}/proposals/{proposal_id}/history | 한 안건의 제안·투표·마감 Job 연결. business_kind/id, 현재 chain state(ProposalResponse), DB jobs, pagination |
| /v1/buildings/{building_id}/requests/{request_id}/history | 생성뿐 아니라 용역 확인·주민 승인·실행·거부 Job 연결. 현재 PaymentReadResponse와 DB jobs |
| /v1/jobs/{job_id}/audit | 미확정/실패 Job도 시계·재원·사유·receipt 단계 증거 표시 |
| /v1/buildings/{building_id}/audit | Job 생성 전 권한 거부(job_id=null)까지 표시 |

limit 1~100(기본 50), offset>=0. history는 기존 이벤트 from_block/to_block을 지원한다. 본인 이력만 기본 공개하고 admin/auditor만 건물 내 타인 이력을 조회한다. 같은 건물의 공개 chain state와 타인의 DB Job 열람 권한을 구분한다. 건물 membership 없는 요청은 거부하며 타인 Job audit는 404다. 관리자 열람이 타인 dispatch 권한을 만들지 않는다.

history는 chain+database, audit는 database 출처다. history는 RPC 실패 시 503이며 저장값을 현재 chain state로 가장하지 않는다. audit는 RPC 장애 중에도 과거 DB 증거를 읽을 수 있다. read endpoint에서 dispatch나 Job refresh를 수행하지 않는다.

## 5. 업무 ID와 Job 연결 / DB 호환성

- Job UUID와 체인 uint256은 서로 다른 식별자다.
- 생성 proposal_id는 확정된 단일 BuildingGovernance.ProposalRegistered의 proposalId를 사용한다. 생성 request_id는 단일 SettlementVault.PaymentRequested의 requestId를 사용한다. 성공 receipt라도 올바른 이벤트가 없거나 모호하면 확정 갱신을 거부한다.
- target_proposal_id/target_request_id는 후속 요청의 입력 참조다. 입력값 자체를 새로 확정한 체인 ID로 표시하지 않는다. 존재/상태는 getter/precheck로 확인한다. nextRequestId를 확정 ID로 사용하지 않는다.
- 기존 AuditRecord.details에 business_kind, business_id(문자열), business_id_source(confirmed_event/input_reference)를 넣는다. history는 이 참조를 가진 Job들을 고정 chain/계약/건물 범위와 권한으로 필터한다.
- request_id Numeric(78,0) 기존 필드는 지급 생성 Job에서 유지한다. 구형 지급 생성 Job은 이 필드로도 history에 연결한다. 새 JSON 문자열 참조는 proposal/request ID를 같은 숫자 공간으로 혼동하지 않는다.
- 새 스키마·migration·운영 backfill은 없다. 기존 기록의 누락 JSON 필드는 허용하며 기존 Job 응답 필드는 유지한다. 이전 참조 없는 제안/후속 Job은 자동 history backfill하지 않는다. 개별 Job/감사 조회는 계속 가능하다(OI-20).

## 6. 상태·오류 및 감사 증거

| 구분 | 저장/반환 |
|---|---|
| 권한 거부 | DENIED, 요청 역할/액션/사유, 가능한 demo_context. Job 생성 전이면 job_id/hash=null |
| 사전 점검 거부 | PRECHECK_FAILED, selector/error_name/error_code, stage=precheck, before/after 관측, nonce/hash=null |
| 서명 완료 | SIGNED, 기존 암호화 signed bytes/hash/nonce 영속 후 제출. demo_context 저장 |
| 제출 수락 | SUBMITTED는 확정 아님. 업무 Paid로 취급 금지 |
| timeout/불명 | SUBMISSION_UNKNOWN, 동일 Job·hash·nonce·암호문 유지 후 동일 bytes 재전송. 감사의 과거 signed snapshot을 명시적으로 참조 |
| 실제 실패 receipt | REVERTED, status=0 receipt/hash, stage=receipt, 수집 가능한 selector·블록 경계 증거 |
| 성공 receipt 확정 | CONFIRMED, 실제 receipt/events와 필요한 확인 수. 업무 완료 여부는 별도 getter/현재 state |

거부 테스트는 무권한 제안, 미등록 owner, 중복 투표, 마감 전 close/마감 시 vote, 닫힌 안건 재실행, 미등록 업체, 용역 누락, 중복 용역 확인/승인, 승인 부족, 현재 정책 변경, 한도 초과, 잔액 부족, 월 변경, Paid 재실행을 포함한다. precheck 통과 후 status=0과 unknown 재시도도 구분했다.

감사 snapshot은 고정 블록의 DemoClock timestamp/period, A token Vault 잔액, VoucherIssuer 0/1 잔액 및 관련 proposal/request 상태를 읽고 block/hash를 재검사한다. 서버 시각은 recorded_at 감사 기록용이다. DB 금액·가짜 운영 잔액으로 체인 결과를 만들지 않는다.

precheck 전후 관측과 receipt 직전/해당 블록 관측은 다른 거래가 끼어들 수 있다. balances_equal은 관측된 세 잔액 비교일 뿐 transaction_isolation_proven은 false다. 거래 단독 rollback/기관 자산 이동의 실증은 disposable GIWA/EVM 검증이 추가로 필요하다. archive/state getter 수집 실패는 available=false 및 일반 코드로 표시하고 exception 문자열·credential URL은 저장/반환하지 않는다. 선택적 증거 수집 실패로 nonce/동일 bytes 재전송 의미를 바꾸지 않는다.

## 7. 테스트 결과

| 실행 | 결과 |
|---|---|
| 변경 전 baseline 로컬 | 117 passed, 3 skipped |
| 변경 후 전체 로컬, PostgreSQL 모듈 제외 | **130 passed, 3 skipped**, 100.29초, 외부 websockets.legacy deprecation warning 1개 |
| 신규 로컬 업무 검증 | **13개 포함**. 실제 ABI calldata/event와 상태 변화 합성 RPC를 사용한 API→Job→dispatch→receipt→getter/history/audit 흐름 |
| PostgreSQL 모듈 (기존 14+신규 1) | **15 passed, 1 warning, 701.20초**. 사용자 제공 포트 55034로 .env의 포트만 갱신 후 실행. 실제 PostgreSQL 잠금·commit·멱등성·receipt 복구 및 신규 업무/JSON 이력 조회 통과. 체인은 합성 RPC |
| PostgreSQL 장애/해결 이력 | 최초 터널 51874는 연결 직후 종료되어 **15 setup errors**, 본문/스키마 생성 전 실패했다. 기록은 보존하며 55034 연결 복구 후 전체 통과로 해결 |
| 이전 Phase 4-1 PostgreSQL | 14 passed 이력 보존. 이번 코드 재검증과 별개 |
| Python 구문 검사 / FE JSON 예제 | 구문 검사 및 예제 확인 수행 |
| 실제 GIWA 읽기 | skipped. GIWA_RPC_URL/GIWA_DEPLOYMENT_FILE 및 CHAIN_RPC_URL 미설정 |
| 실제 GIWA 쓰기 | skipped. CHAIN_SUBMISSION_TESTS=0로 실행, 실제 쓰기 승인/환경 없음. 제출하지 않음 |
| Foundry 전체 EVM | 미검증, forge/cast 실행파일 없음. 기존 Foundry 의존 subprocess 1건 skip |

로컬 fixture는 SQLite와 테스트 전용 session/service facade로 상태 영속화 흐름을 검증한다. PostgreSQL 행 잠금 검증으로 간주하지 않는다. 순수 합성 상태 모델이므로 Solidity를 실행한 테스트나 실제 원자적 결제 성공으로 보고하지 않는다. 실제 ABI 인코딩·디코딩은 production Gateway를 거친다.

신규 PostgreSQL 테스트는 동일 업무 흐름을 실제 TransactionService와 DB 잠금/commit/JSON 이력 조회로 실행해 통과했다. 기존 테스트와 동일한 UUID 격리 스키마만 사용하고 모든 chain 연산은 합성이다. SELECT 1=1, dialect PostgreSQL, revision 0002_chain_submission, ORM/실제 public 스키마 차이 0건 및 기존 인덱스·고유 제약조건을 확인했다. public 운영 데이터·스키마 변경은 없으며 upgrade/downgrade 왕복과 합성 업무 데이터 삽입은 테스트 스키마에만 수행했다.

종료 후 읽기 전용 확인에서 public 업무 테이블 4개의 행 수는 시작 전과 같이 모두 0건, 잔여 테스트 스키마는 0개, revision은 `0002_chain_submission`으로 유지됐다.

재실행 (현재 환경은 FastAPI가 설치된 Python310 인터프리터를 명시 사용):

```powershell
$env:PYTHONDONTWRITEBYTECODE='1'
$env:POSTGRES_TESTS='0'
$env:CHAIN_SUBMISSION_TESTS='0'
python -B -m pytest -q -rs -p no:cacheprovider --ignore=tests/integration/test_postgres.py --tb=line

# 살아 있는 SSH 터널의 포트를 .env에 맞춘 뒤 실행
$env:POSTGRES_TESTS='1'
python -B -m pytest tests/integration/test_postgres.py -q -rs -p no:cacheprovider --tb=line
```

## 8. 남은 P0 및 Phase 4-3 진입 조건

정산·지원금·전체 시연은 아직 완료가 아니다. 남은 P0는 월말 원천·입금 대사와 정산/전환 업무 연결, 예산 allowance→fund 의존성, 지원 신청·등록·월 실적·심사·발행, voucher 지급·만료 반환, 전체 개인정보 없는 공개장부, 장면 0~6 실체인 E2E다. 상용 인증/키 운영·finality·일반 rounding 정책도 별도 미결이다.

Phase 4-3 권장 순서:

1. 기존 PG 3%/net 60:40 산식과 UTF-8 bytes32 구현을 유지한다. 시연 gross 160,000→PG 4,800→net 155,200→건물 93,120/운영사 62,080을 기준으로 검증한다. 새 PG 산식을 구현하지 않는다.
2. 플랫폼 정산 원천·기간·중복 ID, 은행 A 입금 대사 증빙의 입력/권한을 정의한다. 일반 환불·미수 제외/rounding은 확정 전 임의 처리하지 않는다.
3. 기존 Settlement 레코드와 submit_settlement/convert_settlement Job을 연결한다. 확인된 SettlementSubmitted 이전의 변환을 막고 재시도/다른 금액/중복을 검사한다.
4. getSettlement(id)의 exists/buildingShare/converted 및 A token의 convertSettlement→Vault.consumeSettlement 단일 TX 결과를 조회·감사에 연결한다.
5. 정확히 93,120의 Vault 잔액 증가와 지급 후 13,120을 테스트 fixture에서 대조하고, DB에 가짜 자금 레코드를 넣어 지급 완료로 표시하지 않는다.
6. 이번 PostgreSQL 15건의 통과를 유지하면서 추가 정산 회귀를 수행한다. 이후 별도 disposable GIWA 배포·RPC·role keys·ETH와 명시적 승인/테스트 플래그로 읽기→쓰기 E2E를 진행한다.

Phase 4-3 구현 준비와 PostgreSQL 최신 회귀는 완료했다. 실제 GIWA 인수는 아직 미완료이며 현재 evidence-only manifest의 쓰기는 계속 차단한다.
