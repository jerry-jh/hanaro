# 구현 계획 및 완료 기준

## Phase 5-B 완료·Phase 5-C 순서

지원금 예산→신청/등록→심사/발행→A→C/D 지급→만료 반납·장부와 H→B 회귀를 실제 FastAPI Job/Anvil에서 검증했다. 실제 REVERTED Job과 제출 응답 유실 복구도 검증했다. [PHASE5_VOUCHER_EVM_REPORT.md](PHASE5_VOUCHER_EVM_REPORT.md)를 우선하며 아래 Phase 5-A 계획은 이력이다.

Phase 5-C는 버전/주소/역할 고정 → GIWA 읽기 전용 상태 점검 → disposable DB/키/가스/고객/예산 준비 → 별도 승인된 범위의 쓰기 → receipt/getter/장부/FE 인수 순서다. 운영 migration·기존 pending/nonce 변경은 분리한다. 같은 은행 EVM·실 외부 RPC/reorg·공개 정책은 남은 검증으로 유지한다.

## Phase 5-A 및 후속 순서

최신 연결·H 전환·H→B 지급은 실제 FastAPI Job/Anvil에서 검증했다. 최신 결과는 [PHASE5_MULTIBANK_BACKEND_REPORT.md](PHASE5_MULTIBANK_BACKEND_REPORT.md)를 우선한다. 아래 Phase 4 수치는 이력이다.

1. 완료: 5은행 Registry/연결 검사, 생성 시 재원별 signer 바인딩, 다은행 receipt·장부, 대표 합의, vote/close 유지.
2. Phase 5-B: 최신 정책 확정 후 예산 준비→충전→심사/발행→A→C/D 지급→만료 반납의 실제 FastAPI EVM. 불변 enrollment/월 record는 독립 fixture로 분리한다.
3. 같은 은행 결제, 실제 post-precheck 실패 Job/장부, timeout/재전송을 disposable 환경에서 추가한다.
4. GIWA 읽기, 운영 migration/pending/정산 ID 계획, 승인된 disposable 쓰기·FE 인수는 별도다. 이번 완료가 운영 변경·쓰기 승인은 아니다.

> Phase 4-5 최신: PostgreSQL 24건 전체·public 보존 게이트를 통과한 뒤 기존 ledger endpoint를 확장했다. 최종 로컬188 passed/2 skipped, 신규 장부 PostgreSQL1 passed, Foundry177 passed, Anvil 지급/롤백 및 새 장부 읽기를 확인했다. [PHASE4_FINAL_INTEGRATION_REPORT.md](PHASE4_FINAL_INTEGRATION_REPORT.md)를 최신 결과·배포 차단 기준으로 사용한다. 과거 터널 실패·통과 이력은 아래에 유지한다. GIWA/운영0003 적용은 미완료다.

> 아래는 단계별 전체 구현 계획이다. 기반 API에 ABI/deployment registry,
> 고정 액션별 calldata binding, 쓰기 안전장치, PostgreSQL nonce reservation,
> encrypted signed-transaction persistence, dispatch 및 receipt/event 상태 갱신이
> 추가됐다. 저장소의 evidence deployment에는 쓰기가 비활성화되어 있어 실제 GIWA
> RPC/read/write end-to-end 확인은 수행하지 않았다. 기존 Solidity/ABI/address는 변경하지 않는다.

## 현재 구현 상태

| 범위 | 상태 | 비고 |
|---|---|---|
| FastAPI 설정, CORS, OpenAPI | 구현됨 | 단일 앱; 두 로컬 프론트 origin 예시 |
| PostgreSQL 연결 및 Alembic migration | UUID 격리 실검증 완료 | Phase 4-4 전체24 passed + 별도 새 장부1 passed. public 0002·행/스키마/제약 보존, 임시 schema0 |
| 역할 인증과 액션 allowlist | 기반 구현 | 환경설정된 SHA-256 token digest; 외부 identity provider 연동은 미구현 |
| `GET /health`, `GET /v1/actions`, `GET /v1/ledger/{building_id}` | 구현됨 | 전체 ABI/manifest/chain ID/배포 링크 검증; ledger는 contract read-only |
| `POST /v1/actions/{action}` | 구현됨 | 역할/입력/idempotency/audit 검증 후 `CREATED` job 저장; transaction은 제출하지 않음 |
| signer, nonce, receipt, on-chain 상태 동기화 | 구현·로컬 Anvil 금융 경로 검증 | 쓰기 설정이 모두 충족된 PostgreSQL deployment에서만 가능; 실제 GIWA 미검증, evidence deployment 거부 |
| `POST /v1/jobs/{id}/dispatch`, `GET /v1/jobs/{id}` | 구현·Anvil 지급/멱등 재시도 확인 | selector precheck/`eth_call`, signed tx 암호화 영속, exact-byte retry, receipt/event 확인; 모든 action EVM E2E 완료는 아님 |
| Phase 4-1 DemoClock·정책·안건·규칙·지급·지원·청구 GET 7개 | 구현됨, 실체인 미검증 | 같은 확인 블록 getter 및 제한 이벤트, 출처·지원 여부·업무/Job 상태 분리; 신규 39건, 전체 117 passed/3 skipped |
| Phase 4-2 주민 거버넌스·조건부 지급 | 구현·로컬/실제 PostgreSQL 검증 완료 | 로컬 130 passed/3 skipped, PostgreSQL 15 passed. 확정 Proposal ID/참조 ID, 후속 Job 이력·감사. 실제 GIWA 미검증 |
| Phase 4-3 월말 정산·예금토큰 전환 | 구현·로컬/PG 전체 검증 완료 | 로컬 146 passed/3 skipped, PG 단일 전체 21 passed. 잔여 schema 0개/public 보존 확인. 0003 운영 미적용 |
| Phase 4-4 지원금·바우처 | 구현·합성 RPC/PG 검증 완료 | 24건 통과. 승인/발행/사용/반환과 세 재원 분리; FastAPI 바우처 전체 실제 EVM/GIWA 미검증 |
| Phase 4-5 공개장부·장면 통합 | 최소 조회 및 합성 시연 구현 | 기존 ledger 확장, 공개 투영/역할/누락 증거/readonly, 장면0~6 및 독립 부적격; 실제 장부 Anvil 읽기 확인 |
| 전체 GIWA 업무 흐름 및 외부 사용자 인증 | 검증/연동 대기 | Anvil 금융 경로는 확인했으나 GIWA 전체·신규 disposable deployment·signing key 운영절차 및 identity provider는 별도 필요 |

## 1. 전제

- 먼저 합의가 필요한 서명/인증·정산 계산 정책은 [OPEN_ISSUES.md](./OPEN_ISSUES.md)를 참조한다. 준비되지 않은 값은 환경설정 placeholder로 임의 고정하지 않는다.
- contracts Foundry 테스트가 현행 체인의 기준이다. 백엔드 테스트는 ABI encoding/decoding, API auth, DB, mock RPC를 대상으로 추가한다. 재배포를 새 시연환경으로 사용하고 증거 배포에는 state-changing smoke test를 하지 않는다.
- 단일 FastAPI/Railway, PostgreSQL, web3.py, 두 Next.js origin을 목표로 한다. 별도 Worker/indexer 없음.

## 2. 단계별 작업

| 순번 | 작업 단위 | 완료 조건 | 검증/테스트 |
|---|---|---|---|
| 0 | API·인증·정산 결정사항 승인 | owner/대표 서명방식, viewer/voter, auth/CORS, 정산 입력·rounding, error catalog, receipt confirmation 정책 문서 승인 | API schema review; 수수료 산식 known examples(160,000 gross→93,120 building share 가정 등) 및 boundary/rounding test cases sign-off |
| 1 | FastAPI starter/contract registry 구축 | 구현됨: 7 ABI load, manifest address/role 검증, chain ID 91342 및 contract-link validation, 임의 함수/address 호출 불가 | registry/action ABI unit tests; read-only GIWA integration (환경 설정 시) |
| 2 | PostgreSQL 최소 스키마와 repositories | 구현: `chain_jobs`, `settlements`, `audit_records`, `signer_nonce_states`; 확장 projection은 후속 | Phase 3 및 Phase 4-1 실제 PostgreSQL 각 14 passed; 모델/스키마 차이 0건 |
| 3 | 인증/RBAC/action registry | identity role/building filter; owner address onchain check; read-only viewer denial; server-owned action→contract/function/signer registry | role matrix parametrized tests; FE role spoofing denial; owner not registered denial; CORS allowlist tests for both origins |
| 4 | Chain read, selector/error decoder, DemoClock | Phase 4-1 구현: 세 재원, clock, 정책/안건/규칙, 지급, 지원/청구 GET. ABI/source selector 60종 해석 | 실제 ABI 합성 RPC 39개 조회 테스트 통과; 실제 GIWA read는 환경 필요 |
| 5 | Idempotent transaction/signing pipeline | 구현: role 검증, PostgreSQL row lock/nonce, signed raw 암호화 영속, exact-byte retry, receipt finality | Phase 3 PostgreSQL 14건 통과; 실제 submit은 별도 명시 플래그/disposable 배포 필요 |
| 6 | Settlements and PG/60:40 module | deterministic calculation after policy approval; original id utf8 bytes32 mapping; period/gross/fee/net/share breakdown; platform submit then A convert gated by bank reconciliation | bytes32 exactly 32 byte / >32 / unicode tests; duplicate id; fee and 60:40 arithmetic including rounding; submit amount equals `getSettlement` and token balance |
| 7 | Governance/payment workflow | propose/vote/close/request/confirm/approve/execute APIs; RequestId only from event; jobs and onchain status separate; `executePayment` precheck and receipt event linkage | request event decoding `requestId`; duplicate vote/approval; service/missing approvals; open request competition; policy/period changed between precheck and tx; confirmed-only completion |
| 8 | Voucher/treasury workflow | approve allowance→fund sequentially; enroll/support, submit record, approve/hold/reject/issue, execution checks and expired returns | 5→3 precheck and no partial; 80% claim expected; missing exact allowance; out-of-scope/expired checks; 20,000 remaining return; budget vs balance test |
| 9 | Ledger/event/receipt and audit integration | tx/logs indexed by block/logIndex/hash; three source balances; chain/database provenance; precheck rejection with null hash; revert with hash+receipt | duplicate log ingestion/cursor recovery; submitted revert versus precheck rejection; all three balances match direct calls; public response contains no private data |
| 10 | End-to-end QA, deploy/rehearsal | fresh GIWA deployment manifest + addresses/role address mapping, Railway env, Vercel origins, OpenAPI freeze, basic monitoring and demo disclosure | full scene 0-6 on fresh deployment; 80,000/13,120/100,000/40,000/120,000/20,000 assertions; BANK-04 same tx; denial/no tx; receipt/hash explorer reconciliation |

## 3. Suggested delivery gates

### Gate A — Read-only and contract-safe

Complete 1–4. Signoff: health/readiness fails closed; 3 balances and DemoClock read from contracts; role response separates viewer/voter; API cannot send transactions.

### Gate B — Durable write infrastructure

Complete 2–5. Signoff: no double-sign on retries, nonce uniqueness enforced, all precheck failures logged with no transaction hash, receipt is required for completion.

### Gate C — P0 business workflows

Complete 6–8. Signoff: all action IDs from v1.1 are mapped; settlement, governance, payments, subsidy/incentive, vouchers, return and clock operate only with confirmed contracts and roles; no local database state overrides chain.

### Gate D — Demonstration readiness

Complete 9–10. Signoff: fresh deployment can replay scenes 0–6, every onchain tx is linked to confirmed receipt hash, rejected paths have distinguishable audit reasons, no unexpected duplicate transaction or three-leg split.

## 4. First implementation target

Phase 4-1의 조회 기능은 구현·로컬 검증과 PostgreSQL 회귀 14건 재검증을 마쳤다. GIWA 읽기는 아직 실검증해야 한다. [PHASE4_READ_API_REPORT.md](PHASE4_READ_API_REPORT.md)에 완료 범위와 제한을 기록한다. 조회 구현은 유지하며 Phase 4-2 업무 실행 개발에 착수할 수 있으나, 실체인 인수/시연 완료를 뜻하지 않는다.

Phase 4-2 권장 순서:

1. 기존 action/dispatch를 재사용하는 제안→투표→마감 업무 API와 FE 계약을 확정한다. ProposalRegistered의 실제 ID를 연결하고 마감은 DemoClock으로 판단한다.
2. 현재 정책·업체·한도·주민 자격을 조회하고 요청→용역 확인→승인→은행 A 실행의 의존성을 연결한다. 이미 열린 요청은 잔액·한도를 예약하지 않는다.
3. PaymentRequested requestId와 Job UUID를 명시적으로 매핑하고 승인/실행 Job·receipt·이벤트 이력을 연결한다. Job CONFIRMED와 요청 Paid를 별도 조회한다.
4. 중복 투표/확인/승인, 승인 부족, 정책/월 변경, 동시 실행, RPC timeout, 재전송, precheck 통과 후 revert를 테스트한다. PRECHECK_FAILED와 REVERTED를 구분하고 실패 전후 잔액 감사 증거를 보완한다.
5. 공개 감사·거부 내역을 개인정보 없이 제공하고 두 FE에서 조회→실행→poll→업무 재조회 흐름을 검증한다. 별도 worker/indexer는 추가하지 않는다.
6. disposable GIWA deployment·키·테스트 ETH를 별도로 준비하고 읽기 검증 뒤 명시적 쓰기 테스트 조건으로 E2E를 수행한다. evidence manifest 쓰기는 계속 차단한다.

다음 후속 P0는 입금 대사/정산 제출·전환, 지원 신청·등록·월 실적·승인/보류/거절·발행, 예산 allowance→fund 의존성, 바우처 지급·만료 반환 및 장면 0~6 통합이다. 확정 시연 정책은 gross 160,000 / 건물 93,120이며 이번 조회 단계에서는 계산·지급을 새로 구현하지 않았다.

## 5. Phase 4-2 결과와 Phase 4-3 순서

위 Phase 4-2 목록 중 제안/투표/마감→정책→요청/확인/승인/실행은 기존 action API와 연결했고 업무별 history 및 audit GET을 추가했다. 신규 거래 framework·worker·indexer·migration은 없다. 실행 전 조건은 Gateway.check_action의 실제 precheck/eth_call을 그대로 사용한다. 새 감사 JSON은 업무 참조, 시계와 세 재원의 관측 스냅샷을 보존한다. 실체인 검증과 전체 장면 시연 완료는 별개다. [PHASE4_GOVERNANCE_PAYMENT_REPORT.md](PHASE4_GOVERNANCE_PAYMENT_REPORT.md)를 최신 검증 기준으로 사용한다.

Phase 4-3 선행 조건/권장 순서:

1. 기존 PG 3%/net 60:40 계산·bytes32 ID 구현을 유지하고 gross 160,000→건물 93,120 예제를 재확인한다. 일반 거래 rounding/환불 제외·원천 입력은 미결이며 새 산식을 만들지 않는다.
2. 플랫폼 월말 정산 원천·기간·중복 ID와 은행 A 입금 대사 증빙의 연결/권한을 정한다. 실제 금융기관 API 연동은 범위 밖이다.
3. 기존 submit_settlement Job과 Settlement 레코드의 연결을 확장하고 확인된 SettlementSubmitted 후에만 convert_settlement를 허용한다.
4. SettlementVault.getSettlement, A token.convertSettlement 및 consumeSettlement의 금액/존재/converted 상태를 대조한다. 변환은 한 TX이며 가짜 잔액을 운영 DB에 넣지 않는다.
5. 정산 생성/전환/실패·중복·입금 불일치 감사 및 업무 조회를 연결하고 ID/기간/재원 증가를 검증한다.
6. 격리 PostgreSQL 회귀와 합성 ABI 흐름을 확인한 뒤, 별도 disposable GIWA 배포/RPC/키/ETH 및 명시적 승인·플래그로 실검증한다.

## 6. Phase 4-3 결과 / Phase 4-4 준비

기존 submit/convert Job, 계산·ID codec, 서명·nonce·receipt를 재사용해 원천 근거→확정 제출 이벤트→bankA 시연 입금 확인→전환→주민 지급을 연결했다. 새 계산 시스템이나 실제 PG/은행 API는 없다. 전환 Job FK 한 컬럼을 추가한 0003 migration은 기존 행 보존 왕복을 SQLite에서 통과했고, 운영 public에는 적용하지 않았다. 코드 배포 전에 승인된 DB migration이 필요하다. [PHASE4_SETTLEMENT_REPORT.md](PHASE4_SETTLEMENT_REPORT.md)에 최신 결과와 제한을 기록한다.

Phase 4-4 권장 순서:

1. PostgreSQL 단일 전체 21건·임시 schema 정리/public 보존 확인은 완료했다. 운영 배포 전 0003 적용 계획·기존 pending Job 검토를 끝낸다.
2. 프로그램 0/1의 조건·scope·expiry·금액을 실제 ABI/신규 시연 deployment와 대조한다. budget은 미배정 구청 예산, voucherBalance는 건물 조건부 잔액이다.
3. district의 정확한 approve(amount)→fund_budget와 receipt 의존성을 기존 Job에 연결한다.
4. 주민 활성 정책→지원 신청→구청 등록→플랫폼 월 실적→승인/보류/거절→bankA 발행 순서를 연결한다.
5. program 0의 다섯 면/100,000, program 1의 4/5/40,000 및 부적격·중복·예산 부족·정책 변경을 검증한다.
6. 기존 지급 경로에서 바우처 120,000 지출·우선 사용 순서·expiry 경계·20,000 반납을 조회/감사와 결합한다. 구청 미배정 budget 반환과 건물 voucher 반환을 구분한다.
7. 합성 ABI와 PostgreSQL 회귀 후 실제 읽기/Foundry/disposable GIWA 실검증은 별도 환경과 명시적 쓰기 승인으로 진행한다. worker/indexer/P1 결제·환불은 추가하지 않는다.
