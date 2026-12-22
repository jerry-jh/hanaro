# 최신 contracts 기반 FastAPI 호환성 검증

검증일: 2026-11-19, Asia/Seoul. **판정: 전달된 현재 작업 트리의 Solidity/ABI는 이전 검증본과 실질적으로 동일하며, 기존 FastAPI 금융 업무 코드를 유지할 수 있다. 최신 소스의 Foundry와 새 격리 Anvil 금융 경로는 통과했다. 배포 도구 회귀는 보완이 필요하고, 11월17일 명칭의 GIWA 배포는 실제 RPC가 없어 실검증하지 못했다.**

기계 판독 증거: [latest_contract_compatibility_1119.json](verification/latest_contract_compatibility_1119.json). 이번 변경물은 이 보고서와 검증 증거뿐이다. app/·Solidity·ABI·기존 배포 파일과 전달받은 도구/테스트 수정본은 고치지 않았다. 운영 DB 연결·migration·데이터 변경 및 GIWA 쓰기는 수행하지 않았다.

## 1. 비교 기준과 최신 파일 구성

- 백엔드 기준 commit: `f175aabbfd89cc0239ab2aff10918153eece41ee` (Phase4-4/4-5).
- 과거 실제 EVM 입력: `docs/verification/phase45_evm_regression.json`의 source SHA-256 및 이전 독립 EVM 보고서.
- 최신본: 현재 `contracts/` 작업 트리. 컨트랙트팀의 별도 upstream commit/tag는 제공되지 않았으므로 신규 Solidity 버전 번호나 배포일을 임의로 확정하지 않는다.
- 직접 Solidity 12개, ABI7개/배포 인스턴스8개(A/B는 같은 MockDepositToken ABI), script3개, 공통 config1개를 비교했다. vendored dependency를 새로 설치하거나 교체하지 않았다. Solidity0.8.30/Cancun/optimizer200 설정은 동일하다.
- 이전 EVM hash는 Git 기준 파일의 LF/CRLF 변형으로 출처를 확인했다. 줄바꿈만 다른 파일을 업무 로직 변경으로 계산하지 않았다. ABI는 JSON 전체 내용과 새 컴파일 artifact를 각각 대조했다. runtime 배포 bytecode의 동일성까지 추론한 것은 아니다.

현재 실질 변경:

| 파일 | 변경 |
|---|---|
| contracts/tools/local_kit.py | RPC User-Agent `local-kit/1.0`, 오류 유형/HTTP/JSON-RPC 사유·재시도 로그, URL/제어문자/길이 제한 추가. 반면 기존 UTF-8 명시와 cast JSON envelope 호환 처리 제거 |
| contracts/test/test_local_kit.py | RPC 실패/재시도/로그·동일 서명 재전송 테스트 추가. UTF-8/Foundry envelope 회귀 테스트 및 Foundry 부재 skip 조건 제거 |
| contracts/docs/INTERFACE.md | RPC 식별 문자열과 실패 로그 설명1곳 추가 |
| contracts/deployments/giwa-sepolia-integration-1117.json | 미추적 신규 주소 manifest. 기존 파일을 교체한 것은 아님 |

README·DEPLOYMENT·BACKEND-MAPPING은 기존 설명이다. 특히 BACKEND-MAPPING은 v1.0 비교 이력이므로 수수료 미결·worker 제안을 최신 확정 정책으로 사용하지 않는다. 현재는 PG3%/건물93,120원 확정, 단일 FastAPI 구조다.

## 2. Solidity·ABI·권한 Diff

| 비교 항목 | 추가/삭제/변경 |
|---|---|
| Solidity12개 | 실질 변경0 |
| 함수명·입력 순서/타입·출력·mutability | 변경0 |
| tuple component·enum 표현/순서 | 변경0 |
| 이벤트명·인자·indexed 여부 | 변경0 |
| ABI custom error·selector | 변경0 |
| 접근 권한·내부 호출 경로 | 소스 동일, 변경0 |
| script3개·config1개 | 실질 변경0 |
| ABI7개 vs 새 build artifact | 전체 JSON 동일 |

selector-returning precheck의 assembly 오류는 일부 solc ABI에서 빠질 수 있다. 기존 Registry의 8개 PRECHECK_ERROR_NAMES 보완(ApprovalsMissing, CommitmentMissing, InsufficientVoucherBalance, MinimumOpenSpacesNotMet, MonthlyLimit, ScopeNotAllowed, UnregisteredRecipient, UsageBelowThreshold)을 유지한다. 제거하거나 ABI에 없는 오류를 무시하면 안 된다.

API 역할과 온체인 호출 권한의 기존 차이도 유지된다. close와 두 반환 함수는 온체인 permissionless지만 API는 admin/operator 또는 district/operator/admin으로 제한한다. applyForSupport는 정책 기반 relay지만 API는 대표로 제한한다. executePayment/issueClaim은 은행A, 심사는 구청, 월 기록/정산 제출은 플랫폼, 투표·용역 확인·승인은 등록 주민이다. InterbankSettlement.pay는 은행 전용 외부 함수가 아니라 호출자 자신의 자산을 지급하며 Vault/Issuer 내부 호출로 사용한다.

## 3. FastAPI21개 action 및 조회 호환성

P = `(bytes32 purpose,bytes32 scope,address[] recipients,uint256 limit,uint256 approvalsRequired)`. 아래는 실제 ABI 입력/출력이며 모든 항목이 기존과 같다. 표의 역할은 API 역할이다.

| action | 실제 함수/입력 | 출력 | API 역할 |
|---|---|---|---|
| propose_policy | BuildingGovernance.propose(P[],uint8,bytes32) | uint256 | representative |
| vote | BuildingGovernance.vote(uint256,bool) | void | owner1~8 |
| close_proposal | BuildingGovernance.close(uint256) | void | admin/operator |
| submit_settlement | SettlementVault.submitSettlement(bytes32,uint256) | void | platform |
| convert_settlement | MockDepositToken A.convertSettlement(address,bytes32,uint256) | void | bankA |
| request_payment | SettlementVault.requestPayment(uint256,address,bytes32,uint8) | uint256 | representative |
| confirm_service | SettlementVault.confirmService(uint256) | void | owner1~8 |
| approve_payment | SettlementVault.approvePayment(uint256) | void | owner1~8 |
| execute_payment | SettlementVault.executePayment(uint256) | void | bankA |
| fund_budget_approve | MockDepositToken A.approve(address,uint256) | bool | district |
| fund_budget | VoucherIssuer.fundBudget(uint8,uint256) | void | district |
| apply_for_support | SettlementVault.applyForSupport() | void | representative |
| enroll | VoucherIssuer.enroll(address,uint256,uint256,uint256) | void | district |
| submit_record | VoucherIssuer.submitRecord(address,uint8,uint32,uint256,uint256) | void | platform |
| approve_claim | VoucherIssuer.approveClaim(address,uint8,uint32) | void | district |
| hold_claim | VoucherIssuer.holdClaim(address,uint8,uint32,bytes32) | void | district |
| reject_claim | VoucherIssuer.rejectClaim(address,uint8,uint32,bytes32) | void | district |
| issue_claim | VoucherIssuer.issueClaim(address,uint8,uint32) | void | bankA |
| return_expired | VoucherIssuer.returnExpired(address,uint8) | void | district/operator/admin |
| return_budget_expired | VoucherIssuer.returnBudgetExpired(uint8) | void | district/operator/admin |
| advance_clock | DemoClock.advance(uint256) | void | operator |

Registry는 새 manifest·7 ABI·21action을 로드했다. 기존 test_chain의21입력/반환 타입·tuple 인자 인코딩 검사도 회귀에 포함했다. app/의 상수 계약/함수명을 사용하는 `_read_call`78개 호출 지점은 모두 view/pure ABI와 대응하고 공개장부 STREAMS의 필수 이벤트 누락은0이다. 동적 RPC 상태·권한까지 정적 검사로 확정하지 않는다.

기존 HTTP 경로·Pydantic 요청/응답·Job/nonce/암호화/receipt 모델을 변경할 이유는 발견하지 않았다. 실제 Anvil에서 실행한 action은 금융 경로10종이며 나머지 지원금11종의 FastAPI→EVM 실행 성공을 주장하지 않는다.

## 4. 업무별 영향과 필수 수정 대상

| 업무 | 영향/유지 사항 |
|---|---|
| 정산 | PG3%/60:40은 기존 오프체인 계산 유지. UTF-8 원문≤32바이트·오른쪽0패딩 ID 규칙 유지. submit→입금 근거→convert·consume 경로 동일 |
| 지급 | 용역 확인/주민 승인/현재 정책·월 한도·잔액 재검증 동일. Job CONFIRMED와 Paid는 별도 |
| 바우처 | program0/1·claim 상태0~5·예산/배정 구분·0→1차감·timestamp>expiry 반환 동일. 승인만으로 발행/가용액 증가를 표시하지 않음 |
| 원자적 결제 | Vault/Issuer→InterbankSettlement.pay 한 TX 경로 유지. A소각/CBDC이전/B발행을 FastAPI에서 분리하지 않음 |
| 공개장부 | 이벤트·getter·필수 증거가 그대로여서 기존 whitelist/출처/누락 증거 처리를 유지. 새 배포는 새 주소로 필터됨 |

재원 정본도 동일하다. 주차수익은 A토큰 balanceOf(Vault), 운영보전금/인센티브는 Issuer.voucherBalance(Vault,0/1), 구청 미배정 예산은 budget(program)이다. 미배정 예산을 건물 가용 잔액으로 합산하지 않는다. 시계는 서버 현재 시각이 아닌 DemoClock을 사용한다.

현재 필수 수정은 금융 backend가 아니라 다음 배포 도구 호환/로그 항목이다. 이번 작업에서 수정하지 않았다.

| 우선도 | 파일/함수 | 확인 사실·영향 | 최소 조치 |
|---|---|---|---|
| 즉시 | contracts/tools/local_kit.py: command, required_inputs, settings, keys, script, export_abi, main | UTF-8 명시 제거로 CP949에서 UTF-8 manifest 읽기 실패. 한글 child stdout도 decoding 실패. Windows 기본 인코딩으로 새 manifest를 쓰면 UTF-8을 요구하는 backend와 충돌 가능 | 기존 encoding='utf-8'/subprocess errors 정책 복구. CLI `PYTHONUTF8=1`은 임시 우회이며 코드 호환 복구와 구분 |
| 즉시 | 같은 파일 rpc_fragment/rpc_client | URL 전체만 마스킹. 노드가 오류 message에 raw signed transaction/인증값을 되돌려주면 출력 가능. 합성 marker로 재현 | 기본 로그는 HTTP상태/숫자 오류코드/예외 유형만 출력. 신뢰할 수 없는 message/요청원문 출력 제한 |
| 호환 유지 | 같은 파일 keys | 기존 cast `{success,data}` envelope 및 추가 public_key 정규화 제거. 현재 설치 cast 생성 테스트는 통과하지만 envelope 버전은 지원 불가 | 기존 envelope+bare-list 지원/검증 복구. 버전별 실제 출력 또는 합성 회귀로 확인 |
| 즉시/검사 정책 | contracts/test/test_local_kit.py | UTF-8/envelope 보호 테스트가 삭제됐고 optional Foundry skip도 제거됨 | 보호 회귀 복구. CI가 Foundry 필수인지 명시하거나 부재 skip 복구. 실패를 성공으로 간주하지 않음 |
| 문서 | contracts/docs/BACKEND-MAPPING.md:217 등 | 과거 PG4%/계산 미결·worker 제안은 최신 정책과 다름 | 과거 비교 이력으로 표시하고 v1.1/단일앱 확정 정책과 연결 |

app/actions.py, contract_registry.py, chain.py, transactions.py, support.py, ledger.py 및 DB migration의 필수 인터페이스 수정은 **0건**이다. encoding 문제를 숨기기 위해 backend에 임의 인코딩 fallback을 추가하는 대신 생성 도구의 UTF-8 계약을 지키는 편이 작다.

## 5. 최신 테스트 결과

| 검사 | 결과/성격 |
|---|---|
| Foundry 전체, offline | **19 suites /177 passed /0 failed /0 skipped**. 실제 로컬 Solidity EVM, invariant 포함 |
| backend `pytest tests --ignore=tests/integration/test_postgres.py` | **172 passed /2 skipped /93.74초**, dependency warning1. API/ABI/합성 RPC 회귀이며 전체 실 EVM 아님 |
| local_kit, PYTHONUTF8=1 | **20 passed** |
| local_kit, Windows CP949 | **19 passed /1 failed**. baseline deployment JSON의 UnicodeDecodeError. Solidity 테스트 실패가 아님 |
| JSON ABI vs 새 artifact7개 | 전체 동일 |
| GIWA 읽기/쓰기 tests | 환경 부재/명시적 write opt-in 미활성으로 skip |

Windows 검사에서는 PYTHONIOENCODING만 UTF-8로 두고 PYTHONUTF8=0으로 파일 기본 CP949를 재현했다. PYTHONUTF8=1 우회 결과를 기본 Windows 호환 통과로 계산하지 않는다. CP949 subprocess 한글 출력 문제와 RPC raw marker echo도 별도 합성 재현했다. 운영 PostgreSQL 회귀를 이번에 재실행한 것은 아니며 이전24+1 결과를 새 결과로 보고하지 않는다.

실행 예: `forge test --root contracts --offline --summary`, `python -B -m pytest tests --ignore=tests/integration/test_postgres.py -q -rs -p no:cacheprovider --tb=line`. Foundry executable PATH와 기존 로컬 solc를 사용했다. CP949/UTF-8 키트 검사는 각각 PYTHONUTF8=0/1로 실행했다.

## 6. 최신 소스 FastAPI→Anvil 재검증

기존 `tools/verify_contract_evm.py`의 manifest/키/출력 경로만 새 ignored 검증 사본으로 지정했다. 원본 verifier와 app코드는 수정하지 않았다. 최신 local_kit/원본 Deploy.s.sol로 **새 fork 없는 Anvil(91342,127.0.0.1:18545)**에 배포했다. 기존 자료는 덮어쓰지 않았다. `PYTHONUTF8=1`을 사용했다.

DB는 새 initdb 클러스터의 loopback55439 전용 evmverification이며 운영 Railway/.env DB는 사용하지 않았다. 기존 verifier의 Base.metadata.create_all로 준비했으므로 운영 migration/스키마 검증으로 계산하지 않는다. Anvil 구현·chainId·non-fork 상태를 검사하고, 새 ignored manifest 사본만 writeEnabled=true로 설정했다. GIWA manifest는 수정하지 않았다.

- **17개 고유 Job CONFIRMED**, replay 포함18 action 결과. 실제 Bearer→기존 Job/서명/잠금/nonce/Fernet→HTTP Anvil→receipt/이벤트 경로다.
- 93,120 전환→80,000 청소비 지급→Vault13,120, B업체+80,000. wholesale A500,000→420,000/B500,000→580,000.
- 지급 TX: `0x5a57233749f227be47eceb80ab073f3956adfec90e57684da34134fd913641f0`, receipt status1. A/CBDC/B의 Transfer가 같은 TX이며 PaymentExecuted/InterbankSettled를 확인했다.
- 동일 멱등 키 replay/재dispatch의 hash·nonce 및 자산 상태 불변을 확인했다.
- 마지막 B발행 실패 TX `0x43377ca3eec0a32014a611f95aa6bb66af1bee85ec3c44306c985513b29ea9e5`: NotRegisteredCustomer, status0.
- 중간 wholesale 실패 TX `0x05e8b7ffad9f8baf6ce7bdfc64b6af82052417d9d4fd83ecc852862740997070`: InsufficientWholesale, status0.
- 두 실패 모두 실제 채굴 receipt·trace·계약 자산 불변·로그0을 확인했다. 실패 가스/native fee는 별도 지출이며 롤백된다고 주장하지 않는다. 증거에 gas_used/native_gas_cost_wei를 기록했다.

rollback 두 건은 verifier가 disposable fixture에서 직접 제출한 실패 TX이며 API가 PRECHECK_FAILED로 거부한 요청과 다르다. 바우처11action 전체를 이 금융 경로 검증에 포함했다고 주장하지 않는다. 새 프로세스는 검증 종료 후 자신의 PID/클러스터 경로를 확인해 종료하고 이전 자료·운영 터널은 유지한다.

## 7. 실제 바우처 Anvil 검증 계획 — 이번에 미실행

새 generic framework 대신 기존 verifier와21action을 확장한다. 경로 선택을 parameter로 보완하더라도 loopback/Anvil/non-fork/fresh DB 검사를 유지하고 외부 RPC 쓰기 기능을 임의 추가하지 않는다.

1. **새 배포·실제 프로그램 조건 확인:** 새 이름/키/폐기용 DB를 준비한다. DemoClock.period/월 경계와 programs/expiry/allowedScope 및 등록된 paintingVendor를 확인한다. 기존 현금용 `building` scope를 바우처 허용 scope로 추측하지 않는다. 실제 config의 parking-maintenance 등과 맞춘다.
2. **주민 정책:** painting 목적·도색 업체·월 한도·주민 승인2명을 포함한 정책을 제안/투표/마감한다. Job/Proposal ID를 구분한다. enrollment는 해당 DemoClock 월 전체를 포함한다.
3. **구청 예산 준비:** 기존 disposable fixture 방식으로 bankA recordDeposit/issue를 직접 실행해 구청 모의 토큰을 준비한다. 운영 API에 임의 발행 action을 추가하거나 DB 잔액을 조작하지 않는다. config 기준 운영300,000/인센티브200,000을 exact approve→확정 approval_job_id→fund_budget으로 연결하고 실제 allowance/receipt/budget을 확인한다.
4. **신청·등록·월 기록·승인:** apply_for_support→enroll(다섯 면)→submit_record(program0,5,5 /program1,4,5)→approve_claim. 승인 후 voucherBalance가 증가하지 않음을 확인한다. getClaim=Approved, issued_amount0과 별도 Job을 대조한다.
5. **발행:** bankA issue_claim 두 건에서 VoucherIssued/getClaim=Issued/배정 잔액100,000·40,000을 확인한다. 미배정 예산은200,000·160,000으로 남으며 건물 가용액과 합산하지 않는다.
6. **조건부 지급:** source1 도색비120,000 요청→용역 확인→주민2명 승인→bankA 실행. VoucherSpent operating100,000/incentive20,000, 단일TX3Transfer, Paid, 현재배정0·20,000, issuer 보관 토큰 및 수취 B토큰+120,000을 대조한다. Vault 주차수익은 이 지급으로 차감되지 않는다.
7. **만료·반납:** timestamp==expiry에서는 NotExpired/전송 전 거부, expiry+1에서 return_expired로20,000 반환·VoucherReturned·TokenA Transfer·배정0·returnWallet+20,000을 확인한다. 미배정360,000은 별도 return_budget_expired로 검사하며 같은 반환으로 취급하지 않는다.
8. **독립 부적격 fixture:** (5,3)보류와 (6,10)거절을 각각 새 배포/등록 상태로 준비한다. 현재 backend는 building_wallet을 configured Vault로 제한하므로 보조 raw wallet을 가짜 backend 건물로 넣지 않는다. 6/10은 등록10면 fixture가 필요하고 immutable 기록을 덮어쓰지 않는다.
9. **거부·장애:** 잘못된 역할, 미확정 선행 Job, scope 불허, 예산/준비금 부족, 중복 발행/반납, 만료 후 실행, RPC 결과 불명을 검사한다. precheck 거부는 hash없음, 실제 revert는 status0/가스 별도/계약 자산 롤백으로 구분한다. 정책·준비금 변경에 따른 precheck 이후 실제 revert도 disposable fixture에서 검증한다.
10. **장부:** 같은 요청·프로그램·기간의 Job/claim/request ID·receipt·실제 getter·재원 변화와 최소 공개 투영을 대조한다. 각 단계별 성공 증거가 없으면 완료로 표시하지 않는다.

## 8. GIWA integration-1117 manifest 비교/검증

| 항목 | 기존 giwa-sepolia.json | integration-1117.json |
|---|---|---|
| chainId |91342|91342|
| 계약 인스턴스 |8|8, 주소 모두 변경|
| 역할 |21|21개 map 동일|
| 기본 구조 |network/chainId/contracts/roles|동일한 필수 구조|
| 부가 증거 |deployedAt/explorer/creations/deployTransactions/scenario|없음|
| writeEnabled |true 아님|필드 없음, Registry false|
| 현재 결과 |과거 검증 기록|정적 Registry21action 로드 통과, 실제 배포 미검증|

주요 새 주소: Vault `0x31bb719740f9e114362c6905aceb63cfdf0bb663`, Issuer `0x3ad9e46b072b3f8c0458381571b7edda86f3781a`, A토큰 `0xfe6c351a22dfcdae4009aac7cf348aaf6ec3f0a9`, B토큰 `0xdbb9cc191fd933d9ba30d4557bcfe6f6e151d2d3`. 나머지는 원 manifest를 정본으로 사용한다.

**GIWA_RPC_URL/CHAIN_RPC_URL이 제공되지 않아 실제11월17일 배포의 chainId/code/link/role/state/잔액/receipt를 조회하지 않았다.** 파일명의1117을 배포일·성공·초기 상태의 증명으로 보지 않는다. 알려진 공개 RPC를 임의로 선택하거나 쓰기를 보내지 않았다.

RPC 제공 시 latest manifest를 지정한 write-disabled Settings로 assert_ready→clock/policy/support/balances 및 필요한 claim/settlement를 읽는다. code8개, tokenOf/wire/고객·주민 역할, 프로그램 조건/만료·시계·현재 enrollment/claim/정산 소비 여부를 확인한다. 실패/unsupported는 그대로 기록한다. 서명 키 없이도 이 읽기 검증은 가능하다.

## 9. 배포/서명 계정 선행 조건과 최소 수정 목록

- CHAIN_DEPLOYMENT_FILE을 환경에서 선택한다. 주소를 app 코드에 하드코딩하지 않는다. 이번에 .env/기존 manifest를 전환하지 않았다.
- 새 manifest 역할은 기존과 같지만 실제 getter 및 private key→address 대응은 별도 확인해야 한다. 무조건 새 키를 만들어 넣거나 기존 키가 유효하다고 추정하지 않는다. 키/암호화키/URL을 출력하지 않는다.
- 새 주소라고 시계/정책/claim이 초기라는 보장은 없다. 이미 소모된 정산·immutable enrollment/월 기록·시계 전진 상태를 조사하고 새 disposable 배포/ID를 준비한다.
- 기존 Job의 contract_address·서명 hash는 이전 배포에 묶여 있다. 새 주소로 재해석/재서명하지 않는다. 지원금 선행 Job도 현재 배포의 확정 증거여야 한다. Settlement의 ID/전환 Job 연결은 DB에 남으므로 다른 배포에 같은 ID를 재사용하면 충돌할 수 있다. 새 ID/격리 테스트 schema를 사용하고 운영 DB를 초기화하지 않는다.
- 운영 public migration0003은 여전히 별도 승인·보존 검증 작업이다. 새 ABI 대응을 이유로 이번에 적용하지 않았다. 서명된 pending Job의 Fernet 키·nonce를 보존한다.
- 실제 GIWA 쓰기는 disposable deployment·역할키·충분한 테스트 ETH/토큰·프로그램 상태·명시적 writeEnabled/설정/승인 이후 별도 수행한다. 이번에는 어떤 GIWA write flag도 활성화하지 않았다.

## 10. 최종 분류와 GIWA E2E 가능 여부

| 분류 | 작업/판정 |
|---|---|
| **즉시 수정 필요** | 배포 도구 UTF-8 I/O/subprocess 보호, 외부 RPC 오류 message의 민감값 로그 제한, 제거된 보호 회귀 테스트. 계약팀 도구 변경에 함께 보완할 최소 작업이며 이번 검증에서 수정하지 않음 |
| **코드 유지, 재검증 필요** | FastAPI21action/Registry/거래/정산/바우처/공개장부 인터페이스 유지. 현재 금융 Anvil/Foundry/backend회귀 통과. cast envelope 호환 복구 및 실제 바우처 API→Anvil 전체는 계획만 수립, 미완료 |
| **실제 배포 환경 준비 후 진행** | integration-1117 RPC 읽기, 실제 역할/프로그램/초기 상태·배포 provenance 확인, 운영0003 별도 계획, 새 disposable GIWA E2E/명시적 쓰기 승인 |

**기존 백엔드를 유지하고 개발을 이어갈 수 있다. 실제 GIWA E2E 착수 준비는 아직 완료되지 않았다.** 코드 인터페이스 호환과 네트워크 배포/자산/권한/초기 상태 검증은 서로 다른 완료 조건이다. 이번에 검증하지 않은 바우처 전체 Anvil·GIWA 배포·쓰기·운영 migration을 완료로 분류하지 않는다.
