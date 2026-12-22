# 요구사항 추적성 및 문서–컨트랙트 차이

## Phase 5-B 검증 연결

최신 근거: [PHASE5_VOUCHER_EVM_REPORT.md](PHASE5_VOUCHER_EVM_REPORT.md). 운영보전금100,000·인센티브40,000 발행, A→C100,000·A→D20,000 지급, 잔여20,000 만료 반납, 독립5→3 보류/6/10 거절, 실제 실패 Job 자산 롤백 및 기존 H→B를 FastAPI/실제 Anvil로 검증했다. 아래 단계의 미완료 표시는 당시 이력이다.

기존 v1.1 도색120,000 혼합 사용은 최신 scope 분리와 다른 시나리오이며 이번에 임의 재현·원문 폐기하지 않았다. 최신 원자성·장부·상태 구분은 검증됐으나 GIWA/운영 배포/FE 인수는 별도다.

## Phase 5-A 최신 대응

| 요구사항 | 현재 대응·제한 |
|---|---|
| 정산93,120→청소80,000→잔액13,120 | H 전환/H→B 지급을 실제 FastAPI Job/Anvil에서 검증. 구 2은행 A 유지 |
| 주민 정책 | vote/close 유지 + 대표 recordAgreement. 합의 활성화·혼용 거부 확인. 개별 동의 진위 입증으로 표시 금지 |
| 재원 구분 | H Vault 주차수익 / 배정 프로그램0·1 / A 기반 미배정 예산 |
| 거래 증빙 | payer/payee tokenOf·동일 TX 소각/wholesale/발행 확인. 누락은 완료 아님 |
| 도색120,000 | 최신 도색100,000(A→C)/조명20,000(A→D)과 충돌. 원문 유지·팀 확정·전체 지원금 Job EVM은 후속 |
| DB·체인 | 새 로컬 PostgreSQL UUID 격리와 Anvil을 구분. 운영 DB/GIWA 미접속·미변경 |

근거: [PHASE5_MULTIBANK_BACKEND_REPORT.md](PHASE5_MULTIBANK_BACKEND_REPORT.md). 아래 Phase 4는 이력이며 GIWA 성공을 뜻하지 않는다.

> 최신 Phase 4-5 범위와 검증 제한은 이 문서 마지막 절 및 [최종 통합 보고서](PHASE4_FINAL_INTEGRATION_REPORT.md)를 따른다. 이전 단계 통과·터널 실패는 아래에 이력으로 보존한다.

> 우선순위: 사용자가 지정한 우선순위에 따라 실제 Solidity/ABI를 인터페이스 정본으로, v1.1 및 상위 시연 시나리오를 서비스·수치 근거로, v1.0을 추가 맥락으로 사용한다. 표의 “제안”은 구현 완료가 아니다.

## 1. 자료 존재 및 범위

| 자료 | 확인 | 사용 범위 |
|---|---|---|
| `통합설계_요구사항_v1.1_PoC경량화.md` | 존재 | 단일 FastAPI/Railway, P0/P1, 모의기관 대리서명, 세 재원, DemoClock, 요청 API 초안 |
| `통합설계_요구사항문서_v1.md` | 존재 | 추가 업무·ID 맥락, API/데이터/수용조건, 금액·수수료 이력 |
| `contracts/src/` | 존재, 실제 Solidity 검사 | 코드 및 접근제어 판단 기준 |
| `contracts/abi/` | 존재, 7종 모두 확인 | ABI 함수·event/error/type 기준 |
| `contracts/deployments/giwa-sepolia.json` | 존재 | Chain ID, 기존 계약·역할 주소 |
| `contracts/README.md`, `contracts/docs/INTERFACE.md`, `BACKEND-MAPPING.md`, `DEPLOYMENT.md` | 존재 | Foundry/계약 인수, 역할, 상호 차이, 배포 증거 |
| 저장소 루트 `README.md` | 존재 | 프로젝트·코드·문서 안내. 최초 감사 시 미존재였으며 후속 구현에서 추가 |
| FastAPI 서버/테스트 | `app/`, `tests/` 존재 | 최초 감사 시 미발견이었으나 Phase 3 인프라와 Phase 4-1 조회 구현. 참조 ZIP과 동일함을 주장하지 않음 |

## 2. 추적 매트릭스

| 요구사항 ID | v1.1 필수/수치 | 체인 연결 및 실제 범위 | 백엔드 책임·수용 기준 |
|---|---|---|---|
| AUTH-01/04/05, SYS-01/02 | 서버 역할검증, 허용 액션, chainId 고정, 모의기관 대리서명, nonce/hash·중복 방지 | Solidity는 주소 역할만 검증. residents는 `owners`; DemoClock `advance`는 operator | 인증 identity→주소/역할 대조 후 서명. chain/ABI/address 검사. 같은 idempotency key 재호출은 같은 job; 키/주소 불일치 서명 금지 |
| GOV-01/02 | 정책 제안, 8명 중 6 yes/1 no/1 abstain, 마감/활성정책 | `propose`, `vote`, `close`; 전체 인원·가중치 각 과반 초과, 제안 마감 7일 또는 전원 투표 | 입력을 `RuleInput[]`으로 검증. 1인 1회, 기한·마감은 DemoClock. receipt/event/`activePolicy` 확인 |
| SET-01/06 | PG 3%, 순액 60:40 배분 및 월말 대사 | 계약에 계산 없음. `submitSettlement(bytes32,uint256)`는 platform, A `convertSettlement`가 같은 amount 전환 | 오프체인 line/정산 계산, 중복 정산 ID 막기, 은행 입금 증빙 대사 후 전환. 정산 승인 수치와 onchain balance 대사 |
| SET-02/03/04/05 | 정산 ID·건물 몫 제출·A 토큰화 | `submitSettlement` → `convertSettlement` 내부 `consumeSettlement`; 중복 `DuplicateSettlement`, `AlreadyConverted`, `DuplicateDeposit` | 원문 ID와 bytes32(utf8, 우측 0 padding)를 보존. 성공 후 `SettlementConverted`와 `balanceOf(vault)` 일치 |
| GOV-03/04/05 | 재원 조건/한도, 업체, 주민 승인, 서비스 완료, 미승인 거부 | 요청 → 서비스 확인 → 정책 승인 수 → 은행 A `executePayment`. 현재 정책/period/잔액은 실행 시 다시 검사 | 매 단계 권한 및 precheck, 실패 audit, 열린 요청이 예약이 아님을 UI/API에서 설명. Paid는 receipt 성공 확인 뒤 |
| SUB-01/02 | 운영보전금: 다섯 면 유지 100,000 승인/발행, 5→3 보류 | `submitRecord`, `approveClaim`, `holdClaim`, `issueClaim`; 승인 실패는 selector, 보류는 onchain 기록 | program 0 기록·claim 조회. precheck 거부와 명시적 hold transaction을 구별 |
| SUB-03 | 80% 기준, 4/5 → 40,000; 미달 거절 | program 1 claim 조건·rate/cap을 컨트랙트에서 계산 | 체인 계산 amount/event 확인, DB 예상값은 감사 보조 |
| SUB-04/05/06 | 목적 제한, 만료, 120,000 지출 후 20,000 반환 | VoucherIssuer 프로그램별 scope/expiry, `spend` 운영보전금 우선, `returnExpired` | 요청·실행 시 서로 다른 검사를 표시. `DemoClock.timestamp` 기반. 만료 후 허용 안 됨 |
| BANK-01~05 | 한 TX의 A burn → wholesale A→B → B mint, 실패시 rollback | `executePayment`가 `InterbankSettlement.pay` 내부 호출 | API에서 3 leg를 쪼개 호출하지 않음. 같은 receipt에 `InterbankSettled` + token/CBDC `Transfer` 증거 확인 |
| AUD-01/02/04/06 | 자금별 잔액/거래 근거/해시/데이터 출처/개인정보 배제 | 체인 상태·이벤트 공개; 실패 precheck는 event/hash 없음 | 세 재원 별도 필드, chain/database source 표시, TX hash는 receipt metadata, 공개 투영에서 개인정보 제거 |
| AUD-03 | 사유코드·잔액 불변 감사 | precheck는 bytes4, revert는 error ABI, revert transaction은 contract state/events rollback | selector map·DB audit, precheck `tx_hash=null`, submitted revert hash/receipt 보존, 잔액 비교 |
| PAY-01~06, SET-01 상세 | v1.1에서는 P1 선택; 후불/선충전/환불/조정/정산 상세 | 체인 함수 없음 | 격리된 오프체인 모듈·테이블. P0 컨트랙트 정본 변경 금지 |
| SYS/DemoClock | 시연기간 조회·advance | `timestamp()->uint256`, `period()->uint32`; operator만 advance | chain timestamp/period 노출, ClockAdvanced 인덱싱, 서버시간은 기록용 |

## 3. 명시적 문서–계약 차이와 처리

| 문서 주장/용어 | 확인된 실제 코드 | 권고 처리 |
|---|---|---|
| `SettlementVault`에 주차수익·운영보전금·인센티브 3 버킷 | Vault가 보유하는 parking 재원은 은행 A token. program 0/1 voucher balance는 VoucherIssuer accounting | API는 3개 잔액 위치/단위를 별도 반환. DB `fund_accounts`는 읽기 projection이지 정본 아님 |
| `executeDisbursement`, `issueVoucher`, `reclaimExpired`, `settleAcrossBanks` | 없음. 실제 함수 `executePayment`, `issueClaim`, `returnExpired`/`returnBudgetExpired`, `InterbankSettlement.pay` | API 업무명과 ABI method mapping 분리하고 Solidity 이름만 계약 호출 |
| 지급 `VERIFIED/REJECTED` 체인 상태 | 실제 `AwaitingApproval=0`, `Ready=1`, `Paid=2`; revert 거부는 status가 아님 | `chain_jobs` 전송상태와 `requestStatus` 온체인 지급상태 별도 제공 |
| 지급은 승인 뒤 자동 실행 | 은행 A 명시적 `executePayment`; 주민 확인·승인 후 실행 | 별도 job/action으로 명시적 은행 A 실행 |
| `PaymentRequested`를 미리 requestId로 계산 | 요청 함수가 uint256을 발급하고 `PaymentRequested` event indexed 값에서 확정 | receipt event 후 DB 연결, `nextRequestId`는 사전 확정값으로 금지 |
| 실패 사유를 온체인에 남김 | precheck는 read-only bytes4; reverted transaction은 상태/event 없음 | 거부는 DB 감사, hash는 제출된 tx에만 존재 |
| `redeem`을 은행간 지급의 A 소각 의미로 사용 | 고객 `redeem`은 토큰 burn 후 depositBalance 증가. 타행 결제는 settlement가 `settlementBurn`→CBDC `settle`→`settlementMint` | 화면/API 용어 분리 (“고객 상환” vs “결제 정산 소각”) |
| 화면 열람 주민과 승인 주민 같은 역할 | chain의 owners는 투표/서비스 확인/지급 승인 가능, 공개 조회는 누구나 | DB/API RBAC에서 VIEWER/VOTER 분리; VOTER는 `owners(address)` 대조 |
| 지급 실행 때 요청 생성 시 정책을 고정 | Request 본문은 고정이나 실행 때 현재 `rule`, recipient allowlist, current period로 재검사 | FE에 조건 변동 가능성 표시; precheck 후 정책/시계 경합 가능 |
| 열린 요청이 잔액/월 한도를 예약 | 예약하지 않음 | 복수 동시 job의 마지막 실행 precheck/revert 처리; DB 예약을 체인 사실로 표현 금지 |
| voucher 요청 단계에서 목적/범위 전체 확정 | 목적 scope 사용 검사는 실제 `spend` 실행 때 현재 주민정책과 issuer 조건으로 다시 함 | `precheckRequest` 통과가 바우처 사용 승인 보증이 아님을 UI/오류에 표시 |
| `budget(program)`은 건물 voucher 잔액 | 구청 미배정 예산; 건물 가용잔액은 `voucherBalance(building,program)` | 서로 다른 endpoint 필드/label |
| 모든 문서의 API가 현재 구현 | Phase 3 거래 기반 및 Phase 4-1 GET 7개 존재. API_CONTRACT_DRAFT의 나머지는 초안 | 현재 계약은 runtime OpenAPI/FE_API_GUIDE와 실제 app/tests로 확인 |

## 4. 금액·수수료·정량 기준

- **확정 지침(Phase 4-1 사용자 확인):** 시연 gross 160,000원, PG fee 3%=4,800원, net 155,200원, building 60%=93,120원, operator 40%=62,080원. 계산은 오프체인이고 이번 단계에는 신규 계산 구현 없음.
- **v1.1 시연 유지값:** building settlement 93,120원, cleaning payment 80,000원, 남는 parking token 13,120원. Voucher 시연 100,000원 + 40,000원 발행, 120,000원 지출 후 20,000원 만료 반환.
- **기록된 이전 충돌:** v1.0/v1.1의 93,120/92,160 충돌은 사용자 확정 시연 gross와 3%·60:40 정책에 따라 93,120으로 해결한다. 일반 거래의 환불/실패 제외 기준, rounding 및 잔여 원 배분은 별도 미결이다. 원본 요구사항의 과거 기록은 수정하지 않는다.
- 모든 contract token은 `decimals=0`, 금액은 정수 원 단위다. API는 정수 이외 금액·부동소수점 입력을 허용하지 않는다.

## 5. P0 구현 가능성 요약

| 영역 | 현재 가능성 | 조건/주의 |
|---|---|---|
| 정책·투표·지급요청·확인·승인·은행 실행 | 인터페이스 구현 가능 | 실제 signer 키·인증/서명 모델 및 새 배포 초기 상태 필요 |
| 월말 정산 제출·토큰 전환 | 인터페이스 구현 가능 | PG/60:40 입력·반올림·은행 입금 증명 소스 필요 |
| 세 재원 잔액/장부 | 읽기 가능 | token balance + voucher program 0/1 조회. event reader 구현 필요 |
| 보전금·인센티브 승인/보류·거절/발행 | 인터페이스 구현 가능 | exact allowance 선행, program mapping, 시계 기준 필요 |
| voucher 목적·만료·반납 | 인터페이스 구현 가능 | precheck와 실행 사이 state/time 변화 처리 |
| 은행간 원자 결제 | 체인에서 구현·테스트 존재 | 백엔드가 `executePayment` 한 TX에 맡겨야 함. API/receipt 통합 미구현 |
| 역할/인증/중복 방지/영수증/audit | Phase 3 기반 구현 및 Phase 3/4-1 실제 PostgreSQL 각 14건 통과 | 실제 identity 운영/키/GIWA 제출 미검증. 최초 터널 연결 실패는 복구 후 해결 |
| 사전거부 감사/공개장부/DemoClock 조회 | clock 포함 Phase 4-1 GET 구현 | 범용 감사/이벤트 장부·실행 실패 잔액 snapshot은 후속 |
| 실제 실거래/기관 API | 범위 밖 | PoC는 모의 자산·기관. 금융망·실제 지원금·PG 호출 없음 |

## 6. P0 요구 ID를 위한 API/기능 그룹

필수 API의 각 입력/출력/role/error/contract/DB 정의는 [API_CONTRACT_DRAFT.md](./API_CONTRACT_DRAFT.md)에 둔다. 최소 group: auth/actions/jobs/prechecks; proposals/votes/close; settlements submit/convert; requests/service/approve/execute; balances/ledger; budget/claims/vouchers; bank settlement; clock; audit.

## 7. Phase 4-1 실제 구현 추적

| 요구 ID / 영역 | 구현 API | 정본과 남은 범위 |
|---|---|---|
| SYS/DemoClock | GET `/v1/demo/clock` | timestamp/period/operator, 확인 블록 고정. advance 신규 구현 없음 |
| GOV-01/02 | GET policy, proposals/{id}, policy/rules/{purpose} | getter 및 생성/투표 이벤트. 열거 getter 없음은 null/complete false. 제안/투표/마감 업무 orchestration은 4-2 |
| GOV-03~05 | GET requests/{request_id} | getRequest/requestStatus/approved + 확인된 PaymentRequested. Job UUID/상태 분리, Ready 실행 보장 아님. 업무 쓰기는 4-2 |
| SUB-01~06 | GET support, claims/{program}/{period} | 가입·조건·월 실적·결과·발행액·만료. program 0/1과 global 미배정 budget 구분. 전체 월 이력·쓰기 흐름은 후속 |
| AUD-01/02/04/06 | 공통 chain/block/hash/단위/unsupported 및 이벤트 참조 | 세 재원 같은 블록 조회. DB receipt 출처·기록시각·live 재검증. 전체 공개 감사 장부와 잔액 불변 증거는 미완료 |

검증: 신규 조회 39건을 포함해 로컬 **117 passed, 3 skipped**. 실제 PostgreSQL 재검증은 터널 복구 후 **14 passed**이며 모델/스키마 차이는 0건이다. 최초 14 setup errors와 Phase 3 통과 이력도 보존한다. GIWA 실조회/쓰기와 Foundry 전체 EVM 테스트는 미검증이다. 세부 결과는 [PHASE4_READ_API_REPORT.md](PHASE4_READ_API_REPORT.md).

## 8. Phase 4-2 업무 실행 추적

위 7절은 Phase 4-1 이력이다. 현재 결과는 [PHASE4_GOVERNANCE_PAYMENT_REPORT.md](PHASE4_GOVERNANCE_PAYMENT_REPORT.md)를 따른다.

| 요구 ID | 구현 연결 | 검증/제한 |
|---|---|---|
| GOV-01/02 | propose_policy→vote→close_proposal, ProposalRegistered 확정 ID, 실제 안건/activePolicy GET 및 history | 8명 6/1/1, headcount·weight 과반, DemoClock 경계·전원 조기 마감, 중복 투표/마감 거부를 합성 ABI로 검증. EVM 미실행 |
| GOV-03~05 | request_payment→confirm_service→approve_payment→execute_payment, PaymentRequested ID 및 후속 Job audit 참조 | AwaitingApproval/Ready/Paid와 Job 상태 분리. 현재 한도/업체/정책/월/잔액 재검사 및 중복 지급 거부 |
| AUTH-01/04/05 | 기존 Bearer/역할/건물/owner 조회/생성자 dispatch 유지 | viewer 제안·비등록 owner·타인 audit 접근 거부. 상용 identity 정책 미확정 |
| AUD-01~04/06 | 업무 history와 Job/건물 audit GET, 단계/사유/역할/시계/잔액 관측/실제 hash | PRECHECK_FAILED vs REVERTED, unknown 동일 bytes 재전송. 실패 수집은 미검증 표시. 블록 잔액 비교는 거래 단독 rollback 증명이 아님 |
| BANK-01~05 | executePayment 한 TX의 InterbankSettlement.pay 내부 경로 재사용 | 합성 receipt의 A burn/CBDC 이전/B mint Transfer 및 InterbankSettled/PaymentExecuted 실제 ABI 디코딩 확인. 실제 자산 이동은 미검증 |
| SET-01~06 | 기존 계산·제출·전환 기반 유지 | Phase 4-3 입금 대사/의존성/업무 조회 후속. 이번에 PG 산식 추가 없음 |

DB 스키마는 그대로다. 새 업무 참조를 AuditRecord.details JSON에 문자열로 저장하며 기존 데이터 자동 backfill은 하지 않는다. 구형 지급 생성 Job은 기존 request_id로 연결한다. 나머지 구형 Job은 개별 Job/감사 API로 계속 조회할 수 있다.

Phase 4-2 최신 검증: 로컬 **130 passed, 3 skipped**, 실제 PostgreSQL **15 passed**(기존 14+신규 전체 업무 1). 최초 터널 오류의 15 setup errors는 연결 복구 후 해결했다. ORM/public 스키마 차이 0건이며 실제 체인 쓰기는 수행하지 않았다. PostgreSQL 통과는 합성 RPC와 실제 DB의 조합이며 GIWA/EVM 실행 성공을 의미하지 않는다.

## 9. Phase 4-3 정산·전환 추적 (2026-11-18)

| 요구 ID | 실제 구현 | 검증/제한 |
|---|---|---|
| SET-01 | 기존 PG 3%/순액 60:40 계산 재사용 | 160,000→4,800→155,200→93,120/62,080. PG 4% 미결 없음. 일반 rounding/환불·미수 및 범용 원천 대사는 P1/미정으로 유지 |
| SET-02 | platform submitSettlement, period/원문 ID/원천 참조·Job DB 연결 | 기간은 DB 정본, getter에 없음. 확정 SettlementSubmitted와 금액 검증 |
| SET-03 | bytes32 중복 제약, canonical convert_job_id, 행 잠금/동일 key replay | PostgreSQL 동시 전환/ID 경합 분리 실행 통과. 이미 채굴된 hash의 receipt를 먼저 확인하며 재전송은 동일 bytes/nonce |
| SET-04 | bankA 시연 입금 근거 API→convertSettlement(vault,id,amount)→내부 consumeSettlement | 입금 근거는 demo_evidence_only, 실제 계좌 입금 확인 아님. 제출 증거·현재 getter 없이 진행 금지 |
| SET-05/06 | SettlementConverted·DepositRecorded·DepositIssued·mint Transfer + receipt/getSettlement/balanceOf 대조 | 단일 전환 TX. DB CONVERTED만으로 완료 아님. 현재 Vault 잔액과 최초 건물 몫을 구분 |
| GOV/BANK/AUD 연결 | 93,120 전환→기존 주민 승인 청소비 80,000→13,120 | 합성 RPC/실제 ABI 로컬 통합 통과. 전환과 은행 간 지급은 별도 업무/TX |

최신 로컬 **146 passed, 3 skipped**, PostgreSQL **단일 전체 21 passed**. 기존 행 migration/동시 전환/정산 ID 경합·정산→지급을 검증했다. 이전 터널 실패 이력은 보존했고 잔여 테스트 schema 0개/public revision 0002·업무 테이블 각 0건을 종료 확인했다. 실제 GIWA·Foundry는 미검증이며 public 쓰기/0003 적용은 하지 않았다. [상세 보고서](PHASE4_SETTLEMENT_REPORT.md).
## 10. Phase 4-4 최신 추적 상태

| 요구 범위 | 구현/증거 | 남은 검증 |
|---|---|---|
| 지원 정책·신청·대상 등록 | activeSupportMode → applyForSupport → enroll, 확정 Job/이벤트 의존성 및 건물 지갑 검증 | 신규 시연 deployment의 모드·immutable enrollment 확인 |
| SUB-01 운영보전금 | submitRecord(5,5) → approveClaim → issueClaim. (5,3)은 precheck 거부 후 명시 holdClaim | PostgreSQL24 통과, Solidity EVM 통과; FastAPI 바우처 실제 EVM/GIWA E2E는 별도 |
| SUB-02/03 인센티브 | 4/5 승인/발행; 별도 10면 fixture의 6/10 거부 후 rejectClaim | 같은 불변 enrollment에서 다섯 면→10면 변경은 지원하지 않음 |
| 예산 준비 | A approve → 확정 Approval Job 단일 예약 → 실제 allowance/receipt 검증 → fundBudget | PostgreSQL24 전체에서 동시 승인 예약/동일 Job dispatch 신규2건 통과; 최초 연결 실패 해결 |
| SUB-04/05 | 기존 source=1 지급, 정책·주민 조건과 목적/만료/잔액 재검증. VoucherSpent·PaymentExecuted·InterbankSettled 및 paid getter | 합성 결과와 실제 EVM/체인 성공을 구분 |
| SUB-06 | timestamp > expiry, 배정 voucher returnExpired와 미배정 returnBudgetExpired 분리 | 합성 RPC·PG24·Solidity 테스트 확인; FastAPI 바우처 실제 EVM/GIWA E2E 별도 |
| AUD | 지원/청구 history, Job 복합 청구 참조, 감사 DemoClock·세 재원·예산·의존 Job·receipt | 공개장부 비식별 projection/보존·외부 거래 수입은 후속 |

과거 Phase 4-3의 21 PostgreSQL passed는 이번 변경의 결과로 재사용하지 않는다. 실제 Phase 4-4 전체24 재실행과 새 장부1건을 별도로 확인했다.

## 11. Phase 4-5 공개장부·전체 시연

| 요구 범위 | 실제 구현 | 검증/제한 |
|---|---|---|
| AUD-01~04/06 | 기존 ledger에 선택 activity/명시 public, 역할별 허용 필드·재원/effect·출처·receipt/이벤트·거부 구분 | 개인정보·주소·증빙/감사 원문·키/토큰 제외. 본인/admin/auditor Job 정책 유지. 공개 재식별/보존 정책 미결 |
| SYS/QA | 단일 FastAPI·기존 Gateway 고정 블록·bounded event·history/audit 재사용 | DB 스키마/Worker/Indexer 없음. 전체 이력 완전성 주장 안 함 |
| QA-01 장면0~6 | test_demo_integration의 통합1건 및 장면3/4 독립2건 | 합성 ABI/RPC. 56건 실제 GIWA 재현 또는 모바일/PC 인수는 미완료 |
| 은행 간 결제/롤백 | 기존 Anvil 경로 실제17고유 Job, 단일TX3Transfer 및 중간/최종 revert | Foundry177 통과와 별도 구분. 실패 가스는 자산 롤백과 다름 |
| 공개장부 실제 읽기 | 새 API→기존 실제 Anvil receipt·Paid getter·3Transfer, readonly PostgreSQL | 공개 마스킹/기관17 Job 및 DB 무변경 확인; 새 쓰기 없음 |

최종 로컬188 passed/2 skipped, PostgreSQL 전체24+별도 장부1 passed. public 0002 보존/임시 schema0, Foundry177 passed. [최종 보고서](PHASE4_FINAL_INTEGRATION_REPORT.md).
