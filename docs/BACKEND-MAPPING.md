# 백엔드와 계약 연결

`INHA-HANARO-2026/backend`의 `integrated` 브랜치는 FastAPI에서 `CHAIN_DEPLOYMENT_FILE`로 배포 JSON을 읽는다. 공개 장부 API는 GIWA에서 조회한다. 브랜치의 `contracts-main/`은 11-20 계약 사본이므로, 최신 배포에 연결하려면 Grant 이름에 맞춰 ABI, 주소 키, 오류 selector, 이벤트 topic을 함께 갱신한다. [팀 가이드의 배포·ABI 안내와 이름 대응표](TEAM-GUIDE.md#백엔드-연결)

배포 JSON의 `network`, `chainId`, `contracts`, `roles`로 연결을 구성한다. `contracts`는 11개 주소, `roles`는 25개 주소다. 은행별 `MockDepositToken (은행 H)`부터 `MockDepositToken (은행 D)`까지 실제 키는 H·A·B·C·D 다섯 개이며 같은 토큰 ABI를 쓴다. 기록에 보이는 거래 해시는 영수증의 `transactionHash`에서 읽는다. 탐색기에서 `/tx/<해시>`를 붙이면 해당 거래를 열 수 있다. [GIWA Sepolia Explorer](https://sepolia-explorer.giwa.io)

## 업무와 계약 대응

| 업무 | 쓸 때의 계약과 역할 | 장부가 읽을 값 |
| --- | --- | --- |
| 주민 합의와 활성 규칙 | 건물 대표가 `BuildingGovernance.propose` → `recordAgreement`를 호출한다. 합의 원문과 집계 근거는 체인 밖에 보관한다. | `ProposalRegistered`, `AgreementRecorded`, `ProposalClosedEvent`, `PolicyActivated`, `activePolicy()`, `rule(purpose)` |
| 주차 수익 전환 | 플랫폼이 `SettlementVault.submitSettlement`로 정산 ID와 건물 몫을 제출한다. 입금 대사 뒤 은행 H가 자기 토큰의 `convertSettlement`를 같은 ID로 호출한다. | `getSettlement(id)`, `SettlementSubmitted`, `SettlementConverted`, 은행 H 토큰의 건물 공용 지갑 잔액 |
| 업체 지급 | 건물 대표의 `requestPayment` → 주민의 `confirmService`·`approvePayment` → 지급 은행의 `executePayment`. 주차 수익은 H, 지원금은 A에 배정한다. | `requestStatus`, `precheckRequest`, `precheckExecution`, `PaymentRequested`, `ServiceConfirmed`, `PaymentApproved`, `PaymentExecuted` |
| 구청 예산 충전과 가입 | 은행 A의 `recordDeposit` → `issue`, 구청의 정확한 금액 `approve` → `fundBudget`. 건물 공용 지갑의 `applyForSupport` → 구청의 `enroll`. | `BudgetFunded`, `budget(program)`, `application`, `enrollment`, `allowedScope`, `expiry` |
| 월 심사·배정·반납 | 플랫폼의 `submitRecord` → 구청의 `approveClaim`·`holdClaim`·`rejectClaim` 중 해당 호출 → 승인 건을 은행 A가 `issueClaim`. 만료 뒤 `returnExpired`·`returnBudgetExpired`를 호출할 수 있다. | `getClaim`, `precheckApproval`, `precheckSpend`, `GrantIssued`, `GrantSpent`, `GrantReturned`, `BudgetReturned`, `grantBalance(building, program)` |
| 타행 결제 | 지급 거래 안에서 지급 토큰 소각 → 기관용 디지털화폐 이전 → 수취 토큰 발행. | 같은 영수증의 `InterbankSettled`와 세 `Transfer`, 은행별 토큰 및 기관용 디지털화폐 `balanceOf` |
| 시간과 월 표시 | 시연 운영이 `DemoClock.advance`를 호출한다. | `timestamp()`, `period()`, `ClockAdvanced` |

정산 ID는 예시 `ST-2026-10-001`처럼 UTF-8 바이트 오른쪽을 0으로 채운 `bytes32`다. 지급 요청 ID는 확정 영수증의 `PaymentRequested`에서 읽는다. 잔액은 은행별 일반 예금토큰 `balanceOf`, 프로그램별 `grantBalance`와 `budget`, 기관용 디지털화폐 `balanceOf(bank)`를 사용한다.

사전 점검이 `0x00000000`이면 점검한 블록에서 검사를 통과했다. 지급 거부 사유를 화면에 남기려면 백엔드에서 selector를 해석해 기록한다. 되돌린 거래는 지급 이벤트가 사라지므로 영수증 상태와 거래 해시로 확인한다. 구청이 보류·반려를 기록할 때는 각각 `ClaimHeld`·`ClaimRejected` 이벤트를 읽는다. [오류 사유 코드와 ABI](INTERFACE.md#오류와-화면-사유-코드)
