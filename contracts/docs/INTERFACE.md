# 계약 인터페이스

모든 돈, 상품과 참여자는 가상이다. 이 코드는 공동주택 주차 수익을 지급하는 모의 시연이며 실제 금융상품이 아니다. 금액은 정수 원이고 두 종류 토큰 모두 소수점 자릿수가 0이다.

공공자금은 `GrantIssuer`가 보관하고 조건부 지원금 장부에 배정한다. 서비스 계층은 `BuildingGovernance`와 `SettlementVault`, 은행별 예금 계층은 각 은행의 `MockDepositToken`, 기관용 디지털화폐 계층은 `MockWholesaleCBDC`다. `InterbankSettlement`가 은행 간 세 단계를 한 트랜잭션으로 묶는다. `DemoClock`만 모든 시간 판단의 기준이며 월은 UTC+9 달력의 `YYYYMM`이다. 지급과 투표 함수에는 호출자가 주장하는 날짜 인자가 없다.

## 역할과 권한

| 역할 | 허용된 호출 | 제한 |
| --- | --- | --- |
| 배포자 | 계약 생성, `InterbankSettlement.registerToken`, `MockWholesaleCBDC.wireSettlement`, 각 `MockDepositToken.wireSettlement`, `BuildingGovernance.bindVault`, `GrantIssuer.wireVault`, `SettlementVault.wireGrantIssuer`, `SettlementVault.wireGrantIssuerWithParkingScope` | 은행별 토큰이나 건물 공용 지갑을 추가할 수 있지만, 이미 정한 연결은 교체하거나 제거할 수 없다. 건물 공용 지갑 등록은 배포자를 신뢰한다. 운영 중 지급 규칙을 변경하거나 자금을 이동하는 권한은 없다. |
| 중앙은행 역할 | `registerBank`, `issueWholesale` | 등록된 은행에 기관용 디지털화폐를 발행한다. 소각·일반 전송 권한은 없다. |
| 은행 H, 은행 A, 은행 B, 은행 C, 은행 D | 자기 토큰의 `registerCustomer`, `recordDeposit`, `issue`, `convertSettlement`, `setIssuanceHold` | 신청한 고객만 영구 등록한다. 기록된 미전환 예금을 넘어 발행할 수 없다. 건물 공용 지갑은 일반 발행·입금 기록 경로를 쓸 수 없다. 시연 시 자기 토큰의 타행 수취 발행을 정지하거나 재개할 수 있다. |
| 건물 공용 지갑 은행(기준 배치의 은행 H) | 위 은행 기능과 주차 수익 요청의 `executePayment` | 확인·승인·현재 정책·현재 월 한도·잔액 검사를 우회할 수 없다. |
| 플랫폼(공유주차 운영사) | `submitSettlement` | 정산 id와 건물 몫만 제출한다. 수수료·배분 계산은 계약 밖에서 한다. |
| 건물 대표 | `propose`, `recordAgreement`, `requestPayment` | 합의 결과는 인원과 가중치 모두 과반일 때 가결된다. 서비스 확인·승인은 주민 역할이다. |
| 주민(구분소유자) | `vote`, `confirmService`, `approvePayment` | 제안별 한 표, 요청별 한 번의 승인이다. 확인자는 승인도 할 수 있다. |
| 시연 운영 | `DemoClock.advance` | 시간만 앞으로 이동한다. 다른 역할과 겸임하지 않으며 지급·투표 권한은 없다. |
| 고객·업체 | 자기 토큰의 `applyToBank`, `applyAsVault`, `redeem`, `transfer`, `approve`, `transferFrom`, 정산의 `pay` | 은행 신청은 등록 전만 바꿀 수 있다. 일반 전송은 같은 은행 고객끼리만 가능하고, 타행 이전은 자기 잔액에 대해서만 `pay`한다. |
| 구청 | `fundBudget`, `enroll`, `approveClaim`, `holdClaim`, `rejectClaim` | 자기 일반 예금토큰으로만 프로그램 예산을 충전한다. 건물의 일반 예금토큰을 이동하거나 주민 규칙을 우회하지 못한다. |
| 발행 은행(기준 배치의 은행 A) | `issueClaim`, 지원금 요청의 `executePayment` | 구청 승인·예산·중복·사용 기한 검사를 거친 지원금만 배정한다. 지급은 주민 검사와 구청 조건을 모두 통과해야 한다. |
| 보조 건물 지갑 | `applySupport` | 직접 지원을 신청하고 발행은 받을 수 있지만 지원금을 직접 사용하지 못한다. |
| 누구나 | `close`, `applyForSupport`, `returnExpired`, `returnBudgetExpired`, 모든 조회와 사전 점검 | 투표 종료 조건이 충족되어야 마감할 수 있다. 사전 점검은 상태를 바꾸지 않는다. |

단일 주소가 규칙·수취인·한도·역할·연결을 덮어쓰거나 요청 외 경로로 건물 공용 지갑의 일반 예금토큰을 보내는 함수는 없다. 배포와 연결 시 건물 대표·주민·건물 공용 지갑 은행·플랫폼 사이 역할 중복을 거절한다. 발행자 연결 시 발행 은행과 구청은 건물 대표·주민과 겹칠 수 없고, 구청은 건물 공용 지갑 은행과 겹칠 수 없다. 제안 수취인도 건물 대표·주민·건물 공용 지갑 은행·플랫폼·건물 공용 지갑·시연 운영·거버넌스와 겹칠 수 없다. 발행자 연결 후 발행 은행 주소는 수취인 검사를 통과하지 못하므로, 지급 요청과 실행에서 수취인 검사에 이르면 `UnregisteredRecipient`로 거절된다. 배포 스크립트는 모든 역할과 주민 주소를 서로 다르게 요구한다.

## 상태 변경 함수와 검사 순서

표의 검사는 왼쪽부터 순서대로 수행한다. 오류는 인자 없는 사용자 정의 오류다. 별도로 적은 ERC-20 오류만 인자를 갖는다. 생성자도 상태를 만들고 구성 이벤트를 남긴다.

### 시계와 거버넌스

| 함수 | 호출자 | 검사 순서와 오류 | 변경 |
| --- | --- | --- | --- |
| `DemoClock(operator,start)` | 배포자 | 시연 운영 주소 0 아님 → `InvalidConfiguration`; 지원 시각 범위 이내 → `InvalidTime` | 시연 운영과 시작 시각을 고정한다. |
| `advance(next)` | 시연 운영 | 역할 → `ForbiddenRole`; 기존보다 미래이며 지원 시각 범위 이내 → `InvalidTime` | 시각을 이동한다. 같은 시각도 거절한다. |
| `BuildingGovernance(rep,owners,weights,clock)` | 배포자 | 건물 대표·시계·주민 수·가중치 배열 길이·시연 운영 분리; 주민 0·건물 대표·시연 운영·중복 배제와 가중치 양수 → `InvalidConfiguration` | 주민과 가중치, 건물 대표와 시계를 고정한다. |
| `bindVault(vault,bank,platform)` | 거버넌스 배포자 | 역할 → `ForbiddenRole`; 미연결 → `AlreadyWired`; 0 주소와 역할 중복 배제, 건물 공용 지갑 코드 존재와 건물 공용 지갑의 거버넌스·은행·플랫폼·시계·건물 대표 역방향 연결 일치 → `InvalidConfiguration` | 한 번만 건물 공용 지갑과 은행·플랫폼을 연결한다. |
| `propose(rules,mode,openingTerms)` | 건물 대표 | 역할 → `ForbiddenRole`; 연결됨 → `NotWired`; 규칙 존재, 목적·한도·승인 수·수취인 유효, 중복과 역할 겸임 배제 → `InvalidConfiguration` | 전체 정책을 저장한다. 시계 시각부터 7일 뒤가 마감이다. |
| `recordAgreement(uint256 id,uint256 yesCount,uint256 yesWeight,bytes32 evidence)` | 건물 대표 | 역할 → `ForbiddenRole`; 존재 → `ProposalMissing`; 미마감 → `ProposalClosed`; 체인 투표 0건 → `VotesAlreadyCast`; 찬성 인원·가중치가 각각 전체 이하이고 근거가 0이 아님 → `InvalidConfiguration` | 체인 밖 합의의 찬성 집계를 저장하고 제안을 닫는다. 가결과 정책 활성화는 `close`와 같은 기준을 따른다. 마감 전후 모두 호출할 수 있다. |
| `vote(id,support)` | 주민 | 역할 → `ForbiddenRole`; 존재 → `ProposalMissing`; 미마감 → `ProposalClosed`; 기한 전 → `VotingClosed`; 미투표 → `DuplicateVote` | 투표 수, 찬성 인원·가중치를 기록한다. |
| `close(id)` | 누구나 | 존재 → `ProposalMissing`; 미마감 → `ProposalClosed`; 기한 도달 또는 전원 투표 → `VotingOpen` | 전체 주민 인원과 전체 가중치 각각의 절반을 초과해 찬성하면 가결한다. 가결 제안 id가 현재 활성 정책 id보다 클 때만 활성화한다. 더 오래된 가결 제안은 마감 상태만 기록하고, 부결 제안도 기존 정책을 유지한다. |

기준 시나리오는 체인 밖 합의를 사용한다. `recordAgreement`는 `proposals(id)`에 `yesCount`, `yesWeight`, `closed`, `passed`를 기록한다. `votes`는 체인 투표 수라 합의 등록 뒤에도 0이다. 근거는 `AgreementRecorded` 로그에서 읽는다. 계약은 등록된 건물 대표가 제출한 집계와 근거를 신뢰하므로 원본 합의 자료는 체인 밖에서 보관한다.

활성 정책은 목적별 허용 범위 코드, 수취인, 월 한도와 필요 승인 수, 공공자금 지원 모드, 개설 조건 해시를 포함한다. 모드는 `None=0`, `OperatingSubsidy=1`, `FacilityImprovement=2`다. 지원 모드는 가입 가능 여부와 청구 승인·발행 자격을 결정한다. 운영보전금 모드가 아니면 운영보전금 청구를 승인하거나 발행할 수 없다. 승인 뒤 모드를 바꾸어도 발행할 때 다시 검사한다. 현재 활성 정책보다 새로운 가결 정책만 종전 정책 전체를 대체한다. 목적이 빠지면 종전 목적의 수취인도 더 이상 유효하지 않다.

### 화폐와 은행 간 정산

| 함수 | 호출자 | 검사 순서와 오류 | 변경 |
| --- | --- | --- | --- |
| `MockWholesaleCBDC(centralBank)` | 배포자 | 0 주소 배제 → `InvalidConfiguration` | 중앙은행 역할과 연결 배포자를 고정한다. |
| `registerBank(bank)` | 중앙은행 역할 | 역할 → `ForbiddenRole`; 0 배제 → `InvalidConfiguration`; 미등록 → `AlreadyRegistered` | 은행을 영구 등록한다. |
| 기관용 디지털화폐 `wireSettlement(target)` | 기관용 디지털화폐 배포자 | 역할 → `ForbiddenRole`; 미연결 → `AlreadyWired`; 코드 존재·동일 기관용 디지털화폐 계약 → `InvalidConfiguration` | 정산 계약을 한 번 연결한다. |
| `issueWholesale(bank,amount)` | 중앙은행 역할 | 역할·등록 은행 → `ForbiddenRole`; 양수 → `InvalidAmount` | 은행 잔액과 기관용 디지털화폐 총공급량을 늘린다. |
| 기관용 디지털화폐 `applyCustomer(customer)` | 정산에 등록된 해당 은행 토큰 | 호출 계약·등록 토큰 확인 → `ForbiddenRole`; 고객 미등록 → `AlreadyRegistered` | 토큰이 전달한 고객의 은행 신청을 기록한다. 고객의 공개 진입점은 토큰의 신청 함수다. |
| 기관용 디지털화폐 `registerCustomer(customer)` | 정산에 등록된 해당 은행 토큰 | 호출 계약·등록 토큰 → `ForbiddenRole`; 0 배제 → `InvalidConfiguration`; 미등록 → `AlreadyRegistered`; 해당 은행에 신청 → `ApplicationMissing` | 전역 고객 은행을 영구 고정한다. |
| 기관용 디지털화폐 `settle(from,to,amount)` | 연결된 정산 계약 | 역할·양쪽 등록 은행 → `ForbiddenRole`; 기관용 디지털화폐 잔액 충분 → `InsufficientWholesale` | 기관용 디지털화폐 잔액을 옮기며 공급량은 유지한다. |
| 기관용 디지털화폐 `transfer`, `transferFrom`, `approve` | 누구나 | 항상 `ForbiddenRole` | 일반 전송·위임·소각은 없다. |
| `MockDepositToken(bank,wholesale)` | 배포자 | 등록 은행 → `InvalidConfiguration` | 은행과 기관용 디지털화폐 계약을 고정한다. |
| `applyToBank()` | 신청 고객 자신 | 기관용 디지털화폐 등록 토큰·고객 미등록 검사 → `ForbiddenRole`, `AlreadyRegistered` | 이 토큰의 은행에 신청한다. 다른 은행 토큰으로 다시 신청하면 미등록 신청을 바꾼다. |
| `applyAsVault()` | 신청 고객 자신 | 건물 공용 지갑 신청 미완료 → `AlreadyRegistered`; 위 신청 검사 | 신청하고 정산 전용 고객으로 표시한다. 건물 공용 지갑 생성자가 이 함수를 호출한다. |
| `applyAsGrantIssuer(funder)` | 신청 고객 자신 | funder 0 아님·정산 전용 건물 공용 지갑 아님 → `InvalidConfiguration`; 기존 보관 신청 없음 → `AlreadyRegistered`; 고객 미등록 신청 검사 | 자기 주소를 지정 구청만 충전하는 보관 고객으로 영구 표시하고 은행에 신청한다. 발행자 생성자가 호출한다. |
| 토큰 `registerCustomer(customer)` | 해당 은행 | 역할 → `ForbiddenRole`; 위 기관용 디지털화폐 고객 등록 검사 | 신청 고객을 등록한다. |
| 토큰 `wireSettlement(target)` | 토큰 배포자 | 역할 → `ForbiddenRole`; 미연결 → `AlreadyWired`; 코드 존재·동일 기관용 디지털화폐·자기 은행 토큰 일치 → `InvalidConfiguration` | 정산 계약을 한 번 연결한다. |
| `recordDeposit(customer,referenceId,amount)` | 해당 은행 | 역할 → `ForbiddenRole`; 건물 공용 지갑 아님 → `ForbiddenRole`; 고객 → `NotRegisteredCustomer`; 미사용 참조 → `DuplicateDeposit`; 양수 → `InvalidAmount` | 고객 미전환 예금을 늘린다. 참조는 토큰 전체에서 유일하다. |
| `issue(customer,amount)` | 해당 은행 | 역할·건물 공용 지갑 아님 → `ForbiddenRole`; 고객 → `NotRegisteredCustomer`; 양수 → `InvalidAmount`; 미전환 예금 충분 → `DepositMissing` | 예금을 줄이고 토큰과 누적 전환액을 늘린다. |
| `setIssuanceHold(held)` | 해당 은행 | 역할 → `ForbiddenRole` | 해당 토큰의 타행 수취 발행을 정지하거나 재개한다. |
| `convertSettlement(vault,id,amount)` | 해당 은행 | 역할 → `ForbiddenRole`; 고객 → `NotRegisteredCustomer`; 정산 전용 → `ForbiddenRole`; 건물 공용 지갑 콜백의 정산 검사; 콜백이 돌려준 건물 몫 일치 → `SettlementAmountMismatch`; 입금 참조·금액과 발행 검사 | 같은 id로 입금 기록과 전환을 한 트랜잭션에서 수행한다. 하나라도 실패하면 콜백까지 되돌린다. |
| `redeem(amount)` | 고객 자신 | 고객 → `NotRegisteredCustomer`; 양수 → `InvalidAmount`; 잔액 → `InsufficientBalance` | 자기 토큰을 소각하고 미전환 예금과 누적 상환액을 늘린다. |
| 토큰 `transfer(to,amount)` | 고객 자신 | ERC-20 송수신자 검사; 수취인이 지원금 보관 고객이면 from이 지정 구청이고 caller가 그 보관 고객인지 → `ForbiddenRole`; 고객·잔액 → `NotRegisteredCustomer`, `InsufficientBalance` | 같은 은행의 등록 고객에게 이전한다. |
| 토큰 `approve(spender,amount)` | 보유자 | 지출자 0 배제 → `ERC20InvalidSpender` | allowance를 설정하고 `Approval`을 남긴다. 건물 공용 지갑은 이를 호출하는 외부 기능이 없다. |
| 토큰 `transferFrom(from,to,amount)` | allowance 보유자 | allowance → `ERC20InsufficientAllowance`; 위 전송 검사 | allowance 범위의 같은 은행 이전이다. |
| `settlementTransfer(payer,payee,amount)` | 연결된 정산 계약 | 역할 → `ForbiddenRole`; 전송의 고객·잔액 검사 | 동일 은행 이전이다. |
| `settlementBurn(payer,amount)` | 연결된 정산 계약 | 역할 → `ForbiddenRole`; 고객 → `NotRegisteredCustomer`; 잔액 → `InsufficientBalance` | 지급 토큰을 소각하고 누적 타행 송금을 늘린다. |
| `settlementMint(payee,amount)` | 연결된 정산 계약 | 역할 → `ForbiddenRole`; 고객 → `NotRegisteredCustomer`; 타행 수취 발행 가능 → `IssuanceHeld` | 수취 토큰을 발행하고 누적 타행 수취를 늘린다. |
| `InterbankSettlement(wholesale)` | 배포자 | 0 주소 배제 → `InvalidConfiguration` | 기관용 디지털화폐 계약을 고정한다. |
| `registerToken(token)` | 정산 배포자 | 역할 → `ForbiddenRole`; 은행 토큰 미연결 → `AlreadyWired`; 등록 은행·동일 기관용 디지털화폐 → `InvalidConfiguration` | 은행별 토큰을 한 번 등록한다. |
| `pay(payerToken,payeeToken,payee,amount)` | 지급 고객 자신 | 양쪽 등록 토큰 → `InvalidConfiguration`; 양수 → `InvalidAmount`; 각 이전 단계의 고객·잔액·기관용 디지털화폐 검사 | 같은 은행이면 plain transfer다. 다른 은행이면 지급 토큰 소각, 기관용 디지털화폐 이전, 수취 토큰 발행을 순서대로 수행한다. |

타행 수취 발행 단계가 실패해도 앞의 소각과 기관용 디지털화폐 이전이 모두 되돌아간다. 공급량은 각 은행에서 `누적 전환 - 누적 상환 + 누적 타행 수취 - 누적 타행 송금`이다. 기관용 디지털화폐 공급량은 중앙은행 역할 발행으로만 변한다. 고객 등록 은행은 전역 원장에서 하나뿐이다.

### 발행 정지 스위치

수취 은행은 자기 토큰의 `setIssuanceHold(bool held)`로 G6 시연의 타행 수취 발행을 정지하거나 재개한다. 누구나 `issuanceHeld()`로 조회할 수 있고 설정 거래는 `IssuanceHoldSet(bool held)`를 남긴다. 스위치의 적용 지점은 타행 지급의 `settlementMint`다. `precheckExecution`과 `precheckSpend`에서 통과한 요청도 수취 발행이 정지되면 `settlementBurn → settle → settlementMint` 중 마지막 단계에서 `IssuanceHeld()`로 되돌아간다. 앞선 소각과 이전, 지원금 차감과 지급 상태 변경도 함께 취소된다. 발행 재개 뒤에는 같은 요청을 다시 실행할 수 있다. [지급 증거 기록 방법](EVIDENCE.md)

### 건물 공용 지갑

| 함수 | 호출자 | 검사 순서와 오류 | 변경 |
| --- | --- | --- | --- |
| `SettlementVault(token,settlement,governance,platform)` | 배포자 | 계약 주소·동일 기관용 디지털화폐·은행별 등록 토큰·토큰 및 기관용 디지털화폐의 정산 연결과 역할 분리 → `InvalidConfiguration`; 자기 은행 고객 신청 검사 | 고정 연결을 기록하고 자기 토큰에 정산 전용 고객으로 신청한다. |
| `submitSettlement(id,buildingShare)` | 플랫폼 | 역할 → `ForbiddenRole`; 미사용 id → `DuplicateSettlement`; 양수 → `InvalidAmount` | id와 건물 몫을 기록한다. 토큰은 발행하지 않는다. |
| `consumeSettlement(id,arrivedAmount)` | 건물 공용 지갑의 일반 예금토큰 | 역할 → `ForbiddenRole`; 존재 → `SettlementMissing`; 미전환 → `AlreadyConverted`; 건물 몫과 일치 → `SettlementAmountMismatch` | 전환 완료 표시와 이벤트를 남긴다. |
| `requestPayment(amount,recipient,purpose,source)` | 건물 대표 | 역할 → `ForbiddenRole`; 활성 정책 → `PolicyMissing`; 양수 → `InvalidAmount`; 정책 수취인 → `UnregisteredRecipient`; 현재 월 지급 한도 → `MonthlyLimit`; 주차 범위·잔액 → `ScopeNotAllowed`, `InsufficientBalance`, 또는 지원금 연결/사용 기한 종료/잔액 → `NotWired`, `GrantExpired`, `InsufficientGrantBalance` | 변경 불가능한 요청 본문을 만든다. 지급원은 `ParkingRevenue=0`, `Grant=1`이다. 그 밖의 enum 값은 Solidity ABI 디코더가 거절한다. 지원금 생성 시에는 사용 기한 종료되지 않은 합계 잔액을 검사하고 허용 범위는 실행 시 검사한다. |
| `confirmService(id)` | 주민 | 역할 → `ForbiddenRole`; 존재 → `RequestMissing`; 미지급 → `AlreadyPaid`; 미확인 → `DuplicateServiceConfirmation` | 한 명의 서비스 확인을 기록한다. |
| `approvePayment(id)` | 주민 | 역할 → `ForbiddenRole`; 존재 → `RequestMissing`; 미지급 → `AlreadyPaid`; 확인됨 → `ServiceIncomplete`; 미승인 → `DuplicateApproval` | 승인자와 누적 승인 수를 기록한다. |
| `executePayment(id)` | 주차 수익은 건물 공용 지갑 은행, 지원금은 발행 은행 | 역할 → `ForbiddenRole`, 존재 → `RequestMissing`, 미지급 → `AlreadyPaid`, 서비스 확인 → `ServiceIncomplete`, 현재 정책 필요 승인 수 → `ApprovalsMissing`, 현재 수취인 → `UnregisteredRecipient`, 현재 월 한도 → `MonthlyLimit`. 이어서 아래 재원별 사전 점검과 정산을 실행한다. | 요청 지급 상태와 현재 월 지급 누계를 기록한다. 주차 수익은 건물 공용 지갑의 일반 예금토큰으로 정산하고, 지원금은 발행자에게 지급을 요청한다. 실패하면 요청과 잔액이 함께 되돌아간다. |

열린 요청은 잔액·한도를 예약하지 않는다. 두 요청이 모두 생성되어도 첫 지급 후 두 번째는 거절될 수 있다. 요청 본문은 바뀌지 않지만 실행은 그때의 활성 정책과 그때의 시계 월을 사용한다. 따라서 다음 시연 월에는 다시 한도를 사용할 수 있다. 정책 한도를 낮추어 종전 누계보다 작아져도 산술 underflow 대신 `MonthlyLimit`로 거절한다.

`precheckRequest(caller,amount,recipient,purpose,source)`와 `precheckExecution(caller,id)`는 각각 지급 요청과 실행의 검사 순서에 따라 첫 오류의 bytes4 selector를 돌려주고 성공하면 `0x00000000`을 돌려준다. 누구나 사전 점검을 조회할 수 있고, `precheckExecution`의 `caller`에는 주차 수익이면 건물 공용 지갑 은행, 지원금이면 발행 은행 주소가 들어가야 한다. 없는 요청 id는 주차 수익으로 읽으므로 건물 공용 지갑 은행 주소에는 `RequestMissing`, 그 외 주소에는 `ForbiddenRole`을 돌려준다. 조회는 트랜잭션이나 로그를 만들지 않으므로 화면에서 조회 결과를 기록한다. 조회 후 상태가 달라질 수 있어 실행 성공을 보장하지 않는다.

`precheckExecution`은 현재 월 한도까지 공통으로 검사한 뒤 재원별 조건을 적용한다.

| 조회 | 재원별 검사 순서와 반환 오류 |
| --- | --- |
| `precheckRequest` · 주차 수익 | 설정된 `parkingScope`와 현재 정책 범위가 일치 → `ScopeNotAllowed`, 토큰 잔액 충분 → `InsufficientBalance` |
| `precheckRequest` · 지원금 | 발행자 연결 → `NotWired`, 사용 기한 내 프로그램 존재 → `GrantExpired`, 사용 기한 내 합계 잔액 충분 → `InsufficientGrantBalance` |
| `precheckExecution` · 주차 수익 | `parkingScope`에 이어 토큰 잔액, 타행 지급 시 기관용 디지털화폐 잔액 → `InsufficientWholesale`, 수취 토큰의 정산 연결과 수취인 보관 고객 여부 → `ForbiddenRole` |
| `precheckExecution` · 지원금 | 발행자 연결 → `NotWired`, 이어서 발행자의 `precheckSpend` |

건물 공용 지갑은 `getRequest`, `requestStatus`, `getSettlement`, `approved`, `paidByPeriod`, `nextRequestId`, `grantIssuer`와 고정 역할·연결을 제공한다. 거버넌스는 `proposals`, `nextProposalId`, `voted`, `activePolicy`, `rule`, `isRecipient`, `owners`, `weightOf`, `ownerCount`, `totalWeight`로 정책과 체인 투표를 보여 준다.

기관용 디지털화폐 원장의 `banks`, `applicationOf`, `customerBank`에서 은행·고객을 읽고 정산 계약의 `tokenOf(bank)`에서 은행별 토큰을 찾는다. 두 토큰의 ERC-20 조회에는 `name`, `symbol`, `decimals`, `balanceOf`, `totalSupply`, `allowance`가 있다. 일반 예금토큰은 `registered`, `depositBalance`, `depositRecorded`, `settlementOnly`, `grantFunder`, `cumulativeConverted`, `cumulativeRedeemed`, `cumulativeReceived`, `cumulativeSent`도 제공한다. 시연 시계는 `timestamp()`와 `period()`로 읽는다.

### 지원금 발행자와 건물 공용 지갑의 추가 함수

`GrantPrograms`와 `GrantClaims`는 `GrantIssuer`를 나눈 추상 소스이며 별도 배포 계약이 아니다. 프로그램 번호는 운영보전금 0, 과태료 인센티브 1이다. 모든 구성은 생성 시 고정되고 변경 함수가 없다. 발행자는 `applyAsGrantIssuer(district)`로 보관 제한을 신청하므로 직접 토큰 기부·은행의 직접 발행·같은 은행 또는 타행 송금으로 예산 밖 토큰을 넣을 수 없다. 시각은 동일한 시연 시계를 읽는다. 사용 기한 시각 그 자체까지 사용할 수 있고 그보다 뒤면 사용 기한 종료다.

| 함수 | 호출자 | 검사 순서와 오류 | 변경 |
| --- | --- | --- | --- |
| `GrantIssuer(config,operating,incentive)` | 배포자 | 0 주소·구청 반납 지갑이 발행자 자신 또는 다른 지원금 보관 고객 아님·역할 분리·은행 토큰과 기관용 디지털화폐의 정산 연결 → `InvalidConfiguration`; 요율 양수·비율 0~10000·허용 범위 존재/중복 없음·미래의 사용 기한·운영보전금 최소 공간 양수·과태료 인센티브 비율/상한 양수 → `InvalidConfiguration`; 고객 신청 검사 | 구청·플랫폼·발행 은행·시계·구청 반납 지갑과 두 프로그램을 고정하고 발행자가 은행 A에 신청한다. 은행 A가 발행자를 고객으로 등록해야 한다. |
| `wireVault(vault)` | 발행자 배포자 | 역할 → `ForbiddenRole`; 미연결 → `AlreadyWired`; 코드·미등록 지원 신청·미가입·기관용 디지털화폐 원장/시계/정산/플랫폼/거버넌스 연결 일치·발행 은행과 건물 대표/주민 분리·구청과 건물 공용 지갑 은행 분리 → `InvalidConfiguration` | 건물 공용 지갑을 한 번 연결한다. 건물 공용 지갑과 발행자는 서로 다른 은행의 일반 예금토큰을 사용할 수 있다. 보조 건물 지갑을 지급 건물 공용 지갑으로 바꾸는 경로가 아니다. |
| 건물 공용 지갑 `wireGrantIssuer(issuer)` 또는 `wireGrantIssuerWithParkingScope(issuer,scope)` | 건물 공용 지갑 배포자 | `scope`가 있으면 0이 아님 → `InvalidConfiguration`; 역할 → `ForbiddenRole`; 미연결 → `AlreadyWired`; 코드·발행자의 건물 공용 지갑 등록·기관용 디지털화폐 원장/정산/시계/플랫폼 일치·구청 및 발행 은행과 건물 대표/주민 분리·구청과 건물 공용 지갑 은행 분리 → `InvalidConfiguration` | 발행자 주소를 한 번 고정한다. `wireGrantIssuerWithParkingScope`는 주차 수익의 범위도 함께 설정하며 기준 배치는 `building`을 사용한다. `wireGrantIssuer`는 기존의 범위 제한 없는 동작을 유지한다. 설정한 값은 `parkingScope()`로 읽는다. |
| 건물 공용 지갑 `applyForSupport()` | 누구나 전달 가능 | 발행자 연결 → `NotWired`; 활성 정책 → `PolicyMissing`; 지원 모드가 None 아님 → `SupportModeMismatch`; 발행자의 신청 검사 | `activeSupportMode()`로 읽은 활성 정책의 지원 모드만 전달한다. 호출자가 모드를 지정하지 못한다. 정책 가결 뒤 이 함수를 명시적으로 호출한다. |
| `applySupport(mode)` | 건물 지갑 자신 | 미가입 → `AlreadyEnrolled`; None 아님 → `SupportModeMismatch`; 연결 건물 공용 지갑이면 역방향 발행자와 활성 정책의 지원 모드 일치 → `SupportModeMismatch` | 가입 전 신청 모드를 바꿀 수 있다. 보조 건물 지갑은 직접 신청하지만 지급 권한은 없다. |
| `enroll(building,spaces,start,end)` | 구청 | 역할 → `ForbiddenRole`; 미가입 → `AlreadyEnrolled`; 자기 신청 존재 → `ApplicationMissing`; 같은 기관용 디지털화폐 원장에 등록된 은행의 고객 → `NotRegisteredCustomer`; 건물 공용 지갑 활성 모드 일치 → `SupportModeMismatch`; 공간 양수·기간 순서 → `InvalidConfiguration` | 건물 모드·등록 공간·약정 시작과 종료를 영구 기록한다. |
| `fundBudget(program,amount)` | 구청 | 역할 → `ForbiddenRole`; 프로그램 0/1 → `InvalidProgram`; 양수 → `InvalidAmount`; 구청 반납 지갑이 발행 은행 고객 → `NotRegisteredCustomer`; 금액이 uint256 최댓값이 아니며 allowance가 정확히 금액과 같음 → `ExactAllowanceRequired`; 토큰 이전 검사 | 구청이 보낸 트랜잭션에서 자기 토큰을 정확히 예산으로 이동한다. 직전 exact approve를 사용하고 allowance는 0이 된다. 무제한 상시 승인은 거절한다. |
| `submitRecord(building,program,period,first,second)` | 플랫폼 | 역할 → `ForbiddenRole`; 프로그램 → `InvalidProgram`; 가입 → `EnrollmentMissing`; 미사용 건물/프로그램/월 → `DuplicateRecord`; 지원 달력 월 → `InvalidPeriod`; 현재 시연 월 이하 → `FuturePeriod`; 운영보전금의 월중 최소 개방 수가 등록 수 이하 → `InvalidAmount` | 월 기록은 불변이다. 운영보전금은 등록/월중 최소 개방 공간, 과태료 인센티브는 판매/개방 공간이다. |
| `approveClaim(building,program,period)` | 구청 | 아래 `precheckApproval` 순서 | 승인액을 계약 계산식으로 저장한다. 운영보전금은 등록 공간×요율, 과태료 인센티브는 판매 공간×요율과 월 상한 중 작은 값이다. 호출자가 승인액을 입력하지 못한다. |
| `holdClaim`, `rejectClaim(building,program,period,reason)` | 구청 | 역할 → `ForbiddenRole`; 프로그램 → `InvalidProgram`; 기록 존재 → `ClaimMissing`; Recorded 또는 Held → `ClaimFinalized` | 사유와 보류/거절 상태만 기록한다. 예산과 지원금은 변하지 않는다. Held는 재심사할 수 있고 Rejected는 최종이다. |
| `issueClaim(building,program,period)` | 발행 은행 | 역할 → `ForbiddenRole`; 프로그램 → `InvalidProgram`; 미발행 → `AlreadyIssued`; 승인됨 → `ClaimNotApproved`; 운영보전금이면 가입 모드와 현재 건물 공용 지갑 정책이 운영보전금 모드 → `SupportModeMismatch`; 사용 기한 내 → `GrantExpired`; 예산 충분 → `BudgetExceeded` | 예산을 줄이고 해당 건물·프로그램 지원금을 늘린다. 토큰은 발행자 안에 계속 보관한다. |
| `spend(recipient,purpose,amount)` | 연결 건물 공용 지갑만 | 연결 건물 공용 지갑 → `ForbiddenRole`; 건물 공용 지갑 활성 정책에서 허용 범위 조회; 아래 `precheckSpend` 순서; 은행 간 정산 검사 | 운영보전금→과태료 인센티브 순서로 허용·사용 기한 내 프로그램만 차감하고 최종 수취인에게 일반 예금토큰을 지급한다. 보조 건물 지갑은 호출할 수 없다. |
| `returnExpired(building,program)` | 누구나 | 프로그램 → `InvalidProgram`; 사용 기한 뒤 → `NotExpired`; 잔액 존재 → `EmptyGrantBalance`; 구청 반납 지갑 토큰 이전 검사 | 해당 건물의 해당 프로그램 잔액 전부를 고정 구청 반납 지갑으로 보낸다. |
| `returnBudgetExpired(program)` | 누구나 | 프로그램 → `InvalidProgram`; 사용 기한 뒤 → `NotExpired`; 미배정 예산 존재 → `EmptyBudget`; 구청 반납 지갑 토큰 이전 검사 | 프로그램의 남은 미배정 예산 전부를 고정 구청 반납 지갑으로 보낸다. 다른 주소를 지정할 수 없다. |

`precheckApproval(caller,building,program,period)`는 호출자, 프로그램, 기록 존재, Recorded/Held 상태, 가입, 현재 정책의 지원 모드와 가입 모드 일치, 운영보전금 모드, 약정이 UTC+9 해당 월 전체를 포함하는지, 프로그램 조건, 운영보전금 승인액 곱셈 범위, 사용 기한 종료 순서로 검사한다. 오류는 각각 `ForbiddenRole`, `InvalidProgram`, `ClaimMissing`, `ClaimFinalized`, `EnrollmentMissing`, `SupportModeMismatch`, `CommitmentMissing`, `MinimumOpenSpacesNotMet` 또는 `UsageBelowThreshold`, `InvalidAmount`, `GrantExpired`다. 운영보전금은 기록의 등록 수가 가입 수와 같고 최소 기준 이상이며 월중 최소 개방 수가 등록 수 이상이어야 한다. 5→3이면 60,000원으로 줄여 지급하지 않고 승인 자체를 거절한다. 과태료 인센티브는 개방 수가 가입 수와 같고 판매≤개방이며 판매 비율이 기준 이상이어야 한다.

`precheckSpend(building,scope,amount,recipient)`는 연결/역방향 발행자, 양수, 해당 범위를 허용하는 프로그램 존재, 그중 사용 기한 내 프로그램 존재, 범위에 따른 잔액, 수취 고객, 발행자 토큰 잔액, 필요한 기관용 디지털화폐 잔액, 수취 토큰 정산 연결, 수취인이 지원금 보관 고객이 아님 순서로 검사한다. 해당 범위를 허용하는 프로그램이 없으면 `ScopeNotAllowed`를 반환하고, 허용 프로그램의 사용 기한이 모두 지났으면 `GrantExpired`를 반환한다. 사용 기한 내 허용 프로그램의 합산 잔액이 0원이고 범위 밖의 사용 기한 내 합산 잔액이 지급액 이상이면 `ScopeNotAllowed`를 반환한다. 그 외에 사용 기한 내 허용 프로그램의 합산 잔액이 지급액보다 작으면 `InsufficientGrantBalance`를 반환한다. 현재 정책에서 범위를 읽으므로 승인 후에도 허용 범위 또는 사용 기한 조건으로 거절될 수 있다.

`budget(program)`, `grantBalance(building,program)`, `outstanding`, `cumulativeIssued`, `cumulativeSpent`, `cumulativeReturned`, `cumulativeBudgetReturned`, `application`, `enrollment`, `registeredVault`, `programs`, `allowedScope`, `expiry`, `getClaim`으로 원장을 조회한다. 토큰 하나를 공동 보관하므로 발행자의 전체 토큰 잔액은 두 프로그램 각각의 남은 예산과 모든 미사용 지원금을 더한 값이다. 미배정 예산 반납은 예산과 보관 토큰을 같은 금액만큼 줄인다. `cumulativeReturned`는 지원금 반납, `cumulativeBudgetReturned`는 미배정 예산 반납의 누계다. 발행자 직접 충전 거절 테스트 `testIssuerRejectsUnaccountedDirectDeposit`, `testIssuerRejectsUnaccountedMint`가 보관 원장의 외부 유입 우회를 검사한다. 지원금 자체는 이전·상환·승인할 수 없다. 주민 승인과 구청 조건은 서로 대체하지 못하며 구청이나 은행은 이 경로로 건물의 일반 예금토큰을 이동하지 못한다.

## 화면 조회의 상태와 필드 순서

청구 상태 `ClaimStatus`의 숫자 값은 다음과 같다. 상태와 사유는 바뀔 수 있지만 월 기록의 `first`, `second`는 바뀌지 않는다.

| 값 | 이름 | 의미 |
| --- | --- | --- |
| 0 | `Missing` | 월 기록이 없다. |
| 1 | `Recorded` | 플랫폼이 월 기록을 제출했고 구청 심사 전이다. |
| 2 | `Held` | 구청이 사유와 함께 보류했다. 다시 심사할 수 있다. |
| 3 | `Rejected` | 구청이 최종 거절했다. 승인·발행할 수 없다. |
| 4 | `Approved` | 구청이 계약 계산액을 승인했다. 은행 발행 전이다. |
| 5 | `Issued` | 은행이 한 번 발행했다. 다시 발행할 수 없다. |

다음 표는 ABI에서 화면이 읽거나 입력하는 구조체의 필드 선언 순서다. 숫자는 별도 표시가 없으면 `uint256`, 주소는 `address`, 해시는 `bytes32`다. 공개 매핑 조회도 같은 순서로 값을 돌려준다.

| 구조체·조회 | 필드 순서 |
| --- | --- |
| `SettlementVault.Settlement` · `getSettlement` | `buildingShare`, `converted(bool)`, `exists(bool)` |
| `SettlementVault.Request` · `getRequest` | `amount`, `recipient(address)`, `purpose(bytes32)`, `source(PaymentSource)`, `createdPeriod(uint32)`, `approvalCount`, `serviceConfirmed(bool)`, `paid(bool)` |
| `BuildingGovernance.Proposal` · `proposals` | `deadline`, `votes`, `yesCount`, `yesWeight`, `supportMode(SupportMode)`, `openingTerms(bytes32)`, `closed(bool)`, `passed(bool)` |
| `BuildingGovernance.Rule` · `rule` | `limit`, `approvalsRequired`, `scope(bytes32)` |
| `BuildingGovernance.RuleInput` · `propose` 입력 | `purpose(bytes32)`, `scope(bytes32)`, `recipients(address[])`, `limit`, `approvalsRequired` |
| `GrantPrograms.Program` · `programs` | `minSpaces`, `rate`, `thresholdBps`, `cap`, `expiry` |
| `GrantPrograms.Enrollment` · `enrollment` | `mode(SupportMode)`, `spaces`, `start`, `end`, `enrolled(bool)` |
| `GrantClaims.Claim` · `getClaim` | `first`, `second`, `amount`, `status(ClaimStatus)`, `reason(bytes32)` |
| `GrantPrograms.Config` · 생성 입력 | `district(address)`, `platform(address)`, `token(address)`, `settlement(address)`, `clock(address)`, `returnWallet(address)` |
| `GrantPrograms.ProgramInput` · 생성 입력 | `minSpaces`, `rate`, `thresholdBps`, `cap`, `scopes(bytes32[])`, `expiry` |

`PaymentSource`는 `ParkingRevenue=0`, `Grant=1`이다. 요청 상태 `Status`는 `AwaitingApproval=0`, `Ready=1`, `Paid=2`다. `Ready`는 주민 확인·승인 조건을 뜻하며 구청 조건이나 지급 성공을 보장하지 않는다.

## 이벤트와 필드

| 이벤트 | 주요 필드와 의미 |
| --- | --- |
| `ClockConfigured`, `ClockAdvanced` | 시연 운영·시작 시각, 종전·새 시각이다. |
| `WholesaleConfigured`, `TokenConfigured`, `SettlementConfigured`, `GovernanceConfigured`, `VaultConfigured` | 각 계약의 고정 역할과 연결 주소다. |
| `BankRegistered`, `TokenRegistered`, `SettlementWired`, `VaultBound` | 은행, 은행별 토큰, 한 번 고정된 정산 주소, 건물 공용 지갑·은행·플랫폼이다. |
| `CustomerApplied`, `CustomerRegistered`, `VaultApplied`, `GrantCustodyApplied` | 은행·고객 신청과 영구 등록, 정산 전용 건물 공용 지갑 신청, 발행자·지정 충전 구청이다. |
| `WholesaleIssued` | 은행과 발행액이다. |
| `IssuanceHoldSet(bool held)` | 해당 은행 토큰의 타행 수취 발행 정지 설정값이다. |
| `DepositRecorded` | 고객·고유 참조·입금액이다. |
| `DepositIssued`, `DepositRedeemed` | 은행·고객·전환 또는 상환액이다. |
| `InterbankSent`, `InterbankReceived` | 고객과 타행 송금·수취액이다. |
| `InterbankSettled`, `SameBankSettled` | 지급·수취 은행 또는 동일 은행, 지급·수취인, 금액이다. |
| `OwnerRegistered` | 고정 주민과 가중치다. |
| `ProposalRegistered` | 제안 id·마감·지원 모드·개설 조건 해시다. |
| `RuleRegistered`, `RecipientRegistered` | 제안 id·목적·허용 범위·한도·승인 수, 목적별 수취인이다. |
| `VoteCast` | 제안 id·주민·찬반·가중치다. |
| `ProposalClosedEvent`, `PolicyActivated` | 제안 id·가결 여부·찬성 인원·가중치, 새 정책과 종전 정책 id다. |
| `AgreementRecorded(uint256 indexed id,uint256 yesCount,uint256 yesWeight,bytes32 evidence)` | 제안 id·찬성 인원·찬성 가중치·체인 밖 근거 참조다. `ProposalClosedEvent`와 정책이 활성화된 경우 `PolicyActivated`가 먼저 발생한다. |
| `SettlementSubmitted`, `SettlementConverted` | 제출에는 정산 id와 건물 몫, 전환에는 같은 정산 id와 은행·건물 공용 지갑·전환액이 담긴다. |
| `PaymentRequested` | 요청 id·건물 대표·수취인·금액·목적·지급원·생성 월이다. |
| `ServiceConfirmed`, `PaymentApproved` | 요청 id·주민과 승인 누계다. |
| `PaymentExecuted` | 요청 id·수취인·금액·지급 은행·수취 은행·목적·실행 월·정책 id다. 지급 은행은 실제로 자금을 지급한 은행으로, 주차 수익은 건물 공용 지갑 은행이고 지원금은 발행 은행이다. |
| `Transfer` | from·to·value다. 타행 지급은 지급 토큰 `to=0`, 기관용 디지털화폐의 지급 은행 → 수취 은행 이전, 수취 토큰 `from=0`의 세 이벤트가 같은 트랜잭션에 나온다. 기준 시나리오의 이동은 주차 수익에서 H → B, 운영보전금에서 A → C, 과태료 인센티브에서 A → D다. |
| `Approval` | owner·spender·value다. allowance를 설정한다. |
| `IssuerConfigured`, `ProgramConfigured`, `ProgramScopeRegistered` | 구청·플랫폼·토큰·정산·시계·구청 반납 지갑, 프로그램별 최소 공간·요율·기준 비율·상한·사용 기한 종료, 허용 범위다. |
| `VaultWired`, `GrantIssuerWired` | 건물 공용 지갑과 발행자 간 한 번 고정되는 주소다. |
| `SupportApplied` | 발행자에 신청한 건물과 지원 모드다. |
| `SupportApplicationSent` | 건물 공용 지갑이 전달한 활성 정책 id와 지원 모드다. |
| `BuildingEnrolled` | 건물, 지원 모드, 가입 공간 수, 약정 시작과 종료다. |
| `BudgetFunded` | 프로그램·구청·충전액이다. |
| `MonthRecorded` | 건물·프로그램·월·두 원자료 수치다. |
| `ClaimApproved`, `ClaimHeld`, `ClaimRejected` | 건물·프로그램·월·계산 승인액 또는 사유 코드다. |
| `GrantIssued` | 건물·프로그램·월·발행액이다. |
| `GrantSpent` | 건물·수취인·목적·허용 범위·운영보전금 차감액·과태료 인센티브 차감액이다. |
| `GrantReturned` | 건물·프로그램·구청 반납 지갑·반납액이다. |
| `BudgetReturned` | 프로그램·구청 반납 지갑·미배정 예산 반납액이다. |

## 오류와 화면 사유 코드

계약별 ABI와 [Errors.json](../abi/Errors.json)의 `error` 항목을 함께 읽으면 사전 점검이 반환한 `bytes4` 또는 되돌림 데이터의 첫 4바이트를 오류 이름으로 해석할 수 있다. 공통 ABI에는 [Errors.sol](../src/Errors.sol)의 오류가 모두 들어 있으며, 여기에는 사전 점검이 반환하고 실행 함수가 그대로 다시 던지는 오류도 포함된다. 화면 사유 코드는 아래 표를 적용한다.

| 계약 오류 | 화면 사유 코드 |
| --- | --- |
| `ForbiddenRole` | `FORBIDDEN_ROLE` |
| `DuplicateSettlement` | `DUPLICATE_SETTLEMENT` |
| `SettlementMissing` | `SETTLEMENT_MISSING` |
| `AlreadyConverted` | `ALREADY_CONVERTED` |
| `SettlementAmountMismatch`, `InsufficientWholesale` | `SETTLEMENT_FAILED` |
| `IssuanceHeld()` | 일치하는 코드 없음. 수취 은행의 시연용 타행 수취 발행 정지로 실행이 되돌려진다. |
| `InvalidAmount` | `INVALID_AMOUNT` |
| `UnregisteredRecipient` | `UNREGISTERED_RECIPIENT` |
| `MonthlyLimit` | `MONTHLY_LIMIT` |
| `InsufficientBalance` | `INSUFFICIENT_BALANCE` |
| `RequestMissing` | `REQUEST_MISSING` |
| `AlreadyPaid` | `ALREADY_PAID` |
| `ServiceIncomplete` | `SERVICE_INCOMPLETE` |
| `ApprovalsMissing` | `APPROVALS_MISSING` |
| `DuplicateApproval`, `DuplicateServiceConfirmation` | `DUPLICATE_APPROVAL` |
| `NotRegisteredCustomer`, `ApplicationMissing`, `AlreadyRegistered` | 일치하는 코드 없음 |
| `InvalidConfiguration`, `AlreadyWired`, `NotWired` | 일치하는 코드 없음 |
| `DepositMissing`, `DuplicateDeposit` | 일치하는 코드 없음 |
| `InvalidTime` | 일치하는 코드 없음. 시계 역행·동일 시각·지원 시각 범위 오류다. |
| `ProposalMissing`, `ProposalClosed`, `VotingClosed`, `DuplicateVote`, `VotingOpen` | 일치하는 코드 없음 |
| `VotesAlreadyCast()` | 일치하는 코드 없음. 이미 체인 투표가 있는 제안의 합의 등록을 거절한다. |
| `PolicyMissing` | 일치하는 코드 없음 |
| `InvalidProgram`, `ExactAllowanceRequired`, `EnrollmentMissing`, `AlreadyEnrolled`, `SupportModeMismatch` | 일치하는 코드 없음 |
| `DuplicateRecord`, `InvalidPeriod`, `FuturePeriod`, `ClaimMissing`, `ClaimFinalized` | 일치하는 코드 없음 |
| `MinimumOpenSpacesNotMet`, `UsageBelowThreshold`, `CommitmentMissing` | 일치하는 코드 없음 |
| `ClaimNotApproved`, `AlreadyIssued`, `BudgetExceeded` | 일치하는 코드 없음 |
| `ScopeNotAllowed`, `GrantExpired`, `InsufficientGrantBalance`, `NotExpired`, `EmptyGrantBalance`, `EmptyBudget` | 일치하는 코드 없음 |
| 스크립트 `ChainNotAllowed`, `MissingParty`, `InvalidScenario`, `InvalidGrantScenario` | 일치하는 코드 없음 |
| `SafeERC20FailedOperation(token)` | 일치하는 코드 없음 |
| `ERC20InsufficientAllowance(spender,allowance,needed)` | 일치하는 코드 없음 |
| `ERC20InvalidApprover(approver)`, `ERC20InvalidSpender(spender)` | 일치하는 코드 없음 |
| `ERC20InvalidSender(sender)`, `ERC20InvalidReceiver(receiver)`, `ERC20InsufficientBalance(sender,balance,needed)` | 일치하는 코드 없음 |

`REQUEST_EXISTS`와 `INVALID_TIME`은 기존 규약대로 화면 전용 코드다. 새 계약 오류 `InvalidTime`도 프런트엔드 사유 코드 합의 전에는 자동 대응하지 않는다. enum 범위 위반이나 산술 오류의 `Panic`도 대응 코드가 없다. 환경 변수 누락·형식 오류는 스크립트의 Foundry 환경 변수 조회 단계에서 실패한다.

### 지원금 오류의 화면 사유 코드 제안

아래 열은 프런트엔드 합의 전인 **제안**이다. 기존 화면 코드 표를 자동으로 바꾸지 않는다. 지원금 경로에서 함께 쓰는 공통 오류도 포함한다.

| 계약 오류 | 제안 |
| --- | --- |
| `ForbiddenRole` | `FORBIDDEN_ROLE` |
| `InvalidConfiguration` | `INVALID_CONFIGURATION` |
| `AlreadyWired` | `ALREADY_WIRED` |
| `NotWired` | `NOT_WIRED` |
| `PolicyMissing` | `POLICY_MISSING` |
| `InvalidAmount` | `INVALID_AMOUNT` |
| `NotRegisteredCustomer` | `NOT_REGISTERED_CUSTOMER` |
| `ApplicationMissing` | `APPLICATION_MISSING` |
| `AlreadyRegistered` | `ALREADY_REGISTERED` |
| `InvalidProgram` | `INVALID_PROGRAM` |
| `ExactAllowanceRequired` | `EXACT_ALLOWANCE_REQUIRED` |
| `EnrollmentMissing` | `ENROLLMENT_MISSING` |
| `AlreadyEnrolled` | `ALREADY_ENROLLED` |
| `SupportModeMismatch` | `SUPPORT_MODE_MISMATCH` |
| `DuplicateRecord` | `DUPLICATE_RECORD` |
| `InvalidPeriod` | `INVALID_PERIOD` |
| `FuturePeriod` | `FUTURE_PERIOD` |
| `ClaimMissing` | `CLAIM_MISSING` |
| `ClaimFinalized` | `CLAIM_FINALIZED` |
| `MinimumOpenSpacesNotMet` | `MINIMUM_OPEN_SPACES_NOT_MET` |
| `UsageBelowThreshold` | `USAGE_BELOW_THRESHOLD` |
| `CommitmentMissing` | `COMMITMENT_MISSING` |
| `ClaimNotApproved` | `CLAIM_NOT_APPROVED` |
| `AlreadyIssued` | `ALREADY_ISSUED` |
| `BudgetExceeded` | `BUDGET_EXCEEDED` |
| `ScopeNotAllowed` | `SCOPE_NOT_ALLOWED` |
| `GrantExpired` | `GRANT_EXPIRED` |
| `InsufficientGrantBalance` | `INSUFFICIENT_GRANT_BALANCE` |
| `InsufficientBalance` | `INSUFFICIENT_BALANCE` |
| `InsufficientWholesale` | `SETTLEMENT_FAILED` |
| `NotExpired` | `NOT_EXPIRED` |
| `EmptyGrantBalance` | `EMPTY_GRANT_BALANCE` |
| `EmptyBudget` | `EMPTY_BUDGET` |
| `SafeERC20FailedOperation(token)` | `TOKEN_TRANSFER_FAILED` |
| `ERC20InsufficientAllowance(spender,allowance,needed)` | `INSUFFICIENT_ALLOWANCE` |

## 테스트 대응표

| id | 테스트에서 확인하는 경로 |
| --- | --- |
| T01 · `testT01NonOwnerCannotVote` | 주민이 아닌 주소의 투표를 거절한다. |
| T02 · `testT02OwnerCannotVoteTwice` | 같은 제안 중복 투표를 거절한다. 기한 후 투표도 별도 검사한다. |
| T03 · `testT03HalfHeadcountFails`, `testT03FailedQuorumBlocksPayment` | 8명 중 4명 찬성 정책을 부결시키고 활성 정책 없는 지급 요청을 거절한다. |
| T04 · `testT04ReferenceScenario` | 기준 청소 업체에 80,000원을 지급하고 건물 공용 지갑 13,120원을 확인한다. |
| T05 · `testT05UnregisteredRecipient` | 정책에 없는 수취인을 거절하고 건물 공용 지갑을 유지한다. |
| T06 · `testT06DuplicateSettlement` | 중복 정산 id를 거절하며 두 번째 기록·전환이 없다. |
| T11 · `testT11FiveSpacesKeptAllMonthIssues100000` | 5칸 유지 조건을 충족한 100,000원 발행을 확인한다. |
| T12 · `testT12MinimumSpacesFailureIsHeldNotPartial` | 5→3이면 부분 지급 없이 보류되고 예산이 유지된다. |
| T13 · `testT13UsageBelowThresholdRejected`, `testT13NoDistrictApprovalCannotIssue` | 이용률 미달과 구청 미승인을 각각 거절한다. |
| T14/T28 · `testT14T28EightyPercentApprovedIssues40000` | 80% 이용률과 구청 승인 후 40,000원 발행·예산 차감을 확인한다. |
| T15/T25 · `testT15_T25OutsideScopeWithResidentApprovalsRefused` | 주민 승인 후에도 범위 밖 지원금 지급을 거절한다. |
| T16 · `testT16FacilityModeCannotClaimOperatingSubsidy` | 시설 개선 가입 모드로 운영보전금을 청구할 수 없다. |
| T26 · `testT26AllowedScopeDoesNotReplaceResidentApprovals` | 범위 안이어도 주민 승인이 없으면 지급하지 않는다. |
| T27 · `testReferenceGrantUseAndT27Return` | 사용 기한 종료 지급 거절·20,000원 반납·그 뒤 요청 거절을 확인한다. |
| T17 · `testT17NonBankCannotMint` | 은행 아닌 주소의 일반 예금토큰 발행을 거절한다. |
| T18 · `testT18MintNeedsRecordedDepositAndCannotExceedIt` | 입금 기록 없는 발행과 기록을 초과한 전환을 거절한다. |
| T22 · `testT22CrossBankThreeLegEventsAndRedemption` | 타행 지급 세 `Transfer` 이벤트와 세 원장 변화를 한 호출에서 확인한다. |
| T23 · `testT23FailingPayeeLegRollsBackAllThree` | 수취 은행 발행 실패 시 앞 두 단계까지 되돌린다. |
| T24 · `testT24UnregisteredTransfer` | 미등록 지갑으로 일반 예금토큰 이전을 거절한다. |
| T29 · `testT29NonCentralBankWholesaleMint` | 중앙은행 역할이 아닌 주소의 기관용 디지털화폐 발행을 거절한다. |

다섯 은행 테스트는 은행 B의 청소비와 은행 D의 조명비 수취, 수취 발행 실패 시 원장과 요청의 되돌림, 운영보전금과 과태료 인센티브 사이의 교차 사용 거부, 주차 수익에서 도색·조명 목적 지급 거부를 확인한다. [Multibank.t.sol](../test/Multibank.t.sol)

수정 회귀 테스트 `testGrantPaymentWithoutServiceConfirmationRefusedUnchanged`, `testGrantPaymentShortOnlyBecauseFirstProgramScopeExcludedIsAtomic`, `testGrantPaymentShortOnlyBecauseFirstProgramExpiredIsAtomic`, `testDrawingOrderSkipsExpiredFirstProgramAndPaysFromSecond`는 서비스 미확인, 허용 범위만으로 인한 부족, 사용 기한만으로 인한 부족, 프로그램별 사용 기한을 건너뛰는 차감 순서를 검사한다. 역할 행렬 테스트는 각 제한 함수에 대해 구청·은행·플랫폼·시연 운영·건물 대표·주민 중 허용되지 않은 모든 역할을 거절하고 상태와 잔액을 비교한다.

지원금 테스트는 중복·미래 월 기록, 예산 초과, 두 번째 발행, 상한, 두 번째 프로그램만 허용되는 허용 범위, 합산 부족의 원자적 거절, 사용 기한 내·두 번째 반납, 보조 건물 지갑의 직접 사용 금지와 투표 없는 신청 금지도 검사한다. 지원금 invariant는 프로그램별 배정 원장과 전체 보관 토큰의 합계, 발행/사용/반납 외 증감 금지, 허용 범위와 지급 당시 계산식을 독립 원장으로 검증한다.

그 밖에 각 제한 함수의 잘못된 호출자, 제안 교체, 역할 중복, 연결 두 번째 호출, 현재 월 한도, 열린 요청 경쟁, 다음 월, 금액 불일치, 건물 대표의 확인·승인 금지, 시계 역행과 잘못된 시연 운영을 검사한다. guided invariant handler는 시계를 다음 월로 이동하며 실제 지급을 반복한다. 독립 지급 누계로 지급 당시 한도를 검사하고, 토큰 공급 항등식·등록 고객 보유·기관용 디지털화폐 발행 합계·실행 외 건물 공용 지갑 감소 금지·거버넌스 무보유를 검증한다.

## 기준 시나리오: 여섯 장면

장면 0은 [배포 스크립트](../script/Deploy.s.sol), 장면 1~5는 [시나리오 스크립트](../script/Scenario.s.sol)와 [지원금 보조 스크립트](../script/GrantScenario.s.sol)의 실행 순서다. 금액·기준·시각은 [시연 설정값](TEAM-GUIDE.md#시연-설정값)을 사용한다.

| 은행 | 등록 고객 |
| --- | --- |
| H | 건물 공용 지갑 |
| A | 구청(구청 반납 지갑 겸용), 지원금 발행자(보관), 보조 건물 지갑 2·3 |
| B | 청소 업체, 렌탈 업체 |
| C | 도색 업체 |
| D | 조명 업체 |

0. **구조.** 시계는 2026-10-01 09:00 UTC+9다. 은행 H와 은행 A에 기관용 디지털화폐를 각각 500,000원 발행한다. 은행 B·C·D의 초기 기관용 디지털화폐 잔액은 0원이다. 주차 수익의 허용 범위는 `building`이다. 운영보전금은 `parking-maintenance`, 과태료 인센티브는 `parking-lighting`을 각각 허용하며 두 프로그램의 사용 기한은 2026-12-31 23:59:59 UTC+9다. 운영보전금은 최소 5칸·칸당 월 20,000원이다. 과태료 인센티브는 판매율 80%·판매 칸당 10,000원·월 상한 100,000원이다.
1. **합의 결과 등록.** 동일 가중치 주민 8명이 체인 밖에서 의사를 밝힌다. 찬성 6명(가중치 6), 반대 1명, 미투표 1명이다. 건물 대표는 `propose`로 운영보전금 모드와 네 목적을 한 정책에 담는다. `cleaning`은 청소 업체·`building`·월 80,000원, `painting`은 도색 업체·`parking-maintenance`·월 150,000원, `lighting`은 조명 업체·`parking-lighting`·월 40,000원, `purifier-rental`은 렌탈 업체·`living-convenience`·월 50,000원이다. 모두 주민 승인 2명이 필요하다. 건물 대표가 `recordAgreement`로 찬성 인원·가중치와 설정의 `AGREEMENT_EVIDENCE`를 등록하면 제안이 가결되고 정책이 활성화된다. 시연 운영은 10월 31일 09:00으로 이동한다.
2. **주차 수익과 청소.** 플랫폼은 `ST-2026-10-001`과 주차 수익의 건물 60% 몫인 93,120원을 제출한다. 은행 H는 같은 id로 입금을 기록하고 전환한다. 건물 대표가 청소 업체에 80,000원 지급을 요청한다. 주민 한 명의 서비스 확인과 주민 두 명의 승인을 거쳐 은행 H가 은행 B로 지급한다. 건물 공용 지갑에는 은행 H 일반 예금토큰 13,120원이 남는다. 청소 업체는 은행 B 일반 예금토큰으로 받은 80,000원을 상환한다.

**장면 3에 앞선 준비.** 은행 A는 구청 예금 1,000,000원을 기록하고 일반 예금토큰을 발행한다. 구청은 운영보전금 예산에 300,000원, 과태료 인센티브 예산에 200,000원을 충전한다. 건물 1과 보조 건물 2·3이 지원을 신청하면 구청이 각각 5칸·5칸·10칸으로 가입시킨다.

3. **운영보전금과 도색.** 플랫폼이 건물 1의 10월 기록(등록 5, 최소 개방 5)과 보조 건물 2의 기록(등록 5, 최소 개방 3)을 제출한다. 구청은 건물 1을 승인하고 `MinimumOpenSpacesNotMet`가 나온 보조 건물 2를 보류한다. 은행 A가 건물 1에 운영보전금 100,000원을 배정한다. 조명 목적은 사전 점검에서 `ScopeNotAllowed`를 반환한다. 주민 확인과 두 승인을 거쳐 은행 A에서 은행 C의 도색 업체로 100,000원을 전액 지급한다. 미배정 운영보전금 예산은 200,000원이다.
4. **과태료 인센티브와 조명.** 플랫폼이 건물 1의 기록(판매 4, 개방 5)과 보조 건물 3의 기록(판매 6, 개방 10)을 제출한다. 구청은 이용률 80%인 건물 1을 승인하고 `UsageBelowThreshold`가 나온 보조 건물 3을 반려한다. 은행 A가 건물 1에 인센티브 40,000원을 배정한다. 도색 목적은 사전 점검에서 `ScopeNotAllowed`를 반환한다. 주민 확인과 두 승인 뒤 은행 D의 조명 업체로 20,000원을 지급한다. 미사용 인센티브는 20,000원, 미배정 인센티브 예산은 160,000원이다.
5. **지급 거절과 반납.** 주민이 렌탈 업체에 20,000원 지급을 승인해도 실행 사전 점검은 `ScopeNotAllowed`를 반환한다. 사용 기한 내에 조명 업체 지급 요청 20,000원도 만든다. 시연 운영이 2027-01-01 09:00으로 이동하면 실행 사전 점검은 `GrantExpired`를 반환한다. 남은 인센티브 20,000원은 은행 A의 구청 반납 지갑으로 돌아간다. 기준 시나리오는 구청과 반납 지갑에 같은 주소를 사용하며 최종 잔액은 520,000원이다. 건물 1의 지원금 잔액은 모두 0원이다. 발행자가 보관한 미배정 예산 360,000원의 반납은 별도 `returnBudgetExpired` 호출로 처리할 수 있다.

**장면 6 · 기록과 조회.** 화면과 증거 도구가 거래 영수증과 잔액을 읽는다. 거래 결과와 끝 상태는 [증거 문서](EVIDENCE.md)에 있다.

### 건물 1의 월 지갑 명세

| 거래 | 주차 수익 | 운영보전금 | 과태료 인센티브 |
| --- | ---: | ---: | ---: |
| 주차 수익 전환 | +93,120 | 0 | 0 |
| 청소 지급 | -80,000 | 0 | 0 |
| 운영보전금 배정 | 0 | +100,000 | 0 |
| 도색 지급 | 0 | -100,000 | 0 |
| 과태료 인센티브 배정 | 0 | 0 | +40,000 |
| 조명 지급 | 0 | 0 | -20,000 |
| 사용 기한 뒤 반납 | 0 | 0 | -20,000 |
| 최종 잔액 | **13,120** | **0** | **0** |

## 배포와 시나리오 실행

두 스크립트 모두 `DEPLOY_CHAIN_ID == block.chainid`를 먼저 검사한다. 다르면 `ChainNotAllowed`다. 명령줄에 각 주소의 서명자를 따로 공급한다. `Deploy`는 11개 배포 주소를 로그에 남긴다. 아래 명령으로 로컬 anvil에서 다섯 은행 배치를 검증한다. [최신 배포와 옛 기록](../README.md#지금-기준)

`Scenario.run()`은 배포 뒤 장면 1~5를 실행한다. `Scenario.runForEvidence()`는 G5·G6에 쓸 조명 요청 두 건을 준비하고 지급과 만료 검증을 증거 도구에 맡긴다. `Scenario.runParkingOnly()`는 합의 등록과 주차 수익인 장면 1~2를 실행한다. `GrantScenario`는 지원금 장면을 나눈 추상 보조 계약이다.

### 직접 띄우기

Foundry의 `forge`, `cast`, `anvil`과 Python 3.9 이상을 사용한다. Python 패키지를 설치하지 않는다. 아래 명령은 저장소 루트에서 실행한다. 시연 설정값인 수치·시각·bytes32 코드는 [config/local-kit.json](../config/local-kit.json)에 있고, `test/Scripts.t.sol`과 도구가 함께 읽는다. JSON 값은 환경 변수에 전달할 문자열이다. 역할 주소·계약 주소·체인 id는 도구가 채운다. 도구는 `RETURN_WALLET`을 구청 주소로 채운다. 필수 환경 변수는 동적으로 조합하는 프로그램 이름까지 포함해 84개이며, 이 중 58개는 설정에서 읽는다.

로컬에서는 첫 터미널에서 노드를 켠다. 노드를 새로 켜면 이전 주소의 계약은 사라진다.

```sh
anvil --quiet
```

다른 터미널에서 키를 만들고 가스 잔액을 채운 뒤 배포한다. `keys`는 역할 이름과 주소만 출력한다. `deploy`는 11개 계약을 배포·연결·등록한 뒤 결과 파일을 쓴다.

```sh
python3 tools/local_kit.py keys
python3 tools/local_kit.py fund --local --rpc-url http://127.0.0.1:8545
python3 tools/local_kit.py deploy --local --rpc-url http://127.0.0.1:8545 --name rehearsal-1
```

결과는 Git에서 무시하는 `deployments/rehearsal-1.local.json`이다. 선택적으로 같은 배포에 전체 기준 시나리오를 실행한다.

```sh
python3 tools/local_kit.py scenario --local --rpc-url http://127.0.0.1:8545 --name rehearsal-1
```

끝 상태 조회 18개가 모두 맞으면 `final state: 18 checks passed`로 끝난다. 하나라도 다르면 종료 코드는 0이 아니다.

| 조회 | 기대값 |
| --- | --- |
| 일반 예금토큰 | 은행 H 건물 공용 지갑 13,120원, 은행 A 구청 520,000원·발행자 360,000원, 은행 B 청소 업체 0원, 은행 C 도색 업체 100,000원, 은행 D 조명 업체 20,000원 |
| 청소 업체의 은행 B 미전환 예금 | 80,000원 |
| 기관용 디지털화폐 | H 420,000원, A 380,000원, B 80,000원, C 100,000원, D 20,000원 |
| 건물 1 지원금 잔액 | 운영보전금 0원, 과태료 인센티브 0원 |
| 지원금 누계 | 운영보전금 지급 100,000원, 과태료 인센티브 지급 20,000원·반납 20,000원 |
| 시연 시계 | `1798761600` |

테스트넷은 별도 키 파일을 사용한다. RPC 주소는 사용하는 공개 테스트넷의 값으로 채운다.

```sh
export RPC_URL="<테스트넷 RPC URL>"
export LOCAL_KIT_KEYS=".local-kit/testnet-roles.json"
python3 tools/local_kit.py keys
```

출력의 `deployer` 주소에 테스트넷 faucet으로 가스용 코인을 먼저 넣는다. 기본 목표 잔액은 역할마다 `100000000000000000` wei(0.1개)다. 배포자 외 빈 역할 24개에 충전할 금액은 2.4개다. 배포자 자신의 잔액과 배포·충전 수수료를 더하고 체인 수수료에 맞춰 조정한다. 이 코인은 모의 시연 금액과 별개다.

2026-11-15의 두 은행 배치는 GIWA Sepolia(체인 id 91342)에서 역할마다 `80000000000000` wei(0.00008개)로 배포 34건과 시나리오 56건을 실행했고 배포자에게는 0.005개로 충분했다. 다섯 은행 배치에서 목표 잔액을 조정할 때는 아래 세 명령 모두에 같은 `--balance-wei` 값을 지정한다. 각 명령은 실행 전에 목표 잔액까지 충전한다.

```sh
python3 tools/local_kit.py fund
python3 tools/local_kit.py deploy --name testnet-rehearsal-1
python3 tools/local_kit.py scenario --name testnet-rehearsal-1
```

결과는 `deployments/testnet-rehearsal-1.json`이다. 결과 파일이 이미 있으면 새 배포 이름을 선택한다. 다른 결과 파일로 시나리오를 실행할 때는 `--deployment deployments/testnet-rehearsal-1.json`을 사용한다. 결과의 체인 id와 역할 주소가 현재 RPC·키 파일과 같아야 한다.

`--local`은 로컬 anvil 전용이다. 로컬에서는 `anvil_setBalance`로 잔액을 설정한다. 그 밖의 체인에서는 배포자가 부족한 차액을 전송하고 확인을 기다린다. 이미 목표 잔액 이상인 지갑은 건너뛴다. `--balance-wei`로 목표를 바꾼다. 전송 간 기본 간격은 2.5초(`--interval`), RPC 재시도는 8회(`--retries`)다. Python 기본 식별 문자열을 거절하는 공개 RPC가 있어 도구는 RPC 요청에 `local-kit/1.0`이라는 식별 문자열을 보낸다. 도구가 직접 보내는 RPC 요청이 실패하면 시도마다 원인이 stderr에 한 줄씩 나온다. `forge`·`cast` 실행 실패의 출력은 지금처럼 숨긴다. 전송 응답이 끊겨도 같은 서명 트랜잭션을 재전송하므로 중복 송금하지 않는다. `forge script`에는 순차 확인 `--slow`, fork 재시도와 backoff, 초당 계산량 40 제한을 전달한다.

### 키 파일과 서버 연결

기본 키 파일은 `.local-kit/roles.json`이다. `--keys <경로>`가 `LOCAL_KIT_KEYS`보다 우선한다. 파일이 있으면 다시 만들지 않고 주소와 키의 일치를 검사한다. POSIX에서는 파일 권한이 600이다. 저장소 안에서는 Git이 무시하는 경로만 허용하고, 다른 저장소를 포함해 Git이 추적하는 파일이나 심볼릭 링크를 지정하면 거부한다.

JSON 최상위 키는 결과 파일의 `roles`와 같은 25개 역할 이름(`deployer`, `centralBank`, `bankH`, `bankA`, `bankB`, `bankC`, `bankD`, `platform`, `representative`, `operator`, `vendor`, `district`, `paintingVendor`, `lightingVendor`, `rentalVendor`, `building2`, `building3`, `owner1`~`owner8`)이다. 각 값은 `address`와 `private_key` 문자열 두 필드다. `RETURN_WALLET`은 별도 키 없이 `district` 주소를 사용한다. 키·니모닉·시드 문구를 문서나 결과 파일에 복사하지 않는다.

서버는 같은 파일을 읽어 역할별 서명에 사용한다. 파일 경로는 서버 환경에 명시한다. 다음은 은행 A 키를 메모리에서 읽는 예다.

```python
import json
import os
from pathlib import Path

role_keys = json.loads(Path(os.environ["LOCAL_KIT_KEYS"]).read_text())
bank_a_address = role_keys["bankA"]["address"]
bank_a_private_key = role_keys["bankA"]["private_key"]
```

결과 파일의 최상위 키는 `network`, `chainId`, `contracts`, `roles`다. 서버와 화면은 `contracts`에서 `DemoClock`, `MockWholesaleCBDC`, `InterbankSettlement`, `BuildingGovernance`, `SettlementVault`, `GrantIssuer`와 `MockDepositToken (은행 H)`, `MockDepositToken (은행 A)`, `MockDepositToken (은행 B)`, `MockDepositToken (은행 C)`, `MockDepositToken (은행 D)`의 주소를 읽는다. 코드에 과거 배포 주소를 고정하지 않는다. 결과 파일에는 개인키가 없다.

### ABI와 오프라인 검사

계약 변경 뒤 계약 ABI 7개와 [공통 오류 ABI](../abi/Errors.json)를 다시 만든다.

```sh
python3 tools/local_kit.py abi
```

다음 검사는 노드 없이 실행한다. 설정과 스크립트 입력의 완전성, 공유 설정 사용, 키 생성·재사용·권한·출력, 추적 파일 거부, 결과 파일 형식, 자금 충전 분기·간격·재시도, 끝 상태 불일치 거부를 검사한다.

```sh
forge build
forge test
forge fmt --check
python3 -m py_compile tools/local_kit.py
python3 tools/local_kit.py check
git diff --check
```

### 리허설과 도구의 한계

리허설마다 새 이름으로 배포한다. 시계는 앞으로만 가고, 가입·월 기록·입금 참조는 남는다. 도구는 이미 시계가 이동한 배포의 전체 시나리오 실행을 거부한다. 로컬 노드가 계속 켜져 있어도 새 배포가 필요하다. 키 파일은 재사용할 수 있다.

도구는 다섯 은행 배치의 역할과 계약 키 집합에 맞는 파일만 받는다.

키 파일은 암호화하지 않은 평문이다. 도구는 키를 자식 Forge 프로세스 환경으로 전달하고, 주소 검증과 서명에 필요한 결과만 읽는다. 모의 시연 전용 키와 접근을 제한한 개발 환경을 사용한다.

가스 목표 잔액과 재시도는 모든 공개 RPC의 제한이나 가스 가격을 보장하지 않는다. 서명 전 `cast` 조회나 Foundry 배포가 실패하면 명령은 실패한다. 일부 거래가 이미 반영되었을 수 있으므로 배포·시나리오 전체를 무조건 재실행하지 않는다. Foundry 거래 기록은 Git에서 무시하는 `.local-kit/broadcast/`의 실행별 디렉터리에 남는다. 중간 실패 자동 복구와 결과 파일 복원은 제공하지 않는다. 새 리허설은 새 배포에서 시작한다. 키 파일이 없어지면 같은 역할을 복구할 수 없다.

오프라인 검사는 실제 RPC 연결·가스·서명·채굴·배포 순서를 보장하지 않는다. 위 로컬 명령으로 배포와 시나리오를 끝까지 실행해 확인한다.

### 필요한 25개 서로 다른 주소

기준 배포는 아래 25개 주소를 서로 다르게 요구한다. `RETURN_WALLET`은 기준 시나리오에서 `DISTRICT`와 같다. 둘을 분리하면 아래 25개와 겹치지 않는 26번째 주소가 필요하다. 생성되는 계약 11개의 주소는 이 입력 주소 목록에서 제외한다.

| 번호 | 역할 | 환경 변수 |
| --- | --- | --- |
| 1 | 배포자 | `DEPLOYER` |
| 2 | 중앙은행 역할 | `CENTRAL_BANK` |
| 3 | 은행 H | `BANK_H` |
| 4 | 은행 A | `BANK_A` |
| 5 | 은행 B | `BANK_B` |
| 6 | 은행 C | `BANK_C` |
| 7 | 은행 D | `BANK_D` |
| 8 | 플랫폼 | `PLATFORM` |
| 9 | 건물 대표 | `REPRESENTATIVE` |
| 10 | 시연 운영 | `OPERATOR` |
| 11 | 청소 업체 | `VENDOR` |
| 12 | 구청 | `DISTRICT` |
| 13 | 도색 업체 | `PAINTING_VENDOR` |
| 14 | 조명 업체 | `LIGHTING_VENDOR` |
| 15 | 렌탈 업체 | `RENTAL_VENDOR` |
| 16 | 보조 건물 지갑 2 | `BUILDING_2` |
| 17 | 보조 건물 지갑 3 | `BUILDING_3` |
| 18 | 주민 1 | `OWNERS[0]` |
| 19 | 주민 2 | `OWNERS[1]` |
| 20 | 주민 3 | `OWNERS[2]` |
| 21 | 주민 4 | `OWNERS[3]` |
| 22 | 주민 5 | `OWNERS[4]` |
| 23 | 주민 6 | `OWNERS[5]` |
| 24 | 주민 7 | `OWNERS[6]` |
| 25 | 주민 8 | `OWNERS[7]` |

### 서명자별 트랜잭션 수

아래 수는 주민 8명, `RETURN_WALLET == DISTRICT`, 기준 수치로 성공하는 `Deploy.run()`과 `Scenario.run()`의 broadcast 외부 호출·계약 생성 횟수다. 생성자 내부 호출, 조회·사전 점검·로그는 별도 트랜잭션으로 세지 않는다. 시나리오의 지급 가능 여부와 거부 사유는 조회로 확인한다.

| 서명자 | `Deploy.run()` | `Scenario.run()` |
| --- | ---: | ---: |
| 배포자 | 25 | 0 |
| 중앙은행 역할 | 7 | 0 |
| 은행 H | 1 | 2 |
| 은행 A | 4 | 6 |
| 은행 B | 2 | 0 |
| 은행 C | 1 | 0 |
| 은행 D | 1 | 0 |
| 플랫폼 | 0 | 5 |
| 건물 대표 | 0 | 8 |
| 시연 운영 | 0 | 2 |
| 청소 업체 | 1 | 1 |
| 구청 | 1 | 12 |
| 도색 업체 | 1 | 0 |
| 조명 업체 | 1 | 0 |
| 렌탈 업체 | 1 | 0 |
| 보조 건물 지갑 2 | 1 | 1 |
| 보조 건물 지갑 3 | 1 | 1 |
| 주민 1 | 0 | 10 |
| 주민 2 | 0 | 5 |
| 주민 3~8 | 각각 0 | 각각 0 |
| 합계 | **48** | **53** |

배포자의 25회는 계약 생성 11회와 일회성 연결 14회다. 중앙은행 역할은 다섯 은행을 등록하고 은행 H와 은행 A에 발행한다. 건물 대표는 제안·합의 결과 등록·지원 신청과 지급 요청 5건에 서명한다. 주민 1은 서비스 확인과 첫 번째 승인, 주민 2는 두 번째 승인에 서명한다. 은행 H는 입금 기록 겸 주차 수익 전환과 청소비 지급에 서명한다. 은행 A는 구청 예금 기록·발행, 두 프로그램의 지원금 배정과 도색·조명 지급에 서명한다. 구청은 allowance 승인과 예산 충전 4회, 가입 3회, 청구 승인·보류·거절 4회와 지원금 반납 1회에 서명한다. 구청 반납 지갑을 분리하면 그 지갑의 신청과 은행 A의 등록이 추가되어 배포는 총 50회다.

모든 환경 변수는 필수이며 값이 누락되면 실패한다. 금액·시각을 코드에 숨기지 않는다. `OWNERS`와 `OWNER_WEIGHTS`는 쉼표로 구분한다. 기준 시나리오의 체인 밖 합의는 주민 8명 중 6명 찬성(가중치 6), 1명 반대, 1명 미투표로 정한다.

| 환경 변수 | 사용 위치와 의미 |
| --- | --- |
| `DEPLOY_CHAIN_ID` | 두 스크립트의 허용 체인 id다. |
| `DEPLOYER`, `CENTRAL_BANK`, `BANK_H`, `BANK_A`, `BANK_B`, `BANK_C`, `BANK_D`, `PLATFORM`, `REPRESENTATIVE`, `OPERATOR`, `VENDOR` | 배포의 서로 다른 역할 주소다. |
| `OWNERS`, `OWNER_WEIGHTS` | 배포할 주민 주소 배열과 양수 가중치 배열이다. 시나리오도 같은 `OWNERS`를 사용한다. |
| `CLOCK_START`, `WHOLESALE_H`, `WHOLESALE_A` | 배포의 시작 unix 시각과 은행 H·A의 초기 기관용 디지털화폐 발행액이다. |
| `CLOCK_ADDRESS`, `GOVERNANCE_ADDRESS`, `VAULT_ADDRESS`, `TOKEN_H_ADDRESS`, `TOKEN_B_ADDRESS` | 주차 수익 장면에서 사용하는 계약 주소다. 건물 공용 지갑의 은행 H 토큰·거버넌스·시계 연결을 검사한다. 은행 B 토큰은 같은 기관용 디지털화폐 원장을 쓰고 청소 업체를 고객으로 등록해야 하며 정산과 서로 연결되어 있어야 한다. |
| `PURPOSE`, `SCOPE`, `OPENING_TERMS`, `SPENDING_LIMIT`, `REQUIRED_APPROVALS`, `SUPPORT_MODE` | 청소 목적의 규칙과 정책 조건이다. 배포는 `SCOPE`를 주차 수익 허용 범위로 설정한다. 목적·허용 범위·조건 해시는 bytes32다. 모드는 0~2다. |
| `AGREEMENT_EVIDENCE`, `PAYMENT_TIME` | 체인 밖 합의 근거를 가리키는 0이 아닌 bytes32 값과 시연 운영이 이동할 지급 unix 시각이다. |
| `SETTLEMENT_ID`, `BUILDING_SHARE`, `ARRIVED_AMOUNT`, `PAYMENT_AMOUNT`, `REDEEM_AMOUNT` | 시나리오의 정산 id와 건물 몫·도착액·지급액·상환액이다. |

`OPERATING_SCOPES`, `INCENTIVE_SCOPES`는 쉼표로 구분한 bytes32 배열이며 단일 범위도 입력할 수 있다. 기준 설정에서 `OPERATING_SCOPES`는 `PAINTING_SCOPE`(`parking-maintenance`), `INCENTIVE_SCOPES`는 `LIGHTING_SCOPE`(`parking-lighting`)의 bytes32 값이다. 프로그램 번호와 기준 합의 집계 외 금액과 조건은 환경에서 읽는다.

| 환경 변수 | 의미 |
| --- | --- |
| `DISTRICT`, `RETURN_WALLET`, `PAINTING_VENDOR`, `LIGHTING_VENDOR`, `RENTAL_VENDOR`, `BUILDING_2`, `BUILDING_3` | 구청·구청 반납 지갑·수취인·보조 건물 주소다. `RETURN_WALLET`은 0 주소를 쓸 수 없으며 `DISTRICT`와 같아도 된다. 분리한 지갑은 다른 참여자와 겹칠 수 없으며 은행 A 고객으로 등록된다. |
| `OPERATING_MIN_SPACES`, `OPERATING_RATE`, `OPERATING_THRESHOLD_BPS`, `OPERATING_CAP`, `OPERATING_SCOPES`, `OPERATING_EXPIRY` | 운영보전금 프로그램 생성 값이다. 운영보전금에는 threshold/cap를 사용하지 않지만 명시적으로 입력한다. |
| `INCENTIVE_MIN_SPACES`, `INCENTIVE_RATE`, `INCENTIVE_THRESHOLD_BPS`, `INCENTIVE_CAP`, `INCENTIVE_SCOPES`, `INCENTIVE_EXPIRY` | 과태료 인센티브 프로그램 생성 값이다. |
| `ISSUER_ADDRESS`, `DISTRICT_DEPOSIT_REF`, `DISTRICT_DEPOSIT`, `OPERATING_FUNDING`, `INCENTIVE_FUNDING` | 발행자 주소, 구청 입금 참조·전환액·두 예산 충전액이다. 구청의 입금 기록·전환과 예산 충전에 쓸 은행 A 토큰은 발행자에서 조회한다. 지급 시 수취 은행의 토큰은 정산 계약에서 조회한다. |
| `COMMITMENT_START`, `COMMITMENT_END`, `BUILDING_1_SPACES`, `BUILDING_2_SPACES`, `BUILDING_3_SPACES` | 가입 약정과 등록 공간 수다. |
| `BUILDING_2_MIN_OPEN`, `BUILDING_1_SOLD`, `BUILDING_3_SOLD`, `HOLD_REASON`, `REJECTION_REASON` | 부적격/적격 월 기록 수치와 보류·거절 bytes32 사유다. |
| `PAINTING_PURPOSE`, `LIGHTING_PURPOSE`, `RENTAL_PURPOSE`, `PAINTING_SCOPE`, `LIGHTING_SCOPE`, `RENTAL_SCOPE`, `PAINTING_LIMIT`, `LIGHTING_LIMIT`, `RENTAL_LIMIT`, `GRANT_REQUIRED_APPROVALS` | 정책 제안에 들어갈 도색·조명·렌탈 규칙이다. |
| `PAINTING_PAYMENT`, `LIGHTING_PAYMENT`, `RENTAL_PAYMENT`, `EXPIRED_PAYMENT`, `AFTER_EXPIRY_TIME` | 지원금 지급·거절·사용 기한 종료 시연 금액과 시연 운영 이동 시각이다. |

`Deploy.run`은 허용 체인과 참여자 주소를 확인한 뒤 계약을 생성·연결하고 고객을 등록한다. 0 또는 중복 주소는 `MissingParty`로 거절한다. 일반 예금토큰은 은행 H, A, B, C, D 순으로 생성한다. `Scenario.runParkingOnly`는 장면 1~2, `Scenario.run`은 장면 1~5를 실행한다. 주차 장면은 계약 연결, 주민 8명, 청소 업체 고객 등록과 은행 B 토큰의 연결, 지원 모드를 검사한다(`InvalidScenario`). 지원금 장면은 발행자 연결과 건물 공용 지갑·발행자의 기관용 디지털화폐 원장·시계·정산 일치를 검사한다(`InvalidGrantScenario`). 이 검사를 마치면 구청 입금, 예산 충전, 가입, 운영보전금 배정과 도색 지급, 과태료 인센티브 배정과 조명 지급, 거절 사전 점검과 사용 기한 종료 반납을 실행한다. 지원금 지급의 실행 사전 점검에는 발행 은행을 호출자로 넘기고 예상 selector를 대조한다. 지급 은행의 서명 주소는 건물 공용 지갑과 발행자에서 조회한다.

다음 두 명령은 필요한 환경 변수와 서명자를 채워 실행한다. `RETURN_WALLET`이 `DISTRICT`와 같으면 배포 명령의 `<RETURN_WALLET_ACCOUNT>`를 생략한다. 공개 RPC의 호출 제한에 맞춰 `--fork-retries`, `--fork-retry-backoff`, `--compute-units-per-second`를 지정할 수 있다.

```sh
forge script script/Deploy.s.sol:Deploy --rpc-url "<RPC_URL>" --broadcast --accounts "<DEPLOYER_ACCOUNT>" "<CENTRAL_BANK_ACCOUNT>" "<BANK_H_ACCOUNT>" "<BANK_A_ACCOUNT>" "<BANK_B_ACCOUNT>" "<BANK_C_ACCOUNT>" "<BANK_D_ACCOUNT>" "<VENDOR_ACCOUNT>" "<DISTRICT_ACCOUNT>" "<RETURN_WALLET_ACCOUNT>" "<BUILDING_2_ACCOUNT>" "<BUILDING_3_ACCOUNT>" "<PAINTING_VENDOR_ACCOUNT>" "<LIGHTING_VENDOR_ACCOUNT>" "<RENTAL_VENDOR_ACCOUNT>"
forge script script/Scenario.s.sol:Scenario --rpc-url "<RPC_URL>" --broadcast --accounts "<REPRESENTATIVE_ACCOUNT>" "<OWNER_1_ACCOUNT>" "<OWNER_2_ACCOUNT>" "<OPERATOR_ACCOUNT>" "<PLATFORM_ACCOUNT>" "<BANK_H_ACCOUNT>" "<BANK_A_ACCOUNT>" "<VENDOR_ACCOUNT>" "<DISTRICT_ACCOUNT>" "<BUILDING_2_ACCOUNT>" "<BUILDING_3_ACCOUNT>"
```

주차 장면을 다시 실행하려면 `--sig "runParkingOnly()"`와 새 정산 id, 현재 시연 시계보다 뒤인 `PAYMENT_TIME`과 충분한 해당 월 한도를 사용한다. 전체 시나리오는 새 배포에서 실행한다. 가입·월 기록·입금 참조와 사용 기한 종료가 영구적이므로 같은 전체 시나리오를 그대로 반복하지 않는다. 동일 정산의 중복 전환은 할 수 없다.

## 이 버전에 없는 것

- 시설 개선 지원 모드는 정책에 기록할 수 있지만 시설 개선 지급은 없다.
- 선불 잠금과 환불은 없다.

## 알려진 한계

- 배포자는 `registerToken`, 기관용 디지털화폐와 은행별 토큰의 `wireSettlement`, `bindVault`, `wireVault`, `wireGrantIssuer` 또는 `wireGrantIssuerWithParkingScope`로 은행별 토큰이나 건물 공용 지갑을 추가한다. 연결은 일회성이며 건물 공용 지갑 등록은 배포자를 신뢰한다.
- 구청의 허용 범위 검사는 등록된 건물 공용 지갑의 거버넌스에서 허용 범위 코드를 읽는다.
- 다섯 은행 배치의 `parkingScope`는 배포할 때 고정된다. 이후 활성 정책이 청소의 범위를 다른 값으로 바꾸면 기존 청소 요청도 실행 시 `ScopeNotAllowed`로 거절되며, 주차 수익으로 새 청소비를 요청할 때도 같은 오류가 난다.

- 역할 키는 일반 주소다. 키 복구·다중서명·역할 변경·관리자·긴급 인출·프록시는 없다.
- 시계는 시연 장치다. 실제 서비스에서는 블록 시각을 사용해야 한다. 시연 운영은 시각을 건너뛸 수 있으나 뒤로 돌릴 수는 없다.
- 주차 수익은 건물 공용 지갑 은행만, 지원금은 발행 은행만 실행한다. 해당 은행이 실행하지 않으면 지급이 멈추고 이 버전에 타임아웃은 없다.
- 발행 은행 주소로 건물 공용 지갑 계약 자체를 설정할 수 있다. 이 배치에서는 발행 은행 역할을 수행할 주체가 없어 지원금 배정과 지급이 일어나지 않는다.
- 주민과 가중치는 배포 시 고정된다. 체인 밖에서 이뤄진 합의의 절차와 근거는 백엔드에서 관리한다.
- 고객 등록은 영구적이다. 등록 전 신청은 바꿀 수 있지만 등록 후 은행 변경·해제는 없다.
- 서비스 제공과 계좌 입금은 외부 증명으로 검증하지 않는다. 주민 확인과 은행의 입금 기록을 신뢰한다. 실제 예금과의 일치 보장은 없다.
- 열린 요청은 자금을 예약하지 않는다. 승인 후에도 새 정책·현재 월 한도·잔액·기관용 디지털화폐 잔액에 따라 실행을 거절할 수 있다.
- 한도를 낮춘 정책이 가결되어도 이미 지급한 금액을 소급 취소하지 않는다. 지급 당시 한도를 지켰는지를 검사한다.
- 지원금 조건은 최종 수취인에게 지급하는 순간 끝난다. 수취인은 자기 은행의 일반 예금토큰을 받는다. 실제 시스템이 두 번째 지급 이후에도 조건을 유지하는지는 확인되지 않았다.
- 허용 범위 코드·사용 기한 종료·상한·반납 규칙은 시연 설정이다. 실제 제도의 조건을 나타내지 않는다.
- 보조 건물 지갑은 지원금을 배정받고 사용 기한 종료 반납할 수 있지만 사용하지 못한다. 사용하려면 동일한 주민 정책·확인·승인을 갖춘 연결 건물 공용 지갑이 필요하며 기존 보조 건물 지갑을 관리자가 전환하는 경로는 없다.
