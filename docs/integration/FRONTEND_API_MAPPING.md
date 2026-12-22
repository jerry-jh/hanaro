# FE-1 화면·API 매핑

2026-11-21 KST. 브랜치 `frontend-fe1-fe2-readonly`. 실제 대상은 압축 해제된 `frontend-resident/apps/frontend-v2`, `frontend-district/apps/console`, `back`이다. 원본 zip은 현재 작업공간에 없다. 두 저장소의 루트 `src`는 별도 기존 앱이며 통합·교체하지 않았다. 아래 경로는 각 앱의 `src` 기준이다.

## 계약과 운영 게이트

후속 18:12 KST 모바일 Next 서버 프록시→Railway 실조회도200이었다. 이 시점 block41907218에서 세 잔액0·activity0을 확인했다. [프록시 HTTPS 증거](verification/mobile-proxy-https-smoke.json). 아래 block41904799는 앞선 캡처이자 로컬 fixture 기준이다.

정본 캡처: [배포 OpenAPI](verification/openapi.json), [HTTPS 결과](verification/https-smoke.json), [공개 응답](verification/public-ledger.json). 2026-11-21 17:31 KST 조회 결과 health 200/ready=true/database=ok/chain=ok, `/ready` 404, 공개장부 200이다. chain 91342, block 41904799, 세 잔액 모두 0원, 공개 activity 0건이다. 이 값은 조회 시점의 실제 값이며 fixture 시나리오와 무관하다.

배포 SHA 49cae6f·DB revision 0002·미등록 AUTH/CORS·쓰기 false는 이전 검증 기준이다. 이번 승인된 읽기만으로 SHA·DB revision·비공개 설정을 다시 확인할 수 없으므로 기존 기준을 유지한다. health.ready=true는 migration 0003 준비 완료를 의미하지 않는다. 로컬 `back/app/main.py`의 `/ready`·스키마 점검 및 RPC 개선은 미배포다.

`lib/hanaro/contract.ts` / PC `lib/contract.ts`는 캡처 OpenAPI의 전체 schema로부터 생성했다. `tools/generate_frontend_contract.py`로 재생성한다. `contract-fixture.ts`는 실제 공개 응답을 `satisfies LedgerResponse`로 검사한다. PC의 기존 타입은 Demo 표시 모델이며 `read-adapters.ts`가 지원금·정책·지급·장부의 wire 응답을 변환한다. 정산은 0003 이전에 요청 자체를 막는다.

공통 표기: **P**=익명 공개장부만 운영 실연동, **A**=개별 principal·건물 범위 인증 준비 중, **S**=0003 인수 전 차단, **U**=대응 API 없음. A는 프론트 역할 선택으로 해제되지 않는다. 모든 보호 조회는 Bearer principal의 비어 있지 않은 roles와 building_ids 검사를 받으며, 감사·이력의 추가 역할 투영은 서버가 결정한다.

## 모바일

| 화면·컴포넌트 | 기존 출처 / Mock 여부 | 실제 경로·요청 → 응답 | 인증·역할 / R·W | 현재 연결·수정 파일 | 검증 |
|---|---|---|---|---|---|
| 102 홈·공동금고·투표·상세 `resident-app`, `benefit-summary`, `detail-sheet` | `data/preview.ts`, 하드코딩 Preview | 대응 조회는 아래 장부·정책이나 이 화면은 Preview 보존 | Mock 로컬 선택만, 실제 W 없음 | 기존 파일 보존, 실연동 대상 아님 | 390px 102 화면·탭 렌더 |
| 103 관리비 / 104 혜택 홈 `resident-live` | 과거에는 member 장부·정책·actions 동시 조회 및 세대당 계산 | GET `/v1/ledger/{id}?view=public` → `LedgerResponse`; 관리비 계산 API 없음 | 익명 R / W 비활성 | P, 관리비·청구·세대별 혜택은 U로 `—`; `client`, `model`, `resident-live` | zero·401/403/503·malformed·loading fixture |
| 103·104 재원 잔액·자금 내역 | 기존 `resident-103/104`의 하드코딩 시안과 Live 분리 | 위 공개장부 → chain 재원 3종 / activity / event_window | 익명 R | P; `public-ledger.ts`의 선택된 공개 필드만 표시 | source/block/window, 빈 activity, 금액 overflow·잘못된 audience 거부 |
| 103·104 정책·투표·안건 상세 | Live member policy, Preview 로컬 안건 | GET `/v1/buildings/{id}/policy` → `GovernanceResponse`; `/proposals/{proposal_id}` → `ProposalResponse` | A / R; 주민별 vote는 후속 | `protectedReads.policy`, 프록시 allowlist; 기본 화면은 인증 준비 중 | 대표보고 yes_count와 개별 votes 분리, 개인 반대·미투표 생성 금지 |
| 지원금 상세·청구·지급 상태 인터페이스 | 기존 프록시 일부만 존재 | GET `/support` → `SupportResponse`; `/claims/{0\|1}/{YYYYMM}` → `ClaimResponse`; `/requests/{id}` → `PaymentReadResponse` (앞에 `/v1/buildings/{id}`) | A / R | `protectedReads`, `contract`, `gateway`; 공개 잔액과 상세를 혼동하지 않음 | generated wire types / proxy 경로·범위 |
| 연결 세션 `gateway`, catch-all `route.ts` | 수동 토큰 검증→HttpOnly 쿠키, 완전한 로그인 아님 | POST `/api/hanaro/session`은 upstream GET `/v1/actions`로 후보 검증 | 사용자별 발급·회수 미구현 | 코드 보존, 공개 오류에서 토큰 입력 제거 | CSRF·cookie injection·remote localToken 금지 |
| 투표 Job UI·상태 | `client.submitVote`, `sessionStorage` 업무 키/Job ID | POST `/v1/actions/vote`; POST `/v1/jobs/{id}/dispatch`; GET `/v1/jobs/{id}` → `JobResponse` | W 및 receipt 변경 GET | **운영 전송 차단**. `HANARO_LOCAL_MODE=1`, 루프백 백엔드와 직접 주입한 `fixtureWrites`로 격리 검증 | 재시도 동일 키/ID, receipt=1 확인, UNKNOWN 미확정 |
| 기존 103/104 시안 `resident-103`, `data/resident-*` | 기존 시연용 하드코딩, 개별 감액·배분 예시 | 실 API 대응 아님 | Mock | 보존; `mode=mock`, `preview=1` | 기존 시안 screenshot |
| 최신 시나리오 `LatestScenario` + 기존 `ResidentLive` 프레임 | `scenario.ts`, **로컬 예상값** | API 호출 없음 | Mock R | `mode=mock&resident=104&scenario=latest`; 분리 지급·반납 후 잔액 | 금액/은행/목적 fixture 검사 |

실모드 기본값은 서버 URL이 있으면 104호다. `mode=real`은 URL 미설정도 Real 오류로 처리한다. 102호는 어떤 모드에서도 기존 Preview이며 실연동이라고 표시하지 않는다. `ResidentDemo`의 역할 선택은 화면 시안 선택이다.

## 기관 PC

각 표의 업무 경로는 `/v1/buildings/{building_id}`가 앞에 붙는다. 원시 데이터는 `api.ts` → 해당 store → components 순으로 흐른다. 기존 `data.ts`·localStorage 상태는 Mock 전용이다. 모든 기관의 공통 shell은 Real일 때 업무 조회 오류와 독립적으로 `PublicLedger`를 표시한다.

| 기관 / 화면·컴포넌트 | 현재 출처 / Mock·하드코딩 | 실제 경로·응답 타입 | 역할 / R·W | 상태·수정 파일 | 검증 |
|---|---|---|---|---|---|
| 공통 기관 선택·shell·로딩·오류 | `orgs`, `shell`, store | 공개장부 및 `/v1/actions` → `ActionsResponse` | 익명 R / actions A | P; `api`, `readonly`, `PublicLedger`, `shell`, `orgs` | 전체 기존 route, 5은행 명칭, loading/error |
| 구청 대시보드 `views/DashboardView` | `store`, 건물22개·월별 시계열 fixture | `/support`, `/claims/{program}/{period}` 및 member 장부 → Support/Claim/Ledger | district, A / R | 공개 잔액 P; 전체 건물 목록·원천 통계 U | 기존 카드 유지, 인증/미지원 표시 |
| 구청 운영보전금·인센티브 심사 `ProgramView` | 동일 store / 개방일·증빙·과거 실적 fixture | `/claims/...`, `/claims/.../history` → ClaimResponse/SupportHistoryResponse | district A / R; approve/hold/reject W 차단 | `api`, `read-adapters`, `store`; 원문 증빙 API U | 운영/인센티브 분리, 쓰기 guard |
| 구청 바우처 사용·반납 `VoucherView` | 장부·잔액 / 기존 mock 사용·반납 | `/support`, member 장부 → Support/Ledger | district A / R; return_expired W 차단 | `read-adapters`, `VoucherView` 재원별 fund_parts | 혼합 지급 중복 금액 방지 |
| 구청 승인 내역 `HistoryView` | claim·장부·audit / fixture 날짜·메모 | `/claims/.../history`, `/audit` → SupportHistory/AuditResponse | A / R | principal·이력 인수 후; 메모 저장은 기존 브라우저 Mock | 권한 오류 및 상태 구분 |
| 구청 예산 `BudgetView` | support.programs.unallocated_budget / demo charge | `/support` → ProgramRead.unallocated_budget | district A / R; fund_budget* W 차단 | 프로그램 전체 미배정 예산, 건물 잔액과 별도 | 예산/건물 잔액 합산 금지 |
| 은행 A·H 대시보드 `bank/Dashboard`, `parts` | `bank-store`, 기존 bank-a 컴포넌트 재사용 | `/v1/actions`, support·claims·장부 | bankA/bankH A / R | H 주차수익·A 지원금 업무 분리; `bank/page`, `bank-store` | A/H 메뉴·지급 source별 필터 |
| 은행 H 정산 전환 `bank/Work.SettlementView` | 정산 fixture·입금확인 Demo | `/settlement?settlement_id=...` → SettlementReadResponse | bankH / R S, 입금확인·convert W 차단 | `api.readBarrier`, `bank-h/page`; A 고정 전환 제거 | SCHEMA_NOT_READY·잘못된 역할 방지 |
| 은행 A 바우처 발행 `IssueView` | Approved/Issued claim / fixture | `/claims/...` → ClaimResponse; issue_claim Job | bankA A / R; W 차단 | H에 발행 메뉴·task 없음 | Approved≠Issued, CONFIRMED≠Issued |
| 은행 A·H 지급 `PaymentView` | request·잔액·Job / fixture | `/requests/{id}` → PaymentReadResponse; execute_payment Job | ParkingRevenue=bankH, Voucher=bankA / R A, W 차단 | wire 문자열 source→기존 표시 0/1 adapter | H→B·A→C/D scenario, Paid 별도 |
| 은행 A·H 은행간 결제 `Lookup.InterbankView` | 장부 activity→`interbank.ts` / 이름은 fixture | member 장부 → LedgerResponse | A / R | `fund_parts`, 송·수취 은행 표시, 모르는 이름 U | 단일 TX별 금액·재원 분리 |
| 은행 A·H 결제 계정 `AccountView` | 결제계정 시작액·이전액 demo_setting | 대응 API 없음 | U | Real에서는 NOT_SUPPORTED | 0원·빈 목록으로 위장 금지 |
| 은행 A·H 고객 지갑 `WalletView` | support.balances / fixture 고객 목록 | `/support` → SupportResponse | A / R | 건물 지갑 잔액만 지원, 전체 고객 목록 U | chain/source·건물 범위 |
| 은행 A·H 거래 내역 `LedgerView`·감사 `AuditView` | member 장부·audit / mock | member 장부; `/audit` → AuditResponse | A / R | 공개 화면과 별도 인증 투영 | 공개에 audit/주소/원문 추가 금지 |
| 미유올 대시보드 `miyuol/Dashboard` | `miyuol-store` / 매출·실적 원천 fixture | 정산·claims 조회만 존재, 내부 원천 목록 API 없음 | platform A / R, S/U | 공개장부 P; 원천매출/개방일은 U | fixture를 실매출로 표시하지 않음 |
| 미유올 정산·실적 제출 `miyuol/Work` | 원천 fixture 및 폼 | submit_settlement/submit_record Job; `/settlement`, `/claims` | platform / W 차단·R S/A | `jobs`, `job-flow`, `miyuol-store` | 키/Job 재사용, 생성·제출·확정 상태 |
| 미유올 이력 `miyuol/History` | 정산·claim·Job / fixture | `/settlement/history`, `/claims/.../history` | platform / R S/A | 정산 S, 원천 목록 U | DB와 체인 상태 분리 |
| 한국은행 대시보드·결제내역 `payments/Bok` | `payments-store`, interbank / mock | member 장부; 기관 결제계정 조회 API 없음 | centralBank A / R·U | 경로 H/A→B/C/D 표시, 계정값 U | 기존 dashboard·interbank route |
| 한국은행 결제 계정 `BokAccountView` | `SettlementAccounts` demo_setting | 없음 | U | Real NOT_SUPPORTED | 초기 발행액 임의 생성 금지 |
| 은행 B 대시보드·수신 `payments/BankB` | payments-store의 그룹 장부 | member 장부 → LedgerResponse | bankB A / R | 공개장부 P; protected 수신 인수 후 | 청소비 H→B 시나리오 |
| 은행 B 고객지갑 `CustomerWalletView` | 업체 시작 잔액·환전 mock | 업체별 잔액 API 없음 | U | Real NOT_SUPPORTED | 0원 대체 금지 |
| 업체 입금 `VendorDeposits` | 업체 이름과 시작액 fixture | 건물 공개장부는 업체 계좌 명세가 아님 | U | 공개장부 P, 업체 명세 U | fixture 출처 유지 |
| 업체 예금 전환 `VendorConvert` | localStorage 모의 전환 | API 없음 | U / W 차단 | 기존 Demo 보존 | 실전환 기능 생성 금지 |
| 시연 운영 `operator/Dashboard` | clock·policy·claims·activity / mock | `/v1/demo/clock`, `/policy`, `/support`, claims | operator A / R, advance_clock/close W 차단 | 대표보고는 집계만 표시, no/no-vote 생성 없음 | representative/unknown fixture |
| C·D 은행 관리자 | 기존 전용 화면 없음 | 전용 업무 정의 없음 | 수취 역할만 | `OrgKey`에 포함, 메뉴 비활성; 전용 route 없음 | 추가 화면 부재 |
| 최신 시나리오 readout `LatestScenario` | `scenario.ts`, local_expected_scenario | 운영 API 아님 | Mock R | `?scenario=latest`; legacy 본문과 섞지 않고 readout 표시 | 도색100,000·조명20,000·만료20,000 |

## 계약 차이·수정 경계

- 실제 `PaymentReadResponse.payment_source`는 숫자가 아니라 `ParkingRevenue | Voucher`, approvals는 수가 아니라 개별 배열이며 `approval_count`가 별도로 있다. request_event가 실제 필드다. PC adapter에서만 기존 표시 모델로 변환한다.
- support는 `active_support_mode`, `application_mode`, `enrollment`, programs의 `min_spaces/rate/threshold_bps/cap/allowed_scopes`다. 기존 `support_mode/enrolled/rule`은 표시 모델이다. FacilityImprovement를 관리비 감액으로 바꾸지 않는다.
- LedgerActivity funds는 문자열 배열이 아니라 `{fund,amount}` 배열이고 effect에 deposit이 있다. per-fund 금액을 보존한다. amount_source=database_request, source=chain도 허용한다.
- 정산 record의 실제 필드는 building_share, operator_share, pg_fee_amount, offchain_reference다. 기존 building_amount 등 Demo 별칭을 wire로 간주하지 않는다. 0003 인수와 어댑터 검증 전 정산 legacy 화면은 차단한다.
- 배포와 로컬 `DepositConfirmationResponse.actor_role`는 여전히 Literal bankA다. 반면 5은행 권한 검사·실제 parking 역할은 bankH다. 프론트 generated 계약은 bankA를 그대로 보존하고, Mock 주차수익 근거는 H를 사용한다. 이 백엔드 응답 메타데이터 불일치는 FE-3/4 차단 사항으로 보고하며 금융 로직을 고치지 않았다.
- 구형 2은행 결제계정·다건 기관 시연 fixture는 보존했다. 최신 5은행 readout을 별도로 사용하며 구형 도색120,000 단일 지급 정책과 최신 도색100,000/조명20,000 분리 정책의 차이는 사용자·팀 확정 대상이다.

검증 방법과 환경변수·인증·CORS·후속 인수는 [통합 보고서](FRONTEND_BACKEND_INTEGRATION_REPORT.md), [배포 체크리스트](FRONTEND_DEPLOYMENT_CHECKLIST.md)를 따른다.

<!-- GENERATED INVENTORY -->
## 배포 OpenAPI 경로 전수 목록

아래는 캡처의 실제 경로다. Job GET은 읽기처럼 보여도 이번 단계에서 호출 금지다. public 예외는 서버의 view=public 런타임 분기로서 일반 Bearer OpenAPI 표기와 별도로 검증했다.

| Method | 경로 | 요청 / 성공 응답 타입 | 이번 범위 |
|---|---|---|---|
| GET | `/health` | — → 200: HealthResponse | 진단/계약 조회 |
| GET | `/v1/actions` | — → 200: ActionsResponse | A: 인증 인수 대기 |
| GET | `/v1/ledger/{building_id}` | — → 200: LedgerResponse | P: view=public만 |
| POST | `/v1/actions/{action}` | ActionCreateRequest → 202: JobResponse | 운영 실행 금지 |
| GET | `/v1/jobs/{job_id}` | — → 200: JobResponse | 운영 실행 금지 |
| POST | `/v1/jobs/{job_id}/dispatch` | — → 200: JobResponse | 운영 실행 금지 |
| GET | `/v1/demo/clock` | — → 200: ClockResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/policy` | — → 200: GovernanceResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/proposals/{proposal_id}` | — → 200: ProposalResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/policy/rules/{purpose}` | — → 200: RuleResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/requests/{request_id}` | — → 200: PaymentReadResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/support` | — → 200: SupportResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/claims/{program}/{period}` | — → 200: ClaimResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/support/history` | — → 200: SupportHistoryResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/claims/{program}/{period}/history` | — → 200: SupportHistoryResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/proposals/{proposal_id}/history` | — → 200: BusinessHistoryResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/requests/{request_id}/history` | — → 200: BusinessHistoryResponse | A: 인증 인수 대기 |
| GET | `/v1/buildings/{building_id}/audit` | — → 200: AuditResponse | A: 인증 인수 대기 |
| GET | `/v1/jobs/{job_id}/audit` | — → 200: AuditResponse | 운영 실행 금지 |
| POST | `/v1/buildings/{building_id}/settlement/deposit-confirmation` | DepositConfirmationRequest → 200: DepositConfirmationResponse | 운영 실행 금지 |
| GET | `/v1/buildings/{building_id}/settlement` | — → 200: SettlementReadResponse | S: 0003 전 차단 |
| GET | `/v1/buildings/{building_id}/settlement/history` | — → 200: SettlementHistoryResponse | S: 0003 전 차단 |

## 앱·화면 소스 전수 목록

화면별 연동 판정은 위 표를 적용한다. 아이콘·스크롤·shell·차트·상세 모달 등 공통 표시 컴포넌트는 직접 API를 호출하지 않으며 상위 store/props를 사용한다. 아래 목록은 실제 파일에서 생성했으며 존재하지 않는 화면을 가정하지 않았다.

### 모바일

| 파일 | 컴포넌트·함수 선언 |
|---|---|
| `app/layout.tsx` | RootLayout |
| `app/page.tsx` | Page |
| `components/benefit-summary.tsx` | BenefitSummary, BenefitBreakdown, BenefitDetail |
| `components/detail-sheet.tsx` | DetailSheet |
| `components/icons.tsx` | Icon |
| `components/latest-scenario.tsx` | LatestScenario |
| `components/resident-103.tsx` | Amount, Rows, DistrictCard, VoteProgress, VoteChoices, Resident103 |
| `components/resident-app.tsx` | BalanceCard, VoteSummary, AgendaSummary, VoteButtons, DetailRows, ResidentApp |
| `components/resident-demo.tsx` | ResidentDemo |
| `components/resident-live.tsx` | Rows, ResidentLive |
| `components/role-picker.tsx` | RolePicker |
### PC

| 파일 | 컴포넌트·함수 선언 |
|---|---|
| `app/bank-a/page.tsx` | Page |
| `app/bank-b/page.tsx` | Page, Shell |
| `app/bank-h/page.tsx` | Page |
| `app/bok/page.tsx` | Page, Shell |
| `app/district/page.tsx` | Page, Shell |
| `app/layout.tsx` | RootLayout |
| `app/miyuol/page.tsx` | Page, Shell |
| `app/operator/page.tsx` | Page, Shell |
| `app/page.tsx` | Home |
| `app/vendor/page.tsx` | Page, Shell |
| `components/bank/Dashboard.tsx` | BankDashboard |
| `components/bank/Lookup.tsx` | InterbankView, AccountView, WalletView, LedgerView, AuditView |
| `components/bank/page.tsx` | BankPage, Shell |
| `components/bank/parts.tsx` | MoneyLines, reqParts, Stt, PayStatus, Route, useTasks |
| `components/bank/Work.tsx` | Tabs, SettlementView, IssueView, PaymentView |
| `components/common.tsx` | notify, useNotice, Badge, Money, Tabs, Route, AmountInput, FieldError, Skeleton, Kpi, Card, Source, Tx, Empty, Spinner, WritesOff, JobLine, JobButton, usePaged, Pager, Drawer, Fold, ReasonModal, Search |
| `components/contract-results.tsx` | ContractResults |
| `components/DongBarChart.tsx` | DongBarChart |
| `components/latest-scenario.tsx` | LatestScenario |
| `components/miyuol/Dashboard.tsx` | MiyuolDashboard |
| `components/miyuol/History.tsx` | HistoryView |
| `components/miyuol/parts.tsx` | Badge, settleBadge, EvidenceInput, OpenDays |
| `components/miyuol/Work.tsx` | Tabs, StateCell, SettlementView, SettlePanel, RecordView, RecordPanel |
| `components/operator/Dashboard.tsx` | parseInput, kindsOf, rowsOf, ResultCell, AmountCell, ClockCard, ProposalCard, Metric, Metrics, Recent, OperatorDashboard |
| `components/payments/BankB.tsx` | Kpis, ReceiveTable, WalletTable, BankBDashboard, ReceiveView, CustomerWalletView |
| `components/payments/Bok.tsx` | useToday, InterbankTable, AccountsTable, Kpis, BokDashboard, BokInterbankView, BokAccountView |
| `components/payments/parts.tsx` | Result, Done, BankRoute, spanTabs |
| `components/payments/Vendor.tsx` | Kpis, ConvertCard, DepositTable, VendorDeposits, VendorConvert |
| `components/public-ledger.tsx` | PublicLedger |
| `components/shell.tsx` | useHashView, OrgSwitcher, AppShell |
| `components/TrendChart.tsx` | Line, lowestDong, TrendChart |
| `components/ui.tsx` | Perf, defaultMemo, Action, Status, ReviewRow, ReasonDialog |
| `components/views/BudgetView.tsx` | BudgetView, Charge |
| `components/views/DashboardView.tsx` | buildSeries, DashboardView, BarCard, ChartCard |
| `components/views/HistoryView.tsx` | HistoryView |
| `components/views/ProgramView.tsx` | ProgramView, detail, Evidence, Dots |
| `components/views/VoucherView.tsx` | group, VoucherView |
