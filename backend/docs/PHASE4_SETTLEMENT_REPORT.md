# Phase 4-3 — 월말 정산 및 예금토큰 전환

작업일: 2026-11-18 KST. 기존 FastAPI·Job·nonce·암호화 서명·receipt를 확장했다. 실제 GIWA 제출, PG/실제 계좌 연동, 운영 public 데이터·스키마 변경은 수행하지 않았다.

**판정: 로컬 146 passed/3 skipped, 수정된 코드의 PostgreSQL 단일 전체 실행 21 passed. 이전 임시 schema 정리와 public 보존 확인도 완료했다. Phase 4-4 개발에 착수할 수 있다. 운영 배포 전 0003 적용은 별도 필요하며 실제 GIWA/Foundry·전체 시연 인수 완료를 주장하지 않는다.**

## 1. 확인 자료와 정책

실제 요구사항 파일 `통합설계_요구사항_v1.1_PoC경량화.md`, `통합설계_요구사항문서_v1.md`, Phase 4-1/4-2 보고서, 계약 감사·추적성·FE_API_GUIDE·OPENAPI·OPEN_ISSUES·IMPLEMENTATION_PLAN, app/와 테스트·Alembic, Solidity/ABI/deployment manifest를 대조했다. 함수·이벤트·권한·타입은 실제 계약을 우선했다.

PG는 **3% 확정**이다. gross 160,000 → PG 4,800 → net 155,200 → 건물 93,120 / 운영사 62,080. 기존 calculate_settlement를 재사용했고 새 PG 시스템은 만들지 않았다. 소수 원이 발생하면 기존 ROUNDING_POLICY_REQUIRED로 거부한다. 일반 rounding·환불/미수 원천 대사·자동 월말 집계는 P1/미결 범위다. 온체인은 확정 buildingShare만 저장한다.

과거 문서의 92,160 충돌·가상 bucket·일반 close/tokenization API 초안을 실제 구현으로 주장하지 않는다. 현재 정산 기간·PG 내역·입금 근거는 DB 출처이며 getSettlement에는 period나 PG 산식이 없다. `MockDepositToken.convertSettlement`는 고객 송금이나 지급의 은행 간 결제와 다른 업무다.

## 2. 구현 기능과 변경 파일

| 파일 | 변경 |
|---|---|
| app/actions.py | 제출의 선택적 evidence_reference, submit/convert ID의 UTF-8 byte 길이 검증. null 선택 필드는 digest에서 제외해 기존 입력 호환 유지 |
| app/models.py | Settlement.convert_job_id nullable FK+unique 하나 추가 |
| alembic/versions/0003_settlement_workflow.py | 기존 행을 유지하는 컬럼/제약 upgrade·downgrade |
| app/main.py | 전환 Job 생성 시 정산 행 잠금·동일 key 재검사·단일 canonical Job 연결. 중복/내용 충돌 구분 및 시도한 액션 함수 감사 |
| app/transactions.py | 제출/입금 근거·canonical conversion 검증, signed 재전송 우회 방지, 성공 receipt의 계약/발행/getter/잔액 검증 후 DB 상태 전이 |
| app/chain.py | 고정 블록 정산 조회, 제출 receipt 재검증, 전환 이벤트/getter/잔액 대사, 정산 감사 snapshot |
| app/business.py, app/settlements.py | 기존 감사 JSON에 settlement bytes32 업무 참조 및 bankA 시연 입금 근거 조회 |
| app/settlement_api.py, app/schemas.py | 입금 확인 POST, 정산 GET/history, DB/chain 출처·검증 여부 응답 |
| tests/workflow_kit.py | 기존 상태 변화 RPC에 실제 ABI submit/convert/발행 이벤트 추가. 서명은 EVM에 제출할 수 없는 합성 bytes |
| tests/test_settlement_workflow.py | 신규 로컬 16개(역할 parametrization 포함), 정산·전환·지급·거부·경합·migration 보존 |
| tests/integration/test_postgres.py | 기존 15건 유지, head revision 기대값 0003으로 변경. 신규 6건: 통합 1, 기존 행 migration 1, 동시 전환 2, 정산 ID 경합 2 |
| FE_API_GUIDE/OPENAPI/API_CONTRACT_DRAFT/IMPLEMENTATION_PLAN/REQUIREMENTS_TRACEABILITY/OPEN_ISSUES/DB_SCHEMA_DRAFT/README | 실제 API·예제·배포 요건·후속 단계·검증 범위 |

Solidity·ABI·manifest·기존 PG 함수·인증·역할 allowlist는 수정하지 않았다. 사용자 파일 FE_requirements.md/docs.zip은 작업 대상에서 제외했다.

## 3. 실제 Solidity 함수·이벤트

| 역할/업무 | 실제 경로 | 확인 증거 |
|---|---|---|
| platform 제출 | SettlementVault.submitSettlement(bytes32 id,uint256 buildingShare) | SettlementSubmitted(bytes32 settlementId,uint256 buildingShare) |
| 조회 | SettlementVault.getSettlement(bytes32) | buildingShare:uint256, converted:bool, exists:bool |
| bankA 전환 | MockDepositToken(A).convertSettlement(address vault,bytes32 id,uint256 amount) | Vault.consumeSettlement 내부 실행, SettlementConverted(settlementId,bank,vault,amount) |
| 전환 내부 기록/발행 | A token._record→_issue→_mint | DepositRecorded(customer,referenceId,amount), DepositIssued(bank,customer,amount), Transfer(0,vault,value) |
| 잔액 | A token.balanceOf(vault) | receipt 블록·현재 확인 블록의 실제 조회 |
| 청소비 지급 | 기존 Vault.executePayment(requestId)→InterbankSettlement.pay | 별도 지급 TX의 원자적 A burn/CBDC 이전/B mint와 PaymentExecuted |

전환에 FastAPI의 별도 송금·mint·recordDeposit TX를 추가하지 않았다. Vault.consumeSettlement는 A 토큰만 호출하며 별도 API 액션으로 노출하지 않는다. 은행 A/B는 같은 ABI를 공유하지만 다른 manifest 주소이며 전환은 A만 사용한다. 기존 Chain ID 91342·역할 signer·배포 링크 검증을 유지한다.

## 4. API 요청·응답

기존 생성→dispatch→poll을 재사용한다. 모든 업무 API는 기존 Bearer·역할·건물 범위를 검사한다. 임의 계약·함수·signer 입력은 받지 않는다.

platform의 POST /v1/actions/submit_settlement (Idempotency-Key 필수):

```json
{"building_id":"building-1","payload":{"settlement_id":"ST-202610-001","period":202610,"gross_amount":160000,"evidence_reference":"demo-parking-oct"}}
```

생성 응답은 기존 JobResponse이며 status=CREATED, tx_hash=null, DB record=DRAFT다. source evidence는 불투명한 문서 참조이며 원문 계좌/개인정보를 넣지 않는다. 선택 필드 없는 구형 입력은 파싱 가능하지만 dispatch는 SETTLEMENT_EVIDENCE_REQUIRED로 사전 거부된다. 제출 Job이 CONFIRMED여도 Vault 토큰은 아직 증가하지 않는다.

bankA의 POST /v1/buildings/{building_id}/settlement/deposit-confirmation:

```json
{"settlement_id":"ST-202610-001","amount":93120,"reference":"demo-deposit-oct","simulation_only":true}
```

응답은 source=database, confirmation_kind=demo_evidence_only, simulation_only=true, amount/reference/actor_role/recorded_at/settlement_id_hex다. DB 제출 상태 SUBMITTED 이후에만 가능하다. 실제 계좌 입금 확인이 아니다. 동일 근거는 기존 기록을 반환하며 다른 근거로 덮지 않는다. Job/TX를 만들지 않고 기존 AuditRecord에 보존한다.

bankA의 POST /v1/actions/convert_settlement:

```json
{"building_id":"building-1","payload":{"settlement_id":"ST-202610-001","amount":93120}}
```

확정 DB 제출/입금 근거/금액을 확인한 후 정산 행에 전환 Job을 한 번만 연결한다. dispatch에서 제출 Job의 실제 canonical receipt/SettlementSubmitted와 현재 getSettlement를 재확인한다. DB SUBMITTED라는 이유만으로 서명하지 않는다. 전환 시뮬레이션은 기존 eth_call이며 실제 계약도 모든 조건을 재검사한다.

신규 GET:

- `/v1/buildings/{building_id}/settlement?settlement_id=...`
- `/v1/buildings/{building_id}/settlement/history?settlement_id=...`

SettlementReadResponse는 source=chain+database, record(DB), chain(동일 확인 블록의 getter·Vault 잔액), amount_matches, submission_event, conversion_event, conversion_verified, unsupported다. history는 이 state와 생성/전환 jobs를 결합한다. Job은 본인/admin/auditor에만 노출하고 원천/입금 reference는 platform/bankA/admin/auditor에만 공개한다. 나머지 열람자는 참조를 null로 받는다.

record의 period/gross/PG/net/배분·입금 근거는 DB 정본이다. chain에는 기존 source/chain_id/block/hash/DemoClock/단위 메타데이터, exists/converted/building_share/vault_balance/bytes32 ID가 있다. 금액은 정수 KRW다. 과거 정산의 건물 몫과 현재 잔액을 혼동하지 않는다. 전환 후 지급했다면 converted=true여도 현재 Vault 잔액은 13,120일 수 있다.

## 5. 정산 ID·DB 호환성과 migration

원문 UTF-8 1~32바이트를 오른쪽 0 패딩한 bytes32다. 해시·정규화·trim을 하지 않는다. DB 원문/encoded ID를 함께 유지하고 실제 encoded 값으로 중복을 검사한다. PostgreSQL text에 저장 불가한 NUL 문자는 API 입력에서 422로 거부하며 codec의 패딩/인코딩 규칙은 바꾸지 않았다. 한글·슬래시 등은 query URL 인코딩으로 조회한다. Job UUID 및 DB record UUID와 온체인 bytes32는 별개다. on-chain period가 있는 것처럼 표시하지 않는다.

0003_settlement_workflow는 settlements.convert_job_id nullable UUID FK(chain_jobs.id)+unique만 추가한다. 기존 데이터는 null로 보존하며 금액·ID·상태를 다시 계산/수정하지 않는다. 원천/입금 증거에는 추가 테이블이 필요 없어 기존 Job payload/Audit JSON을 사용한다. local SQLite에서 이전 revision의 정산 행을 넣고 upgrade/downgrade 왕복·원금 보존·metadata diff 0을 확인했다.

**운영 public에는 migration을 적용하지 않았다.** 최신 재실행 종료 확인에서도 revision은 0002이고 새 convert_job_id 컬럼은 없다. 이 코드를 운영 DB에 배포하기 전에 0003 적용이 필요하다. downgrade는 새 전환 연결 컬럼을 제거하므로 운영 rollback은 별도 검토/백업이 필요하다. 기존 pending/signed Job을 임의로 새 정산에 연결하거나 bank evidence를 만들어 주지 않는다.

## 6. 상태 전이와 전환 완료 판정

| 상태/단계 | 의미 |
|---|---|
| DB DRAFT | 계산·정산 기록/제출 Job 생성. 온체인 미제출 |
| Job PRECHECK_FAILED | 근거·입력·현재 조건의 전송 전 거부, nonce/hash 없음 |
| SIGNED/SUBMITTED/SUBMISSION_UNKNOWN | 기존 거래 상태. DB 정산 완료/전환 완료 아님 |
| 제출 Job CONFIRMED + DB SUBMITTED | 성공 receipt·SettlementSubmitted·getter 금액 확인 |
| DEPOSIT_CONFIRMED 감사 | bankA의 시연용 입금 근거. 온체인 상태가 아니며 실제 은행 검증 아님 |
| 전환 Job CONFIRMED + DB CONVERTED | receipt·SettlementConverted·DepositRecorded/Issued·mint Transfer·receipt 블록 getter/잔액 검증 후 전이 |
| 실제 receipt status=0 | Job REVERTED. 제출 실패는 DB REVERTED, 전환 실패는 기존 SUBMITTED 유지. 전환/잔액 증가를 확정하지 않음 |

GET의 conversion_verified는 현재 getter converted/금액 일치와 실제 전환 receipt 검증을 모두 요구한다. DB CONVERTED만으로 true가 되지 않는다. RPC 장애는 503이며 이전 값을 최신 체인 값으로 반환하지 않는다. pruned/확인 불가 receipt는 verified=false/unsupported다. 이력·감사는 실제 hash/block/log_index만 제공한다.

mint Transfer와 amount를 정확히 검증하고 receipt 블록 및 현재 balanceOf를 읽는다. 블록에는 다른 거래도 포함될 수 있으므로 순수 잔액 차이만으로 해당 전환의 발행량을 단정하지 않는다. 기존 감사 snapshot도 transaction_isolation_proven=false다.

## 7. 멱등성·동시성·오류

- 같은 Idempotency-Key·내용은 기존 Job이다. 새 nonce로 재서명하지 않는다.
- 다른 key의 같은 정산 ID/내용은 DUPLICATE_SETTLEMENT, 다른 기간/금액은 SETTLEMENT_CONTENT_CONFLICT다. 유일 제약 경합 뒤에도 같은 구분을 적용한다.
- 전환 생성은 Settlement FOR UPDATE 후 key를 재조회하고 convert_job_id를 저장한다. 같은 key의 동시 재요청은 같은 Job, 다른 key는 CONVERSION_ALREADY_CREATED다.
- 부재/미확정/금액 불일치/입금 근거 부재는 생성 전 409 또는 dispatch 사전 거부다. backend 근거 오류에 임의 Solidity selector나 TX hash를 만들지 않는다.
- 이미 전환된 체인 상태는 서명 전 거부한다. terminal 실패 Job을 새 key로 자동 교체하지 않는다. 이미 연결된 conversion은 유지한다.
- SIGNED/UNKNOWN 재전송에서도 근거를 재검증한다. legacy 연결/증거가 없으면 기존 상태·nonce·ciphertext·hash를 보존한 503으로 멈춘다. signed 거래를 PRECHECK_FAILED로 바꿔 미전송처럼 보이게 하지 않는다.
- 병렬 dispatch 사이에서 같은 hash가 이미 채굴됐지만 DB 확정 전일 수 있다. 재전송 잠금 획득 후 receipt를 먼저 확인하여 현재 converted=true를 중복 전환 거부로 잘못 처리하지 않고 refresh한다. 이 경합의 stale SIGNED 재현 테스트를 추가했고 새 서명·mint 없이 CONFIRMED 갱신을 검증했다.
- Job 잠금/서명 nonce/암호화 저장·commit 후 broadcast/같은 bytes 재전송은 기존 서비스를 유지한다. 감사 FK 접근 전 불필요한 정산 row lock을 해제해 반대 잠금 순서를 피한다.
- 누락 근거로 terminal 거부된 원천 입력의 정정·실패 전환 재실행·legacy pending 연결은 자동화하지 않았다. 운영 검토 정책이 필요하다(OI-26).

## 8. 정산→전환→지급 통합 검증

테스트 체인은 A 토큰의 Vault 잔액 0에서 시작한다. 기존 주민 정책을 활성화하고 자금 없는 주차수익 지급 요청이 InsufficientBalance로 거절되는지 확인한다. 다른 바우처 재원을 주차수익 잔액으로 합산하지 않는다. 이후 다음 흐름을 검증한다.

**160,000 gross → PG 3% 4,800 → building share 93,120 → submit → 확정 이벤트 → bankA 시연 입금 근거 → convert → Vault 93,120 → 주민 용역 확인/2인 승인 → bankA 청소비 80,000 실행 → 현재 잔액 13,120.**

전환과 지급은 서로 다른 Job/TX다. 지급 단계의 A burn/CBDC 이전/B mint 원자성 경로는 기존 Phase 4-2를 그대로 쓴다. 운영 DB에 가짜 정산금·잔액을 넣지 않는다. 합성 RPC가 상태를 바꾸고 실제 저장소 ABI가 calldata/event 인코딩·디코딩을 수행한다. Solidity/EVM을 실행한 테스트로 보고하지 않는다.

## 9. 로컬 pytest 결과

| 검증 | 결과 |
|---|---|
| 변경 전 전체 로컬 | 130 passed, 3 skipped |
| 최신 전체 로컬(PostgreSQL 모듈 제외) | **146 passed, 3 skipped**, 24.26초, 외부 websockets.legacy deprecation warning 1개 |
| 신규 로컬 | **16개 포함**: 통합 흐름, PG 정확값/UTF-8, 중복/금액·기간·권한, 근거 누락/변경, timeout·서명 RPC 장애·receipt 실패, mint 누락, DB/chain 금액 차이, legacy signed 차단, 채굴 receipt/DB 상태 경합, 기존 행 migration |
| SQLite populated migration | 0002의 기존 정산 행→0003→0002→0003, 금액/행 보존·신규 컬럼 null·metadata 차이 0 통과 |
| 구문·문서 점검 | Python 소스 compile(파일 생성 없음), FE JSON/정산 payload 모델 검증, git diff --check 통과 |

로컬 테스트의 DB/session facade는 SQLite이며 PostgreSQL 잠금을 검증하는 것이 아니다. 기존 Phase 4-2 주민 투표·지급, Job 멱등성·nonce·receipt 테스트를 포함했다.

3 skip은 실제 GIWA 읽기 환경, 명시적 GIWA 쓰기 테스트, Foundry cast/forge 의존 subprocess다. 이번에는 실제 GIWA 제출을 금지했고 CHAIN_SUBMISSION_TESTS=0으로 실행했다. skip을 성공으로 계산하지 않았다.

## 10. PostgreSQL 검증 결과

최초 시도는 터널 미연결로 **1 setup error(-x)**였다. 사용자 제공 포트 55308로 .env의 포트만 갱신한 뒤 SELECT 1=1, dialect PostgreSQL, public revision 0002 및 업무 테이블 4개 각각 0건을 읽기 전용으로 확인했다.

21건 전체 실행을 시작한 뒤 병렬 dispatch 검토에서 이미 채굴된 같은 hash의 receipt를 먼저 확인해야 하는 경합을 보완했다. 전체 실행과 별도로 수정 후 영향 범위인 정산 6건을 실행했다. 이 6건은 **6 passed, 15 deselected, 457.07초**로 통과했다. 실제 PG에서 정산→전환→지급, 기존 행 migration 보존/metadata diff 0, 같은/다른 key 동시 전환 생성·dispatch, 같은 정산 ID의 같은/다른 금액 경합을 확인했다.

이전 전체 실행은 기존 15건을 통과한 뒤 터널 종료로 **15 passed, 1 failed, 6 errors, 12751.40초**였다. failure는 정산 통합 중 연결 종료, errors는 teardown 1+이후 setup 5다. 해당 6건은 수정 후 별도 실행에서 통과했지만 당시에는 분리 검증으로만 보고했다. 이 실패 이력은 삭제하지 않는다.

모든 DB 쓰기는 UUID 격리 schema만 사용하고 public을 search_path에서 제외했다. 이전 실행의 테스트 소유 `codex_pgtest_7a11460999e24b50b02e79f4f9180578`는 연결 종료로 DROP에 실패해 남아 있었다. 수정 후 6건 실행의 schema는 정상 정리됐다.

52992 재연결 후 이 테스트 소유 schema의 테이블 5개와 revision 0003을 확인해 해당 schema만 정리했다. 전체 재실행 시작 전 잔여 테스트 schema 0개, public revision 0002, 업무 테이블 4개 각 0건을 읽기 전용으로 확인했다. public migration은 적용하지 않았다.

**최신 재실행: 21 passed, 1 warning, 1242.48초(20분 42초).** 수정된 코드로 단일 pytest 명령에서 기존 15+정산 6을 전부 통과했다. 기존 행 보존/metadata diff 0, 같은·다른 key 동시 전환, 동일 ID 금액 경합, 정산→전환→지급을 실제 PostgreSQL/합성 ABI RPC 조합으로 검증했다. warning은 외부 websockets.legacy deprecation이다.

종료 후 읽기 전용 확인: 잔여 테스트 schema **0개**, public revision **0002_chain_submission**, public convert_job_id 컬럼 **0개**, 업무 테이블 4개 행 수 모두 **0건**으로 시작 전과 같았다. 따라서 운영 public 데이터/DDL은 변경하지 않았다. migration 0003은 테스트 schema에만 적용했으며 운영 배포 시 별도 적용이 필요하다.

```powershell
$env:PYTHONDONTWRITEBYTECODE='1'
$env:POSTGRES_TESTS='0'
$env:CHAIN_SUBMISSION_TESTS='0'
python -B -m pytest -q -rs -p no:cacheprovider --ignore=tests/integration/test_postgres.py --tb=line

# 터널 연결 복구 후; 운영 migration이 아니라 UUID 테스트 schema만 생성/정리
$env:POSTGRES_TESTS='1'
python -B -m pytest tests/integration/test_postgres.py -q -rs -p no:cacheprovider --tb=line
```

## 11. GIWA 실검증 여부·남은 P0

실제 GIWA 읽기/쓰기, 테스트넷 전환·지급, Foundry 전체 EVM suite는 미검증이다. 코드에는 실제 on-chain 성공을 대신하는 Mock 응답을 넣지 않았으며 합성 상태는 테스트 fixture에만 있다. 현재 evidence-only deployment 쓰기 차단은 유지한다.

남은 검증/P0: 승인된 운영 schema 배포, 지원 프로그램 예산·신청·가입·실적·심사·발행·voucher 지출·만료 반납, 공개장부/감사 통합, 장면 0~6 disposable GIWA E2E. PostgreSQL 전체 실행/임시 schema 정리/public 보존 확인은 완료했다. 일반 PG·실제 계좌·후불/선충전/환불은 이번 범위 밖이다.

## 12. Phase 4-4 준비 사항

1. PostgreSQL 전체 21건과 종료 확인은 완료했다. 운영 배포 전 migration 0003 적용 계획·기존 pending Job 검토를 마친다. 실제 GIWA 인수는 별도다.
2. 실제 VoucherIssuer program 0/1, allowedScope/expiry/enrollment/getClaim을 기존 조회와 대조한다. budget과 건물 voucherBalance를 분리한다.
3. district exact allowance approve→fundBudget의 Job 의존성과 confirmed receipt를 연결한다.
4. 주민 활성 지원 정책→applyForSupport→district enroll→platform submitRecord→district approve/hold/reject→bankA issueClaim을 기존 action으로 연결한다.
5. 다섯 면 유지 100,000 및 4/5=80% 인센티브 40,000, 5→3 보류/성과 미달 거절·중복·예산 부족·정책 변경을 검증한다.
6. 기존 지급 경로의 voucher 120,000 지출·program 0 우선 사용·expiry 경계·20,000 반환과 구청 budget 반환을 별도 검증한다.
7. 합성 ABI/격리 PostgreSQL을 통과한 뒤 읽기/Foundry/disposable GIWA 실검증은 별도 환경·명시적 쓰기 승인으로 수행한다. 별도 Worker/Indexer/P1 결제를 추가하지 않는다.
