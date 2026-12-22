# FastAPI 3단계 구현 검증 및 P0 개발 준비

검증일: 2026-11-17 KST. 기존 모듈을 유지하며 트랜잭션 안전성·ABI 호환성·테스트를 보완했다. Solidity·ABI·배포 주소·기존 Alembic migration은 변경하지 않았다. P0 업무 조회/상태 API는 이번 단계에서 구현하지 않았다.

**판정: 로컬 78건과 수정 후 실제 PostgreSQL 14건이 통과했다. 기존 구현을 유지하며 P0 업무 API 개발에 착수할 수 있다. 실제 GIWA 통합 인수·시연 쓰기 검증은 환경 미제공으로 미완료다.**

## 1. 변경 사항

| 파일 | 수정 내용 |
| --- | --- |
| `app/transactions.py` | Job·nonce 잠금 조회에서 `populate_existing=True`로 최신 ORM 상태 로딩. 서명 커밋 후 제출 시 Job 잠금 재획득·terminal 상태 재검사. receipt 선조회 및 유실된 SUBMITTED 거래의 동일 bytes 재전송. 저장된 chain/대상/signer 검증 |
| `app/main.py` | flush부터 commit까지 같은 IntegrityError 처리 범위로 이동. 생성 시 가능한 경우 대상 주소 저장. dispatch를 Job 생성자로 제한하고 현재 actor 역할 재검증 |
| `app/contract_registry.py` | ABI에 없는 selector-only 오류 8종 보충. 핵심 거부 사유 코드 추가 |
| `app/chain.py` | 세 잔액을 동일 블록에서 조회. receipt의 transaction hash·canonical block hash 검사. SignedTransaction repr에서 raw bytes 제외 |
| `app/models.py` | receipt_status를 실제 migration의 SmallInteger와 일치시킴. DB 스키마 변경 불필요 |
| `app/config.py` | Settings repr에서 DB URL 제외 |
| `.env.example` | 비밀값 없는 예제 복원, psycopg 드라이버·SSH 터널·명시적 테스트 플래그 안내. 실제 .env의 비밀값은 복사하지 않음 |
| `tests/test_phase3.py` | 실제 ABI 로그, Solidity 오류 전체, 거부 selector, 체인 ID, canonical receipt, 고정 블록 조회, 권한 회수, 재전송·암호문 손상·비밀 repr 검증 |
| `tests/integration/test_postgres.py` | 실제 PostgreSQL 격리 스키마 테스트 14건. 이전 동시성 재현 2건을 유지하고 migration 왕복·receipt 전이·commit 실패·서명 후 중단 복구 추가 |
| `tests/integration/test_giwa_*.py` | 읽기 잔액 대사와 쓰기 시연의 API 읽기 선행·ClockAdvanced·DB 저장·멱등 재호출 검증 강화 |
| `contracts/test/test_local_kit.py` | 실제 Python subprocess가 CP949 환경에서도 UTF-8 출력을 읽는 회귀 테스트 추가 |

별도 worker·repository 계층·범용 indexer는 추가하지 않았다. 공개 API 변경은 OPENAPI.md와 FE_API_GUIDE.md에도 반영했다.

## 2. 컨트랙트 호환성

- `contracts/abi/` 7종, deployment의 컨트랙트 주소 8개, Chain ID 91342를 사용한다. A/B MockDepositToken은 다른 주소에 동일 ABI를 사용한다.
- 기존 테스트가 allowlist 액션 21종의 실제 calldata 인코딩, 인자 타입, 반환 타입, propose의 RuleInput 튜플 순서를 검증한다. 임의 contract/function/signer를 받는 API는 없다.
- ABI 오류 52종에 selector-only 오류 8종을 추가하여 60개 고유 selector를 해석한다. `Errors.sol`에 선언된 프로젝트 오류 53종 모두 이름 해석 테스트를 통과했다. 60개 중 공개 reason code는 22개이며 나머지는 일반 코드와 구체적인 selector/error_name을 제공한다.
- 보충한 오류: ApprovalsMissing, CommitmentMissing, InsufficientVoucherBalance, MinimumOpenSpacesNotMet, MonthlyLimit, ScopeNotAllowed, UnregisteredRecipient, UsageBelowThreshold. 이는 Solidity의 precheck 반환·assembly revert 경로에 사용되지만 제공된 ABI error 항목에는 없다.
- 8개 주소/ABI 조합의 합성 이벤트 로그 69건을 ABI 인코딩 후 실제 디코더로 처리해 이벤트명·전체 필드·indexed 값이 일치함을 검증했다. 실체인 이벤트 검증을 대체하지 않는다.
- `PaymentRequested.requestId`는 uint256이며 Job UUID와 별개다. 확정 receipt에서만 Job request_id로 연결한다. nextRequestId는 확정 ID로 사용하지 않는다.
- private key 유도 주소와 manifest 일치, on-chain 역할 검사 실패 시 거부 경로는 단위 테스트로 검증한다. 실제 배포 getter 값·bytecode·주소 연결은 RPC 미제공으로 확인하지 못했다.
- 주차 수익은 A 토큰 balanceOf(vault), 운영보전금/인센티브는 Issuer voucherBalance(vault,0/1)이다. budget은 건물 가용 잔액으로 사용하지 않는다.
- 은행 간 결제는 executePayment/VoucherIssuer 내부 단일 TX 경로를 유지한다. 별도 burn/settle/mint API를 추가하지 않았다.

## 3. 트랜잭션·권한·상태

### 수정한 경합

이전 실 PostgreSQL 검증에서 같은 멱등 키의 동시 생성은 202/500, 미리 로드한 같은 Job의 동시 dispatch는 서명 2회로 실패했다. 전자는 flush 예외 경계, 후자는 SQLAlchemy identity map의 오래된 CREATED 상태가 원인이었다. 수정 후 실제 PostgreSQL에서 동일 요청의 202/202·동일 Job 반환, 상이 payload의 202/409, 같은 Job의 서명 1회가 모두 통과했다.

### 유지·보완한 처리

- Job/nonce 고유 제약과 PostgreSQL 행 잠금을 사용한다. SQLite에서는 dispatch를 허용하지 않는다.
- 생성 시 Job을 저장하며, 서명 시 nonce/hash/암호화 raw bytes를 DB에 커밋한 뒤 브로드캐스트한다. 실제 PostgreSQL에서 flush 이후 commit 실패를 주입해 전송이 없고 Job·nonce 예약이 rollback됨을 확인했다.
- 재시도는 receipt를 먼저 확인한다. UNKNOWN/SIGNED 또는 transaction·receipt 모두 없는 SUBMITTED는 기존 bytes만 재전송한다. 새로운 nonce로 재서명하지 않는다. RPC가 알고 있는 거래는 조회만 한다.
- 서명된 Job은 현재 manifest와 대상/signer가 일치해야 하며, 복호화 실패 시 새 서명이나 전송을 하지 않는다.
- dispatch는 생성자와 현재 저장 actor 역할이 모두 일치해야 한다. 관리자·감사자는 다른 사용자의 Job을 읽을 수 있지만 제출할 수 없다.
- PRECHECK_FAILED는 전송 전 거부이며 nonce/hash가 없다. SUBMITTED는 확정 성공이 아니다. CONFIRMED/REVERTED는 status 1/0 receipt 및 설정 confirmation 수를 요구한다.
- receipt가 있으나 confirmation이 부족하면 SUBMITTED로 유지하고 signer 점유를 해제하지 않는다. 확정 시에만 requestId·정산 결과와 signer 점유 해제를 반영한다.
- receipt의 TX hash와 요청 hash, 해당 높이의 현재 블록 hash를 대조한다. terminal 이후 깊은 reorg 재검증은 여전히 하지 않는다.
- API 응답에 개인키·암호화 키·raw/ciphertext를 포함하지 않는다. Settings/SignedTransaction repr에서도 연결 URL·raw를 숨긴다. 앱 코드에서 비밀값을 출력하는 logger 호출은 발견하지 못했다.

## 4. 실행 결과

실행 Python: 설치된 Python 3.10. 기본 Anaconda Python의 패키지 구성과 구분한다.

| 검증 | 결과 | 범위·제한 |
| --- | --- | --- |
| 전체 로컬 Python suite, PostgreSQL 모듈 제외 | **78 passed, 3 skipped** | pytest -q -rs -p no:cacheprovider --ignore=tests/integration/test_postgres.py |
| 마지막 배포 검증 helper 보완 후 transaction/phase3 재검증 | **28 passed** | tests/test_transactions.py, tests/test_phase3.py |
| Python 메모리 구문 컴파일 | **27개 통과** | pyc 파일을 생성하는 compileall 대신 compile 사용 |
| SQLite 격리 migration | **upgrade → downgrade → upgrade 통과** | 메모리 engine 주입, 실제 DB 사용 안 함 |
| SQLite 모델·migration 비교 | **차이 0건** | receipt_status 타입 일치 보완 후 |
| PostgreSQL public 모델·migration 비교 | **차이 0건** | 종료 후 읽기 전용 비교 |
| 수정 전 PostgreSQL suite | **5 passed, 2 failed** | 이전 단계의 실 DB 결과. 현재 통과 결과로 사용하지 않음 |
| 수정 후 PostgreSQL suite | **14 passed** | POSTGRES_TESTS=1 실행, 463.32초. 초기 터널 연결 실패 후 새 포트로 전체 재실행 |
| Foundry Solidity suite | **실행 불가** | forge/cast/solc executable 없음. Solidity 실패로 분류하지 않음 |
| 실제 GIWA 읽기 | **skip** | GIWA_RPC_URL, GIWA_DEPLOYMENT_FILE 없음 |
| 실제 GIWA 쓰기 | **skip** | 명시적 쓰기 플래그 비활성, 별도 배포·DB·operator 키·암호화 키·테스트 ETH 확인 환경 없음 |

로컬 skip 3건은 Foundry 의존 subprocess 1건, GIWA 읽기 1건, GIWA 쓰기 1건이다. 성공에 포함하지 않았다. websockets.legacy deprecation warning 1건이 있으며 테스트 실패는 아니다.

local_kit.py는 이미 파일·subprocess 입출력에 UTF-8을 명시하고 있었다. 이번 실제 subprocess 테스트도 CP949 환경에서 통과했다. 추가된 테스트 통과는 Foundry Solidity suite 통과를 의미하지 않는다.

임시 생성한 테스트 계정으로 실제 오프라인 서명을 만들고 raw의 keccak hash, 복원 signer, nonce 7, EIP-155 Chain ID 91342 및 gas 입력을 검증했다. 이 거래는 브로드캐스트하지 않았다. PostgreSQL 테스트의 gateway는 합성 bytes를 사용하므로 실제 오프라인 서명 검증과 구분한다.

## 5. PostgreSQL 상태와 재검증 절차

이전 검증에서는 Railway PostgreSQL 18.6에 SELECT 1 연결, public의 0002 migration, 업무 테이블 4개·고유 제약 5개·일반 인덱스 3개를 확인했다. 당시 종료 후 public 업무 행 수 0건, 테스트 스키마 잔여 0개였다. 상세는 POSTGRES_VERIFICATION.md의 이전 실행 기록을 참조한다.

처음에는 기존 터널 127.0.0.1:55628의 TCP 거부·연결 timeout으로 setup 오류가 발생했다. 사용자가 새 포트 50795를 제공한 뒤 `.env`의 포트만 변경하고 SELECT 1 및 public revision 0002를 다시 확인했다. 비밀번호·사용자·DB·드라이버는 보존했고 전체 URL이나 비밀값을 출력하지 않았다. 새 터널에서는 14건 모두 통과했다.

종료 후 읽기 전용 조회에서 public 업무 테이블 4개의 행 수가 모두 0건, 테스트 스키마 잔여 0개, public revision이 `0002_chain_submission`으로 유지됨을 확인했다. public DB와 ORM 모델의 비교 차이도 0건이었다.

테스트는 `.env`의 DATABASE_URL만 읽고 테스트마다 새 UUID 스키마를 사용한다. search_path에서 public을 제외하며, 종료 시 생성한 스키마만 정리한다. migration downgrade는 이 테스트 전용 빈 스키마에만 수행한다. public DB 초기화·기존 업무 데이터 변경·온체인 제출은 하지 않는다.

```powershell
# .env의 포트를 현재 SSH 터널 값으로 갱신한 후
$env:POSTGRES_TESTS = "1"
python -m pytest tests/integration/test_postgres.py -q
Remove-Item Env:POSTGRES_TESTS
```

14개 검증: migration/제약 확인, 순차 멱등/충돌, 동일 키 동시 동일·상이 payload, 같은 signer/다른 Job, 같은 Job 동시 dispatch, 새 세션 동일 bytes 재시도, nonce 고유 제약, 빈 스키마 migration 왕복·모델 비교, 성공/실패 receipt 상태 전이, commit 실패, 서명 커밋 후 중단 복구, precheck 거부 저장.

서명 후 중단 복구는 새 세션·서비스와 예외 주입으로 통과했다. OS 프로세스 강제 종료, DB commit 응답 유실, 외부 signer 계정 사용에 의한 nonce 소비까지 입증하는 테스트는 아니다.

## 6. GIWA 통합 검증 준비와 잔여 한계

- 읽기는 세 재원의 동일 블록 직접 조회와 gateway 응답을 비교하도록 강화했다.
- 쓰기 테스트는 명시적 CHAIN_SUBMISSION_TESTS=1, writeEnabled가 있는 별도 disposable manifest, 전용 PostgreSQL, operator 키·암호화 키가 필요하다. 저장소 evidence manifest는 거부한다.
- 조건 충족 시 ledger API 읽기 → advance_clock Job → dispatch/precheck/서명/전송 → hash/receipt/ClockAdvanced → 새 DB 세션 저장 확인 → 동일 key·Job 재호출 → 같은 hash/nonce 및 시계 값 확인 순서로 검증한다. 이번에는 실행하지 않았다.
- 현재 주소의 실제 bytecode와 ABI의 일치, 은행 간 세 이동 및 롤백, 실패 거래의 자산 잔액 불변, 새 배포 장면 0~6은 미검증이다.
- terminal 이후 reorg, parent-block eth_call로 추정한 revert 사유의 정확성, 장기 pending의 외부 nonce 충돌·수동 복구·polling 운영 기준은 미완료다.
- 새 Job은 가능한 경우 대상 주소를 저장하지만 기존 미서명 Job의 배포 identity는 소급 확정할 수 없다. 배포마다 DB를 격리하고 예전 Job을 새 배포로 이관하지 않는다.
- 새 selector 사유 코드의 FE 합의, 감사 시 DemoClock·잔액 스냅샷 및 공개 범위는 후속 개발이다.

## 7. v1.1 대비 다음 P0 기능

접미사 없는 `통합설계_요구사항_v1.1_PoC경량화.md`가 존재한다. PG3수정 접미사 문서는 없으므로 실제 Solidity/ABI 및 사용자 확정 정책(PG 3%, 공제 후 60:40, 건물 귀속액 93,120원)을 우선한다.

| 우선순위 | 요구사항 | 다음 구현·인수 기준 |
| --- | --- | --- |
| 1 | SYS/DemoClock | timestamp/period 조회, 블록·chain source 표시. 서버 시각으로 만료·월 한도를 대체하지 않음 |
| 2 | GOV-01/02 | 안건·투표·활성 정책·규칙·수취인 조회. 제안→투표→마감→정책 반영 검증 |
| 3 | GOV-03/04/05 | 지급 요청·용역 확인·승인 수·requestStatus 조회. Job 상태와 업무 상태 구분, 무승인/미등록 거부 검증 |
| 4 | SET-02~05 | 정산 조회·DB/체인 금액·전환 상태 대사, 모의 입금 근거. 93,120→80,000 지급→13,120 잔액 검증 |
| 5 | SUB-01~06 | 프로그램·enrollment·claim·만료·예산 조회. 100,000/40,000 발행, 5→3 보류·80% 미달 거절, 120,000 사용·20,000 반납 |
| 6 | AUD-01~04/06 | 제한된 거래/감사/공개장부 조회, TX·탐색기·출처, 거부와 실제 revert 구분, 체인 시계·잔액 증거·개인정보 제외 |
| 7 | BANK-01~05, QA-01 | 동일 TX의 A burn/CBDC/B mint와 실패 롤백 증거, 새 배포의 장면 0~6 대응 경로 인수 |

기준 시나리오의 구청 예금 발행·보조 건물 신청·업체 상환 중 일부는 현재 API 액션에 없다. 제한된 준비 절차로 수행할지 API 범위로 포함할지 정하고 동등 경로를 증명해야 한다. 임의 컨트랙트 실행 API는 추가하지 않는다.

후불·선충전·환불·정산 상세 조정 등 P1과 상용 IAM/KMS·범용 indexer 등 P2는 이번 P0 착수 요건으로 확대하지 않는다.

## 8. 착수 판단

기존 구현을 유지하고 P0 업무 API 개발을 이어갈 수 있다. PostgreSQL 14건과 두 동시성 재현 테스트는 통과했다. 다음 구현은 DemoClock·정책·지급/청구의 온체인 조회를 우선한다. 실제 시연 쓰기 인수는 별도 GIWA 환경에서 읽기·명시적 단일 액션 검증 이후 진행하며, 이를 완료로 표시하지 않는다.
