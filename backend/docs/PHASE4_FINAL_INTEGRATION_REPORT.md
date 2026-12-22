# Phase 4-4 PostgreSQL 재검증 / Phase 4-5 공개장부·시연 통합

작업일: 2026-11-18 (Asia/Seoul). **PostgreSQL 24건 전체 통과·public 보존 확인 후 공개장부를 구현했다. 최종 로컬 188 passed/2 skipped, 신규 PostgreSQL 장부 1건 추가 통과, Foundry 177 passed, Anvil 금융/장부 검증 통과.** 코드·조회·합성 시연 통합은 가능하지만 실제 GIWA/운영 배포/프론트 인수 완료를 의미하지 않는다. 기존 미커밋 Phase 4-4 코드·독립 EVM 도구/증거를 보존했다.

## 1. PostgreSQL 재검증

새 터널 연결에서 PostgreSQL dialect 및 SELECT 1=1을 확인했다. 시작 시 public revision은 `0002_chain_submission`, 테이블은 alembic_version 및 기존 업무 테이블 4종이며 각 업무 행은 0건, 기존 codex_pgtest 스키마는 0개였다. public 컬럼·인덱스·unique/FK/check constraint 기준 스냅샷을 읽기 전용으로 저장했다. 연결 URL·비밀번호는 출력하지 않았다.

기존 21건+지원금 3건을 **한 번의 전체 실행에서 24 passed / 1644.30초**로 확인했다. 그 후 공개장부를 구현하고 신규 PostgreSQL 읽기·권한·무변경 검사 **1 passed / 57.57초**를 별도로 확인했다. 총 25개 고유 테스트이며 단일 실행 25 passed라고 주장하지 않는다. 각 fixture는 직접 생성한 `codex_pgtest_<UUID>` 스키마에만 head migration을 적용하고 자신의 스키마만 정리했다.

24건 종료 시 public의 revision·테이블·컬럼·인덱스·unique/FK/check·각 업무 행 0건이 기준과 같고 임시 스키마 0개임을 확인했다. 추가 장부 검사 후에도 동일한 최종 비교를 완료했다. [검증 증거](verification/phase45_postgres.json). 운영 public의 migration 0003 적용·데이터 변경은 없다. 처음 52992 터널의 연결 실패는 새 터널로 해결한 환경 문제이며 앱 테스트 실패로 계산하지 않는다.

실행: `POSTGRES_TESTS=1`, `pytest tests/integration/test_postgres.py -v -x -p no:cacheprovider --tb=line`(24건 당시), 이후 같은 파일의 `-k public_ledger`(신규1/기존24 deselected). 현재 파일에는 25건이 수집된다. URL·키는 출력하지 않았다.

## 2. 공개장부 구현 현황

기존 GET `/v1/ledger/{building_id}`를 확장했다. 기본 Bearer·잔액·정산 응답을 유지하며 `include_activity=true`로 활동 조회를 추가한다. `view=public`만 익명·최소 투영을 허용하고 settlements/Job·업무 식별자를 감춘다. 잘못된 토큰은 공개 모드도 401이다. 신규 중복 endpoint는 없다.

원문 Audit JSON·user_id·증빙 참조/원문·주소·키/토큰·서명 bytes를 반환하지 않는다. 공개/주민/기관 audience를 서버가 판단하고 타인 Job ID는 기관도 기존 admin/auditor 정책을 따른다. 일반 조회의 owner1~8은 resident로 표시한다. event는 허용 숫자/불리언 필드만 투영한다. no-store/Vary:Authorization을 설정했다.

고정 블록·제한 이벤트 조회와 실제 receipt를 재사용한다. 같은 page의 balances·업무 getter는 한 블록이고 각 거래 DemoClock은 receipt 블록 끝 관측이다. DB 감사 시계는 별도 출처이고 없으면 null이다. Job 상태와 실제 업무 상태는 별도 필드다. 체인 receipt 없이 DB CONFIRMED를 성공 증거로 사용하지 않는다. 전환/예산/지급의 필수 이벤트와 단일 지급 TX의 세 Transfer가 누락되면 missing_event/effect=none이다. 사전 점검/인증 거부는 DB 기록이고 임의 hash가 없다.

검색은 최대 2,000블록·계약별200이벤트, DB Job/거부 각201건, limit1..100(기본20)/offset0..1000이다. 로그 창과 알려진 Job hash 조회는 별개이며 DB 창은 최신 기록으로 블록에 고정되지 않는다. 전체 장부 index를 만들지 않았고 has_more는 현재 창만 의미한다. 외부 실패 TX가 로그/DB Job 모두 없으면 발견 불가임을 unsupported로 반환한다. RPC/DB 장애는 503이고 캐시 잔액으로 대체하지 않는다.

| 변경 파일 | Phase 4-5 책임 |
|---|---|
| app/ledger.py | 허용 필드 투영·출처/재원/효과 분리·receipt/event 확인·고정 블록 업무 상태·bounded merge/pagination |
| app/auth.py | 명시적 공개 장부만 허용하는 별도 의존성. 기존 get_principal과 쓰기 인증은 유지 |
| app/main.py, app/schemas.py | 기존 ledger endpoint의 선택 확장, typed 활동/receipt/event/fund/page 모델, 오류 변환 |
| tests/test_public_ledger.py | 권한·개인정보·출처·누락 증거·원자 결제 leg 누락·RPC/DB 장애·readonly/페이지 검사 |
| tests/test_demo_integration.py | 장면0~6 통합1건, 장면3/4 독립 부적격2건 |
| tests/integration/test_postgres.py | 기존24 유지, 신규 장부1건 추가 |
| tests/test_api.py | 별도 장부 인증 의존성에도 기존 테스트 principal을 주입; 기존 단언은 유지 |
| tests/support_kit.py | 합성 시계 advance가 실제 ABI의 ClockAdvanced를 발행하도록 보완 |

새 DB model/migration, 금융 업무/서명/nonce/receipt 프레임워크 변경은 없다. 작업 중 최초 EVM 실행 입력 hash와 비교하여 금융 모듈·Solidity·ABI 30개 파일이 동일함을 확인했다. 기존 user 파일 `.vscode/`, `FE_requirements.md`와 독립 EVM 도구는 보존했다.

## 3. 장면 0~6의 실제 v1.1 매핑

| 장면 | 선행 상태 / 액션 | 실제 증거 / 기대 결과 | 격리 조건 |
|---|---|---|---|
| 0 환경 | configured chain 91342, A/B/wholesale/Vault/issuer·역할 구분 | code/link/ABI 검증, DemoClock, 세 재원 custody | Anvil 91342는 GIWA 실검증이 아님 |
| 1 투표 | 대표 propose_policy → owner1~7 vote(6 yes/1 no), owner8 기권 → DemoClock 마감 → close_proposal | ProposalRegistered/VoteCast/ProposalClosedEvent/PolicyActivated, activePolicy | 지급 목적별 실제 rule 및 수취 업체 등록 |
| 2 주차수익 | platform submit_settlement → bankA 시연 입금 증거 → convert_settlement → 청소비 request/confirm/approve/execute | SettlementSubmitted/Converted, DepositRecorded/Issued, PaymentExecuted; 93,120→80,000→13,120 | PG 3%·net 60:40 기존 오프체인 계산 유지; 실제 PG/계좌 입금 아님 |
| 3 운영보전금 | approve/fund_budget → apply_for_support/enroll → submit_record(5,5) → approve_claim/issue_claim | VoucherIssued 100,000; (5,3)은 승인 precheck 거부 후 명시 ClaimHeld | 불변 월 기록을 덮어쓰지 않고 감소 사례는 독립 fixture |
| 4 인센티브 | program1 submit_record(4,5) → approve_claim/issue_claim | 80%→40,000; 60%는 승인 precheck 거부 후 ClaimRejected | 6/10은 별도 10면 enrollment fixture; 다섯 면을 10면으로 변경하지 않음 |
| 5 사용·반납 | source=1 도색비 요청·용역 확인·주민 승인·은행 A 실행 → DemoClock expiry+1 → return_expired | VoucherSpent 100,000/20,000; VoucherReturned 20,000; 운영0/인센티브0 | equality에서는 반납 불가; 미배정 예산 반환은 별도 return_budget_expired |
| 6 공개장부 | 동일 업무 Job/receipt/events/거부 감사 대사 | 재원·차감 순서·실제 TX·DB 거부 구분 | 개인정보·증빙 원문·키·토큰·감사 원문 공개 금지 |

무권한·서비스/주민 승인 부족·목적/기간/예산/잔액 조건 위반은 해당 장면의 거부 경로다. 별도의 임의 장면 번호를 만들지 않는다. `test_demo_integration.py::test_scene_0_through_6_integrated_api_flow`가 모든 장면을 같은 fixture로 검증하고, `test_scene_3_4_rejection_uses_independent_immutable_fixture`의 두 parameter가 5→3면/6/10 실적 사례를 분리한다. 통합 정책에는 청소비와 도색비의 목적·한도 rule을 따로 등록했다.

기존 `test_governance_payment.py`, `test_settlement_workflow.py`, `test_voucher_support.py` 실패/멱등성 경로도 전체 회귀에 포함한다. Solidity의 Scenario.testT04ReferenceScenario, VoucherClaims의 T11/T12/T13/T14T28, VoucherPayment의 testReferenceVoucherUseAndT27Return/T15_T25/T26 및 Money의 T22/T23은 별도 실제 EVM 검증이다. 합성 시나리오를 실 EVM 또는 GIWA 56 TX 재현 성공으로 계산하지 않는다.

## 4. 프론트 연동 기준

모바일 대표/주민과 PC 기관 관리자는 같은 FastAPI를 사용한다. GET actions에서 역할 허용 액션 확인 → Idempotency-Key로 action 생성 → 생성 Job 소유자가 dispatch → 같은 Job poll → 정책/요청/청구/정산 GET 재조회 순서를 유지한다. CONFIRMED는 거래 확정이고 Paid/Issued/Converted 등 업무 상태는 별도 정본이다.

기존 clock, policy/proposals/rules, requests/history, support/claims/history, settlement/history 및 소유자/admin/auditor audit API를 재사용한다. 모바일 대표·주민, PC 플랫폼·은행A/B·구청·operator/admin/auditor의 화면별 계약, 실제 Anvil 응답 발췌, Mock→API 교체7단계를 [FE_API_GUIDE 13절](FE_API_GUIDE.md#13-phase-4-5-공개장부화면-통합)에 추가했다. runtime OpenAPI의 optional 공개 보기는 명시하지만 기본 보호는 유지한다. 은행 B 고객의 현재 잔액 전용 API를 새로 만든 것은 아니다. Mock 금액·성공 상태를 운영 DB에 삽입하지 않는다.

## 5. Foundry·Anvil 회귀

- 이번 Foundry 전체 실행: **19 suites, 177 passed, 0 failed, 0 skipped**. 기존 소스·테스트·ABI는 수정하지 않았다.
- 개발 착수 전 Python 회귀(Foundry PATH 활성화): **176 passed, 2 skipped**, 1 dependency warning. 이전 175/3 중 실제 cast/forge subprocess 검사 1건이 활성화됐다.
- 새 fork 없는 Anvil 및 새 폐기용 로컬 PostgreSQL에서 기존 `tools/verify_contract_evm.py` 경로를 재사용했다. 이전 deployment/키/DB/증거는 덮어쓰지 않고 경로만 새 검증 사본으로 지정했다. 이 local DB는 Railway 운영 public과 무관하며 Alembic 검증 결과로 계산하지 않는다.
- 실제 FastAPI·서명·PostgreSQL 잠금·HTTP EVM RPC에서 **17개 고유 Job CONFIRMED**, 멱등 replay 포함 18회 결과를 확인했다. 은행 A→B 지급 80,000의 단일 TX와 93,120→13,120, B 업체 +80,000을 대조했다.
- 중간 wholesale 단계와 마지막 B 발행 단계의 실제 채굴 revert 두 건에서 토큰/계약 자산 불변·로그 0개를 확인했다. **가스 사용 및 native fee는 별개**이며 native 잔액까지 롤백됐다고 주장하지 않는다.
- 새 증거: [phase45_evm_regression.json](verification/phase45_evm_regression.json). 이전 독립 검증은 [CONTRACT_EVM_VERIFICATION.md](CONTRACT_EVM_VERIFICATION.md) 및 원 증거를 유지한다. 새 API 구현 전 금융 경로의 증거이며, 이후 공개장부 실 EVM 읽기 검증은 별도 기록한다.
- 새 공개장부를 같은 실제 Anvil 결과에 연결해 **17개 Job, Paid getter, receipt와 A/CBDC/B Transfer, 공개 식별자 제거, 기관 열람**을 확인했다. DB 연결을 `default_transaction_read_only=on`으로 강제했고 Job 상태/nonce/hash와 감사 행이 변하지 않았다. [실제 장부 읽기 증거](verification/phase45_ledger_anvil.json). 새 GIWA 또는 Anvil 지급 TX를 이 읽기 검증에서 제출하지 않았다.
- 최종 Python 전체: **188 passed, 2 skipped / 256.69초**, dependency deprecation warning1. GIWA read 환경 부재와 write opt-in 미활성만 skip이다. Python 메모리 내 AST35파일 검사 및 git diff whitespace 검사도 통과했다.
- 마지막 검토에서 receipt는 누락됐으나 canonical 로그가 있는 외부 거래의 출처가 DB로 표시될 수 있는 경우를 chain으로 보정했다. 정상 receipt 경로는 동일하며 이후 공개장부·장면 관련 **12건을 재검증해 통과**했다. 실제 Anvil 읽기 증거의 api_sha256은 그 실행 당시 입력이며 이 마지막 부분 조회 보정은 합성 RPC에서 검증했다.
- 첫 새 로컬 PostgreSQL 시작은 Windows restricted-token error87로 실패했다. 같은 새 workspace 클러스터를 허용된 실행 권한으로 시작해 해결했으며 DB/계약 앱 결함이 아니었다. 기존 DB 자료를 삭제·덮어쓰지 않았다.
- 검증 종료 후 이번에 직접 시작한 Anvil PID/실행 경로와 새 클러스터 경로를 확인하고 두 프로세스만 종료했다. Railway 터널·운영 DB·이전 로컬 검증 자료는 종료/삭제하지 않았다.

## 6. 실제 GIWA 범위

실제 GIWA 읽기 환경과 쓰기 opt-in을 활성화하지 않았다. 실배포·쓰기 TX 제출은 수행하지 않는다. Anvil의 chain ID를 91342로 맞춘 것은 기존 Gateway 제약을 사용하는 로컬 검증이며 GIWA 실행 성공이 아니다. FastAPI 바우처 전체 흐름의 실제 Anvil E2E는 기존 도구 범위 밖이며 합성 RPC·Solidity 테스트와 구분한다.

## 7. 운영 migration 0003 계획 — 이번에 실행하지 않음

1. 승인된 별도 배포 작업에서 public 현재 revision/기존 행·pending Job·nonce·암호화 키 보존을 확인하고 복구 가능한 백업을 준비한다.
2. 신규 쓰기를 중지한 배포 창에서 exact revision `0003_settlement_workflow`만 적용한다. 범용 head 적용으로 이후 미검토 migration을 포함하지 않는다.
3. nullable convert_job_id, FK 및 unique, 기존 행 수·정산 금액·기존 signed hash/nonce 보존을 검증한 뒤 호환 앱을 배포한다. 암호화 키를 임의 교체하지 않는다.
4. 이미 연결된 전환 Job이 있으면 단순 downgrade는 업무 연결 정보를 잃을 수 있으므로 운영 검토 없이 되돌리지 않는다. 이번 작업은 upgrade/downgrade 어느 쪽도 운영 public에 실행하지 않는다.

## 8. 남은 P0 및 배포 차단 요인

PostgreSQL 24건과 public 보존 게이트를 통과한 뒤 공개장부·권한/출처/증거 누락·장면 통합을 구현·검증했다. 개발 및 FE 연결을 이어갈 수 있다. 새 Worker/Indexer·DB migration은 없다. 인증 토큰 발급/갱신, 공개 범위·TX hash를 통한 재식별 가능성·보존기간, confirmations/deep reorg 운영 복구 정책은 상용 확정으로 간주하지 않는다. bounded 창 이상의 이력·외부 실패 TX 탐색은 미지원이다.

운영 0003 적용, 새 disposable GIWA deployment/프로그램·scope·expiry·역할·가스·자산 준비, 실제 읽기와 별도 승인된 쓰기, 모바일/PC 인수, 장면 0~6 전체 실체인 시연은 별도 작업이다. P1 환불·선충전·후불 및 새 Worker/Indexer/Microservice는 추가하지 않는다.
