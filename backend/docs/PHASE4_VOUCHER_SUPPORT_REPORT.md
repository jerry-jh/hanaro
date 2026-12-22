# Phase 4-4 — 공공지원금·디지털바우처 업무 API

작업일: 2026-11-18 KST. 실제 Solidity/7종 ABI와 기존 단일 FastAPI·Job·nonce·암호화 서명·receipt·조회·감사 구조를 재사용했다. 새 트랜잭션 프레임워크, Worker, Indexer, DB migration은 없다. Solidity·ABI·manifest·PG 3% 계산은 변경하지 않았다. 실제 GIWA 쓰기 및 운영 public 변경은 수행하지 않았다.

**최신 재검증: Phase 4-4 PostgreSQL 24건 전체 통과(1644.30초), 임시 schema 0/public revision·스키마·인덱스·제약·데이터 보존 확인 후 Phase 4-5를 구현했다. 최초 로컬 175/3 및 PostgreSQL 연결 실패는 아래에 이력으로 보존한다. Foundry 177건·별도 Anvil 금융 경로도 통과했으나 FastAPI 바우처 전체의 실제 EVM/GIWA 성공을 주장하지 않는다. 최신 API·결과는 [PHASE4_FINAL_INTEGRATION_REPORT.md](PHASE4_FINAL_INTEGRATION_REPORT.md)를 따른다.**

## 1. 구현 기능과 변경 파일

| 파일 | 변경 |
|---|---|
| `app/actions.py` | 예산 충전의 선택 입력 `approval_job_id`, 월 실적의 선택 입력 `evidence_reference`; 기존 ABI 인자는 유지 |
| `app/support.py` | 선행 Job/확정 receipt/ABI 이벤트/실제 allowance 검증, 지원 업무 성공 receipt와 receipt 블록 getter 대조 |
| `app/main.py` | 건물 지갑 범위 검증, 승인 Job 행 잠금 기반 단일 충전 예약, Job 응답에 청구 참조 추가 |
| `app/transactions.py` | 기존 dispatch에 선행 검증 및 감사 연결; 성공 receipt 검증; 서명 후에는 자기 receipt부터 확인하고 같은 bytes만 재전송 |
| `app/business.py`, `app/chain.py` | 지원·청구 업무 참조 및 DemoClock/세 재원/미배정 예산/청구 상태의 고정 블록 감사 snapshot |
| `app/schemas.py`, `app/read_api.py` | 지원·청구 history GET, 청구 사유 코드; 기존 응답 필드는 보존 |
| `tests/support_kit.py` | 실제 ABI codec을 사용하는 상태형 합성 RPC. Solidity/EVM 실행이 아님 |
| `tests/test_voucher_support.py` | 발행·지급·반납 통합, 의존성·거부·중복·복구·권한·이력 검증 |
| `tests/integration/test_postgres.py` | 기존 21건 유지, 전체 지원 흐름 1건 및 예산 동시 예약/dispatch 2건 추가 |
| 개발 문서 6종·이 보고서·POSTGRES_VERIFICATION | API 계약, 실제 제약, 검증 실패와 후속 작업 기록 |

요구사항 실제 파일명은 `통합설계_요구사항_v1.1_PoC경량화.md`, `통합설계_요구사항문서_v1.md`다. 이전 정산/거버넌스/조회 보고서, POSTGRES_VERIFICATION, 인터페이스 감사, 추적표, FE/OpenAPI/미결/계획 및 app·Alembic·테스트를 대조했다. `_PG3수정` 접미사 파일을 추측해 사용하지 않았다.

## 2. 실제 함수·이벤트·권한

| API action | 실제 함수 | API 역할 / 실제 signer | 확정 증거 |
|---|---|---|---|
| fund_budget_approve | 은행 A MockDepositToken.approve(issuer,amount) | district / district | Approval(owner,spender,value) |
| fund_budget | VoucherIssuer.fundBudget(uint8,uint256) | district / district | BudgetFunded(program,district,amount) |
| apply_for_support | SettlementVault.applyForSupport() → issuer.applySupport(mode) | representative / representative | SupportApplicationSent(policy,mode), SupportApplied(building,mode) |
| enroll | VoucherIssuer.enroll(address,uint256,uint256,uint256) | district / district | BuildingEnrolled |
| submit_record | VoucherIssuer.submitRecord(address,uint8,uint32,uint256,uint256) | platform / platform | MonthRecorded |
| approve_claim | VoucherIssuer.approveClaim(address,uint8,uint32) | district / district | ClaimApproved |
| hold_claim / reject_claim | holdClaim / rejectClaim(address,uint8,uint32,bytes32) | district / district | ClaimHeld / ClaimRejected |
| issue_claim | VoucherIssuer.issueClaim(address,uint8,uint32) | bankA / bankA | VoucherIssued + getClaim + voucherBalance |
| request_payment → confirm_service → approve_payment → execute_payment | 기존 SettlementVault.requestPayment / confirmService / approvePayment / executePayment | representative → owner → owner → bankA | PaymentRequested / ServiceConfirmed / PaymentApproved / PaymentExecuted |
| return_expired | VoucherIssuer.returnExpired(address,uint8) | district/operator/admin / operator | VoucherReturned |
| return_budget_expired | VoucherIssuer.returnBudgetExpired(uint8) | district/operator/admin / operator | BudgetReturned |

컨트랙트의 두 반환 함수는 permissionless지만 API는 기존 역할 allowlist를 유지한다. `record_month`라는 신규 별칭은 추가하지 않았다. 실제 기존 action은 **submit_record**다. 은행 A/B는 ABI 하나를 공유하되 주소를 분리한다.

## 3. 지원·청구 상태 전이

활성 지원 정책 → 지원 신청(application) → 구청 enrollment → 월 실적 `Recorded` → 구청 `Approved`/`Held`/`Rejected` → 은행 A `Issued`. Held는 재심 승인 가능하고, Rejected/Approved/Issued는 기록 수정·재심의 대상이 아니다. 실적은 `(building,program,period)`별 한 번 기록한다.

**approve_claim CONFIRMED는 발행 완료가 아니다.** 이때 `issued_amount=0`이며 voucherBalance는 증가하지 않는다. issue_claim receipt의 VoucherIssued와 getClaim(amount/status), voucherBalance를 대조한 뒤에만 거래를 확정한다. Issued는 과거 발행 사실이며 사용·반납 후에도 Issued다. 현재 가용액은 별도 voucher_balance/expiry로 확인한다.

## 4. 재원·프로그램·예산

- 주차수익: 은행 A token.balanceOf(Vault). 이번 바우처 지급은 이 잔액을 차감하지 않는다.
- 운영보전금: issuer.voucherBalance(Vault,0). 다섯 면 유지 시 100,000원.
- 인센티브: issuer.voucherBalance(Vault,1). 4/5=80%이면 40,000원.
- 미배정 구청 예산: issuer.budget(program), **프로그램 전체 미배정액**이며 건물 자유 잔액이 아니다.

프로그램 조건·목적 scope·expiry는 실제 설정을 조회한다. 일반 API에 100,000/40,000/120,000/20,000원을 고정하지 않는다. issueClaim은 이미 issuer에 준비된 재원의 배정이며 새 토큰 mint가 아니다.

이 금액과 조건은 PoC 시연 설정이며 실제 인천시 지원금·과태료 제도가 아니다.

## 5. 예산·청구 의존성과 멱등성

fund_budget에는 matching `approval_job_id`가 필요하다. 생성 시 같은 사용자·건물·체인·district·은행 A 배포·금액·CONFIRMED/status=1을 검사하고 승인 Job 행을 잠가 한 번 예약한다. 같은 키/같은 내용은 기존 Job, 다른 키로 승인 재사용은 409다. 실패/폐기된 충전도 승인 예약을 유지하므로 새 충전에는 **새 approve Job**이 필요하다.

dispatch는 선행 거래의 실제 canonical receipt와 confirmations 및 Approval 내용을 다시 읽고, **현재 exact allowance**를 확인한 뒤 기존 eth_call을 수행한다. 같은 allowance pair는 프로그램 0/1이 공유하므로 한 프로그램의 승인을 다른 프로그램 충전에 중복 예약하지 못한다. DB 문자열만으로 충전을 인정하지 않는다.

enroll은 확정 지원 신청, submit_record는 확정 enrollment, 심사는 확정 MonthRecorded, issue_claim은 확정 ClaimApproved와 같은 프로그램 BudgetFunded를 요구한다. getter와 실제 eth_call 조건도 검증한다. 따라서 현재 경로는 **이 백엔드에서 추적한 선행 Job이 있는 업무**를 지원한다. 외부에서 실행됐지만 DB에 없는 선행 거래의 증거 수입은 미지원이며 임의 Job을 만들지 않는다.

서명 후 재시도는 자기 hash의 receipt를 먼저 확인한다. 채굴/DB 갱신 사이의 경쟁에서 allowance 감소나 상태 변경 때문에 새 nonce로 재서명하지 않는다. 선행 증거가 사라지면 503으로 보류하며 기존 서명·hash·nonce를 보존한다.

## 6. 바우처 조건부 지급

기존 source=1 지급 흐름을 그대로 사용한다. 용역 확인·주민 승인·현재 정책·업체·월 한도·목적·만료·재원·발행자 보관 토큰·은행 간 준비금을 실제 Vault/Issuer precheck와 eth_call로 확인한다. requestStatus Ready는 최종 실행 가능성을 보장하지 않는다.

VoucherIssuer.spend는 허용 scope와 유효한 프로그램만 대상으로 **0 → 1 순서**로 차감하고 InterbankSettlement.pay를 한 번 호출한다. FastAPI가 burn/wholesale transfer/mint를 별도 거래로 분리하지 않는다. 성공 receipt에서 VoucherSpent의 두 차감액 합계, PaymentExecuted, 은행 간 InterbankSettled(같은 은행은 실제 ABI의 SameBankSettled) 및 getRequest.paid를 확인하고 실제 잔액을 재조회한다. 이번 통합 시나리오는 은행 A→B이며 같은 은행 분기의 E2E는 별도로 검증하지 않았다.

합성 시연 초기 조건에서 100,000+40,000 발행 → 120,000 지급 → 운영 0/인센티브 20,000을 확인한다. 청구별 배정액과 사용액을 임의 배분하지 않는다. spend는 프로그램별 누적 잔액에서 차감하므로 어떤 청구의 금액을 사용했는지 계약이 제공하지 않는다.

## 7. 만료·반납

DemoClock **timestamp > expiry**에서만 반납 가능하다. equality에서는 사용 가능하고 반납은 NotExpired다. returnExpired는 건물 배정 바우처, returnBudgetExpired는 미배정 프로그램 예산을 returnWallet으로 반환한다. 두 상태와 이벤트를 구분한다. 반환 후 잔액 0에서 다시 반환하면 각각 EmptyVoucherBalance/EmptyBudget이며 새로운 임의 hash가 없다.

## 8. 권한·감사·식별자

기존 Bearer·역할·건물·Job 소유자 정책을 유지한다. 지원 payload의 building_wallet은 해당 deployment의 Vault로 고정 검증한다. 임의 signer/contract/function은 받지 않는다. 월 실적 first/second 원문은 Job payload에, 오프체인 증빙은 불투명 evidence_reference로 보존한다. 주민·차량 등 개인정보나 증빙 원문을 reference에 넣지 않는다.

Job UUID와 청구 식별자는 다르다. 청구 참조는 `lowercaseVault:program:YYYYMM`이며 신규 uint256 ID가 아니다. chain_id·contract_address와 함께 해석한다. Job 응답의 program/claim_period/claim_id/approval_job_id와 감사 support_dependencies로 선행 거래를 추적한다. 예산/신청/등록/반납은 support/history, 청구는 claims/.../history, 지급은 requests/.../history를 사용한다.

history는 본인 Job만, admin/auditor는 건물 내 전체를 조회한다. 공동 온체인 상태는 기존 read 역할에서 조회한다. 선행 증거는 공개 거래 ID/action/hash만 감사에 남기고 다른 사용자의 payload/증빙을 복사하지 않는다. 감사는 DemoClock·재원 전후·미배정 예산·receipt/events·오류 단계를 기록한다. 블록 경계의 잔액 비교는 다른 거래가 섞일 수 있어 TX 단위 무변동의 증명이 아니다. 수집 실패 시 available=false이며 가짜 값을 쓰지 않는다.

## 9. API 예시

기존 `POST /v1/actions/{action}` → `POST /v1/jobs/{id}/dispatch` → `GET /v1/jobs/{id}`를 사용한다. POST는 Bearer와 Idempotency-Key를 요구한다.

```json
{"building_id":"building-1","payload":{"program":0,"amount":100000,"approval_job_id":"<confirmed-approve-job-uuid>"}}
```

이는 fund_budget payload다. approval_job_id는 백엔드 증거 참조이며 Solidity 인자가 아니다. submit_record의 예시는 다음과 같다. building_wallet은 support 조회에서 받은 현재 Vault 주소다.

```json
{"building_id":"building-1","payload":{"building_wallet":"<configured-vault>","program":1,"period":202611,"first":4,"second":5,"evidence_reference":"demo-monthly-202611"}}
```

청구 조회 주요 필드 예시(해당 초기 조건의 승인 후/발행 전):

```json
{"source":"chain","chain_id":91342,"program":1,"period":202611,"status":"Approved","status_code":4,"amount":40000,"issued_amount":0,"voucher_balance":0,"budget_scope":"program_global_unallocated"}
```

예시는 주요 필드 발췌이며 실제 응답은 조회 block/hash/DemoClock 등을 포함한다. TX hash나 Job UUID의 가짜 성공 예시는 만들지 않았다. 신규 GET은 `/v1/buildings/{building_id}/support/history`, `/v1/buildings/{building_id}/claims/{program}/{period}/history`; limit=1..100, offset>=0. source=chain+database, state와 jobs를 분리한다. 기존 GET support/claims 및 감사 API를 재사용한다.

## 10. 검증 결과

- 변경 전 회귀 재실행: **146 passed, 3 skipped**, 1 dependency deprecation warning.
- 최종 전체 로컬: **175 passed, 3 skipped, 1 warning / 116.57초**. 기존146 + 신규29건이다. 지원금 정상 흐름·보류/거절·발행/소비 분리·목적/승인/잔액/만료 거부·의존 거래·동일 서명 재전송·receipt/getter 불일치와 복구·history 권한·runtime OpenAPI를 검증했다. Python 3.10 환경에서 실행했으며 32개 app/tests Python 파일의 메모리 내 AST 구문 검사도 통과했다.
- PostgreSQL 최초 이력: 기존 21건 + 신규 3건 = **24건**. 첫 fixture의 `OperationalError / connection timeout`으로 **1 error, -x 중단**했었다. 스키마 생성 전 SELECT 1 단계의 환경 오류이며 SQL/업무 단언 실패와 구분한다. 이후 새 터널에서 **24 passed**로 해결했고 public 보존/임시 schema 0도 확인했다.
- 최초에는 Phase 4-3의 21 passed만 있었으므로 새 코드의 PostgreSQL 행 잠금·동시성·migration 왕복·cleanup 완료를 주장하지 않았다. 현재는 새 코드의 24건 전체 통과와 정리/public 보존을 별도로 확인했다.
- 합성 RPC는 real ABI codec과 상태형 fixture지만 EVM 실행이 아니다. 최초의 3 skipped 중 Foundry subprocess는 독립 EVM 도구 설치 후 활성화됐다. 최신 Foundry **177 passed**, Anvil 금융 지급·롤백 검증은 [CONTRACT_EVM_VERIFICATION.md](CONTRACT_EVM_VERIFICATION.md) 및 Phase 4-5 새 증거와 구분해 기록한다. 실제 GIWA 읽기·쓰기는 미완료다.

실행 명령(프로젝트 의존성이 설치된 Python 환경):

```powershell
$env:POSTGRES_TESTS='0'
$env:CHAIN_SUBMISSION_TESTS='0'
python -B -m pytest -q -rs -p no:cacheprovider --ignore=tests/integration/test_postgres.py --tb=line

# 터널이 복구된 뒤, 기존 fixture의 UUID 격리 스키마만 사용
$env:POSTGRES_TESTS='1'
python -B -m pytest tests/integration/test_postgres.py -q -x -p no:cacheprovider --tb=line
```

최초 PostgreSQL 명령은 연결 setup error로 중단했고 당시 수집24건을 실행 성공으로 계산하지 않았다. 이후 새 터널의 SELECT 1 및 실제24건 전체 실행/정리로 해결했다. 비밀 값은 출력하지 않았다. 현재 파일의 새 장부1건 추가 검증은 Phase 4-5 보고서를 따른다.

## 11. 요구사항 차이와 남은 P0

1. 5→3면을 자동 Held로 바꾸지 않는다. approve precheck의 MinimumOpenSpacesNotMet 후 구청 hold_claim이 필요하다. 60%도 UsageBelowThreshold 거부 후 reject_claim으로 명시한다.
2. enrollment와 월 기록은 변경 불가다. 다섯 면 건물의 같은 enrollment에서 6/10 실적을 시험하면 단순 비율 외에 등록 면수 불일치다. 60% 테스트는 별도 초기 fixture를 10면으로 등록한다. 같은 월 실적을 승인 후 덮어쓰는 경로는 없다.
3. 프로그램 설정은 배포 시 확정된다. API로 임의 조건·만료 변경/새 프로그램 생성은 제공하지 않는다. scope는 request 생성이 아닌 실제 execution에서 제한한다.
4. 증빙파일 수집·보관기간·외부 거래 증거 수입·역할 토큰 발급/갱신·공개장부 개인정보 projection·reorg 운영 복구 정책은 후속 합의가 필요하다. PG 3%는 미결이 아니다.
5. 당시 남은 P0 중 최소 공개장부·합성 장면0~6·Foundry 전체 실행은 Phase 4-5에서 구현/검증했다. FE 실화면 인수, 신규 시연 배포/RPC/키/ETH, GIWA 읽기 및 승인된 별도 쓰기는 남아 있다. 운영 배포 전 0003 적용도 별도 승인된 절차가 필요하다.

## 12. Phase 4-5 진입 조건과 권장 순서

최초에는 PostgreSQL 회귀가 미완료여서 구현 착수를 보류했다. 이후 **24건 전체 통과와 public 보존을 확인한 뒤 Phase 4-5에 착수**했다. 아래는 당시 선행 조건·계획 이력이며 최신 이행 상태는 최종 보고서를 따른다.

1. SSH 터널 복구 → 24건 격리 PostgreSQL 회귀 → 테스트 schema cleanup/public 보존 재확인. 동시에 기존 pending Job/암호화 키 보존·0003 운영 적용 계획을 확정한다.
2. 공개장부의 공개/기관/주민 필드 범위, 증빙 비공개·주소 마스킹·보존기간을 합의한다. raw Audit JSON을 익명 공개하지 않는다.
3. 기존 제한 이벤트 조회/history/audit를 재사용해 확정 거래·세 재원·업무 ID·거부 내역을 표시한다. 임의 범용 indexer/worker는 도입하지 않는다.
4. 장면 0~6을 상태 초기화 없는 독립 fixture와 통합 시연 fixture로 검증한다. 월 기록·enrollment의 불변성, 정책 교체와 DemoClock 전진 순서를 반영한다.
5. 모바일/PC의 생성→dispatch→poll→업무 재조회와 거부·중복·RPC 장애 UX를 통합 검증한다.
6. 별도 disposable GIWA deployment의 프로그램 조건·scope·expiry·자산·역할·토큰 allowance를 검증한다. 먼저 실제 읽기, 이후 별도 승인·명시적 opt-in 하에 쓰기를 검증한다. 증거 배포를 신규 시연 초기 상태로 간주하지 않는다.
