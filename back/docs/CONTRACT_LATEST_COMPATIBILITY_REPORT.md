# contracts-main 기반 FastAPI 호환성 검증

검증일: 2026-11-20, Asia/Seoul.

**판정: 기존 FastAPI와 거래 인프라는 유지할 수 있으나, 최신 5은행 배포에는 현재 코드 그대로 연결할 수 없다. 21개 액션의 ABI는 유지됐지만 재원별 은행·토큰·서명 권한이 달라졌다. 최신 Foundry 200건과 계약 직접 Anvil 시나리오는 통과했으며, 기존 FastAPI→Anvil 도구는 계약 연결 검증에서 차단됐다. GIWA 실검증은 미수행이다.**

기계 판독 증거: [contracts_main_compatibility_1120.json](verification/contracts_main_compatibility_1120.json). 과거 `contracts/`에 대한 [11월19일 보고서](CONTRACT_EVM_COMPATIBILITY_REPORT.md)는 별도 이력이며 이번 판정으로 대체해 읽으면 안 된다.

이번 작업은 호환성 분석·검증·보고서 작성이다. `app/`, 기존 테스트·검증 도구, Solidity·ABI·기존 배포 파일을 수정하지 않았다. 실행 보조본과 새 로컬 키·배포 자료는 ignore 경로에만 만들었다. 운영 PostgreSQL과 GIWA에 접속하거나 쓰기를 수행하지 않았다.

## 1. 비교 기준·버전·파일 구성

- 이전 기준: Git `f175aabbfd89cc0239ab2aff10918153eece41ee`의 `contracts/`. 정확한 이전 소스와 ABI를 Git에서 읽었다. `phase45_evm_regression.json`의 Solidity 12개·ABI 7개 입력 해시 19개를 LF/CRLF 변형과 대조해 모두 출처를 확인했다.
- 최신 기준: 전달받은 `contracts-main/`. `docs/DEPLOYMENT-5BANK.md`는 배포 코드 커밋을 `5bfaf6e`, 배포일을 2026-11-20으로 기술한다. 별도 upstream Git 이력이 없어 이 커밋과 작업 트리의 동일성을 독립적으로 인증하지는 않았다. 실제 파일 SHA-256을 증거에 기록했다.
- 직접 Solidity 12개, ABI 7종, 배포 script 3개, config 1개. 최신 정상 배포는 토큰 H/A/B/C/D를 포함한 계약 주소 11개·역할 주소 25개다. ABI 종류가 11종으로 늘어난 것은 아니다.
- Solidity 7개 변경, 5개 유지. ABI 2종에 추가 인터페이스가 있으며 5종은 동일하다. 신규 `test/Multibank.t.sol`, 거버넌스·script·Python 도구 테스트 변경, 4은행/5은행 배포 문서·manifest 추가가 있다.
- `foundry.toml`은 Solidity 0.8.30, Cancun, optimizer 200 설정이다. 최신 7종 ABI와 새 컴파일 artifact의 ABI JSON은 모두 일치했다. 이 비교가 원격 GIWA bytecode 검증을 대신하지는 않는다.
- vendored dependency의 기존 파일 534개는 줄바꿈 정규화 후 모두 동일하며 누락이 없다. `foundry.toml`도 이전과 같다. README와 계약팀 개발·배포 문서는 새 5은행 및 합의 등록 흐름에 맞춰 변경됐다.
- 현재 작업 트리에는 예전 `contracts/` 디렉터리가 없고 Git에서 기존 경로가 삭제 상태다. 이를 복원하거나 새 폴더로 덮어쓰지 않았다.

## 2. Solidity·ABI Diff

### 2.1 추가 인터페이스

| 계약 | 추가 항목 | 인자·반환·권한 |
|---|---|---|
| BuildingGovernance | `recordAgreement(uint256 id,uint256 yesCount,uint256 yesWeight,bytes32 evidence)` | 반환 없음, representative 전용. 존재하고 열려 있으며 온체인 투표가 0건인 안건. 인원·가중치 상한 및 0이 아닌 evidence 검사 |
| BuildingGovernance | `AgreementRecorded(uint256 indexed id,uint256 yesCount,uint256 yesWeight,bytes32 evidence)` | 안건 필드 이름이 기존 이벤트의 `proposalId`와 달리 `id`임에 주의 |
| BuildingGovernance | `VotesAlreadyCast()` | selector `0x560aacab`. 기존 체인 투표가 있으면 합의 등록 거부 |
| SettlementVault | `parkingScope() returns(bytes32)` | 주차수익 지급에 허용된 범위 |
| SettlementVault | `wireVoucherIssuerWithParkingScope(address issuer,bytes32 scope)` | 반환 없음. 기존 wiring과 동일하게 배포자·일회성 제한, scope는 0 불가 |
| IVoucherIssuer / IVoucherBuilding | `bank() returns(address)` | 내부 Solidity interface에 추가. 실제 계약의 기존 getter여서 7종 배포 ABI에 새 함수가 추가된 것은 아님 |

새 함수 selector: `recordAgreement` = `0xf5c56d99`, `parkingScope` = `0x3ecb4a4d`, `wireVoucherIssuerWithParkingScope` = `0xbe3ee18a`.

기존 배포 ABI의 함수·인자·반환값·stateMutability·이벤트 indexed/필드·오류 삭제나 변경은 없다. 기존 custom error에 인자 변경도 없다. 위 추가분과 별개로 **기존 함수의 의미와 권한은 아래처럼 변경**됐다.

### 2.2 기존 함수의 의미·권한 변경

| 위치 | 이전 → 최신 | 영향 |
|---|---|---|
| `src/BuildingGovernance.sol:190–223` | `close`의 정책 확정을 `_finalize`로 공유. `recordAgreement`는 마감 전후 합의 등록·즉시 확정 가능 | 기존 vote/close는 유지. 새 기준 script는 7명의 vote/clock advance/close 대신 대표의 합의 집계 등록 사용 |
| `src/SettlementVault.sol:167–233` | 지급 실행자: 고정 Vault 은행 → 주차수익은 Vault 은행 H, 지원금은 Issuer 은행 A | `precheckExecution`에 재원에 맞는 signer 필요. `PaymentExecuted.payerBank`는 실제 `msg.sender`; 이벤트 ABI는 동일 |
| 같은 파일 `precheckRequest/precheckExecution` | `parkingScope != 0`이면 정책 rule.scope와 일치해야 주차수익 지급 허용 | 정책 변경 뒤 실행할 때도 재검사. 최신 배포는 cleaning/building만 주차수익으로 지급 |
| 같은 파일 `_recipient` | 허용 업체·은행 등록 외에 Issuer 은행 자체를 수취인에서 제외 | 기존 요청도 실행 시 거절될 수 있음 |
| `src/VoucherIssuer.sol:36–64`, `VoucherWallet.sol:29–65` | Vault와 Issuer의 토큰·은행 동일성 요구 → 동일 wholesale/settlement/clock/platform 연결 검사 | Vault H와 Issuer A 분리 허용. 발행 은행이 대표·주민이면 거부, district와 Vault 은행 동일성도 거부 |
| `src/VoucherPrograms.sol:167` | `issuer.token.registered(building)` → `wholesale.customerBank(building) != 0` | H에 등록된 건물도 A의 지원 프로그램에 등록 가능 |
| `src/VoucherIssuer.sol:81–109` | 해당 scope의 유효 잔액이 0이고 다른 scope에만 충분한 유효 잔액이 있으면 `ScopeNotAllowed` | 같은 금액 부족이라도 새 검사 순서에 따른 사유를 표시해야 함 |
| `src/VoucherIssuer.sol:123–148` | 프로그램 0→1 차감 및 `timestamp > expiry` 반납 경계 유지 | 다만 최신 설정에서 두 프로그램의 scope가 분리돼 하나의 도색 요청에서 혼합 차감되지 않음 |

`DemoClock`, `MockDepositToken`, `MockWholesaleCBDC`, `InterbankSettlement`, `VoucherClaims` 소스는 이전과 동일하다. 원자적 결제는 계속 `InterbankSettlement.pay()`의 한 TX 안에서 소각→기관용 디지털화폐 이전→상대 은행 발행을 수행한다.

`recordAgreement`는 대표가 제출하는 오프체인 집계와 근거 참조를 기록한다. 주민별 온체인 서명·투표 사실을 증명하는 기능은 아니다. `votes=0, yesCount=6, yesWeight=6`이 유효하며 주민별 voted 값은 false일 수 있다. 마감 뒤 누구나 `close()`를 먼저 실행할 수 있으므로 운영 순서상 합의 등록을 마감 전에 완료해야 한다.

## 3. 기존 FastAPI 21개 action 호환성

21개 함수의 입력형·반환형은 이전 ABI와 같으며 최신 ABI에서 모두 유일하게 확인됐다. 기존 코드의 상수 `_read_call` 78개도 getter 누락이 없다. 이는 배포 연결·권한·업무 성공 보장이 아닌 정적 인터페이스 검사다.

| action | 실제 함수 | 최신 5은행 배포 판단 |
|---|---|---|
| propose_policy | `propose((bytes32,bytes32,address[],uint256,uint256)[],uint8,bytes32)` | 유지. 조명 rule·scope·수취인 추가 필요 |
| vote | `vote(uint256,bool)` | 유지. 합의 등록과 동일 안건에서 혼용 불가 |
| close_proposal | `close(uint256)` | 유지. 새 합의 시나리오에서는 대표 recordAgreement가 확정 담당 |
| submit_settlement | `submitSettlement(bytes32,uint256)` | platform 유지 |
| convert_settlement | `convertSettlement(address,bytes32,uint256)` | 대상 토큰 A→H, signer A→H 필수 |
| request_payment | `requestPayment(uint256,address,bytes32,uint8)` | 대표 유지. 주차수익 scope 제한 추가 반영 |
| confirm_service | `confirmService(uint256)` | 주민 유지 |
| approve_payment | `approvePayment(uint256)` | 주민 유지 |
| execute_payment | `executePayment(uint256)` | request.source 기준 H/A 분기 필수 |
| fund_budget_approve | `approve(address,uint256) returns(bool)` | 구청이 A 토큰으로 승인. H로 전역 치환하면 안 됨 |
| fund_budget | `fundBudget(uint8,uint256)` | district/A 유지. 선행 receipt·정확한 allowance 검사 유지 |
| apply_for_support | `applyForSupport()` | 기존 대표 API 유지. 실제 계약은 활성 정책에서 지원 방식을 도출 |
| enroll | `enroll(address,uint256,uint256,uint256)` | district 유지. 건물 H 등록도 허용 |
| submit_record | `submitRecord(address,uint8,uint32,uint256,uint256)` | platform 유지 |
| approve_claim | `approveClaim(address,uint8,uint32)` | district 유지 |
| hold_claim | `holdClaim(address,uint8,uint32,bytes32)` | district 유지 |
| reject_claim | `rejectClaim(address,uint8,uint32,bytes32)` | district 유지 |
| issue_claim | `issueClaim(address,uint8,uint32)` | bankA 유지. 건물 H로 발행 토큰을 바꾸면 안 됨 |
| return_expired | `returnExpired(address,uint8)` | 계약은 permissionless, 기존 API district/operator/admin 제한 유지 가능. A 토큰 반납 |
| return_budget_expired | `returnBudgetExpired(uint8)` | 미배정 예산만 A 토큰으로 반환. 건물 잔액 반납과 구분 유지 |
| advance_clock | `advance(uint256)` | operator 유지 |

`recordAgreement`는 현재 21개 action에 없다. 새 계약팀 기준 시연을 채택하려면 대표 전용 액션·집계/근거 관리·조회·감사를 추가해야 한다. 기존 주민별 vote/close 업무를 삭제할 필요는 없다. 단순 ABI 추가만으로 새 업무 API가 구현된 것으로 보지 않는다.

## 4. 영향과 최소 수정 파일·함수

| 우선도 | 파일·위치 | 원인·재현·영향 | 최소 수정 |
|---|---|---|---|
| High / 전환 전 필수 | `app/contract_registry.py:22,150,190`; `app/config.py`; 경로를 참조하는 테스트·도구 | 기본 ABI 경로가 없는 `contracts/abi`. 원본 pytest 첫 registry 테스트가 manifest 부재로 실패 | 실제 계약 루트/ABI 루트를 일관되게 지정하고 문서·테스트·verifier 경로 갱신. 기존 삭제 파일을 임의 복원해 문제를 가리지 않기 |
| High / 전환 전 필수 | `app/contract_registry.py:164`; `app/chain.py:141,229` | registry는 5은행 manifest를 읽어도 기존 8개만 바인딩하고 H/C/D 무시. `_validate_links`는 Vault.token=A, Vault.bank=A, Issuer.token=A 동시 가정. 새 Anvil 배포에서 `ChainMisconfigured` 재현 | 같은 ABI를 은행별 인스턴스에 재사용. Vault 토큰/은행과 Issuer 토큰/은행을 구분해 모든 연결·wholesale·tokenOf 검사 유지 |
| High / 전환 전 필수 | `app/actions.py:138,142`; `app/schemas.py:25`; `app/chain.py:697–748`; `app/settlements.py:19`; `app/main.py` 입금확인 역할·Job 응답 | 전환 및 지급 signer가 bankA 고정. H 토큰을 단순 A 별칭으로 바꿔도 Issuer 검증과 지원금 승인이 깨짐 | 은행 H 역할·허용 범위 도입. 전환은 H, 지급은 온체인 request.source를 읽어 H/A 선택. 선택 결과를 서명 전에 Job에 확정하고 기존 nonce 잠금 재사용 |
| High / 전환 전 필수 | `app/chain.py:289,541,584,621,647`; `app/support.py:75,111` | 주차 잔액·전환 receipt 검증과 지원금 allowance가 같은 MockDepositToken 별칭 사용 | 주차수익은 H Vault, 예산 승인·충전·반납은 A Issuer, 배정액은 voucherBalance(0/1). 전환 receipt의 bank·토큰 및 custody 표시도 분리 |
| High / 장부 전환 전 필수 | `app/chain.py:1015–1061`; `app/ledger.py:18,189–207` | 실제 성공 지급 3건 각각에서 기존 decoder가 이벤트 2개를 unknown으로 남김. 장부 완전성 검사가 A/B Transfer 고정 | H/A/B/C/D 주소로 동일 ABI 디코딩. 실제 payerBank/payeeBank의 tokenOf와 Transfer 주소·금액으로 증빙 검사. 기존 unknown 처리를 거짓 complete로 바꾸지 않기 |
| Medium / 새 합의 시나리오 전 필수 | `app/actions.py`; `app/business.py`; `app/main.py` Job/안건 연결; `app/chain.py:413–468`; `app/read_api.py`; `app/schemas.py`; `app/ledger.py:19,28,41` | recordAgreement 요청 경로 없음. 장부 STREAMS·안건 event window에 AgreementRecorded 없음. 새 `id` 필드를 proposalId로 연결하지 못함 | 대표 전용 액션을 기존 Job에 추가. 합의 집계와 실제 체인 투표를 구별하고 evidence 원문 비공개 유지. 공개 응답에 내부 감사 JSON을 노출하지 않기 |
| Medium / 새 합의 오류 표시 전 | `app/contract_registry.py:REASON_CODES` 및 장부 안전 사유 목록 | 최신 ABI를 넣으면 VotesAlreadyCast 이름은 자동 디코딩되지만 매핑 reason_code는 없음 | 명시적 사유 코드·화면 설명·실패 테스트 추가. 기존 selector-only 8개 오류 fallback은 유지 |
| Medium / Windows 실행 시 | `contracts-main/tools/local_kit.py:36–39,55` | Python 기본 cp949에서 한국어 키가 있는 최신 manifest의 기본 read_text가 UnicodeDecodeError. 도구 pytest 23건은 이를 잡지 않음 | 이번 실행처럼 `PYTHONUTF8=1`로 우회. 계약팀에 명시적 UTF-8 I/O·subprocess 회귀 테스트 복원 요청. 이 작업에서는 원본 도구 미수정 |

기존 Job·nonce·암호화 서명·동일 바이트 재전송·receipt 상태 전이는 재작성할 이유가 없다. 배포를 바꾸면서 기존 서명 Job의 대상 주소나 signer를 소급 변경하거나 nonce를 초기화해서는 안 된다. 현재 서명 계정별 큐와 미확정 Job을 먼저 정리·분리해야 한다.

## 5. 요구사항과 최신 배포의 차이

1. 확정 정책은 PG 3%, 160,000→155,200→건물 93,120/운영사 62,080이다. 기존 요구사항 파일의 92,160/PG 미결 문구는 과거 충돌 기록이다. 이를 새 미결 정책으로 되살리지 않는다. 이번에는 계산 코드를 변경하지 않았다.
2. 기존 업무는 은행 A 주차수익 전환·지급이지만 최신 배포는 **H가 주차수익, A가 지원금**이다. 프론트의 역할명과 입금 확인 안내도 함께 바뀌어야 한다.
3. v1.1 장면5는 **도색 120,000 = 프로그램0 100,000 + 프로그램1 20,000**이다. 최신 config는 도색 100,000/parking-maintenance와 조명 20,000/parking-lighting을 분리한다. 프로그램1은 도색 scope를 허용하지 않아 기존 도색 120,000 혼합 사용 시나리오를 그대로 충족하지 않는다.
4. 원래 주민 6찬성·1반대·1미투표의 체인 투표 기록과 달리 최신 script는 대표가 찬성6/가중치6만 기록한다. 반대1·미투표1을 온체인에서 입증했다고 표시하면 안 된다.
5. 소스의 프로그램 0 우선 차감 알고리즘은 남아 있다. 그러나 최신 배포의 서로 다른 scope를 백엔드에서 임의 통합하거나 목적을 바꿔 차감하도록 우회할 수 없다. 기존 시연을 유지할지 최신 시나리오를 채택할지 업무 정책을 결정하고, 필요하면 계약팀의 적합한 별도 배포 설정을 받아야 한다.

## 6. 실행한 테스트와 검증 범위

| 검증 | 실제 결과 | 해석 |
|---|---|---|
| 최신 `forge test --root contracts-main` | **20 suites / 200 passed / 0 failed / 0 skipped** | 이전 177건 결과를 재사용하지 않고 재실행. 서명 캐시 쓰기 권한 warning은 있었으나 test exit=0 |
| 최신 배포 ABI vs 새 compile artifact | **7/7 일치** | 추가 함수·이벤트·오류 포함 |
| 최신 Python local-kit pytest, UTF-8 모드 | **23 passed** | 실제 GIWA 제출 검증 아님 |
| 같은 local-kit pytest, cp949 기본 모드 | **23 passed** | 별도의 실제 한국어 manifest 기본 읽기는 UnicodeDecodeError. 테스트 누락 구분 |
| 수정 없는 `pytest tests/test_chain.py -x -q` | **1 failed, 첫 실패에서 중단** | 사라진 contracts/deployments/giwa-sepolia.json 경로. 전체 회귀 통과라고 보고하지 않음 |
| 경로만 조정한 격리 테스트 사본, 최신 ABI | **170 passed / 2 failed** | production 코드 수정 없이 root/ABI 경로만 주입. 합성 RPC/SQLite이며 5은행 E2E 보장이 아님 |
| 기존 FastAPI→Anvil verifier, 최신 5은행 배포 | **차단: ChainMisconfigured / deployed contract links do not match the manifest** | ignored 실행 사본에 계약 루트·ABI 경로만 주입. `_validate_links`를 우회하지 않음. 성공 Job 0건, 지급·중복 제출 성공 인증 불가 |
| 최신 계약팀 script를 직접 Anvil 실행 | **53개 status=1 receipt / 최종 상태 18개 검사 통과** | 실제 로컬 EVM. FastAPI Job·감사 이력을 거친 실행은 아님 |
| 별도 실제 Anvil 실패 TX | **2개 status=0, logs=0, 자산 상태 동일** | 중간 wholesale 부족 / 마지막 상대 은행 발행 실패. 기존 Gateway 오류 decoder도 두 오류 이름을 정확히 판독 |
| Railway PostgreSQL | 이번 작업 미실행 | 운영 DB 미접속. 기존 24+1건은 과거 이력이며 최신 5은행 회귀 결과로 재표시하지 않음 |
| GIWA 읽기·쓰기 | 미실행 | 설정된 RPC 없음. 실제 쓰기는 명시적으로 제외 |

Anvil은 새 비포크 노드·chainId 91342와 이번 작업 전용 PostgreSQL 클러스터를 사용했다. 기존 verifier가 필요한 테이블은 이 로컬 DB에만 생성했으며 운영 schema/migration과 무관하다. 원래 verifier 파일은 변경하지 않았고 실행 사본의 ABI 경로 주입은 기능 호환성 수정으로 집계하지 않았다.

새 로컬 배포의 48개 receipt도 모두 status=1임을 실제 RPC로 확인했다. 모든 검증 후 이번에 만든 Anvil과 PostgreSQL만 종료하고 포트가 닫힌 것을 확인했다. 검토용 로컬 데이터 파일은 삭제하지 않았다. 입력 SHA-256 재검사로 비교 대상 소스·ABI·도구·테스트 파일의 보존을 확인했다.

격리 회귀 실패 두 건은 `tests/test_phase3.py:36`의 오류 개수 고정값 53(실제 54)과 같은 파일 `:100`의 이벤트 개수 고정값 69(실제 70) 때문이다. 이벤트별 decode 비교는 모두 진행한 뒤 마지막 개수 assertion에서 실패했다. 추가 읽기 전용 검사에서 54개 오류의 selector→이름 매핑도 모두 확인했다. 최신 인터페이스를 반영한 기대 inventory 갱신과 `VotesAlreadyCast`·`AgreementRecorded` 의미 검증이 필요하다. 이 결과를 전체 회귀 통과로 표기하지 않는다. 격리 사본에는 테스트 경로/ROOT 및 registry ABI 루트만 바꿨으며 assertion과 production 로직은 바꾸지 않았다.

### 6.1 직접 Anvil 정상 경로

`propose → recordAgreement → submitSettlement → H.convertSettlement → 청소 지급 → 지원 신청/등록/월 기록 → 구청 심사 → A.issueClaim → 도색/조명 지급 → 만료 반납`을 최신 계약팀 script로 실행했다. 지급 3건 모두 `PaymentExecuted`, `InterbankSettled`, 서로 다른 자산의 `Transfer` 3개를 같은 receipt에서 확인했다.

| 항목 | 실제 확인 |
|---|---:|
| H 주차수익 전환 / 청소 지급 / Vault 최종 잔액 | 93,120 / 80,000 / 13,120 |
| 청소 업체 B 토큰 | 지급 후 80,000 수취 이벤트. script가 redeem까지 수행해 최종 토큰은 0, depositBalance는 80,000 |
| 도색 업체 C 토큰 | 100,000 |
| 조명 업체 D 토큰 | 20,000 |
| 만료 전 사용 후 잔여 인센티브 / 만료 반납 | 20,000 / 20,000 |
| 최종 건물 프로그램0·1 배정 잔액 | 0 / 0 |
| 최종 Issuer 보관 A 토큰 / 미배정 예산 합계 | 360,000 / 360,000 |
| 최종 DemoClock timestamp | 1,798,761,600 |

추가 롤백 fixture는 Anvil에서만 구청 예금 600,000을 기록·발행한 뒤 실행했다. 미등록 수취인으로 마지막 B 발행을 실패시키고, 별도 550,000 지급으로 중간 wholesale 부족을 발생시켰다. H/A/B/C/D 잔액·공급량·주요 누적값·구청 예금·배정 지원금·미배정 예산의 전후 스냅샷을 비교했다. callTracer로 실패 단계와 selector를 검증했다. 실패 TX의 native ETH gas 비용은 지출되며 계약 자산 롤백과 구분해 증거에 기록했다.

## 7. 배포 manifest 비교·11월17일 GIWA 검증

| 항목 | 기존 11/15 증거용 | 11/17 통합용 | 최신 5은행 통합용 |
|---|---|---|---|
| 파일 | giwa-sepolia.json | giwa-sepolia-integration-1117.json | giwa-sepolia-5bank-integration.json |
| chainId | 91342 | 91342 | 91342 |
| 계약 주소 / 역할 수 | 8 / 21 | 8 / 21 | 11 / 25 |
| 토큰 | A/B | A/B | H/A/B/C/D |
| 추가 정보 | deployedAt/explorer/deployTransactions/creations/scenario | network/chainId/contracts/roles만 존재 | deployedAt/explorer/deployTransactions |
| writeEnabled | 없음, false 취급 | 없음, false 취급 | 없음, false 취급 |
| 정적 Registry.load, 최신 ABI 경로 명시 | 통과 | 통과 | 통과하지만 H/C/D를 바인딩하지 않음 |

11/15→11/17은 공통 계약 주소 8개가 모두 다르고 역할 21개는 동일하다. 11/17→5은행은 공통 계약 주소 8개가 모두 바뀌고 bankH/bankC/bankD/lightingVendor가 추가됐다. 기존 bankB 주소도 바뀌므로 예전 키 파일을 그대로 사용할 수 없다. 주소·역할 전체는 증거 JSON과 원본 manifest에 있다.

4은행 manifest는 bankB 토큰 키가 없어 현재 registry에서 `deployment MockDepositToken (은행 B) is not a valid address`로 거절된다. 4은행을 최신 5은행과 같은 배포로 취급하지 않는다.

11/17 manifest는 이전 두 은행·주민별 vote/close 배포를 위한 것이다. 최신 소스에서 새로 추가한 getter/action을 11/17 주소에 호출할 수 있다고 추론하지 않는다. 문서의 초기 시계·잔액 및 과거 체인 조회 기술은 전달된 설명이며 이번 독립 RPC 검증 결과가 아니다. `GIWA_RPC_URL`/`CHAIN_RPC_URL`이 환경·.env에 설정돼 있지 않아 **11/17 및 11/20 GIWA 배포의 code·역할·잔액·receipt를 재조회하지 않았다.**

## 8. 배포·서명 계정 선행 조건

1. 11/17 구버전 유지 또는 11/20 5은행 전환 중 실제 대상 배포·ABI 묶음을 선택한다. 11/15 및 5은행 증거용 manifest는 이미 진행된 시나리오 증거다. 초기 시연에는 별도 integration 배포의 실제 상태를 먼저 확인한다.
2. 읽기 전용으로 chainId, 11개 주소 code, Vault H/Issuer A 토큰·은행, wholesale/settlement/clock 연결, owner·대표·operator·district, 고객 등록, tokenOf, parkingScope, 프로그램 scope·expiry·예산·배정 잔액을 동일 블록에서 검사한다. 11/17은 해당 버전의 8개 주소와 기존 getter로 별도 검사한다.
3. 서명 키는 실제 manifest 주소와 일치해야 한다. 은행 H는 전환·주차 지급, A는 지원금 발행·지급, district는 A 토큰 예산 승인·충전이다. B/C/D의 고객 등록은 사전 배포 준비로 구분한다. 모든 키와 암호화 키는 비공개 환경에서 관리한다.
4. 지원금 예산을 위해 A 토큰의 `recordDeposit(district,reference,amount)`와 `issue(district,amount)` 준비가 필요하다. 현재 21 action에는 이 초기 예금 준비 기능이 없다. 별도 승인된 테스트 fixture/배포 준비 작업으로 취급하며 DB 잔액으로 대체하지 않는다.
5. 기존 settlementId 중복 제약은 배포 범위를 구분하지 않는다. 이전 서명 TX·미확정 Job·nonce·암호화 키를 보존하고 새 배포용 시연 ID/데이터 범위를 계획한다. 본 작업에서는 운영 DB 초기화·nonce 리셋·migration을 하지 않았다.
6. 운영 public의 기존 revision 0002에 0003을 적용하는 배포 절차는 별도 작업이다. 호환성 검증 성공이 운영 migration 승인을 뜻하지 않는다. 실제 쓰기 허용 설정·잔액·가스·인증·역할 검토가 모두 준비되기 전 GIWA E2E를 시작하지 않는다.

## 9. 다음 FastAPI→Anvil 바우처 검증 계획

계약을 직접 실행한 성공 결과와 별도로, 아래 **FastAPI 업무 전체 E2E는 아직 미완료**다.

1. 먼저 계약 루트·5은행 Registry·H/A signer 분리·receipt decoder를 최소 수정한다. 성공 Job, 실패 Job, nonce·멱등성 회귀를 로컬 및 UUID PostgreSQL 격리 schema에서 재검증한다. 기존 거래 처리기를 재사용한다.
2. 새로운 독립 Anvil deployment로 초기화된 테스트 fixture를 만든다. 최신 시나리오는 `propose→recordAgreement`를 사용한다. 주민 개별 투표 경로도 별도 안건에서 계속 시험한다. 두 방식을 한 안건에 섞지 않는다.
3. 예금 준비 후 district `fund_budget_approve→CONFIRMED receipt→allowance→fund_budget`를 프로그램별로 실행한다. 지원 정책·신청·enroll·월 record 후 구청 approve/hold/reject를 검증한다. 승인과 실제 issueClaim 후 배정 잔액 증가를 구분한다.
4. 운영보전금 100,000과 인센티브 40,000을 A에서 발행한다. 최신 배포 정책을 채택한다면 주민 확인·2인 승인 뒤 A→C 도색 100,000, A→D 조명 20,000을 각각 기존 지급 Job으로 실행한다. 실제 Paid/getter·3개 Transfer·중간 wholesale·Job 이력·공개장부를 대조한다.
5. expiry 당시는 사용 가능/반납 불가, expiry+1은 반납 가능인 경계를 확인한다. 건물 잔여 인센티브 20,000 반납과 구청 미배정 예산 반환을 각각 검증한다. 중복 반납·발행·지급·만료 후 지급·잘못된 scope·권한·주민 승인 부족을 포함한다.
6. 기존 v1.1의 도색 120,000 혼합 차감은 최신 배포에서 달성했다고 표시하지 않는다. 계약팀이 두 프로그램에 공통 scope를 허용한 적합한 별도 테스트 배포를 제공한 경우에만 기존 시나리오도 독립 검증한다.
7. 5→3면 보류/60% 거절은 변경 불가능한 enrollment·월 record 충돌을 피하도록 독립 fixture에 둔다. 선행 Job 미확정, RPC timeout/SUBMISSION_UNKNOWN, 동시 dispatch/전환, 실제 revert를 별도 시험한다. 거부 전후 토큰 자산 불변과 native ETH gas 지출을 구분한다.

## 10. 최종 작업 분류·GIWA E2E 판단

| 분류 | 작업 |
|---|---|
| **즉시 수정 필요** | 계약 루트 설정과 테스트/도구 경로, `tests/test_phase3.py`의 오래된 ABI inventory 기대값. 5은행 Registry 및 연결 검사. H/A 역할·서명·입금확인·잔액/전환 receipt 분리. 다은행 로그·장부 증빙. 새 기준 시연 채택 시 recordAgreement 액션/조회/감사와 VotesAlreadyCast 사유. 변경된 시연 정책을 FE/API 문서에 명시 |
| **코드 유지, 재검증 필요** | FastAPI 라우팅·인증 기본 구조, 기존 Job/멱등성/nonce/Fernet/동일 서명 재전송/receipt 상태 전이, 정책·지급·청구 ID 관리, bytes32 정산 ID 규칙, 고정 블록 조회, 원자적 pay 경로. H/A 권한·C/D receipt·실패·중복·PostgreSQL 회귀를 추가 |
| **실제 배포 환경 준비 후 진행** | RPC 읽기 전용 실검증, 정확한 배포/ABI/키 묶음, 고객·예금·예산·가스 준비, 배포별 Job/정산 ID 계획, 운영 migration 별도 계획, 승인된 disposable GIWA 쓰기 E2E |

**기존 코드 기반으로 개발을 이어갈 수 있다. 전면 재작성은 권장하지 않는다. 다만 현재 상태의 최신 5은행 GIWA E2E는 진행 불가다. 가장 먼저 계약 루트와 재원별 토큰·은행·signer를 분리하고, 기존 FastAPI→Anvil 지급·실패 롤백을 통과시키는 작업이 필요하다. 이후 지원금 전체 Job 흐름과 공개장부를 검증하고, 실제 GIWA 환경 확인·쓰기는 별도 단계로 진행한다.**
