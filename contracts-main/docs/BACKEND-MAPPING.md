# 통합설계서와 컨트랙트 대응표

## 다섯 은행 배치에서 달라지는 것

| 서명 역할 | 기준 시나리오 호출 | 배포 호출 |
| --- | --- | --- |
| `bankH` | `convertSettlement`로 주차 수익 입금 기록·전환, 주차 수익 요청의 `executePayment` | 건물 공용 지갑의 `registerCustomer` |
| `bankA` | 구청 예금의 `recordDeposit`·`issue`, 지원금의 `issueClaim`, 지원금 요청의 `executePayment` | 발행자·구청·보조 건물 지갑 2·3의 `registerCustomer`. 반납 지갑을 구청과 분리하면 반납 지갑이 `applyToBank`에 서명한 뒤 은행 A가 해당 지갑도 등록한다. |
| `bankB` | 없음 | 청소 업체·렌탈 업체의 `registerCustomer` |
| `bankC` | 없음 | 도색 업체의 `registerCustomer` |
| `bankD` | 없음 | 조명 업체의 `registerCustomer` |
| `lightingVendor` | 없음 | 은행 D의 `applyToBank` |
| `representative` | `propose`, `recordAgreement`, `requestPayment` | 없음 |

배포 결과의 최상위 키는 `network`, `chainId`, `contracts`, `roles`다. `contracts`에는 `DemoClock`, `MockWholesaleCBDC`, `InterbankSettlement`, `BuildingGovernance`, `SettlementVault`, `VoucherIssuer`와 은행별 키 `MockDepositToken (은행 H)`, `MockDepositToken (은행 A)`, `MockDepositToken (은행 B)`, `MockDepositToken (은행 C)`, `MockDepositToken (은행 D)`가 들어간다. `roles`에는 `deployer`, `centralBank`, `bankH`, `bankA`, `bankB`, `bankC`, `bankD`, `platform`, `representative`, `operator`, `vendor`, `district`, `paintingVendor`, `lightingVendor`, `rentalVendor`, `building2`, `building3`, `owner1`~`owner8`의 주소가 들어간다. 구청 반납 지갑에는 `district` 주소를 사용한다.

`PaymentExecuted`의 지급 은행은 주차 수익에서 은행 H, 지원금에서 은행 A다. 지원금 지급 사전 점검에도 은행 A 주소를 호출자로 전달한다.

일반 예금토큰 잔액은 고객이 등록된 은행 토큰의 `balanceOf`에서 조회한다. 건물 공용 지갑은 은행 H, 구청과 발행자는 은행 A, 청소·렌탈 업체는 은행 B, 도색 업체는 은행 C, 조명 업체는 은행 D 토큰을 조회한다. 기관용 디지털화폐는 `MockWholesaleCBDC.balanceOf`에 각 은행 주소를 넣어 조회한다. 건물별 지원금은 `VoucherIssuer.voucherBalance(building, program)`으로 조회한다.

| 재원 | 목적 | 허용 범위 | 수취인 |
| --- | --- | --- | --- |
| 주차 수익 | `cleaning` | `building` | `vendor` (은행 B) |
| 운영보전금 | `painting` | `parking-maintenance` | `paintingVendor` (은행 C) |
| 과태료 인센티브 | `lighting` | `parking-lighting` | `lightingVendor` (은행 D) |

주차 수익 범위는 `SettlementVault.parkingScope()`, 프로그램별 지원금 범위는 `VoucherIssuer.allowedScope(program, scope)`로 읽는다. 실행 사전 점검은 현재 주민 정책과 재원 조건을 함께 검사한다. 지원금 지급의 프로그램별 차감액은 `VoucherSpent`에서 읽는다.

도구는 현재 역할·계약 키 집합을 기준으로 키 파일과 배포 결과 파일을 검사한다.

### 체인 밖 주민 합의 결과

건물 대표가 `propose`에 서명하면 백엔드는 `ProposalRegistered` 로그에서 id를 읽는다. 주민의 합의 결과와 근거 원본은 체인 밖에 보관한다. 건물 대표가 같은 제안 id와 찬성 집계, 0이 아닌 근거 해시 또는 참조를 넣어 `BuildingGovernance.recordAgreement(uint256 id, uint256 yesCount, uint256 yesWeight, bytes32 evidence)`에 서명한다. `yesCount`와 `yesWeight`는 각각 `ownerCount()`와 `totalWeight()` 이하여야 한다. 열려 있고 체인 투표가 0건인 제안은 마감 전후 모두 등록할 수 있다.

인덱서는 `AgreementRecorded(uint256 indexed id, uint256 yesCount, uint256 yesWeight, bytes32 evidence)`를 읽고 제안 id와 거래 해시로 `ProposalClosedEvent` 및 조건부 `PolicyActivated`를 연결한다. 인원과 가중치 모두 과반이면 가결하고, 가결 제안 id가 현재 정책보다 크면 활성화한다. `proposals(id)`의 `votes`는 체인 투표 수다. 합의 등록 방식은 `AgreementRecorded`로 식별한다.

| `recordAgreement` 오류 | 백엔드에서 확인할 항목 |
| --- | --- |
| `ForbiddenRole()` | `representative` 서명 주소 |
| `ProposalMissing()` | 영수증의 `ProposalRegistered`에서 읽은 제안 id와 거버넌스 주소 |
| `ProposalClosed()` | `proposals(id).closed`와 기존 마감 이벤트 |
| `VotesAlreadyCast()` | `proposals(id).votes`와 `VoteCast` 로그 |
| `InvalidConfiguration()` | `ownerCount()`, `totalWeight()`와 0이 아닌 `evidence` |

## 두 은행 배치와 통합설계서 v1.0

이하 대응표와 배포 실적은 이전 두 은행 배치를 설명한다. 마지막의 [백엔드가 먼저 할 일](#백엔드가-먼저-할-일)은 현재 다섯 은행 배치 기준이다.

비교 대상은 통합설계서 v1.0(부록 A 포함, 2026.11.14)과 `building-vault-contracts` 저장소(`docs/INTERFACE.md`, `src/*.sol`, `abi/*.json`, `test/`)다. 네트워크는 GIWA Sepolia(체인 ID 91342)다. 이 표는 설계서가 쓴 컨트랙트 이름·함수 이름을 코드와 대조한 첫 결과이며, 아직 어느 쪽도 상대에 맞추어 고치지 않았다. 설계서 줄 번호는 텍스트 추출본 기준이다. 상태 열은 일치(같은 일을 한다), 부분(일부만 한다 또는 방식이 다르다), 없음(컨트랙트에 대응이 없다), 다름(같은 말을 다르게 한다)을 뜻한다. 설계서가 서비스 운영 주체로 부른 곳은 이 문서에서 역할 이름인 플랫폼으로, 은행 기관 역할은 중앙은행 역할로, 인프라 운영 지원 주체는 "인프라 지원 주체"로 적는다. 설계서의 "공동금고"는 건물 공용 지갑(`SettlementVault`)을 가리킨다.

이후 v1.1(PoC 경량화)이 나왔으며, 이 표의 대조 기준은 v1.0이다.

이전 통합 배포 파일은 [TEAM-GUIDE.md](TEAM-GUIDE.md)에 있다.

## 한눈에 보기

- 이름이 맞는 것: 컨트랙트 여섯 묶음(두 은행의 `MockDepositToken`, `MockWholesaleCBDC`, `BuildingGovernance`, `SettlementVault`, `VoucherIssuer`, `InterbankSettlement`)은 설계서 2.2와 같은 구조다. 코드에는 `DemoClock`이 더 있다. 시나리오 금액(80,000, 100,000, 40,000, 120,000, 20,000)과 T22~T29 시험은 코드에 있다.
- 함수·이벤트 이름은 거의 전부 다르다. 설계서 A.5의 `registerRule`, `verifyApproval`, `creditFund`, `executeDisbursement`, `issueVoucher`, `reclaimExpired`, `settleAcrossBanks`, `FundCredited`, `DisbursementExecuted`, `VoucherReclaimed`는 코드에 없다(모두 "인터페이스 제안"이라고 설계서가 밝혔다). 대응 이름은 본문 표에 적었다. 설계서 A.5가 요구한 "이름 동결"은 이 표로 하면 된다.
- 가장 큰 구조 차이: 설계서는 한 `SettlementVault`에 재원 버킷 세 개가 있다고 쓴다(2.2, 1.1 4단계). 코드에서 `SettlementVault`는 주차 수익(일반 예금토큰)을 갖고, `VoucherIssuer`는 운영보전금과 과태료 인센티브의 배정액을 지원금 장부에 기록한다. 잔액을 읽는 곳이 둘로 갈린다.
- 흐름 차이: 설계서는 지급 요청 → 검증 → 실행을 하나의 지출 상태로 보지만, 코드는 건물 대표 요청 → 주민 서비스 확인 → 주민 승인 → 건물 공용 지갑 은행(은행 A)의 `executePayment` 순서이며, 은행이 실행하지 않으면 멈춘다. 거부는 되돌림(revert)이라 이벤트도 상태도 남지 않는다. 거부 기록은 백엔드가 직접 남겨야 한다.
- 컨트랙트에 없는 것: 선충전, 환불, 에스크로, PG 수수료·60:40 계산, 정산 이후 조정, 거부 기록 거래. 설계서 5.2 전체와 T30~T36은 체인 밖이며 시험도 없다.
- 주민 역할: 코드의 주민은 배포 때 고정된 투표·승인 주체이고, 열람 전용 역할은 체인에 없다(공개 체인이라 누구나 읽는다). 설계서의 열람 주민 분리는 백엔드 RBAC로만 구현된다.
- 백엔드가 가장 먼저 정할 것: (1) 재원 세 개를 어디서 읽어 합칠지, (2) 거부를 어떻게 기록할지, (3) 정산 id·요청 id 규칙과 시연 시계 사용, (4) 설계서 A.5 이름을 코드 이름으로 바꿀지. 상세는 "서로 다른 곳과 결정할 것"에 있다.
- 통합 테스트 주소는 `deployments/giwa-sepolia-integration-1117.json`에 있다. 11-15 증거 배포의 56건 시나리오 거래는 `docs/DEPLOYMENT.md`와 `deployments/giwa-sepolia.json`에 있다. 기관 역할 키를 한 곳에서 보관해 실행했으므로 화면에는 "기관 역할 모의 승인"으로 표기한다(설계서 4장과 같다).

## 요구사항 대응

호출 역할은 `deployments/giwa-sepolia-integration-1117.json`의 `roles` 키 이름을 쓴다. 조회 함수는 별도 표시가 없으면 호출 역할이 필요 없다.

### 5.1 권한·건물

| 요구사항 ID | 요구사항(한 줄) | 처리 위치 | 컨트랙트 함수(호출 역할) | 이벤트 또는 조회 | 상태 | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| AUTH-01 | 기관·사용자 역할별 접근권한 분리 | 양쪽 | 제한 함수마다 역할 검사 `ForbiddenRole`: `registerBank`, `issueWholesale`(centralBank), `recordDeposit`, `issue`, `convertSettlement`(bankA, bankB), `submitSettlement`, `submitRecord`(platform), `requestPayment`(representative), `vote`, `confirmService`, `approvePayment`(owner1~8), `advance`(operator), `enroll`, `approveClaim`(district) | `representative()`, `owners(address)`, `platform()`, `bank()`, `operator()`, `district()` | 일치 | 체인은 주소 기준 역할만 안다. 사용자 로그인, 화면 권한, 건물별 범위는 백엔드가 `roles` 키와 연결해 기록해야 한다. 역할 변경·해제 함수는 없다. |
| AUTH-02 | 등록 지갑만 예금토큰·기관용 디지털화폐 수령·보유 | 온체인 | `applyToBank`(신청 고객) → `registerCustomer`(bankA, bankB); `MockWholesaleCBDC.registerBank`(centralBank) | `registered(customer)`, `customerBank`, `applicationOf`, `banks`; `CustomerApplied`, `CustomerRegistered`, `BankRegistered` | 일치 | 기관용 디지털화폐는 `transfer`, `transferFrom`, `approve` 모두 `ForbiddenRole`로 막힌다(은행 간 이동은 `settle`뿐). 등록 후 은행 변경·해제 없음. 시험 `testT24UnregisteredTransfer`. |
| AUTH-03 | 주민 공개장부는 읽기 전용 | 체인 밖 | 없음 | 체인은 공개 읽기. 장부는 이벤트와 조회로 구성 | 부분 | 체인에 열람 역할이 없다. 읽기 전용은 화면·API 정책이다. 설계서 6장 결정 사항과 연결(서로 다른 곳 4번). |
| AUTH-04 | 투표·승인자 권한을 별도 역할로 분리 | 온체인 | `vote`, `confirmService`, `approvePayment`(owner1~8 = `owners`) | `owners(address)`, `weightOf`, `ownerCount`, `totalWeight`, `OwnerRegistered` | 일치 | 코드에서 투표·승인 주체는 배포 때 고정된 주민이다. 건물 대표는 확인·승인을 못 한다(`testWrongCallerEveryVaultFunctionAndRepresentativeCannotApprove`). 주민 추가·교체 없음. 열람 주민은 체인에 없다. |
| AUTH-05 | 시연 운영자 토큰 이전 권한 제한 | 온체인 | `DemoClock.advance`(operator)만 가진다 | `ClockAdvanced`, `timestamp()`, `period()` | 일치 | 시연 운영은 다른 역할을 겸임할 수 없고 시간만 앞으로 옮긴다. 같은 시각·역행은 `InvalidTime`. |
| AUTH-06 | 건물별 데이터 접근 범위와 변경 로그 | 체인 밖 | 없음 | 체인에 건물 번호가 없다. 건물 = `SettlementVault` 주소 | 없음 | 백엔드가 `buildingId` ↔ 건물 공용 지갑 주소 ↔ `BuildingGovernance` 주소를 매핑해야 한다. 변경 로그는 DB. |

### 5.2 고객 결제·환불

| 요구사항 ID | 요구사항(한 줄) | 처리 위치 | 컨트랙트 함수(호출 역할) | 이벤트 또는 조회 | 상태 | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| PAY-01 | 건별 후불 결제 수납 상태 | 체인 밖 | 없음 | 없음 | 없음 | 백엔드가 `payments`, 수납 상태 `PENDING/COLLECTED/FAILED`를 직접 기록. 체인에는 월 합계 건물 몫만 간다. |
| PAY-02 | 선충전·실사용 차감 원장 | 체인 밖 | 없음 | 없음 | 없음 | `docs/INTERFACE.md`의 "이 버전에 없는 것": 선불 잠금과 환불은 없다. 이중기입 원장은 DB. |
| PAY-03 | 예약 취소 시 청구 취소·보류 해제 | 체인 밖 | 없음 | 없음 | 없음 | DB 상태만 바꾼다. |
| PAY-04 | 원결제 환불·미사용금 반환, 중복 방지 | 체인 밖 | 없음 | 없음 | 없음 | 환불 id 중복 방지는 DB 유일 키로. |
| PAY-05 | 정산 전 조정·정산 후 차기 조정 | 체인 밖 | `submitSettlement`는 확정 금액만 받는다(platform) | `getSettlement(id)` | 부분 | 정산 전 조정은 제출 금액에 반영해 제출한다. 제출 후 수정·취소 함수가 없으므로, 틀린 건물 몫은 되돌릴 수 없고 차기 정산에서 조정해야 한다. |
| PAY-06 | 결제 실패·미수금은 매출·정산과 분리 | 체인 밖 | 없음 | 없음 | 없음 | 제출 건물 몫에 미수금을 넣지 않는 것은 백엔드 책임. |

### 5.3 월말 정산·토큰 전환

| 요구사항 ID | 요구사항(한 줄) | 처리 위치 | 컨트랙트 함수(호출 역할) | 이벤트 또는 조회 | 상태 | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| SET-01 | PG·60:40 오프체인 계산 | 체인 밖 | 없음(계약은 계산하지 않는다) | 없음 | 일치 | 코드는 건물 몫만 받는다. 수수료율·배분은 백엔드·정산 시스템이 계산하고 근거를 DB에 남긴다. 93,120원 대 92,160원 문제는 서로 다른 곳 8번. |
| SET-02 | 월별 건물 귀속액과 정산 ID 제출 | 온체인 | `SettlementVault.submitSettlement(bytes32 id, uint256 buildingShare)`(platform) | `SettlementSubmitted(settlementId, buildingShare)`; `getSettlement(id)` | 일치 | 정산 id는 `bytes32`다. 정산 기간(`period`)은 체인에 저장되지 않으므로 DB에 기록. |
| SET-03 | 동일 정산 ID 중복 전환 금지 | 온체인 | `submitSettlement`는 `DuplicateSettlement`; `consumeSettlement`는 `AlreadyConverted`; `recordDeposit`은 `DuplicateDeposit` | `getSettlement`의 `converted`, `exists`; `depositRecorded(referenceId)` | 일치 | 시험 `testT06DuplicateSettlement`, `testDuplicateDepositCannotRecordOrConvertTwice`, `testSettlementConversionChecks`. |
| SET-04 | 은행 A 건물 계좌 입금 → 토큰 전환 | 양쪽 | `MockDepositToken.convertSettlement(vault, id, amount)`(bankA) | `DepositRecorded`, `DepositIssued`, `SettlementConverted`, `Transfer` | 부분 | 입금 기록과 전환이 한 트랜잭션에 들어 있다. 입금 증빙은 체인이 검증하지 않고 은행 A를 신뢰한다. 건물 몫과 다르면 `SettlementAmountMismatch`. 전환은 은행 A가 직접 호출해야 시작된다(서로 다른 곳 3번). |
| SET-05 | Vault 주차 수익 버킷 적립 | 온체인 | `convertSettlement` 내부에서 `consumeSettlement`(건물 공용 지갑) 호출 | `SettlementConverted`; 잔액은 `MockDepositToken.balanceOf(vault)` | 다름 | 적립 함수·버킷 장부가 따로 없다. 주차 수익 잔액 = 건물 공용 지갑 주소의 은행 A 일반 예금토큰 잔액이다. |
| SET-06 | 오프체인 정산액과 온체인 입금 대사 | 양쪽 | 없음(대사 함수 없음) | `getSettlement`, `SettlementSubmitted`, `SettlementConverted`, `DepositRecorded`, `cumulativeConverted` | 부분 | 대사는 백엔드가 한다. 건물 몫이 같아야 전환되므로 금액 불일치는 전환 단계에서 걸러진다. |

### 5.4 주민 합의·공동금고

| 요구사항 ID | 요구사항(한 줄) | 처리 위치 | 컨트랙트 함수(호출 역할) | 이벤트 또는 조회 | 상태 | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| GOV-01 | 건물 개방 조건·사용처 안건 등록 | 온체인 | `BuildingGovernance.propose(RuleInput[] rules, SupportMode mode, bytes32 openingTerms)`(representative) | `ProposalRegistered`, `RuleRegistered`, `RecipientRegistered`; `proposals(id)`, `rule(purpose)` | 일치 | 개방 조건 원문은 체인 밖이고 해시 `openingTerms`만 들어간다. 사용처 = 목적별 수취인·허용 범위·월 한도·필요 승인 수. 설계서 `registerRule`은 `propose`에 해당. |
| GOV-02 | 주민 투표 결과와 가결 규칙 관리 | 온체인 | `vote(id, support)`(owner), `close(id)`(누구나) | `VoteCast`, `ProposalClosedEvent`, `PolicyActivated`; `voted`, `activePolicy()` | 일치 | 가결 규칙은 코드에 고정: 전체 인원과 전체 가중치 각각 절반 초과 찬성. 마감 7일 또는 전원 투표. 설계서는 가결 기준을 적지 않았다(서로 다른 곳 6번). |
| GOV-03 | 재원별 잔액·지급 조건·한도 검증 | 온체인 | `requestPayment`, `executePayment`와 읽기 `precheckRequest`, `precheckExecution` | `paidByPeriod(purpose, period)`, `rule(purpose)`, `balanceOf(vault)`, `voucherBalance(building, program)` | 부분 | 검사는 있으나 "재원별 버킷 조회"는 둘로 나뉜다. 열린 요청은 잔액·한도를 예약하지 않아 실행 때 다시 거절될 수 있다. |
| GOV-04 | 등록 업체·주민 2인 승인·용역 완료 검사 | 온체인 | `confirmService`, `approvePayment`(owner), `executePayment`(bankA) | `ServiceConfirmed`, `PaymentApproved`; `requestStatus(id)`, `approved(id, resident)` | 일치 | 필요 승인 수는 정책의 `approvalsRequired`(기준 시나리오 2). 서비스 확인은 주민 1명이 하고, 확인자도 승인할 수 있다. 설계서 "용역 완료" = `confirmService`. |
| GOV-05 | 미승인 지급 요청 거부·잔액 불변 | 온체인 | `executePayment`가 `ApprovalsMissing`, `ServiceIncomplete`로 되돌림 | 이벤트 없음. `precheckExecution`이 selector 반환 | 부분 | 잔액 불변은 일치(시험 `testServiceRequiredBeforeExecution`, `testOneApprovalInsufficient`). 거부 사유가 체인에 남지 않는 점이 AUD-03과 충돌(서로 다른 곳 4번). |

### 5.5 구청·지원금

| 요구사항 ID | 요구사항(한 줄) | 처리 위치 | 컨트랙트 함수(호출 역할) | 이벤트 또는 조회 | 상태 | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| SUB-01 | 개방 5면 유지 실적 제출·검증 | 양쪽 | `VoucherIssuer.submitRecord(building, program, period, first, second)`(platform) | `MonthRecorded`; `getClaim` | 일치 | 운영보전금은 first = 등록 면수, second = 월중 최소 개방 면수. 월 기록은 불변이고 중복은 `DuplicateRecord`. 원자료(차량·입출차)는 체인 밖에 둔다. |
| SUB-02 | 운영보전금 승인·보류·발행 | 온체인 | `approveClaim`, `holdClaim`, `rejectClaim`(district), `issueClaim`(bankA) | `ClaimApproved`, `ClaimHeld`, `VoucherIssued`; `getClaim.status` | 일치 | 5→3이면 부분 지급 없이 승인 거절(`MinimumOpenSpacesNotMet`). 승인액은 호출자가 넣지 않고 계약이 계산한다. 시험 `testT12MinimumSpacesFailureIsHeldNotPartial`. |
| SUB-03 | 사용 실적 80% 인센티브 승인·반려 | 온체인 | 위와 같음(program 1) | `ClaimApproved`, `ClaimRejected`; `UsageBelowThreshold` | 일치 | 판매 4 / 개방 5 = 80%에서 40,000원. 시험 `testT14T28EightyPercentApprovedIssues40000`, `testT13UsageBelowThresholdRejected`. |
| SUB-04 | 지원금 목적·사용 기한·반납 지갑 기록 | 온체인 | 생성자 설정(배포자). `fundBudget`(district) | `ProgramConfigured`, `ProgramScopeRegistered`, `IssuerConfigured`; `programs(id)`, `allowedScope(program, scope)`, `expiry(program)`, `returnWallet()` | 부분 | 허용 범위·사용 기한·구청 반납 지갑은 배포 때 고정되어 운영 중 변경할 수 없다. 설계서의 `voucherId`는 없다. 지원금은 (건물, 프로그램) 잔액이다. |
| SUB-05 | 구청 제한과 주민 규칙 동시 검증 | 온체인 | `executePayment`(bankA) → `VoucherIssuer.spend` | `VoucherSpent`, `PaymentExecuted`; `precheckExecution`, `precheckSpend` | 일치 | 주민 승인과 구청 조건은 서로 대체하지 못한다. 시험 `testT15_T25OutsideScopeWithResidentApprovalsRefused`, `testT26AllowedScopeDoesNotReplaceResidentApprovals`. 허용 범위는 실행 때 현재 정책에서 다시 읽는다. |
| SUB-06 | 운영보전금 우선 차감·사용 기한 후 반납 | 온체인 | `spend` 내부 순서(운영보전금 → 과태료 인센티브); `returnExpired(building, program)`, `returnBudgetExpired(program)`(누구나) | `VoucherSpent`(두 차감액), `VoucherReturned`, `BudgetReturned` | 일치 | 반납 시험 `testReferenceVoucherUseAndT27Return`. 미배정 예산 360,000원 반납은 기준 시나리오 밖(별도 호출). 반납 대상은 구청 반납 지갑. |

### 5.6 은행 간 결제

| 요구사항 ID | 요구사항(한 줄) | 처리 위치 | 컨트랙트 함수(호출 역할) | 이벤트 또는 조회 | 상태 | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| BANK-01 | 은행 A 예금토큰 상환 | 온체인 | `InterbankSettlement.pay` 안에서 `settlementBurn` 호출 | `InterbankSent`, `Transfer`(지급 토큰, to = 0) | 다름 | 코드에서 "상환"(`redeem`)은 고객이 자기 토큰을 은행에 돌려주는 별개 동작이다. 설계서의 A 상환 단계는 코드에서 소각이다. 용어를 맞춰야 한다. |
| BANK-02 | 기관용 디지털화폐 A→B 이전 | 온체인 | `pay` 안에서 `MockWholesaleCBDC.settle` | `Transfer`(기관용 디지털화폐) | 일치 | 외부에서 직접 호출 불가. 준비금은 중앙은행 역할의 `issueWholesale`로만 늘린다. |
| BANK-03 | 은행 B 업체 토큰 발행 | 온체인 | `pay` 안에서 `settlementMint` | `InterbankReceived`, `Transfer`(from = 0) | 일치 | 일반 `issue`와 다른 경로. |
| BANK-04 | 세 단계 단일 거래·실패 시 롤백 | 온체인 | `InterbankSettlement.pay`(지급 고객, 실제로는 `executePayment` 안에서 건물 공용 지갑) | `InterbankSettled`; 세 `Transfer`가 같은 tx | 일치 | 시험 `testT22CrossBankThreeLegEventsAndRedemption`, `testT23FailingPayeeLegRollsBackAllThree`. 은행이 따로 시작하는 `settleAcrossBanks`는 없다. |
| BANK-05 | 무권한 발행·미등록 수취 지갑 거부 | 온체인 | `issue`, `issueWholesale`, `transfer` 검사 | 이벤트 없음 | 일치 | 시험 `testT17NonBankCannotMint`, `testT29NonCentralBankWholesaleMint`, `testT24UnregisteredTransfer`, `testAllowlistedButUnregisteredCustomerRefused`. |

### 5.7 원장·감사

| 요구사항 ID | 요구사항(한 줄) | 처리 위치 | 컨트랙트 함수(호출 역할) | 이벤트 또는 조회 | 상태 | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| AUD-01 | 주민 재원별 입출금·잔액·근거 열람 | 양쪽 | 읽기 전용 | `SettlementConverted`, `PaymentExecuted`, `VoucherIssued`, `VoucherSpent`, `VoucherReturned`; `balanceOf`, `voucherBalance`, `budget` | 부분 | "재원별" 이벤트 이름이 없다. 주차 수익 입출금은 `Transfer`와 `PaymentExecuted(source)`로, 지원금은 발행자 이벤트로 합쳐야 한다. 지급원(`PaymentSource`)은 요청의 `source`에 있다. |
| AUD-02 | 모든 거래에 TX Hash·탐색기 링크 | 체인 밖 | 없음 | 영수증의 `transactionHash`를 읽고 [TEAM-GUIDE.md](TEAM-GUIDE.md)의 탐색기에 연결한다. | 일치 | 이벤트에는 tx 해시가 없으므로 인덱서가 로그의 `transactionHash`를 저장한다. |
| AUD-03 | 거부 사유코드·잔액 불변 표시 | 양쪽 | `precheckRequest`, `precheckExecution`, `precheckApproval`, `precheckSpend`(읽기) | 사전 점검은 `bytes4` selector 반환. 로그는 없음 | 부분 | 되돌린 거래는 이벤트가 없다. 사유는 selector를 `INTERFACE.md`의 사유 코드 표로 바꿔 DB에 남긴다. 사유 코드가 없는 오류가 많다(서로 다른 곳 4번). |
| AUD-04 | 데이터 출처(체인/DB) 표시 | 체인 밖 | 없음 | 없음 | 없음 | 화면·API가 값마다 출처 필드를 가진다. |
| AUD-05 | 이벤트·DB 불일치 알림 | 체인 밖 | 없음 | 모든 이벤트와 `block`/`logIndex` | 없음 | 인덱서 커서와 잔액 대사는 백엔드 책임. |
| AUD-06 | 차량번호·주민 개인정보 온체인 배제 | 양쪽 | 해당 입력 인자 없음 | 체인 저장 필드는 금액·주소·해시·bytes32 코드뿐 | 일치 | `openingTerms`는 해시. 주민 주소와 개인 신원의 연결표는 DB에 둔다. |

## 데이터 모델 대응

체인의 건물 식별자는 없다. 건물 = `SettlementVault` 주소(여기에 연결된 `BuildingGovernance`)이며, 한 `VoucherIssuer`가 여러 건물 공용 지갑을 받을 수 있는 구조다(`registeredVault`, `enrollment(address)`). 현재 배포는 건물 1개다.

| 설계서 영역·필드(6.1) | 컨트랙트 대응 | 체인 안 / 밖 | 비고 |
| --- | --- | --- | --- |
| `buildings.buildingId` | 없음 | 밖 | 건물 공용 지갑 주소에 백엔드가 번호를 붙인다. |
| `buildings.ownerRole`, `users`, `roles` | 고정 주소: `representative()`, `owners(address)`, `platform()`, `bank()`, `district()`, `operator()` | 양쪽 | 권한 소스는 체인 주소. 로그인 사용자와의 연결은 DB. |
| `wallets.walletAddress` | `registered(customer)`, `customerBank`, `settlementOnly(address)`, `voucherFunder(address)` | 양쪽 | 등록 여부는 체인이 정본. |
| `parking_usages`, `payments`, `prepaid_ledger`, `refunds` 및 `usageId`, `paymentId`, `refundId`, `paymentStatus` | 없음 | 밖 | 체인에 올리지 않는다(AUD-06, NFR-05). |
| `monthly_settlements.settlementId` | `getSettlement(bytes32)` | 양쪽 | `bytes32` id. 체인이 정본인 값: 존재 여부, `converted`. |
| `monthly_settlements.buildingAmount` | `Settlement.buildingShare` | 양쪽 | 제출값이 체인 정본. 전환 금액과 같아야 한다. |
| `monthly_settlements.period` | 없음 | 밖 | 체인에 정산 기간이 없다. |
| `monthly_settlements.state` | `converted`, `exists`로 일부 | 양쪽 | 상태 대응 절 참조. |
| `settlement_lines` | 없음 | 밖 | 수수료·60:40 명세는 DB. |
| `fund_accounts.fundType` | 지급원 `PaymentSource` 0 = `ParkingRevenue`, 1 = `Voucher`; 프로그램 번호 0 = 운영보전금, 1 = 과태료 인센티브 | 양쪽 | 버킷 3개가 아니라 (일반 예금토큰 잔액, 프로그램 0 잔액, 프로그램 1 잔액) 세 곳. 정본 조회: `MockDepositToken.balanceOf(vault)`, `VoucherIssuer.voucherBalance(building, program)`, 미배정 예산 `budget(program)`. |
| `spending_requests.requestId` | `uint256`, `nextRequestId()`는 1부터 증가, `getRequest(id)` | 양쪽 | 요청 본문은 불변. 필드: `amount`, `recipient`, `purpose`, `source`, `createdPeriod`, `approvalCount`, `serviceConfirmed`, `paid`. 체인이 정본. |
| `spending_requests.voucherId` | 없음 | 밖 | 지원금은 개별 id 없이 (건물, 프로그램) 잔액. |
| `proposals.proposalId` | `uint256`, `nextProposalId()` 1부터, `proposals(id)` | 양쪽 | 필드: `deadline`, `votes`, `yesCount`, `yesWeight`, `supportMode`, `openingTerms`, `closed`, `passed`. |
| `proposals.policyVersion` | `activePolicy()` = 활성 안건 id, `PolicyActivated(proposalId, previousPolicy)`, 지급 이벤트의 `policyId` | 양쪽 | 정책 버전 = 안건 id. 정본은 체인. |
| `approvals.approvalHash` | 없음. 주민별 `approved(requestId, resident)`, `voted(proposalId, owner)`, `approvalCount` | 양쪽 | 증빙 해시는 코드에 없다. 필요하면 DB에서 서명·증빙 파일 해시를 보관. |
| `grant_applications` | `application(address)`, `enrollment(address)`, `getClaim(building, program, period)`, `SupportApplied`, `BuildingEnrolled`, `MonthRecorded` | 양쪽 | 청구 키는 (건물, 프로그램, `period` YYYYMM). 보류·거절 사유는 `bytes32 reason`. |
| `chain_transactions.txHash`, `blockNumber` | 없음(영수증) | 밖 | 인덱서가 저장. |
| `chain_transactions.chainId` | 91342 | 밖 | 배포 기록에 있다. |
| `audit_logs.reasonCode` | 없음. 사전 점검의 `bytes4` 또는 revert selector | 밖 | 사유 코드로 바꾸는 표는 `INTERFACE.md`. |

체인이 정본인 값: 일반 예금토큰 잔액과 누적값(`cumulativeConverted`, `cumulativeRedeemed`, `cumulativeSent`, `cumulativeReceived`), 기관용 디지털화폐 잔액, 지원금 잔액·예산·누계(`cumulativeIssued`, `cumulativeSpent`, `cumulativeReturned`, `cumulativeBudgetReturned`), 요청·청구·안건 상태, 월 지급 누계 `paidByPeriod`, 시연 시계. 체인 밖에만 있는 값: 결제·환불·선충전, PG·60:40 명세, 정산 기간, 증빙 파일, 사용자·건물 번호, 거부 사유 기록, 인덱서 커서.

## 상태 대응

| 설계서 상태(6.2·A.7) | 컨트랙트 값 | 대응 | 비고 |
| --- | --- | --- | --- |
| 결제 `PENDING` → `COLLECTED` / `FAILED` | 없음 | 체인 밖 | DB 상태. |
| 환불 `REQUESTED` → `APPROVED` → `PROCESSING` → `REFUNDED` / `FAILED` | 없음 | 체인 밖 | 환불은 코드에 없다. |
| 정산 `DRAFT` | 없음 | 체인 밖 | `submitSettlement` 전. |
| 정산 `CONFIRMED` | `getSettlement(id).exists = true`, `converted = false` | 일치(조건 추론) | 제출 완료와 같은 뜻으로 쓸지 백엔드가 정한다. 체인에는 이 이름이 없다. |
| 정산 `TRANSFERRED` | 없음 | 체인 밖 | 건물 계좌 입금 확인은 DB·은행 A가 `recordDeposit`을 부를 때가 체인 쪽 기록. 전환 전 입금만 따로 보려면 `depositRecorded(referenceId)`, `depositBalance(customer)`. |
| 정산 `TOKENIZED` | `converted = true`, `SettlementConverted` | 일치 | `convertSettlement`가 입금 기록과 전환을 한 번에 한다. 둘 사이 상태는 체인에 없다. |
| 지원금 `SUBMITTED` | `ClaimStatus.Recorded`(1) | 일치 | 플랫폼 제출 후 구청 심사 전. `Missing`(0)은 기록 없음. |
| 지원금 `APPROVED` | `ClaimStatus.Approved`(4) | 일치 | 은행 발행 전. |
| 지원금 `HELD` | `ClaimStatus.Held`(2) | 일치 | 재심사 가능. |
| 지원금 `REJECTED` | `ClaimStatus.Rejected`(3) | 일치 | 최종. |
| 설계서에 없음 | `ClaimStatus.Issued`(5) | 코드에만 있음 | 지원금 배정 완료. 설계서 지원금 상태에 추가해야 한다. |
| 지출 `REQUESTED` | `Status.AwaitingApproval`(0) | 일치 | `requestStatus(id)`. |
| 지출 `VERIFIED` | `Status.Ready`(1) | 부분 | `Ready`는 서비스 확인·필요 승인 수·현재 수취인만 뜻한다. 월 한도, 잔액, 구청 조건은 포함하지 않으므로 지급 성공이 아니다. |
| 지출 `EXECUTING` | 없음 | 체인 밖 | 트랜잭션 제출~영수증 사이는 백엔드 상태. |
| 지출 `PAID` | `Status.Paid`(2) | 일치 | `PaymentExecuted`. |
| 지출 `REJECTED` | 없음 | 없음 | 거부된 지급은 요청이 `AwaitingApproval`/`Ready`로 남는다. 거부 상태는 백엔드가 만든다. |
| 온체인 거래 `CREATED`/`SUBMITTED`/`CONFIRMED`/`REVERTED` | 없음 | 체인 밖 | 영수증 `status`로 판단. |
| 안건 상태(설계서 6.2에는 없음) | enum 없음. `proposals(id)`의 `closed`, `passed`, `deadline` | 파생 | 열림 = `closed`가 false. 마감 가능 = 시계 ≥ `deadline` 또는 전원 투표. 가결 = `passed`. |
| 지원 모드(설계서에는 없음) | `SupportMode`: `None`=0, `OperatingSubsidy`=1, `FacilityImprovement`=2 | 코드에만 있음 | 시설 개선은 기록만 되고 지급 기능은 없다. |

## 테스트 대응

### 7.1 컨트랙트 필수 테스트(T22~T29)

| 설계서 ID | 컨트랙트 시험(파일, 함수) | 상태 | 비고 |
| --- | --- | --- | --- |
| T22 | `test/Money.t.sol`, `testT22CrossBankThreeLegEventsAndRedemption` | 일치 | 한 호출에서 세 `Transfer`와 `InterbankSettled`를 확인. 설계서의 "동일 거래 해시"는 한 호출 안의 로그로 검증(해시 자체를 비교하는 시험은 아님). 실제 해시는 11-15 증거 배포 기록인 `deployments/giwa-sepolia.json`의 `executePayment` 거래에 있다. |
| T23 | `test/Money.t.sol`, `testT23FailingPayeeLegRollsBackAllThree` | 일치 | `testInsufficientWholesaleRollsBack`, `test/Vault.t.sol`의 `testInsufficientWholesaleAtomic`도 같은 취지. |
| T24 | `test/Money.t.sol`, `testT24UnregisteredTransfer` | 일치 | |
| T25 | `test/VoucherPayment.t.sol`, `testT15_T25OutsideScopeWithResidentApprovalsRefused` | 일치 | 코드의 T15와 설계서 T25가 같은 시험이다. |
| T26 | `test/VoucherPayment.t.sol`, `testT26AllowedScopeDoesNotReplaceResidentApprovals` | 일치 | |
| T27 | `test/VoucherPayment.t.sol`, `testReferenceVoucherUseAndT27Return` | 일치 | 20,000원 반납과 이후 요청 거절 확인. |
| T28 | `test/VoucherClaims.t.sol`, `testT14T28EightyPercentApprovedIssues40000` | 일치 | |
| T29 | `test/Money.t.sol`, `testT29NonCentralBankWholesaleMint` | 일치 | |

### 7.2 결제·환불 보완 테스트(T30~T36)

T30~T36 전부 컨트랙트 시험이 없다. 이유: 후불·선충전·환불·정산 조정은 체인 밖 기능이고 `docs/INTERFACE.md`가 선불 잠금과 환불이 없다고 밝힌다. 백엔드 시험(`pytest` 등)으로 따로 만들어야 한다. T35, T36의 정산 전 환불은 `submitSettlement`에 넣는 금액에 영향을 준다. 제출 뒤 정정 함수가 없으므로 제출 전 대사가 중요하다.

### 설계서에 없지만 코드에 있는 시험 번호(참고)

| 코드 시험 ID | 함수 | 설계서에 대응 없음 |
| --- | --- | --- |
| T01 | `testT01NonOwnerCannotVote` (`test/Governance.t.sol`) | AUTH-04 근거로 연결 가능 |
| T02 | `testT02OwnerCannotVoteTwice` | 같음 |
| T03 | `testT03HalfHeadcountFails`, `testT03FailedQuorumBlocksPayment` | GOV-02 근거(과반 초과 규칙) |
| T04 | `test/Scenario.t.sol`, `testT04ReferenceScenario` | 장면 2 |
| T05 | `test/Vault.t.sol`, `testT05UnregisteredRecipient` | 장면 2의 "미등록 업체 지급 거부". 시험 금액은 1원이며 50,000원이 아니다. 기준 시나리오 스크립트에도 이 거부는 없다. |
| T06 | `testT06DuplicateSettlement` | SET-03 |
| T11~T14, T16, T17, T18 | 지원금·은행 시험 | SUB-01~03, BANK-05 |

### 장면 0~6 대응

기준 문서의 장면 0~6은 다음과 같이 대응한다. 장면 0(세 계층과 참여 지갑)은 `Deploy.run`의 배포 34건이다. 장면 1(주민 투표)은 11-15 증거 배포 기록인 `docs/DEPLOYMENT.md`의 시나리오 거래 1~11번, 장면 2(주차 수익)는 12~19번, 장면 3(운영보전금)은 32~36번, 장면 4(과태료 인센티브)는 37~41번, 장면 5(지원금 사용과 반납)는 42~56번이다. 20~31번은 장면 3 앞의 준비(구청 입금, 예산 충전, 가입)다. 장면 6(기록과 조회)은 거래가 아니라 읽기 화면이다. 장면 3의 보류와 장면 4의 반려는 승인 시도가 되돌려지는 대신 `holdClaim`, `rejectClaim` 기록 거래로 남고, 장면 2와 5의 지급 거부는 사전 점검 결과로만 확인된다.

## 화면별 호출

모든 쓰기는 백엔드 작업 큐가 해당 역할 키로 서명한다. 이 표는 이전 두 은행 배치 기준이라 키 이름을 `deployments/giwa-sepolia-integration-1117.json`의 `roles`에서 읽는다. 다섯 은행 전환 뒤에는 `deployments/giwa-sepolia-5bank-integration.json`의 `roles`와 아래 [백엔드가 먼저 할 일](#백엔드가-먼저-할-일) 2번의 서명 배정을 따른다. 읽기는 키가 필요 없다.

| 설계서 4장 주체·메뉴 | 백엔드가 보내는 호출(서명 키) | 필요한 읽기 호출 |
| --- | --- | --- |
| 건물 대표: 주차 운영·공동금고·지출 요청·규칙 | `BuildingGovernance.propose`, `SettlementVault.requestPayment(amount, recipient, purpose, source)`(representative) | `activePolicy`, `rule`, `isRecipient`, `proposals`, `getRequest`, `requestStatus`, `paidByPeriod`, `precheckRequest(caller, amount, recipient, purpose, source)` |
| 플랫폼(설계서의 서비스 업무 운영): 월말 정산, 개방·사용 실적 제출 | `SettlementVault.submitSettlement`, `VoucherIssuer.submitRecord`(platform) | `getSettlement`, `getClaim` |
| 월말 정산 화면 | 위 제출 + 은행 A의 `MockDepositToken.convertSettlement(vault, id, amount)`(bankA) | `getSettlement`, `depositRecorded`, `cumulativeConverted` |
| 은행 A/B: 전환·발행·상환·은행 간 결제 | `registerCustomer`, `recordDeposit`, `issue`, `convertSettlement`(bankA 또는 bankB). 지급 실행 `executePayment`(bankA). `issueClaim`(bankA) | `depositBalance`, `registered`, `customerBank`, `InterbankSettled`, `Transfer` 로그 |
| 중앙은행 역할: 기관용 디지털화폐·은행별 결제잔액 | `registerBank`, `issueWholesale`(centralBank) | `MockWholesaleCBDC.balanceOf(bank)`, `banks`, `totalSupply` |
| 구청: 운영보전금·인센티브 심사·승인·반려 | `fundBudget`(exact allowance 필요: 먼저 일반 예금토큰 `approve`), `enroll`, `approveClaim`, `holdClaim`, `rejectClaim`(district). 반납 `returnExpired`, `returnBudgetExpired`(누구나) | `precheckApproval(caller, building, program, period)`, `getClaim`, `budget(program)`, `voucherBalance`, `outstanding`, `enrollment`, `expiry` |
| 안건·규칙·지출(승인 주민) | `vote`, `confirmService`, `approvePayment`(owner1~8) | `proposals`, `voted`, `approved`, `requestStatus`, `precheckExecution(caller, id)` |
| 주민 열람 | 쓰기 없음 | 이벤트와 아래 잔액 조회 전체 |
| 시연 운영: 시연 시간·해시 | `DemoClock.advance`(operator) | `timestamp()`, `period()` |
| 도색 업체·청소 업체·렌탈 업체: 본인 입금 조회 | 필요 시 `redeem`(해당 업체 키) | `balanceOf`, `depositBalance` |
| 인프라 지원 주체(설계서 4장, 컨트랙트에 역할 없음) | 없음 | 모든 이벤트·조회. 체인 키 없음. |

메뉴별 보충:

- 운영 현황: 승인·거부 건수에서 거부는 체인에 없으므로 DB 집계를 쓴다.
- 공동금고 화면의 잔액: 일반 예금토큰은 은행 A `MockDepositToken.balanceOf(건물 공용 지갑)`. 지원금은 `VoucherIssuer.voucherBalance(building, program)`(program 0 운영보전금, 1 과태료 인센티브). 미배정 예산은 `budget(program)`. 업체가 받은 돈은 은행 B 일반 예금토큰 `balanceOf`.
- 사전 점검(읽기 전용, 로그 없음): `precheckRequest`, `precheckExecution`, `precheckApproval`, `precheckSpend`. 결과가 `0x00000000`이면 통과. 점검 뒤 상태가 바뀔 수 있어 실행 성공을 보장하지 않는다. 결과는 백엔드가 기록해야 화면에 남는다.
- 공공지원 화면의 허용 범위·사용 기한: `allowedScope`, `expiry`. 반납 지갑: `returnWallet()`.
- 은행 간 결제 화면의 같은 해시: 한 `executePayment` 거래 안에 `InterbankSettled`와 세 `Transfer`가 같이 나온다.

## 서로 다른 곳과 결정할 것

1. 재원 세 개를 어디에 보관하는가. 설계서 2.2 표와 1.1 4~5단계는 `SettlementVault`가 세 버킷(`PARKING_REVENUE` 포함)을 갖는다고 쓴다. 코드는 `SettlementVault`가 주차 수익 일반 예금토큰만 갖고, 운영보전금·과태료 인센티브는 `VoucherIssuer`가 같은 은행 A 토큰을 공동 보관하며 (건물, 프로그램) 잔액으로 나눠 센다(`voucherBalance`, `budget`). 설계서의 `fundType`이나 버킷 적립 이벤트(`FundCredited`)는 없다. 영향: 잔액 화면과 NFR-02(기초+입금−지급−반납=기말) 대사식이 세 곳을 합쳐야 한다. (제안) 설계서 2.2의 책임표를 코드 기준으로 고치고, 백엔드는 `fund_accounts`를 세 가지 읽기로 채운다.
2. 자동 지급인가, 요청·승인·실행인가. 설계서 8장은 "금고 조건부 지급 유지"라고 쓰고 A.3은 워커가 제출해야 한다고 쓴다. 코드는 `requestPayment` → `confirmService` → `approvePayment` → `executePayment`이며 마지막은 건물 공용 지갑 은행(은행 A)만 호출한다. 실행 타임아웃과 예약이 없고(열린 요청은 잔액·한도를 예약하지 않는다) 요청이 두 건이면 두 번째가 실행 때 거절될 수 있다(`testSecondOpenRequestRefusedAtExecution`). 설계서 상태 `VERIFIED`는 코드 `Ready`와 뜻이 다르다. (제안) 설계서 상태표를 코드 3값과 백엔드 보조 상태로 다시 쓰고, `Ready`가 된 요청을 은행 A 워커가 `precheckExecution` 확인 후 실행한다.
3. 은행 전환을 누가 시작하는가. 설계서 SET-04와 A.4 `POST /tokenizations`는 입금 확인 뒤 은행 A가 전환한다. 코드는 플랫폼이 `submitSettlement`로 정산 id·건물 몫을 올리고, 은행 A가 `convertSettlement`(입금 기록 포함, 같은 id)를 호출한다. 은행 A 키가 호출하므로 설계서와 같은 방향이다. 입금 증빙은 체인이 검증하지 않는다. (제안) 백엔드는 입금 대사 완료 후에만 은행 A 작업을 만들고, 금액은 `getSettlement(id).buildingShare`와 같게 한다.
4. 거부를 어떻게 기록하는가. 설계서 AUD-03과 A.7은 사유코드와 잔액 불변 표시를 요구하고 "별도 거부기록 거래가 필요하면 설계"라고 열어 두었다. 코드는 되돌림에 이벤트도 상태도 남기지 않으며 거부 기록용 거래가 없다. 사전 점검은 `bytes4`를 돌려주지만 로그가 없다. 사유 코드가 있는 오류는 `INTERFACE.md` 표의 일부뿐이고, 나머지 오류(`InvalidTime`, 투표·지원금 계열)는 화면 코드가 제안 상태다. (제안) 백엔드가 `executePayment` 전에 사전 점검을 하고, selector, 요청 id, 점검 시각, 시연 시계 값, 점검 전후 잔액을 DB에 저장한다. 실제로 되돌려진 거래는 해시와 revert selector를 저장한다. 제안 사유 코드는 3개 팀이 합의하기 전까지 임시로 쓴다.
5. 주민 역할(열람 대 승인). 설계서 4장은 열람 주민과 승인 주민을 분리하고 "충돌 해결 필요"로 두었다. 코드의 `owners`는 배포 때 고정된 주민(투표·서비스 확인·승인 가능)이다. 열람 전용은 체인에 개념이 없다. (제안) 열람 주민은 백엔드 RBAC만으로 처리하고, 승인 주민 = `owners` 주소 8개로 매핑한다. 주민 교체는 코드로 불가능하므로 시연 범위 밖으로 문서화한다.
6. 승인 기준(투표와 지급). 설계서는 가결 기준을 적지 않고 지급은 "주민 2인 승인"이라고 쓴다(1.2, GOV-04). 코드는 투표에서 전체 인원과 전체 가중치 각각 절반 초과(8명 중 4명은 부결, `testT03HalfHeadcountFails`), 지급은 목적별 `approvalsRequired`(기준 시나리오 2)에 더해 서비스 확인 1건이다. (제안) 설계서에 위 두 기준을 명시하고 "2인"을 정책값으로 적는다. 승인 수는 정책마다 다를 수 있으므로 화면은 `rule(purpose)`에서 읽는다.
7. 선충전·환불·에스크로. 설계서 3.1은 예약별 온체인 에스크로를 기본 시연에서 제외하고 5.2·T30~T36은 체인 밖으로 둔다. 코드도 선불 잠금과 환불이 없다고 밝힌다. 이 항목은 양쪽이 일치하며 구현 책임이 백엔드에 있다. 단, 정산 후 환불을 차기 정산으로 조정하려면 `submitSettlement` 금액에 반영해야 하고 제출 후 정정이 없다. (제안) 정산 제출 전 확정 단계를 DB에 둔다(`DRAFT` → `CONFIRMED`).
8. 수수료율과 배분. 설계서 8장·A.8은 93,120원 대 92,160원(PG 4%)을 미결로 둔다. 코드는 계산하지 않고 `buildingShare`만 받으며 기준 시나리오는 93,120원이다. 영향: 배포된 시나리오 거래와 장면 금액이 93,120원에 맞춰져 있다. 금액을 92,160원으로 바꾸면 청소 업체 80,000원 지급 후 잔액이 12,160원이 되고 `Scenario.run` 값(13,120원)이 달라진다. (제안) 설계서 지시대로 원문 93,120원을 유지하고, 계산식 확정은 백엔드 정산 모듈에서 처리한다.
9. 예금토큰이 하나인가 은행마다인가. 설계서 2.2는 "MockDepositToken A/B"로 은행별이다. 코드도 `MockDepositToken`을 은행 A, 은행 B로 두 번 배포했다. 일치. 다만 설계서 A.5 `mint`/`burn`/`redeem`은 코드와 다르다: 발행은 `recordDeposit` 후 `issue`(은행), 소각은 `redeem`(고객) 또는 `settlementBurn`(정산 계약 전용). (제안) 백엔드 API 이름은 코드 함수에 맞추고 설계서 A.5 표를 갱신한다.
10. 정산·요청 id와 멱등. 설계서 NFR-01과 A.7은 정산·지급·환불 id 중복 처리 방지를 요구한다. 코드: 정산 id는 `bytes32`(중복은 `DuplicateSettlement`), 입금 참조도 `bytes32`(`DuplicateDeposit`), 요청 id와 안건 id는 1부터 증가하는 `uint256`이라 호출자가 정할 수 없다. 설계서의 `ST-2026-10-001` 같은 문자열은 UTF-8 바이트를 왼쪽부터 채우고 오른쪽을 0으로 채운 `bytes32`로 넣는다(Solidity의 `bytes32("ST-2026-10-001")`과 같다). 시험과 테스트넷 배포가 이 규칙을 썼고, 해시는 쓰지 않았다. 요청 id는 거래가 확정된 뒤 `PaymentRequested`로만 알 수 있어, 재전송 방지는 백엔드가 자체 작업 id로 하고 `nextRequestId`를 신뢰하지 않아야 한다. (제안) 정산 id는 UTF-8 `bytes32`로 고정(32바이트 이하)하고 변환 함수를 백엔드와 프런트가 공유한다. 요청 작업은 (건물, 목적, 수취인, 금액, 내부 작업 id)를 DB에 먼저 쓰고, 영수증 확인 전 재서명하지 않는다.
11. 시간. 설계서 A.7은 시연 시계만 바꾸고 블록체인 실제 시간 권한은 없다고 쓴다. 코드는 `DemoClock`이 모든 판단의 기준이고 월은 UTC+9 `YYYYMM`, 시연 운영만 앞으로 이동한다. 지급·투표 함수에 날짜 인자가 없다. 영향: 서버 시간으로 사용 기한·월 한도·투표 마감을 계산하면 틀린다. 사용 기한은 그 시각까지는 사용 가능하고 그보다 뒤면 종료다. (제안) 사용 기한·마감·월 구분은 모두 `DemoClock.timestamp()`와 `period()`로 계산하고 서버 시간은 로그 용도로만 쓴다. 시계 이동은 반드시 `advance`의 이벤트로 DB에 남긴다.
12. 인덱서에 요구하는 것과 실제 이벤트. 설계서 A.5 이벤트 이름 중 `RuleRegistered`만 코드에도 같은 이름으로 있다. `FundCredited`, `DisbursementExecuted`, `VoucherReclaimed`는 각각 `SettlementConverted`(`Transfer`와 함께), `PaymentExecuted`, `VoucherReturned`로 대체한다. 이벤트에 없는 것: 거부, tx 해시(로그 메타에서 얻음), 재원 구분 라벨, 정산 기간. 인덱서가 읽어야 할 것은 아래 "백엔드가 먼저 할 일" 3번에 정리했다. (제안) 인덱서는 컨트랙트 주소별 필터와 `block`/`logIndex` 커서로 모든 이벤트를 저장하고, 화면의 재원별 내역은 DB 뷰로 합친다.
13. 설계서 이름과 용어. 설계서 A.5 이름 전부와 설계서의 `Vault`, `Voucher`는 코드 `SettlementVault`, `VoucherIssuer`다. 설계서의 "상환"은 코드의 "소각 경로"와 "`redeem`"을 모두 가리켜 혼동된다. (제안) 설계서 용어집에 코드 이름을 한 줄씩 추가한다.
14. 요구사항에 없는 코드 기능. 건물 대표의 `propose`로 정책 전체가 교체되며 이전 정책의 수취인은 사라진다. 요청은 만든 뒤 정책이 바뀌면 실행 때 새 정책으로 검사한다. 구청의 `fundBudget`은 정확한 금액의 allowance 승인을 먼저 요구한다. 설계서에 없는 선행 호출이므로 화면 흐름에 두 단계(`approve` → `fundBudget`)를 넣어야 한다.

## 백엔드가 먼저 할 일

1. 배포 파일에서 `chainId`, 11개 `contracts` 주소, 25개 `roles` 주소를 읽고 ABI 7개(`DemoClock`, `MockDepositToken`, `MockWholesaleCBDC`, `InterbankSettlement`, `BuildingGovernance`, `SettlementVault`, `VoucherIssuer`)를 설정한다. 각 은행의 토큰 주소에 같은 `MockDepositToken` ABI를 연결한다. [팀 가이드의 다섯 은행 전환 항목](TEAM-GUIDE.md#다섯-은행-배치에서-백엔드가-바꿀-곳)
2. 서명 큐에서 `convertSettlement`·주차 수익의 `executePayment`는 `bankH`, `issueClaim`·지원금의 `executePayment`는 `bankA`에 배정한다. `registerCustomer`는 청소·렌탈에 `bankB`, 도색에 `bankC`, 조명에 `bankD`를 쓴다. `submitSettlement`는 `platform`, `propose`·`recordAgreement`·`requestPayment`는 `representative`, `confirmService`·`approvePayment`는 `owner1~8`, `approveClaim`·`holdClaim`·`rejectClaim`·`fundBudget`은 `district`, `advance`는 `operator`에 배정한다. `lightingVendor`는 은행 D의 고객 신청에 서명한다.
3. 이벤트 인덱서는 컨트랙트별 이벤트(`SettlementSubmitted`, `SettlementConverted`, `PaymentRequested`, `ServiceConfirmed`, `PaymentApproved`, `PaymentExecuted`, `AgreementRecorded`, `VoteCast`, `ProposalClosedEvent`, `PolicyActivated`, `MonthRecorded`, `ClaimApproved`, `ClaimHeld`, `ClaimRejected`, `VoucherIssued`, `VoucherSpent`, `VoucherReturned`, `BudgetReturned`, `InterbankSettled`, `ClockAdvanced`)를 `block`/`logIndex` 커서로 저장하고 tx 해시를 함께 기록한다.
4. 시계 기준: `DemoClock.timestamp()`와 `period()`를 모든 마감·사용 기한·월 한도 계산의 기준으로 쓰고, `ClockAdvanced`를 저장한다. 서버 시간은 쓰지 않는다.
5. 사전 점검 기록: 쓰기 전에 `precheckRequest`, `precheckExecution`, `precheckApproval`, `precheckSpend`를 호출해 `bytes4` 결과와 사유 코드를 DB에 저장한다(AUD-03). 되돌려진 거래는 revert selector를 ABI 오류 정의로 해석해 저장한다.
6. 잔액 조회 어댑터는 고객별 은행 H·A·B·C·D 토큰의 `balanceOf`, 지원금의 `VoucherIssuer.voucherBalance(building, program)`와 `budget(program)`, 기관용 디지털화폐의 `MockWholesaleCBDC.balanceOf(bank)`를 조회한다.
7. 정산 모듈은 오프체인 계산 결과를 `bytes32` 정산 id와 건물 몫으로 만들어 `submitSettlement`(`platform`)를 호출하고, 입금 대사 후 `convertSettlement`(`bankH`)를 호출한다. 두 호출 모두 `getSettlement(id)`로 중복을 먼저 확인한다.
8. 지급 흐름은 `requestPayment`(`representative`) → `confirmService`와 `approvePayment`(`owner1~8`) → `requestStatus(id)`가 `Ready`이면 `precheckExecution` → `executePayment` 순이다. 주차 수익은 `bankH`, 지원금은 `bankA`를 사전 점검의 `caller`와 실행 서명자로 사용한다. 영수증 확인 뒤 지급 완료로 표시한다.
9. 지원금 흐름: `approve`(구청 일반 예금토큰, 정확한 금액) → `fundBudget`(`district`), `applyForSupport`(건물 공용 지갑) → `enroll`(`district`), `submitRecord`(`platform`) → `approveClaim`/`holdClaim`/`rejectClaim`(`district`) → `issueClaim`(`bankA`). 사용 기한 뒤 `returnExpired`, `returnBudgetExpired`.
10. 체인 밖 모듈과 용어 정리: 결제·선충전·환불·정산 조정 DB 원장과 T30~T36 시험을 만들고, 설계서 A.5 이름과 상태표(지출 상태, 지원금에 `Issued` 추가)를 코드 기준으로 바꾸는 변경 요청을 설계 담당과 합의한다.
