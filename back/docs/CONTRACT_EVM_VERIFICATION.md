# Contract 실행 및 FastAPI 실제 EVM 검증

검증일: 2026-11-18 (Asia/Seoul). 결론: **기존 Solidity 컴파일·전체 테스트와 격리된 Anvil의 FastAPI 은행 간 지급이 통과했다.** 하나의 지급 TX에서 은행 A 예금토큰 소각, 기관용 디지털화폐 이전, 은행 B 예금토큰 발행을 확인했다. 중간·마지막 단계에서 실제로 revert된 TX도 채굴하여 롤백을 확인했다. **GIWA Sepolia에는 조회·배포·쓰기 요청을 보내지 않았다.**

실행 증거: [contract_evm_evidence.json](verification/contract_evm_evidence.json). 독립 실행 도구: [verify_contract_evm.py](../tools/verify_contract_evm.py). 증거에는 배포 receipt 34개, Job별 TX/nonce, 지급 이벤트, 실패 trace, 상태 비교 및 입력 파일 SHA-256이 들어 있다. 개인키·서명 원문·DB 인증정보는 포함하지 않는다. 검증 후 이번에 시작한 Anvil과 전용 PostgreSQL 프로세스는 종료했으며, 도구·격리된 DB 파일·로컬 배포 자료는 재검토용으로 남겼다.

## 1. 검증 기준과 보존 범위

- 기준 HEAD: `e84d722b5eb41077bce8391c2c93839c31f2d305`.
- 시작 시 백엔드·문서·테스트에 미커밋 변경과 Phase 4-4 관련 파일이 있었다. 해당 파일을 수정하거나 병합하지 않았다. 검증은 **현재 작업 트리의 기존 Gateway/TransactionService**를 사용했으므로, 순수 Phase 4-3 커밋만의 인증 결과로 해석하면 안 된다. 실제 입력 해시는 증거의 `source_sha256`에 기록했다.
- `contracts/src`, 기존 테스트·배포 스크립트, `contracts/abi`, 기존 배포 manifest를 수정하지 않았다. `git diff -- contracts`는 비어 있다. 빌드 캐시와 새 `*.local.json`, 전용 키 파일은 기존 ignore 경로에 생성했다.
- `.env`의 DB URL·키를 검증 설정으로 사용하지 않았다. 실행 도구는 dotenv를 끄고 명시적인 로컬 설정과 새 테스트 키를 사용한다. 운영 PostgreSQL에 접속하거나 변경하지 않았다.
- 추가물은 본 보고서, 증거 JSON, 독립 검증 Python 도구다. 백엔드 거래 로직 변경은 없다.

## 2. Foundry 설치·프로젝트·컴파일

| 항목 | 실제 확인 결과 |
| --- | --- |
| 초기 상태 | PATH에 `forge`, `anvil`, `cast` 없음. 기본 Python에 `web3` 없음 |
| 설치 | 작업 폴더 `.evm-verification/`에 Windows 실행파일과 Python 의존성을 별도 설치 |
| Foundry | forge/anvil/cast **1.7.1**, commit `4072e48705af9d93e3c0f6e29e93b5e9a40caed8` |
| Solidity | **0.8.30**, 소스의 고정 pragma와 일치 |
| EVM | **cancun**, optimizer 활성화, runs 200 |
| OpenZeppelin | vendored `lib/openzeppelin-contracts`, package version **5.6.1** |
| forge-std | vendored `lib/forge-std/src`, package version **1.17.0** |
| 컴파일 | `forge build --root contracts`: 70 files, 성공, Solidity 컴파일 오류 없음 |

`foundry.toml`은 `src=src`, `out=out`, `libs=[lib]`를 지정한다. 기본 테스트 경로는 `test/`, 스크립트는 `script/`다. `@openzeppelin/contracts/`와 `forge-std/` remapping이 실제 vendored 경로와 맞는다. `fs_permissions`는 `./config` 읽기를 허용하여 배포·시나리오 테스트가 설정 JSON을 읽을 수 있다. fuzz 256회, invariant 64 runs × depth 32이며 실행 로그에서도 invariant당 2,048 calls를 확인했다.

직접 작성된 Solidity 파일은 12개다. `DemoClock`, `BuildingGovernance`, `SettlementVault`, `InterbankSettlement`, 두 은행이 각각 인스턴스화하는 `MockDepositToken`, `MockWholesaleCBDC`, `VoucherIssuer` 및 바우처 모듈·인터페이스·오류 선언으로 구성된다. 배포되는 계약 인스턴스는 8개다.

최초 `forge build`, `forge test -vvv` 실행은 실행파일 부재로 실패했다. 설치 후 아래 명령으로 정상 실행했다. 이는 환경 문제였으며 Solidity 테스트 실패가 아니다.

```powershell
forge build --root contracts
forge test --root contracts -vvv
# 또는 contracts 디렉터리에서 forge build / forge test -vvv
```

## 3. Solidity 전체 테스트 결과

**19 suites, 177 passed, 0 failed, 0 skipped.** 전체 테스트를 실행했으며 일부 테스트만 선택하지 않았다. 거버넌스, 고객 등록, 역할 분리, 예금·기관용 통화, Vault, 바우처, 시나리오, 배포 스크립트, invariant 및 V2 수정 회귀 테스트를 포함한다.

특히 `Money.t.sol`의 `testT22CrossBankThreeLegEventsAndRedemption`과 `testT23FailingPayeeLegRollsBackAllThree`, `Scripts.t.sol`의 실제 스크립트 실행 테스트가 통과했다. Foundry 내부 EVM 결과와 아래 Anvil RPC 결과는 별도의 검증이다.

추가 검증:

| 실행 | 결과 | 증거의 성격 |
| --- | --- | --- |
| `python contracts/tools/local_kit.py check` | **16 passed, skip 0** | 배포 도구 회귀 검사. mock 기반 검사와 실제 cast 키 생성·forge offline script 검사 혼합. 배포 성공 건수로 계산하지 않음 |
| `pytest tests/test_chain.py tests/test_transactions.py -q` | **14 passed** | 기존 Python 단위/합성 RPC 회귀 검사. 실제 EVM 결과와 구분 |
| 독립 Python 도구 + Anvil + PostgreSQL | 성공 | HTTP RPC에서 실제 Solidity 실행, 서명·채굴·receipt 조회 |

배포 도구 검사는 Foundry가 PATH에 없던 첫 실행에서 1개 skip이 있었고, forge/cast 모두 PATH에 추가한 최종 실행에서 16개 전부 통과했다. 검사 출력의 `exported 7 ABIs`, `final state: 9 checks passed` 문구는 해당 검사 fixture 출력이며, 이를 실제 ABI 파일 재작성이나 실제 체인 시나리오 실행 증거로 사용하지 않았다.

## 4. 배포 스크립트·초기화·역할

기존 `script/Deploy.s.sol:Deploy`를 `tools/local_kit.py deploy --local`로 실행했다. 최종 독립 배포는 **34 TX 전부 receipt status 1**, 계약 생성 8개다. 자체 작성 배포 코드로 원본을 대체하지 않았다.

배포 순서:

1. deployer가 `DemoClock`, `MockWholesaleCBDC` 생성.
2. centralBank가 은행 A/B 등록, 기관용 통화 각각 500,000 발행.
3. deployer가 은행별 예금토큰과 `InterbankSettlement` 생성, token 등록 후 wholesale·토큰의 settlement 연결.
4. governance·Vault 생성 및 bind. Vault의 은행 A 고객 등록, 업체의 신청 후 은행 B 고객 등록.
5. VoucherIssuer 생성, issuer↔Vault 연결, 관련 고객의 신청·은행별 등록.

`Deploy.run()`은 `DEPLOY_CHAIN_ID == block.chainid`를 요구한다. 21개 역할 주소를 분리하고 중복·영주소를 거부한다. 반환 지갑은 district와 같을 수 있다. `local_kit.py check`에서 **76개 script 입력, 54개 공통 설정**의 구성이 일치했다. 원본 시나리오의 전체 바우처 broadcast는 이번 Anvil 실행 범위에 넣지 않았다. 기존 Solidity 시나리오/스크립트 테스트는 전체 실행에 포함했다.

| 주체 | 온체인 권한·제약 |
| --- | --- |
| deployer | 최초 연결과 token 등록. 기존 settlement 연결은 교체 불가 |
| centralBank | 은행 등록·기관용 통화 발행 |
| bankA/bankB | 자기 은행 고객 등록·예금 기록·발행·정산 전환 |
| 고객 | 자신의 은행 가입 신청, 자기 토큰으로 지급. 타인 계정 소각 요청 불가 |
| InterbankSettlement | 토큰의 settlementBurn/Mint/Transfer 및 wholesale.settle 호출 권한 |
| platform | Vault 정산 제출, 실적 제출 |
| representative | 정책 제안·지급 요청 |
| owner1~8 | 투표·용역 확인·지급 승인 |
| bankA | Vault 지급 실행. 정책·승인·잔액 등의 precheck도 통과해야 함 |
| district / operator | 지원·예산 업무 / DemoClock 시간 전진 등 역할별 분리 |

`InterbankSettlement.pay()`는 은행 역할 전용 함수가 아니라 **호출자 자신의 토큰을 지급하는 함수**다. Vault 지급에서는 bankA → Vault.executePayment → settlement.pay 순서이므로 소각 대상은 Vault다. `BuildingGovernance.close()`는 온체인에서 특정 호출자 역할을 강제하지 않고 마감 조건을 검사한다. FastAPI는 해당 action을 admin/operator로 제한한다. 이 차이를 Solidity 권한과 API 권한이 동일하다는 의미로 해석하면 안 된다.

## 5. FastAPI·ABI·manifest 정합성

**저장된 ABI 7개 모두 새 `out/<Contract>.sol/<Contract>.json`의 `abi`와 JSON 전체 내용이 정확히 같다.** 함수·입력 타입·이벤트 indexed 여부·오류 선언을 포함한 비교이며 ABI 재수출은 하지 않았다. 예금토큰 ABI 하나를 은행 A/B 주소에 각각 연결하는 구조도 맞는다.

`ContractRegistry.load()`가 현재 ACTION_SPECS의 21개 action 함수, 필수 getter·precheck·이벤트를 모두 해석했다. Gateway의 실체인 배포 검사에서 8개 주소의 코드, tokenOf, wholesale·settlement·Vault·issuer 연결, 은행·고객/주민 관련 역할 연결을 확인했다. 모든 action의 실 EVM 실행까지 검증한 것은 아니다.

| FastAPI 경로/관심사 | 실제 계약 대응 | 이번 실제 EVM 확인 |
| --- | --- | --- |
| propose_policy / vote / close_proposal | BuildingGovernance.propose / vote / close | 확인 |
| advance_clock | DemoClock.advance | 확인 |
| submit_settlement | SettlementVault.submitSettlement(bytes32,uint256) | receipt·getter 확인 |
| convert_settlement | MockDepositToken.convertSettlement(address,bytes32,uint256) | 정산 소비·발행 및 receipt 검증 확인 |
| request_payment | SettlementVault.requestPayment(uint256,address,bytes32,uint8) | 요청 ID·이벤트 확인 |
| confirm_service / approve_payment | SettlementVault.confirmService / approvePayment | 확인 |
| execute_payment | SettlementVault.executePayment(uint256) → InterbankSettlement.pay(address,address,address,uint256) | 단일 TX 세 단계 확인 |
| 바우처 action 11개 | approve, fundBudget, applyForSupport, enroll, submitRecord, approveClaim, holdClaim, rejectClaim, issueClaim, returnExpired, returnBudgetExpired | ABI/registry 및 Solidity 테스트 범위. FastAPI→Anvil E2E는 미실행 |

precheck가 assembly로 반환/재발생시키는 일부 오류는 solc ABI에 빠질 수 있다. Registry의 `PRECHECK_ERROR_NAMES` 보완이 존재한다. 이번 ABI 비교에서 누락·불일치를 발견하지 않았다.

중요한 환경 제약:

- Registry, Gateway, 서명 로직이 chain ID **91342를 고정**한다. 기본 Anvil 31337은 기존 코드로 연결할 수 없다. 이번에는 **fork 없는 로컬 Anvil만 91342로 설정**했고 RPC는 `127.0.0.1:18545`로 고정했다. 이 ID가 GIWA 실네트워크 검증을 의미하지 않는다.
- 쓰기는 설정 flag·확인 문자열·manifest `writeEnabled: true`·키·암호화키·PostgreSQL을 모두 요구한다. 확인 문자열의 GIWA 문구는 기존 게이트를 그대로 사용하기 위한 것이며 네트워크 접속 대상은 로컬이었다.
- 배포 도구가 생성한 manifest에는 `writeEnabled`가 없다. 기존 로컬 배포 결과도 보존하고 `.evm-verification/gateway.local.json`이라는 **새 사본**에만 허용 값을 추가했다. 체크인된 `giwa-sepolia.json`은 사용하거나 변경하지 않았다.
- SQLite dispatch 우회·mock Gateway·서명 대체·nonce 잠금 대체는 하지 않았다.

## 6. Anvil 배포 및 FastAPI 지급 결과

Anvil 1.7.1 / Cancun / chain ID 91342 / fork 없음 / RPC `http://127.0.0.1:18545`. PostgreSQL **18.6**의 별도 initdb 클러스터와 `127.0.0.1:55439/evmverification` DB를 사용했다. DB 테이블은 `Base.metadata.create_all`로 생성했으며 **Alembic migration 검증은 이번 범위에 포함하지 않았다.**

최종 실행은 새 `contracts/.local-kit/evm-verification-roles.json`의 21개 계정을 사용했다. 운영 manifest와 독립된 주소이며 가스는 로컬 `anvil_setBalance`로만 공급했다. 관련 배포 파일은 `contracts/deployments/evm-verification-isolated.local.json`이다. 앞선 환경/실행 점검 배포와 구분하여 아래 최종 독립 실행 결과를 기록한다.

| 계약 | 최종 로컬 주소 |
| --- | --- |
| MockDepositToken A | `0xe01624a85162ba52d664e86ff40de6b5b2a2a7d3` |
| MockDepositToken B | `0x72dcb38770f504a2532d9e2ad8fe026bb8b4f086` |
| MockWholesaleCBDC | `0x5c50af216edb91e7cd2c14607fc3472cfc792c0e` |
| InterbankSettlement | `0x52346363340cec0378f25aa6cad3761aab109063` |
| SettlementVault | `0x620ed791fe93caabd2c56341992a95b542c3a517` |

나머지 계약·역할 주소는 증거 JSON에 있다. 예금토큰 A/B는 별도 계약 인스턴스로 `bank()`와 고객 등록부가 다르다. 이름·symbol은 둘 다 Mock Bank Deposit/MBD이므로 UI·백엔드에서 symbol만으로 구별하면 안 된다. 기관용 통화는 별도 MockWholesaleCBDC/MWC 계약이며 은행만 보유하고 일반 transfer/transferFrom/approve는 금지된다. 세 자산 모두 decimals 0이다. 바우처는 이들과 별도의 VoucherIssuer 프로그램 원장이다.

실행 경로는 TestClient의 실제 FastAPI action 생성 → Job dispatch → 기존 TransactionService의 PostgreSQL 잠금/nonce → 실제 키 서명 및 암호화 저장 → Anvil raw TX 제출 → 기존 Gateway의 receipt·블록 해시·이벤트 확인이다. HTTP 서버 포트를 별도로 띄우지는 않았으며 **EVM RPC는 실제 HTTP 연결**이다. 인증은 역할별 일회용 bearer token으로 검증했고 auth dependency를 대체하지 않았다.

정책 제안, 주민 7명 투표(찬성 6), 시계 전진, 정책 마감, 정산 160,000 제출, 모의 입금증빙 93,120, 예금 전환, 지급 요청, 서비스 확인, 주민 승인 2건을 거쳐 지급했다. 정책·증빙 준비 TX와 실제 지급 TX는 구분된다. **소각·기관용 통화 이전·발행을 세 송금 TX로 나누지 않았다.**

**17개 고유 Job이 CONFIRMED**였고, 지급 Job의 멱등 재요청까지 18회 action 결과를 확인했다. 각 고유 Job에 실제 nonce·TX hash·암호화된 서명 bytes·성공 receipt가 저장되었다. nonce state가 증가하고 active Job 잠금이 해제된 것도 확인했다.

- 지급 Job: `a09cc156-b703-4de7-8eec-978324d3357d`.
- 지급 TX: `0x509fd4663d2e28b1d2bbcbc6c9736853fbf51664ae1acf2c72d714e5c49d5ca3`
- block **106**, receipt status **1**, gas used **270,377**, 확인 시 confirmations **1**.

| 상태 | 지급 전 | 지급 후 |
| --- | ---: | ---: |
| A 토큰 Vault 잔액 / A totalSupply | 93,120 | 13,120 |
| B 토큰 업체 잔액 / B totalSupply | 0 | 80,000 |
| 기관용 통화 은행 A | 500,000 | 420,000 |
| 기관용 통화 은행 B | 500,000 | 580,000 |
| 기관용 통화 totalSupply | 1,000,000 | 1,000,000 |
| A cumulativeSent | 0 | 80,000 |
| B cumulativeReceived | 0 | 80,000 |

receipt의 7개 log는 순서대로 A `Transfer(Vault,0,80000)`, A `InterbankSent`, wholesale `Transfer(bankA,bankB,80000)`, B `Transfer(0,vendor,80000)`, B `InterbankReceived`, `InterbankSettled`, `PaymentExecuted`다. 모든 log의 transactionHash가 위 단일 hash와 같다. 같은 Idempotency-Key로 재요청·재dispatch해 Job·TX hash·nonce가 같고 잔액이 추가 변동하지 않았다.

## 7. 원자성과 실제 실패 TX

기존 지급 요청 precheck가 실패하는 경우는 TX가 없으므로 원자성의 실행 증거로 계산하지 않았다. 별도 등록 고객 district에 A 토큰 600,000을 테스트용으로 발행한 후, **실제 InterbankSettlement.pay 단일 호출**을 고정 gas로 서명·제출했다. 고정 gas는 추정 단계에서 revert를 차단하지 않고 실패 receipt를 관찰하기 위한 테스트 설정이다.

| 경우 | 실제 TX hash | 결과 |
| --- | --- | --- |
| 마지막 B 발행 실패: 미등록 operator에게 100 지급 | `0x949fb4dfcfaa2a77d45ca89dc679f8d78e93832a858c08a53ff03f42c785636e` | block 109, status 0, NotRegisteredCustomer `0xd704fb4c` |
| 중간 wholesale 실패: 은행 A 잔액 420,000보다 큰 550,000 지급 | `0xa7e888a802774fc27e35e6d9a8344337a8c7704cffaa8b449f14c995d49a1790` | block 110, status 0, InsufficientWholesale `0x8e74779f` |

두 경우 모두 receipt log **0개**, A/B/wholesale 잔액과 총발행량, 예금 잔액, 누적 발행·상환·송수신 카운터가 실행 전후 동일했다. `debug_traceTransaction(callTracer)`에서 마지막 단계 실패는 **A burn 성공 → wholesale settle 성공 → B mint revert**, 중간 실패는 **A burn 성공 → wholesale settle revert**를 확인했다. Gateway의 실제 `get_receipt`도 두 오류 이름과 status 0을 해석했다.

실패 TX는 원자성을 직접 분리 검증하는 저수준 호출이며 FastAPI Job으로 제출한 실패가 아니다. 성공 지급은 FastAPI Job 전체 경로로 검증했다. 실패 TX의 발신 nonce 증가와 native gas 비용은 EVM 규칙대로 발생하며, 롤백 비교는 계약의 자산·회계 상태를 대상으로 한다. 최종 실패에 대해 Vault의 요청 상태까지 포함한 FastAPI 실패 Job 경합 검증은 수행하지 않았다.

## 8. 실패 원인·조치 및 검증 한계

| 발견 항목 | 분류 | 처리·남은 조치 |
| --- | --- | --- |
| Foundry/web3 미설치 | 환경 | 작업 폴더에 설치해 해결 |
| npm Foundry wrapper의 `TARGET_TOOL=...` postinstall이 Windows cmd에서 실패 | 도구 설치 | 공식 `*-win32-amd64` 실행파일 패키지를 `--ignore-scripts`로 직접 설치 |
| solc 다운로드/Foundry 전역 서명 캐시 권한·캐시 경고 | 환경 | 설치 단계에서 허용된 실행으로 컴파일러 준비. 테스트 통과와 별개의 비치명 signature cache 경고가 있었음 |
| Windows PostgreSQL `could not create restricted token` | 환경 | 작업 폴더의 전용 클러스터를 샌드박스 밖 프로세스로 시작. loopback만 수신 |
| 초기 독립 도구의 forkConfig 판정 | 검증 도구 | Anvil이 null 필드가 있는 객체를 반환하는 형식에 맞춰 수정, 최종 실행 통과 |
| chain ID 31337 연결 불가 | 기존 백엔드 환경 제약 | 로컬 91342로 검증. 임의 체인 지원 변경은 별도 승인 범위 |
| 생성 manifest에 writeEnabled 없음 | 기본 쓰기 차단 | 새 검증 사본에만 명시. 운영/기존 manifest 수정 없음 |
| FastAPI/Starlette httpx 및 websockets deprecation 경고 | 의존성 경고 | 검증 실패 아님. 버전 고정/업데이트는 별도 작업 |
| Solidity 오류 | 이번 실행에서 미발견 | 전체 테스트 및 두 롤백 시나리오 통과. 포괄적 보안 감사 결과를 의미하지 않음 |

단일 요청·순차 nonce 경로를 검증했다. 다중 worker의 동시 nonce 경쟁, 재시작 복구, 재조직, 장기 지연·replacement TX, GIWA RPC 정책과 finality, migration, 바우처 FastAPI 전체 E2E는 이번 결과의 범위 밖이다. 새 테스트 키는 로컬 전용이며 운영·GIWA 배포에 재사용하지 않는다.

## 9. 재현 절차

아래는 **새 검증 디렉터리/빈 DB/새 배포 파일**을 전제로 한다. 기존 배포·키 파일을 덮어쓰는 명령은 제공하지 않는다. 전체 JSON 증거는 종료 후에도 저장소에 남지만 Anvil 메모리 체인의 TX는 프로세스 종료와 함께 사라진다. 재실행 시 주소·hash·블록 번호는 달라진다.

1. Python 3.12와 Node가 있는 Windows 환경에서 작업 폴더에만 의존성을 설치한다.

```powershell
npm install --prefix .evm-verification/binpkgs --ignore-scripts @foundry-rs/forge-win32-amd64@1.7.1 @foundry-rs/anvil-win32-amd64@1.7.1 @foundry-rs/cast-win32-amd64@1.7.1
npm install --prefix .evm-verification/pgpkg --ignore-scripts @embedded-postgres/windows-x64@18.6.0-beta.19
python -m pip install --target .evm-verification/python -r requirements.txt
$env:PYTHONPATH="$PWD/.evm-verification/python"
$env:PYTHONIOENCODING='utf-8'
$env:SVM_HOME="$PWD/.evm-verification/svm"
$env:PATH="$PWD/.evm-verification/binpkgs/node_modules/@foundry-rs/forge-win32-amd64/bin;$PWD/.evm-verification/binpkgs/node_modules/@foundry-rs/cast-win32-amd64/bin;$PWD/.evm-verification/binpkgs/node_modules/@foundry-rs/anvil-win32-amd64/bin;"+$env:PATH
forge build --root contracts
forge test --root contracts -vvv
python contracts/tools/local_kit.py check
```

2. `initdb`로 이 작업 전용 DB 클러스터를 만들고 loopback의 별도 포트로 시작한다.

```powershell
$pg="$PWD/.evm-verification/pgpkg/node_modules/@embedded-postgres/windows-x64/native/bin"
& "$pg/initdb.exe" -D "$PWD/.evm-verification/pgdata" -U evmverify -A trust --encoding=UTF8 --locale=C
& "$pg/pg_ctl.exe" -D "$PWD/.evm-verification/pgdata" -l "$PWD/.evm-verification/postgres.log" -o '-h 127.0.0.1 -p 55439' -w start
$anvilProcess=Start-Process anvil -ArgumentList '--host 127.0.0.1 --port 18545 --chain-id 91342 --hardfork cancun --silent' -WindowStyle Hidden -PassThru
python -c "import psycopg; c=psycopg.connect('host=127.0.0.1 port=55439 user=evmverify dbname=postgres',autocommit=True); c.execute('CREATE DATABASE evmverification'); c.close()"
```

3. 원본 배포 스크립트로 새 역할 키·로컬 배포를 만들고 FastAPI 통합 검증 도구를 실행한다. 외부 RPC를 인자로 주는 기능은 없으며 도구가 Anvil 구현·non-fork 상태를 먼저 확인한다.

```powershell
python contracts/tools/local_kit.py deploy --local --keys contracts/.local-kit/evm-verification-roles.json --rpc-url http://127.0.0.1:18545 --name evm-verification-isolated --interval 0 --retries 0
python tools/verify_contract_evm.py
# 실행 결과: .evm-verification/result.json (개인키와 서명 원문 제외)
```

4. 확인 후 자신이 시작한 Anvil 프로세스와 전용 PostgreSQL만 종료한다.

```powershell
Stop-Process -Id $anvilProcess.Id
& "$pg/pg_ctl.exe" -D "$PWD/.evm-verification/pgdata" -m fast -w stop
```

## 10. GIWA Sepolia 실검증 선행 자료

기존 `giwa-sepolia.json`과 `DEPLOYMENT.md`에는 2026-11-15 배포와 시나리오 기록이 있다. 이번에는 로컬 파일만 읽었으며 해당 주소의 현재 코드·권한·상태나 공개 네트워크 가용성을 재검증하지 않았다. 실제 GIWA 작업은 별도 단계로 남긴다.

필요 자료와 준비 사항:

1. Contract 팀의 확정 소스 commit, compiler/optimizer/EVM 설정, 재현 가능한 ABI·creation/runtime artifact와 배포 TX receipt. immutable 값이 들어가는 runtime bytecode 비교 방법도 필요하다.
2. chain ID 91342 RPC URL·인증/호출 제한·receipt/로그 조회 범위·필요 confirmations·탐색기 기준. Cancun 호환성은 실제 대상 RPC에서 확인해야 한다.
3. 기존 증거 배포와 구분된 **폐기 가능한 GIWA E2E 배포**의 신규 manifest, 8개 계약 주소, 21개 역할 주소, 생성·등록·wire 완료 증거. 시나리오가 이미 진행된 배포인지도 명시해야 한다.
4. GIWA 전용 신규 테스트 signer 공급 방식·기관 역할 담당자·가스 자금. 개인키를 문서/채팅에 공유하지 않고 보안 저장소에서 주입한다. 이번 Anvil 키는 사용하지 않는다.
5. 독립 PostgreSQL/마이그레이션 완료, 트랜잭션 암호화키, auth token/건물 범위, 명시적인 쓰기 허용 및 별도 실행 승인.
6. 최초 DemoClock 시각, owner 8명과 가중치, 가입·은행 등록, 예금 전환액 93,120, 은행 A wholesale 유동성, 업체 은행 B 등록, 정책·승인 조건, 멱등키/정산 ID의 새 namespace.
7. 조회 단계에서 코드·getter·역할·잔액·연결을 검증한 뒤에만 준비 TX와 단일 지급 TX를 실행하는 계획. 실패 TX 채굴과 가스 사용을 허용할지, 실패 시 어디까지 중단할지 합의.

기존 `tests/integration/test_giwa_submission.py`는 명시적 flag와 폐기용 배포를 요구하는 **시계 전진 smoke test**다. 은행 간 지급 E2E를 대신하지 않는다. 이번에는 이 GIWA 쓰기 테스트를 활성화하지 않았다.

## 11. Contract 팀 요청 사항

- 현재 확정 commit/tag와 배포 artifact provenance를 제공해 달라. 이번 정확한 ABI 일치를 릴리스 단위에서도 고정할 필요가 있다.
- 배포·고객 등록·wire의 역할별 책임과 일회성 연결 제약, 상태 초기화/새 배포 필요 조건을 확인해 달라.
- A/B의 동일 symbol을 주소·bank getter로 구분한다는 점과 decimals 0, 기관용 통화·바우처의 별도 원장을 인터페이스 계약으로 확정해 달라.
- `pay`는 payer-authorized이고 Vault 경로는 bankA 실행이라는 호출자 의미, `close`의 온체인 공개 호출과 API RBAC 차이를 확인해 달라.
- assembly precheck 오류 목록과 selector, ABI에서 빠질 수 있는 오류의 유지 관리 책임을 확정해 달라.
- 신규 GIWA 폐기용 배포 및 역할·가스 공급 계획, 사전/사후 잔액과 receipt 기대값을 제공해 달라.
- 수수료·60:40 계산과 모의 입금증빙이 오프체인이라는 경계, 단일 지급 TX의 성공/실패 이벤트 계약을 유지해 달라. 실패 시 체인 이벤트가 남지 않으므로 백엔드 감사 기록이 필요하다.

이번 검증에서 Solidity 수정 요청이 필요한 실행 결함은 발견하지 않았다. 위 항목은 실네트워크 재현성과 팀 간 인터페이스 확정을 위한 요청이다.
