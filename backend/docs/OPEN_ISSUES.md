# 미해결 사항 및 확인 요청

<!-- PHASE5D-CURRENT -->
## Phase 5-D 최신 차단 사항 — 2026-11-21

[보고서](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md) 및 [화면별 연동 계획](FRONTEND_BACKEND_INTEGRATION_PLAN.md). 과거 C-2의 Railway 환경 미제공 항목 일부는 해결됐으나 아래 차단은 남아 있다.

| ID | 현재 확인 | 필요한 조치 |
|---|---|---|
| D-01 백업/복원 | 후속 D-2에서 승인된 DPAPI 논리 백업·독립 로컬 복원·복원 DB0003 검증 완료. 네이티브는 요금제 제한으로 미사용 | [D-2 복구 범위](PHASE5D_BACKUP_RESTORE_VERIFICATION.md)의 Windows 프로필·권한/locale 한계와 운영 직전 freshness·별도 승인 확인 |
| D-02 migration | READ ONLY로 운영0002·convert_job_id 없음·4테이블 각0·암호문0 확인. 격리 PG28 passed | 적용 직전 snapshot 갱신·lock/복구/트래픽 계획·별도 사용자 승인 |
| D-03 배포 버전 | GitHub main과 Railway49cae6f 일치. 로컬 C-2의 /ready·bounded RPC·URL 정규화·Dockerfile은 미배포 | 기존 변경을 별도 review·승인된 release로 반영. 현재 /ready404를 스키마503과 혼동하지 않음 |
| D-04 인증 | AUTH_TOKEN_HASHES_JSON 없음, principal0. 누락/잘못된 Bearer401 확인 | 보안 토큰·해시principal/역할/건물 설정. 정상 인증·대표/주민/기관·건물403 HTTPS 검증은 미완료 |
| D-05 CORS/프런트 | CORS_ORIGINS 없음. localhost preflight200, 미등록 HTTPS400. 두 실제 Vercel Origin 미제공 | Origin 확정·별도 설정/배포·실브라우저/Authorization/API_BASE_URL 인수 |
| D-06 RPC | 실제 health/익명 장부 정상. 표본 로그429/timeout0. bounded 정책은 현재 배포에 없음 | 현재 provider 기본 retry와 C-2 정책 구분. 승인된 release 후 quota/부하·timeout 검증 |
| D-07 민감정보 | 조회한 로그 표본에서 알려진 비밀값 매칭0. 키 변경/출력 없음 | 표본 밖 로그·키보관/토큰 발급/회수/복구 정책은 별도 운영 인수 |

이번 Python 최종222 passed/2 skipped, 새 로컬 PG28 passed. 최초 공개장부 Vary 비교1건 실패 후 필수 Authorization token을 검사하는 test-only 수정으로 해결했다. Foundry200/Anvil E2E는 과거 이력이며 이번 재실행하지 않았다. 운영 DB migration·GIWA 쓰기·main push·프런트 코드 변경은 하지 않았다.

<!-- /PHASE5D-CURRENT -->

## Phase 5-C-2 최신 — 2026-11-21

[Railway 배포 준비 보고서](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md)를 우선한다. 아래 Phase 5-B/5-A/4 기록은 당시 이력이며 삭제하지 않는다.

- 해결: C-1에서 공식 GIWA RPC·5은행 integration 실제 읽기 완료. C-2에서는 앱의 조회 전용 bounded retry/backoff/호출 간격으로 원본 실제 읽기 smoke 1 passed(76.17초). C-1의 기본 전송429 실패 기록은 보존한다. 실제 Railway 부하·제공자 SLA·다중 프로세스 전체 rate limit은 미검증이다.
- 해결: psycopg3 URL 정규화, `/ready`503/스키마 확인, 허용 origin preflight/401 검증, Dockerfile·비밀 파일 build context 제외 준비. Docker 엔진이 없어 실제 이미지 build/run은 미검증이다.
- 검증: Python222 passed/2 skipped, 별도 로컬 PostgreSQL28 passed, Foundry200 passed. migration0002→0003의 SIGNED/UNKNOWN·nonce/암호문·정산 보존과 FK/unique는 UUID schema에서만 확인했다. 운영 DB에는 이번에 접속/적용하지 않았다.
- 승인 필요: 운영 public0002→0003 적용·백업/복원·트래픽 제어. C-1 당시0002/Job0/nonce0이 기준이며 적용 직전 다시 확인해야 한다. 새 readiness는0002에서503이다. 자동 migration은 추가하지 않았다.
- 환경 미제공: Railway 실제 서비스/HTTPS URL·private networking·secret 보관 상태·두 Vercel origin. 현재 외부 HTTPS smoke/모바일·PC 인수와 실서비스 안정성 완료를 선언할 수 없다.
- 승인 필요: 실제 서비스 배포/환경 등록과 GIWA 쓰기 범위는 별도 단계다. CHAIN_WRITES_ENABLED=false 유지, 증거 manifest writeEnabled 미추가, 기존 Job/nonce/Fernet 보존. 익명 장부 공개 정책·대표 집계 진위·실사용 인증 정책은 기존 미결을 유지한다.
- Railway 신규 서비스에 구식 railway.json/toml을 추가하지 않았다. 2026-11-21 공식 문서의 신규 제한/2026-12-01 중단 안내에 따라 Dockerfile과 대시보드 설정을 준비했고 실제 적용은 하지 않았다.

## Phase 5-B 최신 결과·남은 작업

[PHASE5_VOUCHER_EVM_REPORT.md](PHASE5_VOUCHER_EVM_REPORT.md): 실제 FastAPI 지원금 발행·A→C/D 지급·만료 반납·장부 및 precheck 이후 시계 변경으로 발생한 실제 REVERTED Job을 검증했다. 기존 후속 목록의 해당 항목은 해결됐으며 아래 Phase 5-A/4 목록은 당시 이력이다. lighting 응답 enum·누락 VoucherSpent 증빙·거부 코드 표시도 보완했다.

- 남음: 실제 GIWA 읽기·승인된 disposable 쓰기, 실제 외부 RPC/로그 제한·reorg, 같은 은행 지급 EVM, 모바일/PC 인수.
- 최신 도색100,000/조명20,000과 기존 단일 도색120,000 정책은 팀 확정 대상이다. 요구사항 원문은 변경하지 않았다.
- 대표 집계의 동의 진위·증빙 원문 보관/공개·인증 정책은 별도 결정이다.
- 이번 PostgreSQL은 새로운 로컬 클러스터/UUID schema다. 운영 Railway 미접속. 운영 migration0003·pending/nonce/키·배포별 정산 ID 전환은 별도 승인 작업이다.

## Phase 5-A 최신 상태

5은행 연결·H 전환·H→B 지급·장부를 실제 FastAPI Job/Anvil에서 검증했다. 기존 ChainMisconfigured는 재원별 연결 분리로 해결했다. [PHASE5_MULTIBANK_BACKEND_REPORT.md](PHASE5_MULTIBANK_BACKEND_REPORT.md)를 우선하며 아래 이력은 보존한다.

- 기존 v1.1 도색120,000과 최신 도색100,000/조명20,000 scope 분리의 팀 확정이 필요하다. 원문은 변경하지 않았다.
- 대표 합의는 개별 동의 진위의 증명이 아니다. 근거 원문 보관·검토·공개 정책을 확정해야 한다.
- 실제 FastAPI 지원금/A→C/D 지급·반납, 같은 은행 결제, post-precheck 경쟁의 실제 실패 Job/장부는 후속이다. 직접 Anvil 결제 롤백과 구분한다.
- PostgreSQL은 새 로컬 UUID schema에서 검증했다. Railway 미접속. 운영 migration0003·정산 ID·pending/nonce 보존·운영 키/가스는 별도 작업이다.
- GIWA 읽기·쓰기·실화면 인수는 미완료. 기존 증거 manifest에 writeEnabled를 추가하지 않는다.

> Phase 4-5 최신: PostgreSQL 24건 전체+신규 장부1건, 로컬188 passed/2 skipped, Foundry177 passed, Anvil 지급/롤백/새 장부 읽기를 확인했다. 터널 실패는 해결 이력으로 보존한다. public 0002·행/스키마/제약 보존 및 임시 schema0, 실제 GIWA/운영0003 미완료다. [PHASE4_FINAL_INTEGRATION_REPORT.md](PHASE4_FINAL_INTEGRATION_REPORT.md).

## Phase 4-5 남은 결정

- 최소 공개 투영은 구현했지만 실제 운영 공개 정책·TX hash를 통한 외부 주소/주체 재식별·보존기간은 합의가 필요하다. 익명 응답은 Job/업무 ID·주소·원문 감사/증빙을 감추며 invalid Bearer를 익명으로 낮추지 않는다.
- 별도 indexer 없이 최대2000블록/계약당200이벤트/DB각201건을 조회한다. 창 밖 전체 이력·DB Job도 로그도 없는 외부 실패 TX 탐색은 미지원이다. DB 창은 최신 기록이며 체인 블록에 고정되지 않는다.
- 기관 audience는 타인 Job 소유자 정책을 확대하지 않는다. 감사/admin 외에는 본인 Job ID만 노출한다. 토큰 발급/갱신·외부 IdP·실 운영 CORS/키 보존 정책은 기존 미결이다.
- Foundry/Anvil의 독립 성공과 FastAPI 바우처 전체 실제 EVM/GIWA 성공을 혼동하지 않는다. 새 GIWA deployment·읽기·승인된 쓰기 및 모바일/PC 실화면 인수는 후속이다.
- 운영 public 0003 적용·pending Job 정리·deep reorg 복구는 별도 승인된 운영 작업이다. 이번에 DB 변경·GIWA 쓰기를 수행하지 않았다.

## Phase 4-4 후속 확인

- 터널 복구 후 24건 격리 PostgreSQL 회귀·public 보존·임시 schema0 확인을 완료했다. 초기 연결 timeout은 환경 문제로 해결됐다. 운영 public에 0003을 임의 적용하지 않는다.
- 프로그램/enrollment/월 기록이 불변이므로 다섯 면 사례와 6/10 사례의 독립 시연 배포·기간·실적 계획이 필요하다. 부적격 precheck 후 명시 hold/reject를 유지한다.
- backend 밖에서 실행한 지원금 선행 거래는 현재 증거 수입 경로가 없다. 추적 Job 없이 완료 상태를 생성하지 않는다.
- 충전 승인 예약은 실패/거부 Job에도 유지한다. 자동 해제/새 nonce 재생성은 제공하지 않으며 새 충전은 새 승인 Job이 필요하다.
- 지원 사유 bytes32는 임의 데이터가 가능하다. FE에는 알려진 응용 reason_code만 해석하며 공개장부에서 자유 형식 reason·증빙 참조를 무조건 공개하지 않는다.
- 증빙 저장 위치·보존기간, 공개/기관/주민별 projection, 주소 노출, 인증 토큰 발급/갱신, confirmations/reorg 운영 복구는 별도 합의가 필요하다. PG 수수료 3%는 확정이다.
- 최초 Foundry 미검증은 전체177건 및 Anvil 검증으로 해결했다. GIWA 읽기·쓰기, 신규 disposable 시연 deployment, 운영 0003 적용은 계속 미완료다.

> 완료된 사실과 미결 결정을 구분한다. 아래 항목은 API/운영 제안이며 팀 합의 또는 현장 검증 전에는 임의 기본값으로 구현하지 않는다.
>
> 2026-11-17: Phase 3 로컬 78 passed/3 skipped, 실제 PostgreSQL 14 passed. Phase 4-1 조회 추가 후 로컬 117 passed/3 skipped, 터널 복구 후 PostgreSQL 회귀 14 passed. 최초 재실행의 14 setup errors는 터널 연결 실패 이력으로 보존한다. Foundry EVM 및 GIWA RPC/쓰기 실검증은 미완료다. [PHASE4_READ_API_REPORT.md](PHASE4_READ_API_REPORT.md).

> Phase 4-2 최신 결과: 로컬 **130 passed, 3 skipped**, PostgreSQL 기존 14+신규 업무 1건 **15 passed**. 최초 터널 종료의 **15 setup errors**는 새 포트 연결 후 재검증으로 해결했다. 실제 GIWA/Foundry는 미검증이다. [PHASE4_GOVERNANCE_PAYMENT_REPORT.md](PHASE4_GOVERNANCE_PAYMENT_REPORT.md).

> 2026-11-18 Phase 4-3 최신: 로컬 **146 passed, 3 skipped**, PostgreSQL 단일 전체 실행 **21 passed**. 이전 터널 실패 이력은 보존했고 잔여 테스트 schema 정리/public 보존 확인도 완료했다. public 쓰기/0003 적용은 하지 않았다. [PHASE4_SETTLEMENT_REPORT.md](PHASE4_SETTLEMENT_REPORT.md).

## 1. 차단도가 높은 결정

| ID | 주제 | 확인된 사실 | `[확인 필요]` / 영향 | 제안 다음 조치 |
|---|---|---|---|---|
| OI-01 | 인증 및 로그인 | 한 FastAPI가 PC/모바일 두 FE에 제공되어야 함. 스마트컨트랙트는 주소 역할만 검증 | 로그인 provider, 세션/JWT, 계정 초대, 토큰 수명, logout/refresh, 기관 사용자 인증 방식 미정 | FE/BE가 auth sequence와 OpenAPI security scheme 합의 |
| OI-02 | 대표·주민 signer | 구현은 role별 서버 signer key를 사용하고 derived address 및 on-chain role getter를 검증. 배포 파일에는 공개 주소만 있고 개인키 없음 | 실제 대표/주민 keys가 미제공. production custody/HSM·external wallet 정책 미정 | disposable test role keys로만 통합검증; 운영 custody/secret rotation 승인 |
| OI-03 | 신규 배포·키 전달 | 2026-11-15 deployment는 완주한 증거 배포, 쓰기 비활성. backend는 manifest의 `writeEnabled: true`가 없으면 dispatch를 거부 | 신규 deployment name/role addresses/keys/RPC 운영자, 배포 책임·주소 승인 절차 미정 | 새 test deployment를 별도 manifest로 만들고 role/address/chain config 승인 |
| OI-04 | 정산 gross 및 대사 입력 | 사용자 확정: 시연 gross 160,000, PG 4,800, net 155,200, building 93,120, operator 62,080. contract는 buildingShare만 받음 | 일반 거래의 환불/미수/취소/PG 원천, rounding 및 1원 remainder, 입금 대사 증빙은 미정 | 과거 92,160 충돌은 시연 정책상 해결. 일반 입력·rounding은 후속 확정; 이번 단계 계산 추가 없음 |
| OI-05 | API 공개 reason code | ABI 52종 및 Errors.sol selector-only 8종으로 총 60종 해석. Phase 3에서 누락 source selector를 보완 | 기존 앱과 맞출 최종 공개 코드·HTTP status·한국어 메시지 미정 | 현재 decoder와 FE 오류 계약을 동결하고 잔여 매핑 합의 |
| OI-06 | confirmations / finality | `CHAIN_CONFIRMATIONS` 이상 receipt로 종결. 코드 기본 1, .env.example 2. 새 조회는 동일 확인 수의 블록 고정/hash 검증. terminal Job은 이후 reorg 재검증 제외 | PostgreSQL 상태 전이는 검증됨; 실제 GIWA finality·deep reorg 복구는 미검증 | 현장 confirmation 값 및 reorg/rollback 정책 합의 |

## 2. 데이터·운영 미결

| ID | 주제 | 확인된 사실 | `[확인 필요]` / 영향 |
|---|---|---|---|
| OI-07 | UI / CORS origin | Next.js/Vercel 두 앱이 공용 API를 사용 | production/preview domains, credential/cookie 방식, CSRF 방어 및 preview 허용 정책 미정 |
| OI-08 | 역할 정책 | 온체인 owner 8명은 주민 voting/service/approve. 체인상 read is public. close/return/applySupport permissionless | VIEWER/VOTER 권한 부여자, PC 관리자 role, permissionless actions의 API 허용 role, 건물 scope multi-tenancy 미정 |
| OI-09 | Nonce/signed TX 보관 | Phase 3/4-1 PostgreSQL 각 14건, Phase 4-2 15건 통과. 행 잠금·동시 멱등성·단일 서명·signed bytes 복구와 신규 업무 이력 검증 | 터널 오류는 연결 복구 후 해결. 실제 GIWA 전송, Fernet key 회전/복구, signer 외부 사용 방지 미확정 |
| OI-10 | API job dispatch / async | 구현은 `POST /v1/actions/{action}` job 생성과 `POST /v1/jobs/{id}/dispatch` 제출을 분리하고 `GET`에서 receipt poll | polling cadence/backoff, client retry interval, 장애 복구 및 pending 기간 SLA 미정 |
| OI-11 | 이벤트 동기화 | 개별 job의 receipt/log metadata에 tx hash, block/log position이 존재; 별도 worker/indexer는 초기 제외 | 전체 공개장부 event/audit 조회 API 미구현. API polling 기반 event sync 범위, 마지막 block cursor, chain reorg 처리·event retention 미정 |
| OI-12 | 공개장부 개인정보 | 차량번호/개인정보 원문은 chain에 넣지 않음 | 감사 actor wallet address 공개 범위, 실패 이유/입력의 공개/관리자 전용 구분, 보존기간 미정 |
| OI-13 | 정산 ID 및 period | 정산 id는 `bytes32`, request id는 contract uint256, Job ID는 별개. period는 DB 보존 필요 | 빈 ID 허용 여부, Unicode normalization, period당 한 settlement 강제 여부, correction/reissue policy 미정 |
| OI-14 | 미지원 계약 변경 | 현재 계약에 PG calculation/fund buckets/rejection logs 없음 | 기능 요청이 contract 수정/재배포를 요구할 경우 팀 change control 및 신규 ABI/addresses 업데이트 필요 |
| OI-15 | P1 일정 | P1은 후불·선충전/차감·취소/환불·차기 상계·대사 선택 구현 | P0 acceptance 전에 범위 포함 여부/모의 원장 규칙 미정 |

## 3. 계약-문서 오류/동작에 대한 구현 주의

1. Precheck에서 0 selector는 그 호출 시점에만 통과다. 상태/정책/DemoClock/잔액이 이후 변하면 actual transaction은 revert할 수 있다. API는 이를 별도 `PRECHECK_FAILED`와 submitted `REVERTED`로 남긴다.
2. Precheck 거부는 전송 안 됨: `tx_hash=null`. 사유와 balance snapshot을 DB 감사 기록으로 제공.
3. 실제 submitted revert는 receipt hash가 있을 수 있으나 reverted state/event는 남지 않는다. revert data가 없으면 reason unknown을 보존한다.
4. `PaymentRequested`의 indexed `requestId`를 confirmed receipt에서 추출한다. `nextRequestId()`를 확정 ID로 쓰지 않는다. Job UUID는 contract ID가 아니다.
5. 정산 id의 UTF-8 right-pad bytes32 encoding과 정산 단위 원금/기간 정책이 같이 합의돼야 한다.
6. `DemoClock.timestamp()`/`period()`를 사용한다. UTC+9 월 경계, `expiry` 당일 유효/그 이후 만료 및 proposal 7-day deadline을 서버 시계로 계산하지 않는다.
7. InterbankSettlement의 은행간 transfer는 Vault/Voucher 내부 호출 단일 TX다. FastAPI가 3 leg를 개별 transaction으로 실행하지 않는다.
8. Vault의 열린 Payment request는 balance와 monthly limit를 예약하지 않는다. 여러 요청이 열려 있어도 실행 직전 조건을 검사하고 후속 요청은 거절될 수 있다.
9. Voucher payment request 검사와 execution 검사 범위가 다르다. Current policy scope 및 expiry는 실제 `spend` 실행 시 재확인한다.
10. `fundBudget`는 district token의 정확한 `approve(issuer, amount)` 선행이 필요하므로 다중 job 의존성/receipt를 기록한다.
11. `returnExpired`/`returnBudgetExpired`는 chain상 누구나 실행 가능하지만 API role gate는 제품 정책이 별도 필요.
12. 최초 분석 당시 참조 FastAPI ZIP/앱은 없었다. 현재 `app/` 및 `tests/`는 구현돼 있다. `local_kit.py`는 deployment tooling이며 현재 API 구현 근거는 실제 app/tests다.

### Phase 4-1 조회의 명시적 제한

| ID | 확인된 구현 | 남은 결정/제한 |
|---|---|---|
| OI-16 | 기존 Bearer의 모든 설정 역할과 건물 membership에 열람 허용. operator 주소는 admin/auditor/operator에만 노출 | 상용 인증 정책을 확정한 것은 아님. 주소·투표 선택의 제품 공개 범위와 주민 초대/역할 부여 책임 합의 필요 |
| OI-17 | getter 없는 규칙/업체/scope는 최대 2,000블록·200로그의 생성 이벤트로 목록화. 누락은 null/complete false/unsupported | 전체 역사·안건 목록·개별 바우처 목록 getter 없음. FE가 알려진 생성 구간을 지정해야 함. indexer/무제한 스캔 미도입 |
| OI-18 | 지급 ID는 확인된 PaymentRequested만 허용; DB receipt도 RPC 재검증. 실행 TX는 범위 안 확인 시만 반환 | 증거 부재 시 409. 모든 실행/승인 Job의 종합 이력과 일반 이벤트 검색은 후속 범위. Ready는 전체 실행 보장 아님 |
| OI-19 | 단일 manifest의 Vault, owner1~8, 프로그램 0/1을 서버가 고정 | manifest 밖 보조 건물, 여러 deployment의 과거 Job, 모든 월 실적 목록 조회는 미지원. DB를 정책 정본으로 대체하지 않음 |

### Phase 4-2 구현 후 남은 사항

| ID | 확인된 구현 | 남은 결정/제한 |
|---|---|---|
| OI-20 | 기존 AuditRecord.details의 business_kind/business_id 문자열로 생성·후속 Job을 조회. 새 migration 없음 | 이전 감사 참조가 없는 제안/후속 Job의 history 자동 backfill 미수행. 기존 개별 Job/audit 접근은 유지. 전체 이력 backfill은 배포 식별·증거 검증 정책 합의 후 별도 작업 |
| OI-21 | precheck 전후 및 receipt 직전/해당 블록의 DemoClock·세 재원 관측 증거. 수집 실패 명시, nonce/서명 의미 유지 | 블록에는 타 거래가 포함될 수 있어 balances_equal은 해당 거래만의 rollback 증명이 아님. 거래 단독 trace/archive 접근 및 실 GIWA 실패 검증은 후속 |
| OI-22 | 같은 키는 같은 Job/같은 signed bytes. Paid 요청은 실행 전 재검사로 중복 차단 | 다른 멱등 키의 같은 지급 조건은 계약상 별개의 요청일 수 있음. 실제 용역/청구 고유 식별자 기반 업무 중복 방지 정책은 미정이며 임의로 동일 조건을 차단하지 않음 |
| OI-23 | own/admin/auditor 범위의 offset 이력/감사 조회. RPC 장애 중 DB audit 열람 가능 | 새 기록 중 offset 페이지 이동 가능, 현재 PoC 제한. 전체 공개 감사 projection·보존/삭제·대량 JSON 인덱스는 후속 범위 |

OI-18의 모든 후속 Job 추적은 Phase 4-2 신규 history/audit API로 구현했다. 기존 Phase 4-1 payment.related_jobs 필드는 호환성을 위해 생성 Job 의미를 유지한다. OI-11의 범용 event indexer는 추가하지 않았다. 최신 실행 결과와 미검증 환경은 [PHASE4_GOVERNANCE_PAYMENT_REPORT.md](PHASE4_GOVERNANCE_PAYMENT_REPORT.md)에 기록한다.

### Phase 4-3 구현 후 남은 사항

| ID | 구현 사실 | 남은 결정/제한 |
|---|---|---|
| OI-24 | 정확한 PG 3%·60:40 기존 계산 및 93,120 제출/전환. 원천 참조·bankA 시연 입금 확인 분리 | 일반 원천/환불/미수/rounding은 계속 미정. 계좌/PG 실제 확인 없음. 증거 reference는 실제 금융기관 검증으로 표시 금지 |
| OI-25 | 0003 nullable convert_job_id FK/unique. SQLite/PG 기존 행 보존, PG 전체 21건·동시 전환/ID 경합 통과. 잔여 schema 0개 | public은 revision 0002/새 컬럼 없음으로 보존. 운영 배포 전 0003 적용 계획은 여전히 필수 |
| OI-26 | 정산당 전환 Job 하나, signed/unknown 재전송에서도 제출·입금 근거 확인 | 기존 미연결 signed Job 자동 backfill/재서명 금지. terminal 거부/실패의 정정·새 전환 재시도는 자동화하지 않음. 원천 참조 누락 등 실패 입력은 운영 검토 후 별도 정리 정책 필요 |
| OI-27 | 전환 완료는 receipt/발행 이벤트/getSettlement/잔액으로 검증 | 현재 잔액은 이후 지급 영향을 포함. 블록 잔액 증감만을 거래 단독 mint 증명으로 사용하지 않음. 실제 GIWA·archive 접근 및 deep reorg 미검증 |
| OI-28 | 터널 종료 시 테스트 DB 입출력/teardown 장시간 대기 후 실패 | 안정된 터널·실행 시간 관리와 실패 후 테스트 소유 schema만 정리하는 절차 필요. 정확한 잔여 이름/결과는 보고서에 보존 |

기존 OI-04의 시연 PG 3%/93,120 수치는 확정이다. 이번 구현은 월말 날짜·실제 입금 검증 또는 새로운 일반 반올림 정책을 임의로 정하지 않았다.

## 4. 의사결정 우선순위 제안

1. signer custody와 auth/CORS (API write 접근의 전제).
2. 확정 시연 gross 160,000 정책을 사용하는 입금 대사와 일반 거래의 정수 rounding.
3. 오류 코드와 job state/dispatch/receipt finality.
4. 신규 배포 주소/role keys/chain config.
5. 공개장부 개인정보 projection 및 DB 보존/reorg 정책.
6. P1 모의 결제/환불 일정.
