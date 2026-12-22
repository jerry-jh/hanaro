# 백엔드·프론트가 먼저 읽을 문서

## 어느 배포를 쓰나

최신 GIWA Sepolia(체인 ID 91342) 배포는 은행 H·A·B·C·D의 다섯 은행 배치다. 증거용·백엔드 통합용 주소와 시나리오 거래는 [다섯 은행 GIWA 배포 기록](DEPLOYMENT-5BANK.md)에 있다.

백엔드는 [다섯 은행 전환 단계](#다섯-은행-배치에서-백엔드가-바꿀-곳)를 마친 뒤 시나리오 미실행 상태의 [`giwa-sepolia-5bank-integration.json`](../deployments/giwa-sepolia-5bank-integration.json)을 사용한다. 전환 전에는 백엔드 `main`의 `f175aab`에 대응하는 [`giwa-sepolia-integration-1117.json`](../deployments/giwa-sepolia-integration-1117.json)을 계속 사용한다. 11-17 배치는 은행 A와 B, 주민별 `vote`와 `close`를 사용한다. 11-20 오전 배치는 [이전 네 은행 GIWA 배포 기록](DEPLOYMENT-4BANK.md)에 있다.

11-15의 [`deployments/giwa-sepolia.json`](../deployments/giwa-sepolia.json)은 시연을 완료한 증거 배포 기록이다. 시연 시계가 2027-01-01까지 이동했고 가입·월 기록·정산 번호가 이미 쓰여 초기 상태에서 다시 실행할 수 없다. 시연을 처음부터 다시 실행하려면 새 배포와 새 DB가 필요하다. 백엔드의 정산 번호 중복 검사는 배포를 구분하지 않는다.

## 이전 판의 11-17 통합 배포 계약 주소와 처음 상태

| 계약 | 역할 | 주소 |
| --- | --- | --- |
| `DemoClock` | 시연 시계 | [`0xbc3428162755250ce5b581746585a272c30c811f`](https://sepolia-explorer.giwa.io/address/0xbc3428162755250ce5b581746585a272c30c811f) |
| `MockWholesaleCBDC` | 기관용 디지털화폐 | [`0x0a9e72253d82ec118f912f6be3b536eaecba3f77`](https://sepolia-explorer.giwa.io/address/0x0a9e72253d82ec118f912f6be3b536eaecba3f77) |
| `MockDepositToken (은행 A)` | 은행 A 일반 예금토큰 | [`0xfe6c351a22dfcdae4009aac7cf348aaf6ec3f0a9`](https://sepolia-explorer.giwa.io/address/0xfe6c351a22dfcdae4009aac7cf348aaf6ec3f0a9) |
| `MockDepositToken (은행 B)` | 은행 B 일반 예금토큰 | [`0xdbb9cc191fd933d9ba30d4557bcfe6f6e151d2d3`](https://sepolia-explorer.giwa.io/address/0xdbb9cc191fd933d9ba30d4557bcfe6f6e151d2d3) |
| `InterbankSettlement` | 은행 간 결제 | [`0x7fb15c50625e507793fe326808312105da88c75b`](https://sepolia-explorer.giwa.io/address/0x7fb15c50625e507793fe326808312105da88c75b) |
| `BuildingGovernance` | 주민 투표와 정책 관리 | [`0x5b90de275d01c84f245da762f286eb8e1bc3c15d`](https://sepolia-explorer.giwa.io/address/0x5b90de275d01c84f245da762f286eb8e1bc3c15d) |
| `SettlementVault` | 건물 공용 지갑(건물 1) | [`0x31bb719740f9e114362c6905aceb63cfdf0bb663`](https://sepolia-explorer.giwa.io/address/0x31bb719740f9e114362c6905aceb63cfdf0bb663) |
| `VoucherIssuer` | 지원금 배정과 예산 관리 | [`0x3ad9e46b072b3f8c0458381571b7edda86f3781a`](https://sepolia-explorer.giwa.io/address/0x3ad9e46b072b3f8c0458381571b7edda86f3781a) |

배포 파일의 `roles`에는 21개 키가 있다.

- 기관·운영·참여 지갑은 `deployer`, `centralBank`, `bankA`, `bankB`, `platform`, `representative`, `operator`, `vendor`, `district`, `paintingVendor`, `rentalVendor`, `building2`, `building3`이다.
- 주민 지갑은 `owner1`, `owner2`, `owner3`, `owner4`, `owner5`, `owner6`, `owner7`, `owner8`이다.

11-17에 체인에서 읽어 확인한 처음 상태다.

| 항목 | 값 |
| --- | --- |
| 시연 시계 | `1790812800` |
| 거버넌스 주민 수 | 8명 |
| `SettlementVault`, `VoucherIssuer`, `BuildingGovernance`의 은행 | 모두 `bankA` |
| 기관용 디지털화폐 잔액 | 은행 A와 은행 B 각각 500,000원 |
| 건물 공용 지갑의 일반 예금토큰 잔액, 건물에 배정된 지원금 잔액, 프로그램별 미배정 예산 | 각각 0원 |

## 11-18 코드 변경과 영향

`15db76c`는 `tools/local_kit.py`가 보내는 RPC 요청에 `User-Agent: local-kit/1.0`을 넣고 실패 원인을 stderr에 출력하도록 바꿨다. 11-17 통합 배포에서는 `6dbe5aa`의 컨트랙트와 ABI를 기준으로 백엔드 저장소의 `contracts` 사본을 사용한다.

11-18 확인 당시 GIWA 공용 RPC(`https://sepolia-rpc.giwa.io`)는 Python `urllib` 기본 식별 문자열을 HTTP 403(`error code 1010`)으로 막았고, 알 수 없는 메서드에도 HTTP 403을 반환했다. `requests`와 `web3.py`의 기본 식별 문자열을 쓴 요청은 통과했다. 공용 RPC는 연속 요청을 제한한다.

## 백엔드 쓰기 준비물

통합 배포 기록 파일, 호출 역할의 서명 키, 백엔드의 쓰기 허용 설정이 필요하다. 새 역할 키 파일은 백엔드 담당에게 따로 전달한다.

지원금 흐름을 시작하려면 은행 A(`bankA`)가 은행 A의 `MockDepositToken`에서 구청(`district`)의 예금을 기록하고 일반 예금토큰을 발행한다. 백엔드 `f175aab` 기준으로 아래 1·2번 호출이 빠져 있다. 정확한 함수와 역할은 [인터페이스의 화폐와 은행 간 정산](INTERFACE.md#화폐와-은행-간-정산)에 있다.

1. `recordDeposit(address customer, bytes32 referenceId, uint256 amount)`를 호출해 구청의 예금을 기록한다. `customer`는 구청 주소이고 `referenceId`는 은행 A 토큰에서 아직 쓰지 않은 참조다.
2. `issue(address customer, uint256 amount)`를 호출해 같은 구청 주소에 기록한 예금 범위 안에서 일반 예금토큰을 발행한다.
3. 구청은 은행 A 토큰의 `approve(spender, amount)`로 `VoucherIssuer`에 충전액을 승인하고 `VoucherIssuer.fundBudget(program, amount)`로 충전한다. 승인액은 충전액과 정확히 같아야 하며, 더 많이 승인하면 `ExactAllowanceRequired`로 실패한다(`src/VoucherIssuer.sol` `fundBudget`). `program`은 0이 운영보전금, 1이 과태료 인센티브다. 예금 기록과 발행을 건너뛰면 구청 토큰 잔액이 부족해 충전에 실패한다.

## 프론트가 화면에 쓸 것

- 거래 해시는 영수증의 `transactionHash`를 표시하고, 탐색기는 `https://sepolia-explorer.giwa.io`에 `/tx/<해시>`를 붙여 연결한다. 계약 이벤트의 필드에는 거래 해시가 없다.
- 지급 거부는 `revert`되므로 거부 상태나 이벤트가 체인에 남지 않는다. 화면은 `precheckRequest` 또는 `precheckExecution` 사전 점검 결과로 거부 사유를 보여 준다. 청구 보류와 반려는 `holdClaim`과 `rejectClaim`을 각각 실행해 거래와 이벤트로 남긴다.
- `abi/*.json`에는 `ApprovalsMissing`, `UnregisteredRecipient`, `MonthlyLimit`, `ScopeNotAllowed`, `InsufficientVoucherBalance`, `MinimumOpenSpacesNotMet`, `UsageBelowThreshold`, `CommitmentMissing`이 없다. 계약이 사전 점검이 반환한 selector를 그대로 다시 던지므로 ABI에 오류 항목이 생기지 않는다. selector와 화면 사유의 대응은 [인터페이스의 오류와 화면 사유 코드](INTERFACE.md#오류와-화면-사유-코드)를 따른다.
- 공용 RPC가 넓은 범위의 로그 조회를 막을 수 있으므로 블록 범위를 나누어 조회한다.
- 기관 역할의 서명은 화면에서 "기관 역할 모의 승인"으로 표시한다.

## 다섯 은행 배치에서 백엔드가 바꿀 곳

| 은행 | 등록 고객 | 기준 재원과 지급 목적 |
| --- | --- | --- |
| H (`bankH`) | 건물 공용 지갑 | 주차 수익 중 건물 몫 60%를 전환하고 청소비 지급 |
| A (`bankA`) | 구청 금고와 반납 지갑, 지원금 발행자, 보조 건물 지갑 2·3 | 운영보전금과 과태료 인센티브 보관·지급 |
| B (`bankB`) | 청소 업체(`vendor`), 렌탈 업체(`rentalVendor`) | 주차 수익으로 청소비 수취, 렌탈은 지급 거부 사례 |
| C (`bankC`) | 도색 업체(`paintingVendor`) | 운영보전금으로 도색비 수취 |
| D (`bankD`) | 조명 업체(`lightingVendor`) | 과태료 인센티브로 조명비 수취 |

코드의 `Voucher*` 이름은 지원금 장부를 뜻한다. 화면과 발표에서는 기존 명칭인 ‘바우처’를 ‘지원금’, ‘운영보전금’, ‘과태료 인센티브’로 바꾼다.

기준 정책의 용도는 주차 수익에서 청소(`cleaning`, `building`), 운영보전금에서 도색(`painting`, `parking-maintenance`), 과태료 인센티브에서 조명(`lighting`, `parking-lighting`)이다. 주차 수익은 현재 정책에서 `parkingScope`(기준 배치의 청소 범위 `building`)와 일치하는 목적에만 지급한다. 범위가 다르면 `precheckRequest`와 `precheckExecution`이 `ScopeNotAllowed`를 반환한다. 지급에는 주민 확인·승인, 정책 수취인과 월 한도, 지원금 프로그램의 허용 범위와 사용 기한이 적용된다.

1. `contract_registry`와 역할 키 파일을 교체한다. 새 배포의 `network`, `chainId`, `contracts`, `roles`를 읽고 은행별 `MockDepositToken (은행 H)`, `MockDepositToken (은행 A)`, `MockDepositToken (은행 B)`, `MockDepositToken (은행 C)`, `MockDepositToken (은행 D)`에 같은 토큰 ABI를 연결한다. `contracts`는 11개 주소, `roles`는 `bankB`와 `lightingVendor`를 포함한 25개 주소를 담는다. 도구는 역할 집합이나 계약 키 집합이 다른 이전 파일을 거절한다.
2. 서명 큐와 고객 등록을 갱신한다. `bankB`는 청소·렌탈 업체, `bankC`는 도색 업체, `bankD`는 조명 업체의 `registerCustomer`에 서명한다. 은행 H는 주차 수익을 `convertSettlement`로 전환하고 주차 수익의 `executePayment`에 서명한다. 은행 A는 구청 예금의 `recordDeposit`·`issue`, 두 프로그램의 `issueClaim`, 지원금의 `executePayment`에 서명한다. 지급 사전 점검 `precheckExecution`의 `caller`도 재원에 맞는 은행 주소로 정한다. 인덱서는 `PaymentExecuted`에서 실제 지급 은행을 읽는다.
3. 잔액 조회를 바꾼다. 각 고객의 일반 예금토큰은 위 표의 은행별 `MockDepositToken.balanceOf`, 기관용 디지털화폐는 `MockWholesaleCBDC.balanceOf(bank)`, 건물별 지원금은 `VoucherIssuer.voucherBalance(building, program)`을 조회한다. 미배정 예산은 `VoucherIssuer.budget(program)`으로 읽는다.
4. 정책 제안 화면에 조명 목적·범위·수취인·월 한도를 추가한다. 지원금 프로그램의 허용 범위와 지급 요청의 목적 매핑을 갱신하고 정책 제안 화면과 인덱서에 합의 결과 등록을 연결한다. [다섯 은행 배치의 배포 키와 서명 역할 전체 목록](BACKEND-MAPPING.md#다섯-은행-배치에서-달라지는-것)
5. 지원금 실행 사전 점검의 거부 사유를 반영한다. 해당 범위를 허용하고 사용 기한이 남은 프로그램의 잔액이 0원이고 사용 기한이 남은 다른 재원에만 잔액이 있으면, 요청액이 그 잔액 이내일 때 `ScopeNotAllowed`를 반환한다. 요청액이 그 잔액보다 크면 `InsufficientVoucherBalance`를 반환한다. [인터페이스의 지원금 검사 순서](INTERFACE.md#지원금-발행자와-건물-공용-지갑의-추가-함수)

## 합의 결과 등록

1. 주민은 체인 밖에서 합의한다. 백엔드는 찬성 인원과 찬성 가중치를 집계하고, 원본 합의 자료와 이를 가리키는 `bytes32` 값(예를 들어 문서 해시)을 보관한다.
2. 건물 대표(`representative`) 키로 `BuildingGovernance.propose`를 보내고 영수증의 `ProposalRegistered`에서 제안 id를 얻는다. 같은 키로 `recordAgreement(uint256 id, uint256 yesCount, uint256 yesWeight, bytes32 evidence)`를 호출한다. 열려 있고 체인 투표가 0건인 제안이면 마감 전후 모두 등록할 수 있다. `yesCount`는 `ownerCount()` 이하, `yesWeight`는 `totalWeight()` 이하, `evidence`는 0이 아닌 값이어야 한다.
3. 영수증의 `AgreementRecorded`에서 제안 id·찬성 인원·가중치·근거를 연결하고 `ProposalClosedEvent`에서 가결 여부를 읽는다. 전체 인원과 전체 가중치 각각에서 절반을 초과하면 가결한다. 가결된 제안 id가 현재 활성 정책보다 클 때 `PolicyActivated`가 발생한다. `VotesAlreadyCast`는 해당 제안에 체인 투표가 이미 있다는 뜻이다. [인터페이스의 검사 순서와 오류](INTERFACE.md#시계와-거버넌스)

합의 결과는 제안 마감 전에 등록한다. 마감 시각부터는 누구나 `close()`로 0표 제안을 닫을 수 있다.

## 다른 문서 안내

- 함수·이벤트·오류는 [INTERFACE.md](INTERFACE.md)에 있다.
- 통합설계서와의 대조는 [BACKEND-MAPPING.md](BACKEND-MAPPING.md)에 있다.
- 11-15 증거 배포의 시나리오 거래 56건은 [DEPLOYMENT.md](DEPLOYMENT.md)에 있다.
