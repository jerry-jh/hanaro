# 팀 가이드

## 은행과 재원

| 은행 | 등록 고객 | 재원과 시연 경로 |
| --- | --- | --- |
| H | 건물 공용 지갑 | 주차 수익 중 건물 몫을 일반 예금토큰으로 전환한다. 청소비는 H→B로 지급한다. |
| A | 구청·반납 지갑, 지원금 발행자, 보조 건물 지갑 2·3 | 구청이 두 지원금 예산을 충전한다. 도색비는 운영보전금으로 A→C, 조명비는 과태료 인센티브로 A→D 지급한다. |
| B | 청소 업체, 렌탈 업체 | 주차 수익에서 청소비를 받는다. 렌탈 요청은 구청의 허용 범위 밖인 사례다. |
| C | 도색 업체 | 운영보전금에서 도색비를 받는다. |
| D | 조명 업체 | 과태료 인센티브에서 조명비를 받는다. |

주차 수익은 건물 공용 지갑이 보관한다. 운영보전금과 과태료 인센티브는 발행자가 은행 A 토큰으로 공동 보관하며, 프로그램별 미배정 예산과 건물별 배정 잔액을 따로 기록한다. 지급에는 주민의 서비스 확인과 정책이 요구하는 승인 수가 적용된다. 조건부 지원금 지급은 프로그램의 허용 범위와 사용 기한도 검사한다.

## 컨트랙트 7종과 배포 11개

| 컨트랙트 | 배포 수 | 역할 |
| --- | ---: | --- |
| `DemoClock` | 1 | 정책 마감, 월 한도, 지원금 기한을 판단할 시각을 제공한다. |
| `MockDepositToken` | 5 | 각 은행의 일반 예금토큰과 입금·전환·상환 기록을 관리한다. |
| `MockWholesaleCBDC` | 1 | 은행의 기관용 디지털화폐 잔액을 기록하고 타행 지급에서 이전한다. |
| `InterbankSettlement` | 1 | 지급은행 토큰 소각, 기관용 디지털화폐 이전, 수취은행 토큰 발행을 한 거래로 처리한다. |
| `BuildingGovernance` | 1 | 주민 합의 등록과 지급 목적별 수취인·범위·한도·승인 수를 관리한다. |
| `SettlementVault` | 1 | 주차 수익을 보관하고 지급 요청·서비스 확인·승인을 기록해 재원별 지급을 실행한다. |
| `GrantIssuer` | 1 | 구청 예산을 보관하고 조건부 지원금의 가입·청구·배정·지급·반납을 관리한다. |

## 발행 정지 스위치

수취 은행은 자기 토큰에서 `setIssuanceHold(true)`로 타행 수취 발행을 정지하고, `setIssuanceHold(false)`로 재개한다. 현재 값은 `issuanceHeld()`, 설정 거래는 토큰의 `IssuanceHoldSet(bool)`에서 확인한다.

G6의 은행 D 발행 정지 상태에서는 지급 사전 점검을 통과해도 수취 발행 단계가 `IssuanceHeld()`로 실패한다. 앞선 소각과 기관용 디지털화폐 이전, 지원금 잔액과 요청 상태도 함께 돌아간다. 발행을 재개한 뒤 같은 요청을 지급할 수 있다. [인터페이스](INTERFACE.md#발행-정지-스위치) · [G6 증거](EVIDENCE.md#giwa-sepolia-결과-2026-11-22-코드-32d1a77)

## 시연 설정값

표의 수치는 기준 시연을 실행할 때 쓰는 값이다. 시각은 한국 시간(UTC+9), 금액은 정수 원이다. 문자열로 표시한 코드는 JSON에서 `bytes32`로 인코딩되어 있다. [설정 파일](../config/local-kit.json)

| 항목 | 시연 설정값 | 설정 키 |
| --- | --- | --- |
| 초기 시계·지급일·만료 확인 | 2026-10-01 09:00, 2026-10-31 09:00, 2027-01-01 09:00 | `CLOCK_START`, `PAYMENT_TIME`, `AFTER_EXPIRY_TIME` |
| 지원금 약정 기간·사용 기한 | 2026-10-01 00:00부터 2026-12-31 23:59:59까지. 두 프로그램 사용 기한은 약정 종료와 같다. | `COMMITMENT_START`, `COMMITMENT_END`, `OPERATING_EXPIRY`, `INCENTIVE_EXPIRY` |
| 주민과 지원 모드 | 주민 8명의 가중치 각 1, 지급 승인 2명, 운영보전금 모드 1 | `OWNER_WEIGHTS`, `REQUIRED_APPROVALS`, `GRANT_REQUIRED_APPROVALS`, `SUPPORT_MODE` |
| 초기 기관용 디지털화폐 발행 | H·A 각각 500,000원 | `WHOLESALE_H`, `WHOLESALE_A` |
| 주차 수익과 청소 | 정산 `ST-2026-10-001`, 건물 몫과 전환액 각각 93,120원, 청소 월 한도·지급·상환 각각 80,000원 | `SETTLEMENT_ID`, `BUILDING_SHARE`, `ARRIVED_AMOUNT`, `SPENDING_LIMIT`, `PAYMENT_AMOUNT`, `REDEEM_AMOUNT` |
| 구청 예금과 예산 | 예금 1,000,000원(`district-deposit`), 운영보전금 300,000원, 과태료 인센티브 200,000원 충전 | `DISTRICT_DEPOSIT`, `DISTRICT_DEPOSIT_REF`, `OPERATING_FUNDING`, `INCENTIVE_FUNDING` |
| 운영보전금(0) | 최소 5칸, 칸당 20,000원, 기준 비율 필드 0 bps, 상한 필드 0, 허용 범위 `parking-maintenance` | `OPERATING_MIN_SPACES`, `OPERATING_RATE`, `OPERATING_THRESHOLD_BPS`, `OPERATING_CAP`, `OPERATING_SCOPES` |
| 과태료 인센티브(1) | 최소 공간 필드 0, 판매 칸당 10,000원, 판매율 80%(8,000 bps), 월 상한 100,000원, 허용 범위 `parking-lighting` | `INCENTIVE_MIN_SPACES`, `INCENTIVE_RATE`, `INCENTIVE_THRESHOLD_BPS`, `INCENTIVE_CAP`, `INCENTIVE_SCOPES` |
| 건물별 월 기록 | 건물 1 등록·개방 5칸과 판매 4칸, 건물 2 등록 5칸과 최소 개방 3칸, 건물 3 개방 10칸과 판매 6칸 | `BUILDING_1_SPACES`, `BUILDING_1_SOLD`, `BUILDING_2_SPACES`, `BUILDING_2_MIN_OPEN`, `BUILDING_3_SPACES`, `BUILDING_3_SOLD` |
| 지원금 월 한도 | 도색 150,000원, 조명 40,000원, 렌탈 50,000원 | `PAINTING_LIMIT`, `LIGHTING_LIMIT`, `RENTAL_LIMIT` |
| 지원금 요청액 | 도색 100,000원, 조명 20,000원, 거절 확인용 렌탈과 만료 확인용 조명 각각 20,000원 | `PAINTING_PAYMENT`, `LIGHTING_PAYMENT`, `RENTAL_PAYMENT`, `EXPIRED_PAYMENT` |
| 정책 목적과 범위 | 청소 `cleaning` / `building`, 도색 `painting` / `parking-maintenance`, 조명 `lighting` / `parking-lighting`, 렌탈 `purifier-rental` / `living-convenience` | `PURPOSE`, `SCOPE`, `PAINTING_PURPOSE`, `PAINTING_SCOPE`, `LIGHTING_PURPOSE`, `LIGHTING_SCOPE`, `RENTAL_PURPOSE`, `RENTAL_SCOPE` |
| 근거와 사유 코드 | 합의 근거 `offchain-agreement`, 개설 조건 `mock-terms`, 보류 `minimum-open`, 반려 `usage-threshold` | `AGREEMENT_EVIDENCE`, `OPENING_TERMS`, `HOLD_REASON`, `REJECTION_REASON` |

<a name="다섯-은행-배치에서-백엔드가-바꿀-곳"></a>
<a name="어느-배포를-쓰나"></a>

## 백엔드 연결

- 공개 장부 읽기에는 체인 ID `91342`의 [giwa-sepolia-grant.json](../deployments/giwa-sepolia-grant.json)을 `CHAIN_DEPLOYMENT_FILE`로 지정한다. 시나리오와 증거 수집이 끝난 배포다. 쓰기 실험에는 빈 배포 [giwa-sepolia-grant-integration.json](../deployments/giwa-sepolia-grant-integration.json)을 쓴다. 2026-11-22에 같은 코드(`32d1a77`)와 같은 역할 주소로 배포했고, 계약 11개만 배포·연결했을 뿐 시나리오 거래는 없다. 백엔드 서명 역할 키는 컨트랙트 담당자가 따로 전달한다.
- 새 ABI는 [abi/](../abi/)에 있다. 은행별 토큰 주소 5개에 [MockDepositToken ABI](../abi/MockDepositToken.json)를 공통으로 쓴다. 발행자 주소는 배포 JSON의 `contracts.GrantIssuer`, 계약 ABI는 [GrantIssuer.json](../abi/GrantIssuer.json)에서 읽는다.
- 오류 이름은 계약 ABI와 [Errors.json](../abi/Errors.json)을 함께 읽어 해석한다. `type`이 `error`인 항목의 서명으로 selector를 매핑한다. 함수·오류 selector와 이벤트 topic은 아래에 이름이 바뀐 항목의 새 서명으로 갱신한다. `PaymentSource.Grant` 값은 `1`이다.
- 현재 백엔드가 읽는 파일과 지급·청구·장부 조회 경로는 [백엔드 대응표](BACKEND-MAPPING.md)에 있다.

### Grant 이름 전환 대응표

| 이전 이름 | 새 이름 |
| --- | --- |
| 바우처 | 조건부 지원금 |
| `VoucherIssuer`, `IVoucherIssuer` | `GrantIssuer`, `IGrantIssuer` |
| `VoucherPrograms`, `VoucherClaims`, `VoucherWallet`, `IVoucherBuilding` | `GrantPrograms`, `GrantClaims`, `GrantWallet`, `IGrantBuilding` |
| `VoucherScenario` | `GrantScenario` |
| `PaymentSource.Voucher` | `PaymentSource.Grant` |
| `voucherBalance`, `voucherIssuer`, `voucherFunder` | `grantBalance`, `grantIssuer`, `grantFunder` |
| `applyAsVoucherIssuer` | `applyAsGrantIssuer` |
| `wireVoucherIssuer`, `wireVoucherIssuerWithParkingScope` | `wireGrantIssuer`, `wireGrantIssuerWithParkingScope` |
| `InsufficientVoucherBalance`, `EmptyVoucherBalance`, `VoucherExpired`, `InvalidVoucherScenario` | `InsufficientGrantBalance`, `EmptyGrantBalance`, `GrantExpired`, `InvalidGrantScenario` |
| `VoucherIssued`, `VoucherSpent`, `VoucherReturned` | `GrantIssued`, `GrantSpent`, `GrantReturned` |
| `VoucherIssuerWired`, `VoucherCustodyApplied` | `GrantIssuerWired`, `GrantCustodyApplied` |
| `VOUCHER_REQUIRED_APPROVALS` | `GRANT_REQUIRED_APPROVALS` |

<a name="네-은행-배치에서-백엔드가-바꿀-곳"></a>

## 변경 이력

| 날짜 | 변경 |
| --- | --- |
| 11-22 | Grant로 이름을 통일하고 GIWA에서 지급 거부·정상 지급·수취 발행 실패와 복구를 수집했다. [증거 결과](EVIDENCE.md#giwa-sepolia-결과-2026-11-22-코드-32d1a77) |
| 11-20 오후 | 다섯 은행 배치로 바꾸고 도색·조명 재원을 분리했다. |
| 11-20 오전 | 네 은행 배치로 바꾸고 주민의 체인 밖 합의 결과 등록을 추가했다. [당시 역할과 고객](DEPLOYMENT-4BANK.md#증거용-배포-역할-주소) |
| 11-18 | 공용 RPC 요청에 도구 식별 문자열을 넣고 재시도 실패 원인을 표시했다. |
| 11-17·11-15 | 은행 A·B의 통합 배치와 첫 증거 배치를 기록했다. [옛 기록 목록](../README.md#지금-기준) |
