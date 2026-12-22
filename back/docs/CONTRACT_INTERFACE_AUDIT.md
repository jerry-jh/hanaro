# 컨트랙트 인터페이스 감사

> 기준: 저장소의 `contracts/src/*.sol`, `contracts/abi/*.json`, `contracts/deployments/giwa-sepolia.json`. Solidity/ABI가 컨트랙트 인터페이스의 정본이다. 시그니처는 ABI의 타입(열거형은 `uint8`)으로 표기한다. 배포 주소는 2026-11-15 증거 배포이며 신규 시연 주소가 아니다.

## 1. 확인된 계약·배포 세트

네트워크: GIWA Sepolia, chain ID `91342`, explorer `https://sepolia-explorer.giwa.io`. Foundry는 Solidity `0.8.30`, Cancun EVM. ABI 7개가 각각 존재하며 은행 A/B는 `MockDepositToken.json` 하나를 공유한다.

| 모듈 | Solidity 경로 | 계약 / ABI | 2026-11-15 배포 주소 | 핵심 역할 주소 |
|---|---|---|---|---|
| BuildingGovernance | `contracts/src/BuildingGovernance.sol` | `BuildingGovernance` / `contracts/abi/BuildingGovernance.json` | `0xe696b217c8b7e3ca13c8e77753dd58ec092ad86c` | 대표 `0x7d0AaFa318746Bf29F5D7344B98CFEda3B2cFD0c`; owner1~8는 manifest `roles` 참조 |
| SettlementVault | `contracts/src/SettlementVault.sol` (+ `VoucherWallet.sol`) | `SettlementVault` / `contracts/abi/SettlementVault.json` | `0x917a0a3be8a1332bda526ccd22593d8f4c97f310` | 은행 A `0xb4972CEDAA99d59C1B1cDe6Abe16836b82a63716`; platform `0x730CC5192aeDF1884387A95A1CdC03208D03d9a8`; 대표·owner 주소 위 참조 |
| VoucherIssuer | `contracts/src/VoucherIssuer.sol` (+ `VoucherClaims.sol`, `VoucherPrograms.sol`) | `VoucherIssuer` / `contracts/abi/VoucherIssuer.json` | `0x4c5c06d60ec4bc73b46b348d5b802e6d312503d1` | 구청 `0x8c3d12A08B4C9128cd730d01a13E097eF6018b84`; platform, 은행 A 위 참조 |
| MockDepositToken A/B | `contracts/src/MockDepositToken.sol` | `MockDepositToken` / `contracts/abi/MockDepositToken.json` | A `0x1b4d28d75c5b373d72df048d37edfb4df76ef055`; B `0xc21136f43862f0fc9fe2e8b30f7fae8ada261ce7` | A/B 주소 각각의 고정 bank 역할 |
| MockWholesaleCBDC | `contracts/src/MockWholesaleCBDC.sol` | `MockWholesaleCBDC` / `contracts/abi/MockWholesaleCBDC.json` | `0x5c161b5e0bfecb8ec6d52a0c050a087fbff8f3cf` | centralBank `0x81D5605BF32F5827F6575a54B9A16E19A2d8ED55` |
| InterbankSettlement | `contracts/src/InterbankSettlement.sol` | `InterbankSettlement` / `contracts/abi/InterbankSettlement.json` | `0xd4de080c612192101d9fe41fe0f5555a4a06addb` | 배포자는 등록/구성; 지급은 payer contract (`SettlementVault`/`VoucherIssuer`) |
| DemoClock | `contracts/src/DemoClock.sol` | `DemoClock` / `contracts/abi/DemoClock.json` | `0x1a6ae738ac7512d4e76fae2af6f876f6b2161498` | operator `0x4CaAE23Dd595544f85b0d12d6848b34cb2D01363` |

배포 주소·역할 전부의 정본 파일은 [giwa-sepolia.json](../contracts/deployments/giwa-sepolia.json)이다. 컨트랙트 전체 세트의 배포 역할은 배포 record에 21개 역할 주소로 저장되어 있다. `contracts/docs/DEPLOYMENT.md`에 기록된 34개 배포 거래·56개 시나리오 거래는 완료된 과거 실행이다. 해당 manifest에 키는 없고 시연 상태는 초기화되지 않았다.

## 2. 모듈별 실제 인터페이스

### 2.1 BuildingGovernance

- **상태/요구사항:** 존재. 거버넌스·정책·주민 투표의 체인 정본 (`GOV-01/02`, `AUTH-01/04`, `SUB-04/05`).
- **Read:** `activePolicy() -> uint256`; `representative() -> address`; `owners(address) -> bool`; `weightOf(address) -> uint256`; `ownerCount() -> uint256`; `totalWeight() -> uint256`; `proposals(uint256) -> (uint256 deadline,uint256 votes,uint256 yesCount,uint256 yesWeight,uint8 supportMode,bytes32 openingTerms,bool closed,bool passed)`; `voted(uint256,address) -> bool`; `rule(bytes32) -> (uint256 limit,uint256 approvalsRequired,bytes32 scope)`; `isRecipient(bytes32,address) -> bool`; `vault()/bank()/platform()/clock() -> address`; `nextProposalId() -> uint256`.
- **Write:** `propose((bytes32 purpose,bytes32 scope,address[] recipients,uint256 limit,uint256 approvalsRequired)[] rules,uint8 mode,bytes32 openingTerms) -> uint256 id` (대표); `vote(uint256 id,bool support)` (owner); `close(uint256 id)` (누구나); 배포 연결 `bindVault(address vault,address bank,address platform)` (deployer).
- **Events:** `ProposalRegistered(uint256 indexed proposalId,uint256 deadline,uint8 supportMode,bytes32 openingTerms)`; `RuleRegistered(uint256 indexed proposalId,bytes32 indexed purpose,bytes32 scope,uint256 limit,uint256 approvalsRequired)`; `RecipientRegistered(uint256 indexed proposalId,bytes32 indexed purpose,address indexed recipient)`; `VoteCast(uint256 indexed proposalId,address indexed owner,bool support,uint256 weight)`; `ProposalClosedEvent(uint256 indexed proposalId,bool passed,uint256 yesCount,uint256 yesWeight)`; `PolicyActivated(uint256 indexed proposalId,uint256 indexed previousPolicy)`; `GovernanceConfigured(address indexed representative,address indexed clock)`; `OwnerRegistered(address indexed owner,uint256 weight)`; `VaultBound(address indexed vault,address indexed bank,address indexed platform)`.
- **권한/서명:** proposal은 manifest 대표 주소; vote는 실제 `owners(voter)==true`인 owner 주소; close는 임의 caller 가능; bind는 deployer. 단순 FE 역할 선택은 충분하지 않다.
- **사전 점검/오류:** 전용 precheck 함수 없음. chain `eth_call` 시뮬레이션 및 검증으로 `ForbiddenRole`, `NotWired`, `InvalidConfiguration`, `ProposalMissing`, `ProposalClosed`, `VotingClosed`, `DuplicateVote`, `VotingOpen` 등을 사전 오류로 구분. 투표 가결은 전체 headcount와 weight 각각 과반 초과.
- **Backend:** 활성 규칙 전체를 DB 정본으로 복제하지 않는다. 조회/이벤트를 제공하고 제안 ID는 receipt의 `ProposalRegistered`에서 수집한다. 로그인·owner 주소 매핑은 DB.

### 2.2 SettlementVault

- **상태/요구사항:** 존재. 주차 수익 일반 예금토큰 지갑과 요청/지급 조건(`SET-02~06`, `GOV-03~05`, `BANK-01~05`, `AUD-01~03`).
- **Read:** `getSettlement(bytes32) -> (uint256 buildingShare,bool converted,bool exists)`; `getRequest(uint256) -> (uint256 amount,address recipient,bytes32 purpose,uint8 source,uint32 createdPeriod,uint256 approvalCount,bool serviceConfirmed,bool paid)`; `requestStatus(uint256) -> uint8` (`AwaitingApproval=0`,`Ready=1`,`Paid=2`); `nextRequestId() -> uint256` (참고용 예상값일 뿐 확정 식별자가 아님); `approved(uint256,address) -> bool`; `paidByPeriod(bytes32,uint32) -> uint256`; `precheckRequest(address,uint256,address,bytes32,uint8) -> bytes4`; `precheckExecution(address,uint256) -> bytes4`; `token/settlement/governance/clock/voucherIssuer/bank/platform/representative -> address`; `activeSupportMode() -> uint8`; `BuildingGovernance`의 정책 조회 및 토큰 `balanceOf(vault)`도 사용.
- **Write:** `submitSettlement(bytes32 id,uint256 buildingShare)` (platform); 은행 A `MockDepositToken.convertSettlement(address vault,bytes32 id,uint256 amount)`가 내부에서 `consumeSettlement(bytes32,uint256)->uint256` 콜백을 실행; `requestPayment(uint256 amount,address recipient,bytes32 purpose,uint8 source)->uint256 id` (representative); `confirmService(uint256 id)`/`approvePayment(uint256 id)` (owner); `executePayment(uint256 id)` (은행 A); `applyForSupport()` (누구나 relay, vote의 현재 모드 전달).
- **Events:** `VaultConfigured(address indexed token,address indexed governance,address settlement,address platform)`; `SettlementSubmitted(bytes32 indexed settlementId,uint256 buildingShare)`; `SettlementConverted(bytes32 indexed settlementId,address indexed bank,address indexed vault,uint256 amount)`; `PaymentRequested(uint256 indexed requestId,address indexed representative,address indexed recipient,uint256 amount,bytes32 purpose,uint8 source,uint32 period)`; `ServiceConfirmed(uint256 indexed requestId,address indexed resident)`; `PaymentApproved(uint256 indexed requestId,address indexed resident,uint256 approvalCount)`; `PaymentExecuted(uint256 indexed requestId,address indexed recipient,uint256 amount,address payerBank,address payeeBank,bytes32 purpose,uint32 period,uint256 policyId)`; `VoucherIssuerWired(address indexed issuer)`; `SupportApplicationSent(uint256 indexed policy,uint8 mode)`.
- **권한/서명:** settlement 제출 platform; 요청 대표; 확인/승인 owner 주소; 실행 은행 A 주소. `consumeSettlement`은 해당 token 계약만 가능. `applyForSupport`는 permissionless지만 vault 호출자로 사용.
- **사전 점검/오류:** `precheckRequest` selector 우선순위: `ForbiddenRole`, `PolicyMissing`, `InvalidAmount`, `UnregisteredRecipient`, `MonthlyLimit`, Voucher 경로의 `NotWired`/`VoucherExpired`/`InsufficientVoucherBalance`, 또는 parking 경로 `InsufficientBalance`; 성공 `0x00000000`. `precheckExecution`은 caller, 존재/paid/service/승인 수/수취인/현재 한도/parking 잔액 또는 VoucherIssuer 검사/wholesale 잔액·수취 토큰 연결 순서. 실행 시 현재 정책·월로 다시 검사한다.
- **revert:** precheck selector에서 유래한 custom errors 외 요청/정산 errors (`RequestMissing`, `AlreadyPaid`, `ServiceIncomplete`, `ApprovalsMissing`, `DuplicateApproval`, `DuplicateServiceConfirmation`, `DuplicateSettlement`, `SettlementMissing`, `AlreadyConverted`, `SettlementAmountMismatch`, `ForbiddenRole` 등).
- **Backend:** `PaymentRequested` receipt log에서 실제 `requestId` 추출. Job ID와 분리. 열린 요청은 잔액/한도를 예약하지 않는다. 실패 precheck는 tx hash가 없다. 주차 재원은 vault 주소의 은행 A token balance이며 vault는 3개의 fund bucket을 가지지 않는다.

### 2.3 VoucherIssuer (소스 구현은 VoucherClaims/Programs 상속)

- **상태/요구사항:** 존재. 두 프로그램(0 운영보전금, 1 인센티브), 가입/실적/승인/발행/사용/반납 (`SUB-01~06`, `AUD-01/03`).
- **Read:** `voucherBalance(address,uint8)->uint256`; `budget(uint8)->uint256`; `programs(uint8)->(uint256 minSpaces,uint256 rate,uint256 thresholdBps,uint256 cap,uint256 expiry)`; `allowedScope(uint8,bytes32)->bool`; `enrollment(address)->(uint8 mode,uint256 spaces,uint256 start,uint256 end,bool enrolled)`; `application(address)->uint8`; `registeredVault(address)->bool`; `outstanding/cumulativeIssued/cumulativeSpent/cumulativeReturned/cumulativeBudgetReturned(uint8)->uint256`; `getClaim(address,uint8,uint32)->(uint256 first,uint256 second,uint256 amount,uint8 status,bytes32 reason)`; `expiry(uint8)->uint256`; `precheckApproval(address caller,address building,uint8 program,uint32 period)->bytes4`; `precheckSpend(address building,bytes32 scope,uint256 amount,address recipient)->bytes4`; `district/platform/token/settlement/clock/bank/returnWallet()->address`.
- **Write:** `fundBudget(uint8 program,uint256 amount)` (district, 사전 token `approve` exact amount); `applySupport(uint8 mode)` (지원 신청자); `enroll(address building,uint256 spaces,uint256 start,uint256 end)` (district); `submitRecord(address building,uint8 program,uint32 period,uint256 first,uint256 second)` (platform); `approveClaim(address building,uint8,uint32)`/`holdClaim(address,uint8,uint32,bytes32 reason)`/`rejectClaim(address,uint8,uint32,bytes32 reason)` (district); `issueClaim(address,uint8,uint32)` (발행 bank A); `spend(address recipient,bytes32 purpose,uint256 amount)`은 wired vault만; `returnExpired(address building,uint8 program)` 및 `returnBudgetExpired(uint8 program)`는 누구나.
- **SettlementVault에서 정의/노출:** `wireVault(address)`는 deployer; `wireVoucherIssuer(address)`는 vault deployer; `applyForSupport()`는 permissionless. 초기 연결·지원 흐름은 현재 배포 뒤 재설정할 수 없다.
- **Events:** `IssuerConfigured(address indexed district,address indexed platform,address token,address settlement,address clock,address returnWallet)`; `ProgramConfigured(uint8 indexed program,uint256 minSpaces,uint256 rate,uint256 thresholdBps,uint256 cap,uint256 expiry)`; `ProgramScopeRegistered(uint8 indexed program,bytes32 indexed scope)`; `VaultWired(address indexed vault)`; `SupportApplied(address indexed building,uint8 mode)`; `BuildingEnrolled(address indexed building,uint8 mode,uint256 spaces,uint256 start,uint256 end)`; `MonthRecorded(address indexed building,uint8 indexed program,uint32 indexed period,uint256 first,uint256 second)`; `ClaimApproved(address indexed building,uint8 indexed program,uint32 indexed period,uint256 amount)`; `ClaimHeld/ClaimRejected(address indexed building,uint8 indexed program,uint32 indexed period,bytes32 reason)`; `VoucherIssued(address indexed building,uint8 indexed program,uint32 indexed period,uint256 amount)`; `BudgetFunded(uint8 indexed program,address indexed district,uint256 amount)`; `VoucherSpent(address indexed building,address indexed recipient,bytes32 indexed purpose,bytes32 scope,uint256 operatingAmount,uint256 incentiveAmount)`; `VoucherReturned(address indexed building,uint8 indexed program,address indexed returnWallet,uint256 amount)`; `BudgetReturned(uint8 indexed program,address indexed returnWallet,uint256 amount)`.
- **권한/서명:** funding/enrollment/claim decisions district; records platform; issuance bank A; spending is called by wired vault; `return*` permissionless. Registry/program configuration은 생성 시 고정.
- **사전 점검/오류:** `precheckApproval` 순서대로 caller/program/claim 상태/enrollment·mode/약정 월 포함/성과/expiry 검사. 가능한 selectors `ForbiddenRole`, `InvalidProgram`, `ClaimMissing`, `ClaimFinalized`, `EnrollmentMissing`, `SupportModeMismatch`, `CommitmentMissing`, `MinimumOpenSpacesNotMet`, `UsageBelowThreshold`, `InvalidAmount`, `VoucherExpired`. `precheckSpend`는 wired vault/issuer, amount, scope, expiry, 합산 voucher balance, 고객 등록, token/wholesale 자금 및 연결 검사; `ScopeNotAllowed`, `VoucherExpired`, `InsufficientVoucherBalance` 등. expiry 시각 자체는 유효, 이후 만료.
- **revert:** `ExactAllowanceRequired`, `DuplicateRecord`, `FuturePeriod`, `ClaimNotApproved`, `AlreadyIssued`, `BudgetExceeded`, `NotExpired`, `EmptyVoucherBalance`, `EmptyBudget`, ERC20/SafeERC20 errors 등. 모든 ABI error 정의를 revert data decoder에 등록한다.
- **Backend:** 잔액 조회는 프로그램별 `voucherBalance(vault,id)`로 한다. `budget`은 구청 미배정 예산. 운영보전금 우선 소비는 계약 로직. 인증/감사 상태를 DB에 복제해 온체인 정본처럼 보이지 않도록 한다.

### 2.4 MockDepositToken (A/B 동일 ABI)

- **상태/요구사항:** 두 개 인스턴스 존재. 예금토큰 전환·고객 토큰·은행 간 지급 leg (`AUTH-02`, `SET-04`, `BANK-01/03/05`, `AUD-01`).
- **Read:** 표준 ERC20 `balanceOf(address)->uint256`, `allowance(address,address)->uint256`, `totalSupply()->uint256`, `decimals()->uint8`(항상 0); `bank()->address`; `registered(address)->bool`; `depositBalance(address)->uint256`; `depositRecorded(bytes32)->bool`; `settlementOnly(address)->bool`; `voucherFunder(address)->address`; `settlement()/wholesale()->address`; cumulative values `cumulativeConverted/cumulativeRedeemed/cumulativeSent/cumulativeReceived()->uint256`.
- **Write:** bank `registerCustomer(address)`/`recordDeposit(address,bytes32,uint256)`/`issue(address,uint256)`/`convertSettlement(address,bytes32,uint256)`; holder `approve(address,uint256)`/`transfer(address,uint256)`/`transferFrom(address,address,uint256)`/`redeem(uint256)`; 신청자 `applyToBank()`/`applyAsVault()`/`applyAsVoucherIssuer(address funder)`; 등록 token의 internal-call 표면 `settlementTransfer(address,address,uint256)`, `settlementBurn(address,uint256)`, `settlementMint(address,uint256)`는 settlement만 호출. `wireSettlement(address)`는 deployer.
- **Events:** `Transfer(address indexed from,address indexed to,uint256 value)`, `Approval(address indexed owner,address indexed spender,uint256 value)`, `DepositRecorded(address indexed customer,bytes32 indexed referenceId,uint256 amount)`, `DepositIssued(address indexed bank,address indexed customer,uint256 amount)`, `DepositRedeemed(address indexed bank,address indexed customer,uint256 amount)`, `InterbankSent(address indexed customer,uint256 amount)`, `InterbankReceived(address indexed customer,uint256 amount)`, `TokenConfigured(address indexed bank,address indexed wholesale)`, `SettlementWired(address indexed settlement)`, `VaultApplied(address indexed vault)`, `VoucherCustodyApplied(address indexed issuer,address indexed funder)`.
- **권한/서명:** 토큰별 bank 주소만 register/deposit/issue/convert. 고객은 자기 신청/상환/일반 transfer를 실행. Settlement 전용 경로는 연결된 `InterbankSettlement`만.
- **사전 점검:** 전용 precheck 없음. `eth_call` 및 token/customer/deposit/settlement 조회를 이용. errors `ForbiddenRole`, `NotRegisteredCustomer`, `DuplicateDeposit`, `InvalidAmount`, `DepositMissing`, `InsufficientBalance`, `SettlementAmountMismatch`, `AlreadyWired` 및 ERC20 errors.
- **Backend:** 은행 A와 B 주소를 같은 ABI로 연결. `convertSettlement`는 `SettlementSubmitted`에서 가져온 amount와 일치해야 한다. 은행 간 전송 실행 leg를 직접 호출하지 말고 `executePayment`/vault 경로를 호출한다.

### 2.5 MockWholesaleCBDC

- **상태/요구사항:** 존재. 모의 은행 결제 준비금 원장 (`BANK-02/05`).
- **Read:** `balanceOf(address)->uint256`, `totalSupply()->uint256`, `banks(address)->bool`, `applicationOf(address)->address`, `customerBank(address)->address`, `centralBank()/settlement()->address`, `decimals()->uint8`(0).
- **Write:** centralBank `registerBank(address)`/`issueWholesale(address,uint256)`; 등록 bank token만 호출 `applyCustomer(address)`/`registerCustomer(address)`; settlement만 `settle(address from,address to,uint256 amount)`; deployer `wireSettlement(address)`. ERC20 `transfer/transferFrom/approve` ABI에는 있으나 함수는 항상 `ForbiddenRole` revert.
- **Events:** `BankRegistered(address indexed bank)`, `WholesaleIssued(address indexed bank,uint256 amount)`, `CustomerApplied(address indexed bank,address indexed customer)`, `CustomerRegistered(address indexed bank,address indexed customer)`, inherited ERC20 `Transfer(address indexed from,address indexed to,uint256 value)` and `Approval(address indexed owner,address indexed spender,uint256 value)`, `SettlementWired(address indexed settlement)`, `WholesaleConfigured(address indexed centralBank)`.
- **권한/서명:** 중앙은행 주소, `MockDepositToken` instance, `InterbankSettlement` instance 및 deployer로 제한.
- **사전 점검:** 전용 precheck 없음. `ForbiddenRole`, `InvalidAmount`, `AlreadyRegistered`, `ApplicationMissing`, `InsufficientWholesale`, `InvalidConfiguration`, ERC20 errors를 simulation으로 처리.
- **Backend:** bank 준비금 조회/예상 잔액 대사. 은행간 지급 중 `settle`을 별도 거래로 보내지 않는다.

### 2.6 InterbankSettlement

- **상태/요구사항:** 존재. 같은 체인 transaction 안의 A token burn → wholesale 이동 → B token mint (`BANK-01~05`, `NFR-03`).
- **Read:** `wholesale()->address`, `tokenOf(address bank)->address`.
- **Write:** `pay(address payerToken,address payeeToken,address payee,uint256 amount)`는 실제 지급 caller인 vault/issuer가 내부 호출; `registerToken(address token)`은 deployer.
- **Events:** `InterbankSettled(address indexed payerBank,address indexed payeeBank,address payer,address payee,uint256 amount)`; same-bank path는 `SameBankSettled(address indexed bank,address indexed payer,address indexed payee,uint256 amount)`; `TokenRegistered(address indexed bank,address indexed token)`; `SettlementConfigured(address indexed wholesale)`. 세 token `Transfer`와 동일 tx hash로 확인한다.
- **권한/서명:** `pay`의 msg.sender는 지급 주체 계약; backend가 이 모듈을 직접 호출하지 않는다.
- **사전 점검/오류:** 개별 precheck 없음. payer/payee token 등록/주소, amount, 등록 고객과 잔액, wholesale, settlement 연결 검증. `InvalidConfiguration`, `InvalidAmount`, `ForbiddenRole`, `InsufficientBalance`, `InsufficientWholesale`, ERC20/custom errors. 어떤 leg라도 실패하면 transaction 전체 rollback.
- **Backend:** 지급 action은 `SettlementVault.executePayment` 1회만 제출한다. 성공 receipt의 `InterbankSettled` 및 `PaymentExecuted`, 같은 TX Transfer logs를 확인한다. 실패 TX는 어느 leg도 완료된 것으로 표시하지 않는다.

### 2.7 DemoClock

- **상태/요구사항:** 존재. 투표·월·만료의 단일 시연 시간 (`AUTH-05`, P0 DemoClock).
- **Read:** `operator()->address`, `timestamp()->uint256`, `period()->uint32` (`YYYYMM`, UTC+9).
- **Write:** `advance(uint256 next)` operator만.
- **Events:** `ClockConfigured(address indexed operator,uint256 timestamp)`; `ClockAdvanced(uint256 previousTimestamp,uint256 timestamp)`.
- **권한/사전 점검:** operator 서명 주소만. precheck 함수 없음. strictly forward이고 시간 상한 이내여야 하며 `ForbiddenRole`, `InvalidTime`.
- **Backend:** 업무 판정 전 `timestamp()`와 `period()`를 읽고 저장. `ClockAdvanced` 로그를 인덱싱한다. 서버 UTC 시계로 기간 판정을 대체하지 않는다.

## 3. selector·실패 의미

| 분류 | 근거 / 처리 |
|---|---|
| Selector | precheck의 `bytes4`는 custom error selector. `0x00000000`만 그 시점에서 통과. `INTERFACE.md`의 오류명 및 ABI `error` 정의로 `selector -> symbolic error -> API reason code` 맵을 만든다. ABI에서 찾지 못하면 원본 4바이트를 보존하고 `UNKNOWN_CONTRACT_ERROR`로 표시하며 추측하지 않는다. |
| API 입력/RBAC 실패 | 로컬 검증·권한 실패, 서명 전. 이유/사용자/action 감사. TX hash 없음. |
| Precheck 실패 | 온체인 eth_call 결과 bytes4; transaction/event 없음. 실패 잔액 불변은 실패 후 동일 block/tag의 읽기로 확인 가능. TX hash 없음. |
| Simulated revert | 전송 전 eth_call에서 revert data가 반환됨. precheck 실패와 별도 분류. TX hash 없음. |
| Submitted revert | 실제 TX가 전파되었지만 receipt status 0. hash/receipt 저장 가능, contract state/log는 revert됨. selector/revert data가 RPC에 없을 수 있으므로 `reason_unknown` 허용. |
| Receipt 성공 | receipt status 1과 요구 confirmations 정책 확인 전에는 완료 아님. PaymentRequested에서 event `requestId` 수집. |
| RPC timeout/receipt 누락 | outcome unknown. 같은 nonce/hash 조회; 성공/실패를 추정하지 않고 새 nonce 재서명 금지. |

`contracts/docs/INTERFACE.md`의 일부 화면 사유 코드는 문서 자체에 “제안”으로 표시되어 있다. 프로젝트 API 공개 reason code 표는 FE/BE 합의 전 `[확인 필요]`다. 자세한 요구사항 불일치는 [OPEN_ISSUES.md](./OPEN_ISSUES.md)에 기록한다.

## 4. 실제 인터페이스가 아닌 이름

| 문서/제안 표기 | 현재 코드에서 사용할 실제 인터페이스 |
|---|---|
| `registerRule` / `verifyApproval` | `BuildingGovernance.propose`, `SettlementVault.precheckExecution` / `requestStatus` |
| `creditFund` / `FundCredited` | `submitSettlement` + `MockDepositToken.convertSettlement` + `SettlementConverted` / `Transfer` |
| `executeDisbursement` / `DisbursementExecuted` | `SettlementVault.executePayment` / `PaymentExecuted` |
| `issueVoucher` / `VoucherReclaimed` | `VoucherIssuer.issueClaim` / `VoucherReturned` |
| `settleAcrossBanks` | `InterbankSettlement.pay`, executePayment 내부 경로 |
| `SettlementVault` 3재원 버킷 | 실제로 parking token balance + VoucherIssuer의 program 0/1 balances |

## 5. 요구사항·백엔드 작업 매핑

| 모듈 | 주요 요구사항 | 백엔드 작업 |
|---|---|---|
| Governance | AUTH-01/04, GOV-01/02, SUB-04/05 | 역할 주소검증, action allowlist, proposal/vote 조회·전송, 정책/이벤트 projection |
| Vault | SET-02~06, GOV-03~05, BANK-01~05, AUD-01~03 | bytes32 정산 중복/매핑, precheck, Job↔requestId/event/receipt 매핑, 지급 작업 |
| VoucherIssuer | SUB-01~06, AUD-01/03 | 정확한 allowance 후 funding, enrollment/claim APIs, program balances, 목적/기한 사전검사와 반납 |
| DepositToken | AUTH-02, SET-04, BANK-01/03/05, AUD-01 | A/B ABI config, 입금 대사, 0-decimal 정수액 검증, 잔액/read events |
| WholesaleCBDC | BANK-02/05 | 준비금 조회, 초기설정만 허용, 결제 leg는 별도 호출 금지 |
| InterbankSettlement | BANK-01~05, NFR-03 | 내부 실행 모니터링·동일 tx logs 확인 |
| DemoClock | AUTH-05 및 기간 관련 전체 항목 | 체인 시계 읽기/advance 작업과 `ClockAdvanced` 보존 |
