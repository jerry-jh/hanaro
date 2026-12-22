# Phase 5-B — 지원금·디지털바우처 FastAPI → Anvil E2E

검증일: 2026-11-20 KST. **완료 기준의 실제 EVM 흐름을 통과했다.** 운영보전금100,000·인센티브40,000 발행 → A→C 도색100,000 → A→D 조명20,000 → 잔여 인센티브20,000 → 만료 반납을 기존 FastAPI Job·서명·PostgreSQL·receipt·공개장부로 검증했다. 기존 H→B 지급과 Vault 잔액13,120도 유지됐다.

증거: [phase5_voucher_evm_evidence.json](verification/phase5_voucher_evm_evidence.json). 실제 GIWA 읽기·쓰기는 수행하지 않았다. Solidity·ABI·원본 배포 manifest·운영 DB·기존 검증 증거·키는 변경하지 않았다.

## 1. 변경 파일과 구현 범위

| 파일 | Phase 5-B 변경 |
|---|---|
| `tools/verify_contract_evm.py` | 선택 EVM_VOUCHER_SCENARIO hook, 실제 REVERTED Job 검사, 안전한 DB 영속 상태 요약. 기본 Phase 5-A 흐름 유지 |
| `tools/verify_voucher_evm.py` | 새 로컬 검증 fixture. 기존 API로 예산/심사/발행/지급/반납·독립 보류/거절·제출 장애 복구·실제 만료 경쟁·장부 대사 |
| `app/chain.py` | 5은행 지원금 증빙에서 VoucherSpent 존재·프로그램 차감액 합계까지 필수 검증 |
| `app/ledger.py` | 증빙 누락 시에도 실제 request.source를 유지. VoucherSpent 누락을 주차수익 지급으로 잘못 분류하지 않음 |
| `app/schemas.py` | 공개장부 purpose에 lighting 허용. 실제 조명 거래의 응답 검증 오류 해결 |
| `app/contract_registry.py` | 지원금 예산 초과·중복 발행/기록·만료 전/빈 잔액 반납의 안전한 사유 코드6개 추가 |
| `tests/test_multibank.py`, `tests/test_public_ledger.py` | A→C/D 불완전 증빙·잘못된 금액/은행·재원 분류·lighting 응답·거부 사유 회귀 |
| FE/API/개발 문서 | 실제 검증 범위·거부 코드·Phase 5-C 준비 사항 갱신 |

Job·nonce·Fernet·서명 복구·receipt 처리 프레임워크와 DB 모델·Alembic은 재작성/변경하지 않았다. 새 금융 API·Worker·Indexer는 없다. 예금 기록·초기 토큰 발행은 새 Anvil fixture의 초기화 TX로 분리했다.

## 2. 환경·격리·실행 방법

- 새 비포크 Anvil 한 인스턴스, chainId91342. 코드의 로컬 RPC/클라이언트/비포크 검증을 통과한 환경에서만 쓰기 실행.
- 최신 7종 ABI/11개 계약/25개 역할의 **서로 다른 새 배포3개**와 일회용 키를 사용했다. 정상, 5→3면 보류, 6/10 거절의 enrollment/월 기록은 공유하지 않는다.
- 새로운 전용 로컬 PostgreSQL과 fixture별 evm_job_UUID schema. 운영 Railway/운영 public에 접속하지 않았다. 기존 PG 회귀는 별도 codex_pgtest_UUID에서 migration을 검증했다.
- 계약팀 직접 Scenario script를 업무 실행에 사용하지 않았다. Deploy script는 새 fixture 배포에만 사용했고, 지급·심사·발행·반납은 FastAPI action→Job→dispatch→polling이다.
- `EVM_VOUCHER_SCENARIO=full|hold|reject`와 새 `EVM_DEPLOYMENT_FILE`, `EVM_ROLE_KEYS_FILE`, `EVM_OUTPUT_DIR`를 지정해 기존 도구를 실행한다. URI·키 값은 출력하지 않는다. full/hold/reject는 각각 새 배포와 별도 키·DB schema가 필요하다.

## 3. 실행 ABI와 자산 매핑

| 단계 | 실제 함수·주체 | 주요 증거 |
|---|---|---|
| fixture 초기화 | A.recordDeposit(district,referenceId,1,000,000), A.issue(district,1,000,000), bankA | 실제 receipt. 금융 업무 Job과 분리 |
| 예산 승인 | A.approve(Issuer,amount), district | Approval·receipt status1·현재 allowance |
| 예산 충전 | Issuer.fundBudget(program,amount), district | BudgetFunded·A Transfer·budget(program) |
| 정책 | Governance.propose/recordAgreement, 대표 | ProposalRegistered/AgreementRecorded/PolicyActivated |
| 신청·등록 | Vault.applyForSupport, 대표 / Issuer.enroll, district | SupportApplicationSent/SupportApplied/BuildingEnrolled |
| 월 실적 | Issuer.submitRecord(Vault,program,202610,first,second), platform | MonthRecorded/getClaim |
| 심사 | approveClaim/holdClaim/rejectClaim, district | ClaimApproved/ClaimHeld/ClaimRejected 및 상태4/2/3 |
| 발행 | Issuer.issueClaim, bankA | VoucherIssued·getClaim=Issued·voucherBalance |
| 조건부 지급 | Vault.requestPayment/confirmService/approvePayment/executePayment | PaymentRequested/ServiceConfirmed/PaymentApproved/PaymentExecuted |
| 원자적 결제 | Issuer.spend → InterbankSettlement.pay | VoucherSpent·A 소각/wholesale 이전/C 또는 D 발행·InterbankSettled |
| 만료 | DemoClock.advance, operator | ClockAdvanced·실제 DemoClock getter |
| 반납 | Issuer.returnExpired / returnBudgetExpired, operator | VoucherReturned / BudgetReturned와 A Transfer |

Vault는 H 고객, Issuer는 A 토큰을 사용함을 실제 getter로 확인했다. source=1의 지급 signer는 두 건 모두 bankA다. 주차수익 source=0의 H→B 경로는 별도 TX로 기존 검증을 유지했다. 은행 A를 H로 치환하지 않았다.

## 4. 예산·신청·심사·발행 결과

| 항목 | 프로그램0 운영보전금 | 프로그램1 인센티브 |
|---|---:|---:|
| 초기 충전 | 1,000 + 299,000 = 300,000 | 200,000 |
| 승인 실적 | 다섯 면 유지(5,5) | 4/5 = 80% |
| ClaimApproved 금액 | 100,000 | 40,000 |
| 승인 직후 배정 잔액 | **0** | **0** |
| VoucherIssued 이후 배정 잔액 | **100,000** | **40,000** |
| 발행 후 미배정 예산 | 200,000 | 160,000 |

1,000원의 초기 프로그램0 예산에서는 100,000원 청구를 승인한 뒤 발행이 BUDGET_EXCEEDED로 거절됐다. 299,000원을 추가 충전한 뒤 같은 청구의 새 issue_claim Job이 성공했다. 구청 예산과 건물 배정 잔액을 혼동하지 않는다.

각 fund_budget은 자신에게 대응되는 fund_budget_approve Job ID를 사용했다. 승인 Job이 CREATED일 때는 후속 생성이 409 BUDGET_APPROVAL_NOT_CONFIRMED로 거절됐고, 확정 Approval·실제 정확한 allowance 확인 뒤 충전했다. 충전 후 allowance=0이며 Approval을 건너뛰어 충전하지 않았다.

실제 H 등록 Vault가 A의 지원 프로그램에 신청·등록·발행되는 것을 확인했다. 신청·enrollment 누락은 기존 DB 선행 receipt 가드에서 SUPPORT_PREREQUISITE_NOT_CONFIRMED로 거부됐다. 이를 컨트랙트 EnrollmentMissing 이벤트로 표시하지 않는다.

## 5. A→C·A→D 실제 지급

| 항목 | 도색 | 조명 |
|---|---|---|
| purpose / scope | painting / parking-maintenance | lighting / parking-lighting |
| 지급액·은행 | 100,000 / A→C | 20,000 / A→D |
| 용역·주민 승인 | 용역 확인 + 주민2인 | 용역 확인 + 주민2인 |
| VoucherSpent 차감 | 운영보전금100,000 | 인센티브20,000 |
| 지급 후 프로그램0/1 | 0 / 40,000 | 0 / 20,000 |
| 업무 상태 | Paid | Paid |
| DB Job | CONFIRMED·receipt status1 | CONFIRMED·receipt status1 |

각 지급의 서로 다른 한 TX에서 A의 Issuer 잔액 소각, wholesale A→C/D 이전, 상대 은행의 업체 토큰 발행을 확인했다. 실제 payerBank/payeeBank와 tokenOf, 세 Transfer의 주소·금액·로그 순서를 기존 Gateway에서 검증한 뒤 확정했다. C100,000/D20,000 수취와 H Vault13,120 불변을 대조했다.

로컬 TX:

- A→C: `0x5b35fbad0dc59facb95c371e5fca4f9dbc591726fbfce89649827e098cca9777`
- A→D: `0xb71573b67fd452ac01fae325f010162c6de14700ea938e34d8fd4cf00a35b17b`
- H→B 회귀: `0xdf49b03a958824bab6f77ac9a54f5fd997a0ceb173a76c2f147411a43354f1c5`

모두 **Anvil 해시**이며 GIWA 탐색기 링크를 만들면 안 된다. 기존 단일 도색120,000 혼합 지급을 성공 처리하지 않았다. 운영보전금 scope의 120,000원 요청은 주민 승인 후에도 해당 재원 부족으로 거절됐다.

## 6. 실제 REVERTED Job·만료 반납

남은 인센티브20,000의 지급 요청을 만들고 주민 조건을 충족했다. DemoClock을 expiry=1,798,729,199에 맞췄을 때 return_expired는 NOT_EXPIRED로 사전 거절됐다.

그 다음 지급의 **실제 precheck·eth_call·gas estimate·서명·DB 저장까지 완료**한 뒤, 로컬 검증 hook이 브로드캐스트 직전에 operator의 실제 DemoClock.advance(expiry+1) TX를 실행했다. 지급 서명·nonce·본문·컨트랙트·잔액·precheck 결과를 변조하지 않았다.

- 지급 TX `0x0ed00250051ca9e91c32cf50c8fcb7f2f479a8f5662f20d663672f7fc2c45cb6`
- 실제 receipt status=0, logs=0, Job REVERTED/VOUCHER_EXPIRED, nonce 잠금 해제.
- 실제 request는 Paid=false, 주민 조건상 Ready다. Ready가 만료 검사를 통과했다는 뜻은 아니다.
- 시계 변경 **이후·실패 지급 이전**의 토큰/wholesale/프로그램/청구/요청 상태와 실패 이후 상태를 비교해 불변을 확인했다. 의도적으로 변경한 시계와 계약 자산을 구분했다.
- 은행 A의 ETH 차이는 gasUsed×effectiveGasPrice = **91,051,000,728,408 wei**와 같았다. 가스 비용은 롤백되지 않는다.

만료 이후 새 지급 Job도 VOUCHER_EXPIRED로 사전 거부됐다. operator return_expired가 20,000원의 VoucherReturned와 A Transfer를 남긴 뒤 프로그램1 잔액은0이다. 동일 키 재요청은 같은 Job, 새 키 중복 반납은 EMPTY_VOUCHER_BALANCE로 거부됐다.

반납 TX: `0x1da29e8d5941ad71bea444021047d3797cb7e594f278b84782a22529de98a494`.

별도의 return_budget_expired 두 Job으로 미배정 예산200,000/160,000도 반환했다. 건물 배정액20,000 반납과 구청 미배정 예산360,000 반환은 서로 다른 업무·이벤트다. 이후 두 budget은0, 배정 잔액도0이다.

## 7. 거부·중복·제출 결과 불명

| 사례 | 검증 결과 |
|---|---|
| 정책 미활성 | PolicyMissing/POLICY_MISSING, TX 없음 |
| 예산 승인 미확정 | 409 BUDGET_APPROVAL_NOT_CONFIRMED, 후속 Job 생성 거부 |
| 신청·enrollment 누락 | SUPPORT_PREREQUISITE_NOT_CONFIRMED, TX 없음 |
| 프로그램 예산 부족 | BudgetExceeded/BUDGET_EXCEEDED |
| 중복 실적·발행 | DuplicateRecord/DUPLICATE_RECORD, AlreadyIssued/ALREADY_ISSUED |
| 미등록 업체 | UnregisteredRecipient/UNREGISTERED_RECIPIENT |
| 운영보전금만으로 조명 지급 | ScopeNotAllowed/SCOPE_NOT_ALLOWED |
| 목적별 지원금 잔액 부족 | InsufficientVoucherBalance/INSUFFICIENT_VOUCHER_BALANCE |
| 주민 승인 부족 | ApprovalsMissing/APPROVALS_MISSING |
| 지급 완료 재실행 | 새 Job은 AlreadyPaid, 동일 키는 기존 Job/동일 TX·nonce |
| 만료 전·후 지급/반납 | NOT_EXPIRED, VOUCHER_EXPIRED, EMPTY_VOUCHER_BALANCE |
| 5→3면 | 독립 배포·다섯 면 enrollment·(5,3) 월 기록. 승인 거부 후 district hold_claim, getClaim=Held, 배정0 |
| 60% 실적 | 독립 배포·10면 enrollment·(6,10) 월 기록. 승인 거부 후 district reject_claim, getClaim=Rejected, 배정0 |

사전 거부는 모든 수집 가능한 계약 자산·요청·청구 스냅샷의 전후 동일성과 TX hash/nonce/서명 없음으로 확인했다. hold/reject 성공 TX는 청구 상태 변경을 의도한 정상 거래다.

두 가지 **테스트 전용 전송 장애 주입**을 실제 Anvil 지급 인프라에 적용했다.

1. 충전 서명 저장 후 전송 전 timeout: SUBMISSION_UNKNOWN, 체인 미전송. 같은 Job을 dispatch하여 저장된 바이트로 전송·확정.
2. 실제 충전 브로드캐스트·채굴 뒤 응답/조회 유실: 체인에는 성공 receipt, API는 SUBMISSION_UNKNOWN. 조회 복구 후 같은 Job이 기존 receipt로 확정되고 이중 충전 없음.

두 경우 모두 같은 멱등 키는 같은 Job을 반환했고, TX hash·nonce·암호화 저장 바이트가 일치했다. 원문 서명·암호화 키는 출력하지 않았다. 실제 외부 RPC 장애 실험이 아니라 로컬 Gateway의 전송/조회 경계에 주입한 장애임을 구분한다.

## 8. 공개장부·실행 중 발견한 수정 사항

기존 `/v1/ledger/building-1?include_activity=true`와 익명 `?view=public`을 사용했다. VoucherIssued/VoucherSpent/VoucherReturned, 프로그램별 발행액·배정 잔액, 실제 A/C/D·wholesale 로그, Job 상태·업무 Paid, 거부 코드, DemoClock·블록·receipt를 대조했다. 원문 증빙·주소·내부 감사 JSON은 익명 투영에 포함하지 않았다.

실제 receipt를 바탕으로 조회 단계에서 C의 mint Transfer를 누락시키거나 D 지급의 VoucherSpent를 누락시키는 테스트도 수행했다. 장부는 missing_event/effect=none/chain_status=null을 반환했다. VoucherSpent 누락은 voucher_combined로 남기며 parking_revenue로 분류하지 않았다. 금액·은행 불일치와 차감 합계 불일치는 별도 합성 ABI 회귀에서 거절했다. 이 조회 장애 주입은 원래 Anvil이 불완전 로그를 생성했다는 뜻이 아니다.

초기 전체 실행은 실제 조명 거래를 장부로 읽는 단계에서 purpose Literal에 lighting이 없어 응답 검증 실패했다. **해당 실행을 완료로 집계하지 않았다.** 새 스키마·투영 회귀를 추가하고, 새 일회용 키/새 배포/새 DB schema에서 전체를 재실행해 통과했다. 실패 실행의 안전한 상태 요약과 정리 이력은 증거에 포함했다.

또한 장부의 지원금 완전성 검사에 VoucherSpent·차감 합계를 추가했고, 안전한 거부 코드6개를 매핑하여 예산 부족·중복·만료 반납 사유가 익명 장부에서 사라지지 않게 했다.

## 9. 최종 테스트 결과

| 검증 | 결과 |
|---|---|
| Python 전체 app 회귀 | **196 passed, 2 skipped**, 114.42초. PostgreSQL 파일은 별도 실행 |
| 실제 PostgreSQL 전용 | **26 passed**, 36.69초. SELECT1/dialect·migration/unique·동시 nonce/Job·서명 복구·정산/지급/지원금/장부 |
| Foundry 전체 | **200 passed / 0 failed / 0 skipped**, 20 suites |
| 계약팀 Python 도구 | **23 passed** |
| 정상 전체 EVM fixture | **51 CONFIRMED / 20 PRECHECK_FAILED / 1 REVERTED = 고유 Job72개**. 멱등 결과 포함76개 응답 |
| 독립 보류 fixture | **15 CONFIRMED / 8 PRECHECK_FAILED**, 고유23개 |
| 독립 거절 fixture | **15 CONFIRMED / 8 PRECHECK_FAILED**, 고유23개 |
| 기존 직접 원자성 음성 회귀 | fixture별 중간 wholesale 부족·마지막 상대 토큰 발행 실패2개, 실제 receipt0/자산 롤백 |

마지막 직접 pay 회귀는 FastAPI 지급 Job과 별도로 표시했다. 이를 위해 지원금 흐름 종료 후 fixture에 추가한 A 예금600,000은 독립 롤백 초기화이며 구청 프로그램 예산 충전이나 업무 지급으로 집계하지 않는다.

최종 DB 저장 상태와 서명 존재 여부를 수집했다. SUBMISSION_UNKNOWN은 복구 이력이며 최종 DB에 남아 있지 않다. UUID 테스트 schema는 모두 정리했고, 운영 DB는 미접속이다. EVM fixture는 metadata로 테이블을 만들며 Alembic upgrade/downgrade는 별도 PostgreSQL 회귀가 검증했다. 실체인 opt-in2건은 GIWA 환경 부재/쓰기 비활성으로 skip됐고 실패 테스트를 skip으로 바꾸지 않았다.

검증 후 이번에 시작한 Anvil·PostgreSQL만 종료했다. 일회용 키·로컬 배포·클러스터 데이터는 기존 ignore 경로에 보존하며 배포용 계정으로 사용하지 않는다. Windows 계약팀 도구는 PYTHONUTF8=1로 실행했다. 원본 계약 소스/ABI/script/config23개는 작업 시작 전 SHA-256과 일치한다.

## 10. Phase 5-C 선행 조건·배포 준비

**Phase 5-C에 진입할 수 있다. 실제 GIWA 성공과 운영 배포 준비 완료는 아직 미검증이다.**

1. 최신 Solidity/ABI 해시와 5은행 배포 버전을 고정하고, 새 disposable GIWA deployment의 11개 주소·25개 역할을 확보한다. 기존 증거 manifest를 변경·재사용하지 않는다.
2. 읽기 전용으로 RPC chainId91342·code·Vault H/Issuer A·모든 tokenOf/wholesale/settlement·고객 등록·대표/주민/기관 역할·DemoClock·프로그램 scope/expiry·예산/잔액을 동일 블록에서 확인한다.
3. GIWA 전용의 승인된 역할 키·충분한 테스트 ETH·A 구청 예금/토큰·기관용 디지털화폐·업체 B/C/D 등록을 준비한다. 이번 Anvil 일회용 키를 운영/테스트넷 계정으로 사용하지 않는다.
4. 별도 테스트 PostgreSQL·필요 migration0003·인증/건물 scope·Fernet 보관·CORS·confirmations·RPC 로그 제한을 준비한다. 운영 migration·기존 pending/nonce·배포별 settlementId 충돌 처리는 별도 승인 작업이며 기존 서명 Job을 재타깃/재서명하지 않는다.
5. 불변 enrollment/월 기록·정산 ID·만료 진행을 고려해 정상/보류/거절 fixture를 나눈다. 최신 도색100,000·조명20,000과 기존 v1.1 단일 도색120,000의 팀 정책 결정을 유지한다. 요구사항 원문은 폐기하지 않았다.
6. 읽기 검증 후 허용된 테스트 액션·예산·범위에 대한 **별도 쓰기 승인**을 받는다. 새 disposable 설정에만 기존 쓰기 guard·opt-in을 적용한다. 이번 작업에서는 GIWA에 쓰지 않았다.
7. 같은 멱등 키·저장 서명·nonce로 복구하고 SUBMITTED/UNKNOWN을 지급 완료로 표시하지 않는다. 실제 receipt·getters·세 Transfer·프로그램 차감·공개장부를 재대사하고 모바일/PC 실화면을 인수한다.

같은 은행 지급의 실제 EVM/실제 외부 RPC 장애·reorg·GIWA 체인 운용 특성은 별도 검증 항목이다. 이번 완료는 요청한 5은행 지원금 경로와 기존 H→B 회귀에 대한 로컬 실제 EVM 판정이다.
