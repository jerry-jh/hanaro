# FastAPI 백엔드 아키텍처 초안

> 최신 Phase 4-5는 기존 단일 앱/Gateway/Job을 유지한다. app/ledger.py가 고정 블록·bounded 이벤트와 DB Job/감사를 허용 필드로 투영하며, 기존 ledger endpoint의 선택 activity/명시 public만 확장했다. app/auth.py의 기존 쓰기 인증은 유지하고 공개 장부용 의존성을 분리했다. 새 DB schema/Worker/Indexer는 없다. 검증·실제 한계는 [PHASE4_FINAL_INTEGRATION_REPORT.md](PHASE4_FINAL_INTEGRATION_REPORT.md)를 따른다.

> 아키텍처와 업무 확장 범위는 제안. FastAPI 기반 API와 계약 연동 코드는 구현됐으나,
> 저장소의 evidence deployment는 읽기/쓰기 실체인 검증 대상이 아니며 write-disabled다.
> 확인된 체인 동작은 [CONTRACT_INTERFACE_AUDIT.md](./CONTRACT_INTERFACE_AUDIT.md),
> 요구사항 연결은 [REQUIREMENTS_TRACEABILITY.md](./REQUIREMENTS_TRACEABILITY.md)를 참조한다.

## 1. 근거와 현행 상태

Phase 4-1에서는 기존 `chain.py` Gateway에 블록 고정 getter/제한 이벤트 조회를 확장하고 `read_api.py` 라우터와 기존 `schemas.py`에 응답 모델을 추가했다. 새 서비스·worker/indexer·DB 테이블은 없다. DemoClock/거버넌스/지급/지원/청구 GET 7개가 구현됐으며 실제 GIWA는 미검증이다. [검증 보고서](PHASE4_READ_API_REPORT.md)를 참조한다.

### 확인된 사실

- [통합설계_요구사항_v1.1_PoC경량화.md](../통합설계_요구사항_v1.1_PoC경량화.md)는 Next.js/Vercel → FastAPI/Railway → PostgreSQL → web3.py/GIWA Sepolia(91342)를 제안하고, 초기에는 단일 백엔드 배포를 명시한다.
- [contracts/](../contracts/)에는 Solidity 소스, `abi/`의 ABI 7종, `deployments/giwa-sepolia.json`, Foundry 스크립트와 테스트가 존재한다. [contracts/docs/DEPLOYMENT.md](../contracts/docs/DEPLOYMENT.md)는 2026-11-15에 배포한 주소와 시연이 완료된 증거 배포라고 기록한다. 시계가 이미 진행된 이 배포를 새 시연의 초기 상태로 간주해서는 안 된다.
- 요구사항 문서에서 언급하는 `hanaro_fastapi_poc.zip`은 현재 저장소에 없다. 현재 FastAPI 앱은 health/actions/ledger/job, allowlist, DB migrations와 gated transaction dispatch를 제공한다. [contracts/tools/local_kit.py](../contracts/tools/local_kit.py)와 [contracts/test/test_local_kit.py](../contracts/test/test_local_kit.py)는 Foundry 로컬 배포·테스트 지원 도구이지 서비스 API가 아니다.
- 온체인 잔액·정책·투표·청구·지급 상태는 체인의 정본이다. PostgreSQL은 인증 매핑, 정산 원문, 작업·트랜잭션·이벤트 인덱스, 사전 점검 거부와 감사 증거를 보존한다.
- 보관처는 세 군데다. 주차 수익은 은행 A `MockDepositToken.balanceOf(SettlementVault)`, 운영보전금/인센티브는 `VoucherIssuer.voucherBalance(vault, 0/1)`. `budget(program)`은 미배정 예산이며 건물 잔액이 아니다.
- PG 3% 공제 후 순액을 건물 60%, 운영사 40%로 나누는 계산은 오프체인 업무다. 컨트랙트에는 PG 수수료·비율 분배 로직이 없다.

### 제안: 배포 1개, 모듈 경계

```text
Next.js 모바일 FE ─┐
                   ├─ HTTPS/JSON ─ FastAPI (단일 Railway 배포) ─ PostgreSQL
Next.js PC FE ─────┘                       │
                                           ├─ 인증/RBAC · 업무 API
                                           ├─ settlement / idempotency
                                           ├─ web3 read + ABI adapters
                                           ├─ precheck / revert decoding
                                           ├─ signer + nonce + tx dispatch
                                           ├─ receipt / event reader
                                           └─ ledger / audit projection
                                                │
                                                └─ GIWA Sepolia JSON-RPC
```

Worker·범용 인덱서는 도입하지 않는다. API 프로세스의 독립 모듈로 트랜잭션 확인·이벤트 조회를 구현한다. 단일 배포 안에서 요청-응답 폴링 또는 제한된 백그라운드 태스크로 영수증을 갱신하고, 장시간 실행·복구 부하가 확인된 뒤에만 별도 프로세스로 옮긴다. 서버 재기동 뒤 미확정 작업은 DB의 기존 hash/nonce로 조회한다.

## 2. 모듈 책임 및 정본

| 모듈 | 책임 | 정본/경계 |
|---|---|---|
| `auth` / `access` | 로그인 주체를 계정·건물·역할·지갑 주소에 매핑, 요청별 허용 action 확인, 두 FE origin의 CORS 설정 | 로그인/사용자 관계는 DB. 온체인 쓰기 자격은 배포 역할 주소와 대조 |
| `contract_registry` | chain ID, ABI 파일, 배포 주소, 배포 식별자와 연결 검증 | 저장소 ABI 및 승인된 deployment manifest. 임의 주소/함수 입력 금지 |
| `chain_read` | 상태·잔액·period·정책·청구 조회와 제한 이벤트 조회 | 현재 체인에서 읽은 값을 API의 `source=chain`으로 반환 |
| `precheck` | 적용 가능한 `precheck*` 호출, selector/error mapping, 읽기 실패와 거부를 구분 | precheck는 특정 block의 스냅샷이며 실행 보증 아님 |
| `transaction` | allowlisted ABI 함수 호출, 역할 signer 결정, chain/address/nonce 검증, signed TX/nonce/hash 영속화, 재전송 방지 | 체인 receipt가 확정되기 전 `CONFIRMED`/업무 완료 아님 |
| `receipt` / `event_reader` | 영수증 상태·receipt logs·PaymentRequested `requestId`·ClockAdvanced 등을 해석 | receipt에서 얻은 `transactionHash`, block, logIndex가 근거 |
| `settlement` | UTF-8 bytes32 정산 ID, 원금/수수료/60:40 산출 및 대사, 정산 상태 | 계산 상세·원문은 DB. 제출 금액·중복 제약은 컨트랙트 |
| `ledger` | 세 재원 잔액과 공개장부 행 구성 | 잔액은 3개 체인 조회를 각각 반환. 화면 합계도 사용 제한이 다른 재원을 하나의 자유 잔액처럼 취급하지 않음 |
| `audit` | 인증·허용/거부·precheck·revert·작업 상태·이벤트 참조 기록 | 사전 거부도 감사에 남기며 `tx_hash=null` 유지 |

`settlement`, `transaction`, `receipt`, `event_reader`를 경계로 분리해 향후 다른 체인 RPC 또는 Worker를 도입해도 업무 API와 DB 계약을 유지한다.

## 3. 인증, 역할, 서명

### 확인된 체인 역할

권한은 주소 단위이며 서버 로그인과 일치하지 않는다. 주요 역할은 `platform`, `representative`, `owner1`~`owner8`, `bankA`, `bankB`, `district`, `operator`, `centralBank`다. `close`, `applyForSupport`, `returnExpired`, `returnBudgetExpired`는 체인상 누구나 호출할 수 있지만, API는 인증된 역할 및 시연 정책을 추가로 검사한다. 실제 signer 주소는 요청 body에서 받지 않고 서버의 배포 매니페스트/역할 설정에서 선택한다.

### 제안 경계

1. 모든 업무 API는 인증을 요구하고 로그인 identity → 사용자 → 건물 범위 → 허용 역할 → 체인 역할 주소를 순서대로 확인한다. `VIEWER`는 읽기만 허용하고 `VOTER`는 실제 `owners(address)`에 등록된 경우에만 주민 쓰기를 허용한다.
2. 사용자가 FE에서 역할을 선택하는 것만으로 서명 권한을 만들지 않는다. contract address, function, sender role, chain ID는 서버 allowlist에서 결정한다.
3. 실제 발송 직전에 RPC `eth_chainId == 91342`, configured contract address/ABI, 키에서 유도한 주소와 허용 signer 주소, 요청 job 상태를 확인한다. 불일치는 서명 전 오류로 기록한다.
4. 구현은 서버 대리서명 경로를 제공하고 요청별 signer role의 private key에서 유도한 주소가 manifest 및 관련 on-chain role getter와 일치하는지 검사한다. 주민/대표 개인키는 현재 환경에 제공되지 않았다. 운영 custody/HSM 또는 외부지갑 서명 정책은 **[확인 필요]**이며, owner마다 구분되는 주소로 vote/approval을 제출해야 한다.
5. 모의 기관 키는 PoC 전용 비밀로 관리하고 응답·로그·예외에 노출하지 않는다. 기관 역할이 한 운영 주체의 키 보관에 의존하면 화면과 발표에 “기관 역할 모의 승인”이라고 표시한다. 실제 금융기관 서명으로 표현하지 않는다.
6. 두 Next.js 앱의 정확한 origin이 확정되면 allowlist CORS만 허용한다. credentials를 사용할 때 `*` origin을 쓰지 않는다. HTTPS, CSRF 방어(쿠키 인증일 경우), 로그인/세션 수명 및 사용자 초대 방법은 **[확인 필요]**.

## 4. 멱등성, nonce, 트랜잭션 상태

- 모든 쓰기 요청은 클라이언트가 보낸 `Idempotency-Key`와 서버 발급 UUID `job_id`를 가진다. 같은 사용자·건물·키의 같은 payload는 기존 job을 반환하고, 다른 payload 재사용은 충돌로 거절한다.
- DB에는 job과 action/payload digest를 먼저 기록한다. dispatch 시 signer/chain/contract/function/nonce와 암호화된 signed transaction 정보를 추가 저장한다. Phase 4-1 전용 조회는 DemoClock timestamp/period를 온체인에서 제공한다. 거래 감사용 시계·잔액 스냅샷 DB 저장은 아직 미구현이다.
- nonce 확보와 서명은 signer 주소별 DB transaction/잠금(예: signer 행 잠금)으로 직렬화한다. nonce는 `pending` 계열 RPC 기준으로 읽고 로컬 예약·재검증한다. `(chain_id, signer_address, nonce)` 유일성 제약을 둔다. DB 트랜잭션은 RPC 제출과 원자적이지 않으므로 timeout은 `SUBMISSION_UNKNOWN`으로 남기고 동일한 signed payload/hash의 체인 상태를 조회한다. 불확실할 때 새 nonce로 재서명하지 않는다.
- signed raw transaction은 `TRANSACTION_ENCRYPTION_KEY`로 Fernet 암호화해 DB에 저장하고, DB commit 뒤 제출한다. key 전달·회전·복구 정책은 **[확인 필요]**.
- 구현 상태는 `CREATED → SIGNED → SUBMITTED → CONFIRMED` 및 `PRECHECK_FAILED`, `REVERTED`, `SUBMISSION_UNKNOWN`이다. 네트워크 오류/receipt 미발견은 revert로 가장하지 않는다. `CHAIN_CONFIRMATIONS` 이상 receipt 확인 전에는 완료로 처리하지 않는다. 운영 confirmation 값과 reorg 복구는 **[확인 필요]**.
- `PaymentRequested` 영수증 로그의 indexed `requestId`를 디코딩한 후 `chain_jobs.request_id`에 기록한다. `nextRequestId()`는 race/재시작에서 최종 식별자가 될 수 없다. `job_id`와 onchain `requestId`는 별도 필드다.
- 사전 점검은 상태 변경 거래가 아니므로 실패 시 `tx_hash`와 nonce를 만들거나 채우지 않는다. 구현은 job/action, selector, custom error/reason code 및 확인시각을 audit에 저장한다. chain timestamp/period와 잔액 snapshot은 아직 저장하지 않는다.

## 5. 시계, 금액, ID, 원장

- 시연 마감·기간·월 한도·바우처 만료의 입력은 `DemoClock.timestamp()` / `period()`다. `period`는 UTC+9 `YYYYMM`; 서버 시간은 `recorded_at` 감사시각일 뿐 업무 판정에 쓰지 않는다. `ClockAdvanced(previousTimestamp,timestamp)`를 receipt/event로 기록한다.
- 바우처는 `timestamp == expiry`까지 유효하고 `timestamp > expiry`부터 만료된다. `returnExpired`는 strictly-after-expiry일 때만 성공한다.
- 정산 원문 ID는 UTF-8로 인코딩한 바이트 길이가 1~32인 값으로 제안한다. 길이 검증 후 오른쪽 0-padding으로 `bytes32`를 만든다(해시하지 않음). DB는 원문과 실제 32-byte 값을 함께 저장한다. 정규화·빈 문자열 허용은 **[확인 필요]**. 같은 encoded ID를 바이트 단위로 비교한다.
- 계산은 총 수납액 `gross`에서 PG 3%를 공제한 순액에 건물 60%, 운영사 40%를 적용한다. 정수 원 단위 반올림/잔여 1원 배분 규칙과 정산 입력(총 수납/환불·실패/PG 산정 기준)은 **[확인 필요]**. 체인에는 건물 몫만 제출된다. v1.1 시연 숫자 93,120원은 유지해야 하지만 기초 총액이 문서에 명시되어 있지 않으면 계산 결과와 대사 전에 확인한다.
- 공개장부는 체인 이벤트/현재 읽기와 오프체인 정산·사전 거부 이력을 함께 보여주고 행마다 `source`(`chain`/`database`), TX hash/탐색기 링크(있는 경우), 상태, 시간의 기준을 표시한다. 차량번호·주민 개인정보 원문을 chain/event/API 공개 projection에 넣지 않는다.

## 6. 장애 경계 및 사전 점검

| 지점 | 동작 |
|---|---|
| API 인증/RBAC 거부 | 서명 전에 401/403, `audit_records`에 역할·action·사유 기록. 온체인 TX 없음 |
| ABI 인자/체인 설정 오류 | 서명 전에 명시적 4xx/503. 잘못된 ABI/주소로 fallback 호출 금지 |
| precheck bytes4 비영 | 전송하지 않고 `PRECHECK_FAILED`; bytes4 및 selector명/합의된 reason code 기록; hash 없음 |
| eth_call 시뮬레이션 revert | 전송 전 실패 및 decoded custom error 기록. 실제 TX revert와 별도 구분 |
| precheck 통과 이후 revert | 상태변화·이벤트 rollback을 전제로 receipt status 0과 TX hash를 `REVERTED`로 저장. 실행 전후 잔액을 읽어 체인 스냅샷으로 기록 |
| RPC 제출 응답 timeout | `SUBMISSION_UNKNOWN`; signer/nonce/hash/서명된 bytes가 있으면 같은 TX만 재확인/재전송, 새 nonce 생성 금지 |
| receipt 대기 | job은 미완료. 같은 hash를 polling하며 DB에 저장된 cursor/상태를 사용 |
| 인터뱅크 결제 leg 실패 | `executePayment`의 단일 transaction이 revert. API는 별도 burn/settle/mint 트랜잭션으로 분해하지 않음 |
| DB 기록 성공 후 체인 호출 실패 | 실패 상태와 오류를 명시적으로 업데이트. 감사 기록 보존, 온체인 성공으로 간주하지 않음 |

## 7. 운영·관측·배포 설정

- 설정값: RPC URL, 기대 chain ID=91342, deployment manifest, ABI 디렉터리, explorer base URL, signer key references, CORS origin allowlist, DB URL, receipt polling 주기/timeout. 비밀은 환경/비밀관리 시스템에 둔다.
- 시작 점검: PostgreSQL 연결, 필수 ABI 로딩 및 함수 존재, deployment manifest 주소 세트/체인 검증, RPC chain ID 검사. 실패는 준비되지 않은 서비스로 노출하고 transaction write를 막는다.
- `/health`에는 process liveness와 별도 readiness(체인/RPC/DB/ABI 상태)를 노출한다. 키/접속 문자열은 응답에 포함하지 않는다.
- 요청 상관관계 ID와 job ID를 구조화 로그에 넣되, 인증 토큰·개인키·raw user secrets는 기록하지 않는다. 전송 latency, receipt 지연, revert, precheck selector, RPC unavailable, event cursor lag를 지표화한다.
- 양 FE origin은 제품 배포 URL이 확정된 뒤 환경별 명시 허용한다. Vercel Preview origin을 무제한 허용하지 않는다.

## 8. P1 확장 경계

후불·선충전·차감·취소·환불·차기 상계는 `payment_simulations`/`refund_simulations` 등 별도 오프체인 원장 모듈에 둔다. PG 상세 대사는 settlement 모듈의 계산 입력/수수료/분배 line으로 확장한다. P1 로직이 온체인 token balance, claim status, governance 또는 P0의 precheck 정본을 덮어쓰지 않는다.
