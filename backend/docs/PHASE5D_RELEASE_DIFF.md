# Phase 5-D-1 — 로컬 개선과 GitHub main의 배포 Diff

2026-11-21 KST. 작업 브랜치=`phase5-d-railway-verification`, HEAD=`49cae6f891c43e1abeab7fd59b1698df4a92e5ae`. GitHub main 및 현재 Railway 배포 SHA와 일치하지만, **로컬 작업트리에는 미commit·미추적 개선이 있다**. push·merge·배포는 수행하지 않았다.

[운영 migration 계획](PHASE5D_MIGRATION_EXECUTION_PLAN.md)과 [백업·복원 준비](PHASE5D_BACKUP_RESTORE_REPORT.md)를 별도 게이트로 사용한다. 로컬 차이를 배포된 코드로 표현하지 않는다.

## 1. Runtime release 후보 — 우선 Railpack 유지

| 파일 | main 대비 실제 변경 | 배포 의존성·영향 |
|---|---|---|
| app/config.py | RPC timeout/retry/backoff/간격5개 설정과 범위·유한값 검증, RPC URL repr 제외 | chain/rpc와 함께 반영. 현 main에 변수만 등록해도 활성화되지 않음 |
| app/rpc.py — 미추적 | 읽기 전용 bounded HTTPProvider 추가 | **필수 신규 파일**. chain.py만 commit하면 import 실패 |
| app/chain.py | 기본 HTTPProvider를 새 Provider로 교체 | nonce/receipt/제출 등 기존 거래 계층 유지. 주입된 테스트 Web3 유지 |
| app/database.py | postgres/postgresql URL을 명시적 psycopg3로 정규화 | 비밀번호/query 보존. SQLite 및 별도 명시 driver 유지 |
| alembic/env.py | 공통 URL 정규화 사용 | migration 실행 환경에도 app.database와 함께 필요. 기존 % escape 유지 |
| app/main.py | GET /ready 추가, revision0003·모델4종 컬럼을 SELECT로 검사 | 0002는503. 기존 /health200 유지. 자동 migration 추가 없음 |
| app/schemas.py | ReadinessResponse.schema_status 추가 | main import와 OpenAPI가 의존 |

위7개 파일은 함께 검토할 묶음이다. auth.py, actions.py, transactions.py, read_api.py, settlement_api.py, ledger.py, models.py에 신규 업무 변경은 없다. Solidity·ABI·manifest·requirements.txt와 migration0001/0002/0003 파일 자체에도 차이가 없다.

Provider 기본값은 최초1+추가2회, timeout8초, backoff0.5→1초·상한2초, 시작 간격0.2초다. 429/timeout/일부5xx/특정 JSON-RPC 제한에 적용하고 제출·nonce·receipt·estimateGas는 제외한다. 현재 main은 web3 기본 동작을 사용하며 이 명시적 정책은 없다. 단일 Provider 내 제어이므로 여러 replica 전체의 rate limit은 아니다. 서비스 quota·장시간 부하는 별도 실측한다.

새 /ready는 revision·필수 컬럼 검사이며 FK/unique의 완전한 감사, Bearer 발급, CORS, 키 보관까지 보증하지 않는다. 별도 운영 점검을 유지한다.

## 2. 테스트·문서의 배포 관련 목록

| 파일 | 상태·내용 |
|---|---|
| tests/test_rpc_transport.py — 미추적 | 읽기429/timeout/retry 제한·제출 제외·URL/driver 회귀 |
| tests/test_readiness.py — 미추적 | revision/컬럼 누락·DB/chain·CORS 회귀 |
| tests/integration/test_postgres.py | 기존26건에 SIGNED/UNKNOWN migration 보존2건 추가, 합계28건 |
| tests/test_public_ledger.py | Vary를 단일 문자열 대신 필수 Authorization token으로 검사. Origin 병기 허용. 공개 범위 검사 유지 |
| docs/FE_API_GUIDE.md, OPENAPI.md, OPEN_ISSUES.md | 실제 배포·로컬 계약 차이, 인증·CORS·migration 게이트 |
| docs/RAILWAY_DEPLOYMENT_CHECKLIST.md, PHASE5_RAILWAY_DEPLOYMENT_REPORT.md | 미추적. 실서비스 증거와 별도 승인 게이트 |
| docs/FRONTEND_BACKEND_INTEGRATION_PLAN.md | 미추적. 화면별 API·Job 상태·구현 순서 |
| 이번 D-1 문서3개 | 백업·복원, migration, release Diff 실행 준비 |

앞 단계에서 Python **222 passed, 2 skipped**, 새 로컬 PostgreSQL **28 passed**다. 이는 Phase5-D 결과이며 이번 D-1에서 재실행하지 않았다. 이번 변경은 요청된 문서3개뿐이고 app/tests를 변경하지 않았다. 배포 후보를 commit한 뒤 **그 확정 SHA의 Linux build와 회귀**로 release를 판정한다.

직전 로컬 Python3.12.3/FastAPI0.163.2와 실제 배포 build의 FastAPI0.165.0에는 차이가 있다. SQLAlchemy2.1.9/psycopg3.3.9/web3 7.16.0은 일치했다. requirements는 범위 지정이므로 새 build의 dependency resolution을 기록하고 같은 이미지로 staging을 검증한다. 임의 의존성 변경·고정은 하지 않는다.

## 3. 패키징은 별도 release로 분리

| 파일·설정 | 별도 확인 이유 |
|---|---|
| Dockerfile — 미추적 | Python3.12-slim, non-root, /service, 단일 uvicorn/PORT. 현재 Railpack에서 builder/runtime 변경 수반 |
| .dockerignore — 미추적 | Docker context를 app/Alembic/ABI7/integration 등의 allowlist로 제한 |
| .railwayignore — 미추적 | CLI 업로드용 allowlist. GitHub 소스 제외 설정으로 간주하지 않음 |
| Railway build/start | 현재 Railpack과 명시 uvicorn. Docker CMD 사용에는 start override도 별도 검토·승인 필요 |

첫 운영 개선 release는 runtime7개 파일과 관련 테스트·문서를 우선하고 Dockerfile을 포함하지 않는 안을 권장한다. root Dockerfile 추가는 감지·build 경로에 영향을 줄 수 있으므로 builder 변경을 섞지 않는다. 후속 패키징 release에서 Linux image build/run, non-root 권한, PORT, ABI/manifest, 비밀 파일 제외를 실측한다.

현재 CHAIN_DEPLOYMENT_FILE=`contracts-main/deployments/giwa-sepolia-5bank-integration.json`, CONTRACT_ROOT=`contracts-main`, CHAIN_ABI_ROOT=`contracts-main/abi`는 Railpack에서 동작한다. Docker의 /service 루트를 현 환경에 선행 적용하지 않는다. 상대 경로를 유지하거나 승인된 이미지의 실제 경로에서 검증한다.

## 4. 사용자 변경과 배포 제외 항목

작업트리는 시작 시점부터 dirty였고 작업 중에도 문서 이동·ignore 변경이 보였다. 이번 D-1이 만든 변경과 혼동하지 않고 유지했다.

- `.env.example`의 로컬 접속 주석·예시 차이는 이번 release의 필수 변경이 아니다. 실제 .env는 편집·commit하지 않는다.
- `.gitignore`에 `docs/verification/`가 추가되어 기존 검증 JSON/SQL이 현재 ignored다. 임의 force-add·ignore 해제를 하지 않는다. 공개 가능한 증거를 commit할지, 접근 제한 artifact storage에 보관할지 정하고 문서 링크가 배포 대상에서 해소되도록 한다. 백업 archive·키는 어느 경우에도 Git에 넣지 않는다.
- root 설계문서2개 삭제와 docs 아래 동일 이름의 미추적 파일은 사용자 문서 정리로 별도 취급한다. 내용 일치를 단정하지 않으며 runtime release에 섞지 않는다.
- `v1_img.zip` 삭제, `.vscode/settings.json`, 로컬 `.evm-verification`은 이번 runtime 배포 대상에서 제외한다.
- 과거 GIWA 검증·계획 문서는 별도 검토할 수 있지만 이번 release로 신규 GIWA 실행 결과가 생겼다고 표현하지 않는다.

`git diff` 통계에는 미추적 app/rpc.py 등이 포함되지 않는다. `git add -u`만으로 필수 신규 파일을 빠뜨리거나 무관한 삭제를 함께 stage하지 않는다. 검토된 **개별 파일**을 stage한 뒤 staged diff·import 의존성·artifact를 확인한다. 이번에 stage·commit·push하지 않았다.

## 5. 프런트팀 없이 진행할 읽기 개발과 운영 설정

| 백엔드 내부에서 진행 가능한 읽기 개발·준비 | 운영 설정·사용자 승인·프런트 확인 필요 |
|---|---|
| OpenAPI·타입·오류 계약 정리, 로컬 contract tests | 실제 Vercel Origin2개, CORS_ORIGINS 설정·배포 |
| DemoClock/정책/안건/지급/지원금/청구 GET fixture 회귀·scope 검사 | AUTH_TOKEN_HASHES_JSON principal, 안전한 토큰 발급·배포·회수, 정상 Bearer HTTPS 검사 |
| 익명 장부 projection·bounded window·source/block 검증 | 비어 있지 않은 실데이터 공개 정책, 운영 인증·건물·역할 인수 |
| /ready·RPC 제한·driver 개선 검토, 독립 staging 검증 | 백업·복원 완료,0003 승인, release 배포, /ready healthcheck 설정 |
| 기존 조회 API 문서·계약 호환성 확인 | 실제 단말 브라우저, PC·모바일 API_BASE_URL과 UI 통합 |
| POST·Job GET을 제외한 read-only smoke 자동화 준비 | 운영 트래픽 중지·재개, quota/SLA·관측 운영 조건 |

인증을 제거하거나 운영 principal을 임의 생성하고, 신규 목록 API·Worker·Indexer를 추가해 게이트를 우회하지 않는다. 프런트 코드·디자인은 변경하지 않는다. 읽기 client 준비는 병행할 수 있지만 정상 인증·정산 schema·실제 Origin을 포함한 최종 통합은 미완료다.

## 6. 권장 배포 순서와 rollback

1. 백업 생성의 정확한 대상·비용 승인 → archive 확보·독립 복원·비교 → 복원 DB의0003 리허설.
2. source snapshot·고정 migration/head·트래픽·잠금·복구 계획 갱신 → **별도 migration 승인** → 운영0003 → 기존 Job/nonce/암호문·금액 보존 확인.
3. runtime release를 확정 SHA로 검토하고 Linux/staging 검증 → 승인된 merge·배포 → /health200·/ready200·OpenAPI·익명 읽기 확인.
4. route/schema가 준비된 뒤 healthcheck=/ready를 승인된 설정으로 적용하고 트래픽 재개. 인증·CORS와 정상 역할별 조회는 별도 인수.
5. 필요하면 Docker 패키징을 별도 release로 진행. 프런트 실제 GET 통합은 설정 후 진행. GIWA 쓰기는 추가 별도 승인 대상으로 false 유지.

신규 API 실패 시 호환성을 확인한 이전 release로 code rollback을 우선 검토하며0003을 자동 downgrade하지 않는다. backup Restore는 데이터 손실 범위·볼륨 교체를 포함하는 별도 복구 판단이다. 현재 백업·복원이 미완료이므로 단계1 이후 운영 실행을 승인됐다고 간주하지 않는다.
