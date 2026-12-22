# Railway 배포 준비 점검표

<!-- PHASE5D-CURRENT -->
## Phase 5-D 현재 게이트 — 2026-11-21

[최신 보고서](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md)를 우선한다. 아래 Empty Service/C-2 절은 과거 준비 이력이며 지금은 GitHub main의 Railpack 배포다. `/service` 경로와 `/ready` 설정을 현재 런타임에 그대로 적용하지 않는다.

- [x] GitHub main=Railway `49cae6f`, 활성 배포 `0b4ac8cb-13d2-4c94-aa2f-e37b1289a089` 확인. 로컬 C-2 개선은 미배포.
- [x] 실제 /health200 DB/chain=ok·chain91342, OpenAPI200, 익명 장부200·세 체인 재원0 확인.
- [x] API private Reference 대상과 Postgres 서비스의 자격증명·DB명·project/environment/service를 대조. 기존 터널62398의 READ ONLY/REPEATABLE READ 후 ROLLBACK.
- [x] 운영 revision0002, convert_job_id 없음, Job/정산/audit/nonce 각0, 암호문0. 제약·fingerprint 증거 기록.
- [x] 새 로컬 PG 격리 회귀28 passed, 0002→0003 SIGNED/UNKNOWN·nonce/암호문/정산 보존·FK/unique. schema0, 이번 클러스터 종료.
- [x] Python 최종222 passed/2 skipped. 최초 Vary 비교 실패를 test-only 수정하고 재통과. 인증/거래 로직 유지.
- [x] CHAIN_WRITES_ENABLED=false. ABI7종/manifest는 배포commit과 로컬8/8 hash 일치. 운영 키·manifest 수정 없음.
- [x] **후속 D-2:** 네이티브 백업은 현재 요금제에서 사용 불가. 승인된 DPAPI 논리 백업·독립 로컬 복원·복원 DB0003 검증 완료. [실제 결과·복구 범위](PHASE5D_BACKUP_RESTORE_VERIFICATION.md) 확인. 운영 적용 전 backup freshness·복구/트래픽 계획과 별도 승인은 여전히 필요.
- [ ] 승인 직전 revision/Job/nonce/암호문 snapshot과 데이터 fingerprint 재확인, target public/head0003 고정, lock/statement timeout·트래픽 통제 확정.
- [ ] 백업·복구 증거를 포함한 별도 사용자 승인 후에만 운영 upgrade. 자동 start/pre-deploy migration 등록 금지.
- [ ] 로컬 C-2 readiness·RPC/driver 변경은 별도 review·승인된 release로 반영. **현재 /ready404**, 현재 commit에서 CHAIN_RPC_* 세부 변수는 미지원.
- [ ] AUTH_TOKEN_HASHES_JSON principal0·CORS_ORIGINS 미등록 해결. 두 실제 Vercel Origin/보안 토큰 전달 정책 확정 후 별도 설정·배포 및 정상 인증/역할/건물403/실브라우저 검증.

운영 적용 대상은 hanaro / production / Postgres public, 0002→0003. 변경은 nullable settlements.convert_job_id UUID, fk_settlement_convert_job, uq_settlements_convert_job_id다. [검토용 SQL](verification/phase5d_migration_0003.sql)은 미실행이며 서명·nonce·기존 Job을 변경하지 않는다. downgrade는 전환 연결을 잃으므로 자동 복구로 사용하지 않는다.

<!-- /PHASE5D-CURRENT -->

## hanaro / production / hanaro-api 변수 입력 준비 — 2026-11-21

이 절은 Empty Service 생성 이후의 입력 지침이며 이번 조회 서버의 변수 입력에는 이 절을 우선한다. Railway 설정 변경, 배포, 운영 DB 접속/변경, migration, GIWA 호출/쓰기는 이번 점검에서 수행하지 않는다. 아래 과거 실행 결과는 이력이며 이번 재검증 결과와 구분한다.

### Variables에 입력할 값

Railway의 **hanaro → production → hanaro-api → Variables**에서 이름과 값을 각각 입력한다. 아래 값에는 셸용 따옴표를 붙이지 않는다. 실제 Postgres 서비스 이름과 모바일/PC Origin은 아직 확인되지 않았다.

| 변수명 | 입력 방식 / 값 | 필수성·비밀정보 |
|---|---|---|
| `DATABASE_URL` | Add Reference로 같은 production의 Postgres **DATABASE_URL** 선택. 서비스명이 `Postgres`라면 `${{Postgres.DATABASE_URL}}` | 운영 DB 사용 필수. 비밀 Reference이며 URL/비밀번호를 수동 복사하거나 로그에 출력하지 않는다. 참조 대상 URL의 host가 해당 DB의 `*.railway.internal`인지 확인한다. public proxy URL이면 그대로 사용하지 않고 DB의 private URL 설정을 먼저 확인한다. |
| `CHAIN_RPC_URL` | `https://sepolia-rpc.giwa.io` 또는 준비된 GIWA Sepolia 전용 RPC URL | 체인 조회 필수. 공개 RPC의 가용성/쿼터는 미보장. API 키 포함 URL이면 secret으로 취급한다. |
| `CHAIN_DEPLOYMENT_FILE` | `/service/contracts-main/deployments/giwa-sepolia-5bank-integration.json` | 체인 조회 필수. 기존 Dockerfile 기준 절대 경로. 원본 manifest를 수정하지 않는다. |
| `CHAIN_WRITES_ENABLED` | `false` | 기본값도 false지만 이번 단계에서는 명시한다. signer 없이 시작 가능. |
| `CORS_ORIGINS` | `https://<모바일-프런트-host>,https://<PC-프런트-host>` | 브라우저 연결 필수. 실제 주소 확정 후 대체한다. scheme/host/port만 사용하며 경로, 끝 `/`, wildcard, JSON 배열, 값 전체의 따옴표를 넣지 않는다. 두 앱이 같은 Origin이면 한 번만 입력한다. |
| `AUTH_TOKEN_HASHES_JSON` | `{"<64자리 SHA-256 hex>":{"user_id":"<사용자 ID>","roles":["viewer"],"building_ids":["building-1"]}}` | 인증 조회에 필수. 운영용 고엔트로피 Bearer 원문을 별도 보안 경로로 준비하고 **UTF-8 원문의 SHA-256**만 서버에 등록한다. JSON 전체를 문자열 값으로 입력한다. 이 표의 placeholder는 실행용 값이 아니다. 역할별 실제 principal을 준비하고 해시 설정도 비공개로 관리한다. |
| `APP_ENV` | `production` | 권장 명시. 현재 코드에서는 환경 이름일 뿐 DB/키/CORS 검증을 활성화하지 않는다. |
| `CHAIN_ID` | `91342` | 기본값과 같으므로 생략 가능. 다른 값이면 시작 실패. |
| `LEDGER_BUILDING_ID` | `building-1` | 기본값과 같으므로 생략 가능. principal의 building_ids 및 프런트 요청과 일치시킨다. |

**시작 자체에 필수인 사용자 환경변수는 없다.** 기본값으로 SQLite 및 체인 미설정 앱을 만들 수 있지만 운영 API 준비 완료를 뜻하지 않는다. `CHAIN_RPC_URL`과 `CHAIN_DEPLOYMENT_FILE`은 둘 다 설정하거나 둘 다 생략해야 하며 한쪽만 설정하면 시작 실패한다. `AUTH_TOKEN_HASHES_JSON={}`로도 시작하지만 인증 API는 모두 401이다. DB Engine은 지연 연결하므로 앱 import 성공만으로 DB 접속을 검증할 수 없다.

이번 단계에서 **등록 불필요**: `ROLE_SIGNER_PRIVATE_KEYS_JSON`(기본 `{}`), `TRANSACTION_ENCRYPTION_KEY`(기본 없음), `CHAIN_WRITE_CONFIRMATION`(기본 빈 값). signer 개인키·신규 Fernet 키를 준비하거나 생성할 필요가 없다. 기존 암호문/키가 있다면 기존 키를 보존하며 교체하지 않는다. 향후 쓰기를 별도 승인할 때만 manifest 역할과 일치하는 signer 키, 복구 가능한 Fernet 키, 명시적 쓰기 확인값을 준비한다.

다음 값도 등록 불필요: `CONTRACT_ROOT`(기본 `/service/contracts-main`), `CHAIN_ABI_ROOT`(기본 그 아래 `abi`), `CHAIN_CONFIRMATIONS`(기본 1), `CHAIN_RPC_TIMEOUT=8`, `CHAIN_RPC_READ_RETRIES=2`, `CHAIN_RPC_BACKOFF=0.5`, `CHAIN_RPC_MAX_BACKOFF=2`, `CHAIN_RPC_MIN_INTERVAL=0.2`. `PORT`는 Railway 제공 값을 사용한다. `PYTHON_DOTENV_DISABLED=1`은 Dockerfile에 이미 지정되어 있다. `PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE`를 API에 중복 등록할 필요가 없으며 `POSTGRES_TESTS`, `CHAIN_SUBMISSION_TESTS`, `GIWA_*`는 서버 시작용 변수가 아니다.

### 연결·시작·패키징 판정

- `Settings.from_env()`는 `DATABASE_URL`을 그대로 읽는다. `make_engine()`과 Alembic 모두 `normalize_database_url()`을 거쳐 `postgres://`·`postgresql://`를 `postgresql+psycopg://`로 변경하므로 **Reference를 그대로 주입**한다. 비밀번호 percent encoding 및 query 옵션을 보존한다. 별도 URL 재조합이나 psycopg2 설치는 필요 없다. [SQLAlchemy psycopg 문서](https://docs.sqlalchemy.org/en/20/dialects/postgresql.html#module-sqlalchemy.dialects.postgresql.psycopg).
- `requirements.txt`의 `psycopg[binary]>=3.2,<4`는 psycopg3와 libpq 포함 binary 배포를 사용한다. libpq는 DNS와 IPv4/IPv6를 지원하므로 Railway Private Networking과 호환된다. IP를 고정하거나 임의 `sslmode=require`를 추가하지 않는다. 공급 URL의 TLS 옵션을 유지하고 실제 DB TLS 정책을 확인한다. private DNS 접속은 **같은 project/environment의 실행 컨테이너**에서 검증하며 build나 로컬 PC에서 성공할 것으로 가정하지 않는다. 실제 연결은 이번에 미검증이다. [Psycopg 설치](https://www.psycopg.org/psycopg3/docs/basic/install.html), [libpq 연결](https://www.postgresql.org/docs/current/libpq-connect.html), [Railway Private Networking](https://docs.railway.com/networking/private-networking/how-it-works).
- Railway service root는 저장소 root, builder는 기존 `Dockerfile`, Start Command override는 비워서 CMD를 사용한다. 실제 CMD는 `sh -c 'exec python -m uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --workers 1'`이다. 시작에 migration/pytest/Foundry를 추가하지 않는다. Pre-deploy Command도 비운다. replica는 초기 1개. Docker 도구가 없어 Linux 이미지 build/run은 미검증이다.
- Dockerfile은 Python 3.12, requirements, app, Alembic, ABI 7개, integration manifest를 포함한다. registry 로딩과 signer 없는 앱 생성을 네트워크 없이 검증한다. `CHAIN_WRITES_ENABLED=false`에서는 signer/Fernet 없이 체인 조회 구성이 가능하다. 단, **체인 쓰기 차단과 DB 읽기 전용은 다르다**. POST는 Job/audit를 기록할 수 있고 Job GET도 receipt refresh로 DB를 바꿀 수 있으므로 운영 DB 무변경 검증에서 제외한다.
- `.railwayignore`를 추가하여 CLI 업로드를 Docker 입력 파일로 제한했다. `.env*`, 개인키 파일, `.evm-verification`(EVM/DB/가상환경 포함), contracts 소스/lib/out/cache/broadcast, 테스트/문서/로컬 도구를 전송하지 않는다. `.dockerignore`도 기존 allowlist를 유지한다. `.railwayignore`는 CLI 업로드 단계, `.dockerignore`는 Docker build context/이미지 단계 보호다. GitHub 소스 배포에서는 Git 추적 파일 자체를 별도 확인한다. 현재 Git 추적 `.env*`는 예제 파일뿐이며 `.env`는 읽거나 출력하지 않았다. [Railway CLI 파일 처리](https://github.com/railwayapp/docs/blob/main/content/docs/cli/up.md).

### 모바일·PC HTTPS 검증 준비

1. 두 프런트의 실제 `window.location.origin`을 확인해 `CORS_ORIGINS`와 정확히 맞춘다. API의 HTTPS 주소는 프런트 API base URL에 설정한다. DB URL/서명 키/인증 토큰 원문을 공개 프런트 환경변수로 배포하지 않는다. 실제 Origin/API URL은 아직 미제공이므로 실서비스 HTTPS 검증은 대기 상태다.
2. 별도 배포 승인 후 각 Origin에서 `OPTIONS /v1/actions`, `Access-Control-Request-Method: GET`, `Access-Control-Request-Headers: Authorization,Content-Type,Idempotency-Key`를 확인한다. 예상: 200, `Access-Control-Allow-Origin`이 요청 Origin과 동일, `Access-Control-Allow-Credentials: true`, GET 및 요청 헤더 허용. 미등록 HTTPS Origin은 400 및 allow-origin 없음. preflight 자체는 DB/GIWA 쓰기를 하지 않는다.
3. 모바일 실제 브라우저와 PC에서 허용 Origin의 GET 응답(401/403 포함)에 CORS 헤더가 있는지, 쿠키/Bearer 전달과 인증 실패가 구분되는지 확인한다. CORS는 브라우저 정책이며 인증/접근통제 수단이 아니다. DB 무변경 smoke는 `/openapi.json`, `/health`, `/ready`, `/v1/actions` 등 조회 경로로 한정한다. POST/dispatch/Job GET을 실행하지 않는다.
4. Healthcheck 후보는 `/ready`. 현재 코드에서 DB 접속·체인 상태·revision 0003 및 필수 컬럼이 모두 필요하다. 운영 revision이 아직 0002라면 **서버 시작은 가능해도 `/ready`는 503**이며 배포 성공을 기대하면 안 된다. `/health`는 degraded에도 HTTP 200이므로 준비 완료 판정에 사용하지 않는다. migration 적용을 우회하는 설정 변경은 하지 않는다.

### 운영 migration 0003 적용 전 체크리스트 — 실행하지 않음

- [ ] 별도 승인을 받고 정확한 `hanaro / production` DB, schema, 배포 commit/image를 고정한다. 과거 기록의 0002를 현재 상태로 단정하지 말고 승인된 연결에서 revision을 재확인한다.
- [ ] DB backup 및 별도 DB 복원 검증을 완료하고 복원 시점/RPO·접근권한·암호화 보관을 정한다. 기존 Fernet 키와 암호문을 함께 보존한다.
- [ ] API 요청/worker/dispatch를 중지하고 DDL lock·maintenance 시간·실패 중단 기준을 정한다. 기존 Job 상태·nonce·tx hash·암호문 fingerprint 및 정산 금액/건수를 기록한다. 키/URL/암호문 원문은 보고서에 쓰지 않는다.
- [ ] migration 소스를 검토한다: nullable `settlements.convert_job_id`(UUID), `chain_jobs.id` FK `fk_settlement_convert_job`, unique `uq_settlements_convert_job_id` 추가. 기존 데이터 재작성은 없지만 ALTER TABLE lock과 실행 권한을 확인한다.
- [ ] 복원한 별도 DB에서 0002→0003와 기존 데이터 보존을 확인한다. 운영에 pytest나 `create_all`을 실행하지 않는다.
- [ ] 승인 후에만 private network에서 명시적 대상 `python -m alembic upgrade 0003_settlement_workflow`를 한 번 실행할 담당자/절차를 정한다. 이번 작업에서는 이 명령, backup, revision 조회 모두 실행하지 않았다. build/start에 자동 migration을 연결하지 않는다.
- [ ] 적용 후 revision/컬럼/FK/unique, 기존 Job·nonce·암호문 보존, `/ready` 200을 확인할 계획을 정한다. 실패하면 트래픽을 닫은 채 복구를 판단하고 자동 downgrade·nonce 초기화를 하지 않는다. 체인 거래는 DB 복원으로 되돌아가지 않는다.

### 이번 로컬 검증 결과

- Windows Python 3.12.3 및 기존 `.evm-verification/python` 의존성으로 `tests/test_rpc_transport.py`, `tests/test_readiness.py`, `tests/test_chain.py`: **36 passed**. Starlette/httpx 및 websockets deprecation warning 2건. pytest cache 및 bytecode 생성을 끄고 dotenv 로딩을 비활성화했다. 운영 DB/실제 GIWA opt-in 테스트는 실행하지 않았다.
- 별도 인메모리 ASGI 확인: 테스트용 PostgreSQL private URL을 Settings에서 읽어 psycopg Engine 생성, signer/Fernet 없이 앱 생성, integration manifest 및 ABI 7개 로딩, 쓰기 gate 거부, OpenAPI 200, 두 HTTPS 예시 Origin의 preflight 200 및 401 응답 CORS 헤더, 미등록 Origin 400 확인. psycopg 연결과 requests 외부 호출을 예외로 차단한 상태에서 통과했다. 실제 TLS 접속 테스트는 아니다.
- Gitignore parser로 `.railwayignore` 규칙을 확인: 비밀/로컬 파일 사례 **16개 제외**, Docker 필수 입력 사례 **12개 허용**. 실제 Railway 업로드는 하지 않았다. `git diff --check` 통과. 앱·DB·ABI·manifest·의존성·시작 명령은 기존 변경분을 유지했고 이번 수정은 `.railwayignore` 추가 및 이 문서 보완뿐이다.

## Phase 5-C-2 최신 상태 — 2026-11-21

[배포 준비 결과](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md)를 우선한다. 아래 C-1 기록은 당시 읽기 결과이며 이번에 운영 public에 다시 연결하거나 migration하지 않았다.

- 완료: 앱의 조회 전용 Provider에 최대 2회 추가 재시도·지수 backoff·0.2초 호출 간격 적용. nonce/receipt/제출은 자동 재시도하지 않는다. 새 Provider의 실제 GIWA 읽기 smoke 1 passed, 로컬 Python 222 passed/2 skipped, 전용 로컬 PostgreSQL 28 passed, Foundry 200 passed.
- 완료: `postgres://`·`postgresql://`를 앱/Alembic 내부에서 psycopg3 URL로 정규화한다. URL·비밀번호는 출력하지 않는다. 명시적 다른 드라이버는 강제로 변경하지 않는다.
- 완료: `Dockerfile`은 Python 3.12, requirements 설치, app/Alembic/ABI7종/5은행 integration 원본 manifest만 포함하고 non-root·단일 Uvicorn으로 실행한다. `.dockerignore`는 허용 파일만 전송한다. `.env`, 키, tests, 로컬 EVM 자료는 이미지에 포함하지 않는다.
- 환경 미제공: Docker 엔진이 없어 이미지 build/run은 미검증이다. Python 회귀 환경은 Windows Python 3.10이며 Linux Python 3.12 이미지 성공과 구분한다. Railway 서비스 URL·실제 설정·두 Vercel origin도 미제공이다.
- 준비: Railway builder는 Dockerfile, 시작 명령은 이미지 CMD 유지(`PORT`, 기본8000). service root는 저장소 root, replica/process는 초기1개. healthcheck는 **`/ready`**, timeout은 초기300초로 검토한다. pre-deploy/start 자동 migration은 등록하지 않는다.
- `/health`는 기존200 응답을 유지한다. 새 `/ready`는 DB 연결·chain health·revision0003·필수 모델 컬럼을 검사하고 준비되지 않으면 **503**, Cache-Control=no-store를 반환한다. 인증 secret·CORS·Fernet 보관까지 검증하는 endpoint는 아니므로 별도 체크가 필요하다.
- 승인 필요: 운영0002→0003. `/ready`는0002에서503이므로 migration 승인·적용 전 실서비스 ready 성공을 기대하면 안 된다. 테스트 스키마에서만 upgrade·FK/unique·기존 SIGNED/UNKNOWN/nonce/암호문 보존을 검증했다.
- RPC 한계: 단일 Provider의 읽기 호출을 직렬 제어하며 프로세스/다른 서비스 전체 쿼터를 조정하지 않는다. 실패 시503으로 처리하고 이전 값으로 대체하지 않는다. 실제 Railway 동시 부하·제공자 SLA는 미검증이다.

추가 설정명과 기본값: `CHAIN_RPC_TIMEOUT=8`, `CHAIN_RPC_READ_RETRIES=2`(추가 횟수, 허용0~3), `CHAIN_RPC_BACKOFF=0.5`, `CHAIN_RPC_MAX_BACKOFF=2`, `CHAIN_RPC_MIN_INTERVAL=0.2`. 제한 범위 밖/비유한 값은 시작 전에 거부한다. 현재 `CHAIN_WRITES_ENABLED=false`, `CHAIN_SUBMISSION_TESTS=0`을 유지한다.

2026-11-21 확인한 [Railway 공식 문서](https://docs.railway.com/config-as-code)는 신규 서비스의 railway.json/toml 사용을 제한하고 기존 방식의2026-12-01 중단을 안내한다. 이 저장소에는 해당 구식 파일을 새로 추가하지 않았다. 우선 대시보드의 Dockerfile/start/health/변수 설정을 검토 가능한 형태로 적용하고 IaC 전환은 별도 범위로 한다. 이번에는 대시보드도 변경하지 않았다.

### 운영 migration 실행안 — 승인 후에만

1. 정확한 project/environment/DB·대상 commit을 고정하고 사용자 요청/진행 중 dispatch를 중지한다. revision·Job 상태별 수·nonce 및 암호문 fingerprint를 비밀값을 제외하고 수집한다.
2. Railway 백업/복원 가능 여부와 복원 시점을 확인한다. 필요하면 승인된 PGHOST/PGPORT/PGUSER/PGDATABASE 및 비밀 저장소의 인증 환경으로 `pg_dump --format=custom --no-owner --file=<보안경로>/hanaro-before-0003.dump`를 수행한다. 이 명령과 백업은 이번에 실행/생성하지 않았다. 백업에는 암호문/개인정보가 들어가므로 암호화·접근 제한하고 Fernet은 별도 보존한다.
3. 별도 복원 DB에 백업을 복원하고 revision·건수·기존 Fernet으로 복호화 가능한지 검증한다. 운영 DB를 덮어쓰는 복원은 별도 승인 대상이다.
4. 승인된 내부 네트워크 환경에서 `python -m alembic current` → **`python -m alembic upgrade 0003_settlement_workflow`** → `python -m alembic current`. URL은 환경변수로만 전달하며 콘솔에 출력하지 않는다. 현재 변경은 nullable 컬럼/FK/unique 추가이고 기존 데이터를 재작성하지 않는다.
5. `alembic_version=0003_settlement_workflow`, settlements.convert_job_id, fk_settlement_convert_job, uq_settlements_convert_job_id를 확인한다. DB Job/nonce/암호문·Fernet 보존과 `/ready`200을 확인한 뒤 트래픽을 연다. 이번 격리 테스트는0002의 SIGNED 및 SUBMISSION_UNKNOWN 각 케이스에서 업그레이드 후 상태·nonce·hash·암호문·정산 금액 불변을 확인했다.
6. 문제가 생기면 새 쓰기를 중지하고 이전 앱/백업 복원 계획을 검토한다. convert_job_id 연결을 잃는 자동 downgrade나 nonce 초기화를 하지 않는다. migration 이후 새 거래가 있으면 단순 DB 복원만으로 온체인 거래를 취소할 수 없다.

### 프론트/HTTPS 인수 전 확인

- Railway 생성 HTTPS 도메인·모바일/PC HTTPS origin을 확정한다. 대시보드에서 환경변수를 검증하고 private DNS DB 연결을 서비스 런타임에서 확인한다. 로컬 SSH 포트64442는 런타임 DB 주소가 아니다.
- `API_BASE_URL=https://<실제 API 도메인>`을 공개 설정으로 제공한다. 두 프론트의 Vercel 서버/클라이언트에서 필요한 위치를 구분하며 signer/Fernet/DB 비밀값은 NEXT_PUBLIC에 넣지 않는다.
- 허용 origin의 OPTIONS, 잘못된 origin 거부, Bearer401/건물403, `/ready`200, `/openapi.json`200 및 시계/정책/재원/장부를 확인한다. 현재 URL 부재로 실제 HTTPS 테스트는 미수행이다.
- 쓰기는 계속 비활성화한다. 운영 read-only smoke에서 Job GET의 DB receipt refresh와 POST의 audit 기록은 제외한다. 별도 승인된 테스트 DB/쓰기 단계에서만 Job 생성→dispatch→polling을 검증한다.

## C-1 당시 점검 기록

기준일: 2026-11-21 KST. [GIWA 읽기 결과](PHASE5_GIWA_READ_VERIFICATION.md), [E2E 계획](PHASE5_GIWA_DEPLOYMENT_PLAN.md)을 함께 사용한다. 이번에는 DB 읽기만 수행했으며 서비스 배포·migration·secret 등록·GIWA 쓰기를 하지 않았다.

## 1. 현재 확인과 차단 요인

| 항목 | 상태 | 결과/필요 조치 |
|---|---|---|
| PostgreSQL 실제 연결 | 완료 | 사용자 터널64442, SELECT1, transaction_read_only=on, REPEATABLE READ 후 ROLLBACK |
| public revision | 완료 | 0002_chain_submission |
| migration0003 필요 | 승인 필요 | settlements.convert_job_id와 FK/unique 없음. 앱 모델은 해당 컬럼을 사용 |
| 이후 migration | 완료 | 프로젝트 head0003, 새 migration없음 |
| 기존 Job/서명/pending | 완료 | chain_jobs0, 암호문0, CREATED/SIGNED/SUBMITTED/UNKNOWN0 |
| nonce state | 완료 | 0행·active0. 체인 계정 nonce를0으로 간주하지 않음 |
| Fernet/Bearer/signer | 환경 미제공 | 로컬 미설정. Railway secret 상태를 확인할 연결/권한 없음. 기존 서비스 secret을 임의 대체하지 않음 |
| 서비스 RPC | 승인 필요 | 실제 코드/상태 읽기는 성공, 기본 burst는429. 쿼터/요청 제어와 실제 설정 재검증 필요 |
| Private Networking·서비스명 | 환경 미제공 | 로컬 터널 검증은 Railway 컨테이너의 내부 DNS 연결 검증이 아님 |
| 모바일·PC Vercel CORS | 환경 미제공 | 실제 두 도메인 미제공. 로컬 default는 localhost3000/3001 |
| 실제 Railway health/smoke | 환경 미제공 | 서비스 URL/현재 배포 설정 미제공 |
| health/readiness 의미 점검 | 완료 | 현재 /health는 degraded라도 HTTP200이므로 본문 확인 필수 |

## 2. PostgreSQL·migration 계획

1. 배포할 DB·environment·버전·백업/복구 수단을 확정한다. 이번 검사에서는 DDL/DML·schema 생성·upgrade/downgrade를 하지 않았다.
2. 현재0002→0003은 convert_job_id nullable 컬럼, chain_jobs FK, unique를 추가한다. 적용은 **별도 승인 후** 한 번 실행한다. DB가 비어 있다는 이유로 무단 적용하거나 초기화하지 않는다.
3. 기존 Job·nonce·암호문·Fernet을 보존한다. 새 배포 주소로 Job을 수정하지 않는다. 이후 데이터가 생기면 사전 revision/건수/상태/nonce fingerprint를 다시 확보한다. 다중 instance/기존 요청과 migration의 경합도 통제한다.
4. 승인된 migration은 내부 DB 연결이 가능한 실행 단계에서 수행한다. Railway의 pre-deploy는 Private Network·환경변수에 접근하고 별도 컨테이너에서 실행되므로, 향후 `alembic upgrade head` 후보로 사용할 수 있다. **이번에 pre-deploy/start 명령에 자동 migration을 추가하지 않았다.** 실패 시 배포 중단과 명령 timeout을 설정한다. [Railway pre-deploy 문서](https://docs.railway.com/deployments/pre-deploy-command).
5. 적용 후 public revision0003·convert_job_id/FK/unique·기존 상태/nonce 보존을 확인한다. downgrade는 실제 데이터/연결을 잃을 수 있으므로 자동 롤백으로 실행하지 않는다.

## 3. Networking·드라이버·서비스 설정

- API와 PostgreSQL을 같은 Railway project/environment에 둔다. 내부 `*.railway.internal`과 서비스 reference 변수를 사용한다. 사용자 로컬127.0.0.1:64442 또는 SSH 포트를 Railway DATABASE_URL에 넣지 않는다. [Private Networking](https://docs.railway.com/networking/private-networking/how-it-works), [Reference variables](https://docs.railway.com/variables).
- 이 프로젝트 requirements는 psycopg3를 사용한다. 실제 URL scheme은 **postgresql+psycopg://**로 확인한다. 공급된 기본 postgresql://를 그대로 쓰면 SQLAlchemy가 psycopg2를 선택할 수 있어, 단순 reference 주입을 무조건 정상이라고 가정하지 않는다. 사용자/비밀번호는 private secret과 URL 인코딩 정책을 유지하고 URL 전체를 로그에 출력하지 않는다.
- Railway 서비스 실명·PGUSER/PGPASSWORD/PGDATABASE/PGPORT 변수와 private domain을 실제 화면에서 확인한다. DATABASE_URL이 private 경로인지 별도 점검한다. 자동 생성 URL이 public proxy인지 추측하지 않는다.
- 코드 root는 저장소 root, app.main:app, contracts-main/abi·대상 manifest가 이미지에 포함돼야 한다. 단일 FastAPI 서비스, 초기 1 process로 준비한다. 시작 명령 후보: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. 이미 설치된 requirements의 uvicorn을 사용하며 별도 Worker/Indexer를 추가하지 않는다.
- Railway의 PORT를 수신한다. 서비스 URL·source branch/commit·Python/의존성 해상도·실제 Start Command와 네트워크 설정은 운영 화면에서 검증해야 하며 현재 확인되지 않았다.

## 4. 환경변수 목록

| 변수 | 준비·보존 기준 |
|---|---|
| APP_ENV | 실제 배포 환경 이름 |
| DATABASE_URL | private PostgreSQL, psycopg3 scheme, 비밀값 비공개 |
| CHAIN_ID | 91342 |
| CONTRACT_ROOT / CHAIN_ABI_ROOT | contracts-main / 기본 해당루트 abi. 선택 override만 사용 |
| CHAIN_RPC_URL | 쿼터 검증된 GIWA RPC. 이번 공개 읽기 URL을 서비스 안정성 보장으로 해석하지 않음 |
| CHAIN_DEPLOYMENT_FILE | 승인된 integration 버전·주소 고정. 기존 증거 원본 수정 금지 |
| CHAIN_WRITES_ENABLED | 현재 false 유지. 실제 쓰기 승인 후 별도 테스트 환경에서만 변경 |
| CHAIN_WRITE_CONFIRMATION | 후속 승인된 guard 값. 이번 등록/활성화 안 함 |
| CHAIN_CONFIRMATIONS | 체인 확인 수 정책 확정. 1이 테스트 기본값이며 운영 선택은 별도 |
| ROLE_SIGNER_PRIVATE_KEYS_JSON | 테스트 전용 주소와 일치하는 서버 secret. 프론트/NEXT_PUBLIC/로그/저장소 금지 |
| TRANSACTION_ENCRYPTION_KEY | 기존 값 유지·복구 가능한 보관. 키 값을 출력하거나 자동 교체하지 않음 |
| AUTH_TOKEN_HASHES_JSON | SHA-256 Bearer hash→user/roles/building_ids, 역할·건물 검증. raw token 비공개 |
| LEDGER_BUILDING_ID | 기존 건물 범위. 새 주소로 기존 Job 재바인딩 수단으로 사용하지 않음 |
| CORS_ORIGINS | 실제 모바일·PC HTTPS origin을 쉼표 구분, 경로/와일드카드 없이 명시 |
| POSTGRES_TESTS / CHAIN_SUBMISSION_TESTS | 서비스 기본0. 운영 시작 시 pytest·GIWA 쓰기 테스트 자동 실행 금지 |
| GIWA_RPC_URL / GIWA_DEPLOYMENT_FILE | 읽기 opt-in 테스트 전용. 앱의 CHAIN_*와 역할을 구분 |

기존 암호문0건이더라도 Railway에 이미 키가 있다면 먼저 보관 상태를 확인한다. 새로운 키가 필요하면 다음 승인 단계의 보안 절차로 생성·주입하며 이 단계에서는 생성하지 않았다.

## 5. CORS·인증

코드는 allow_credentials=True와 GET/POST/OPTIONS, Authorization/Content-Type/Idempotency-Key를 허용한다. 실제 Vercel 모바일·PC의 scheme/host/port가 정확한 origin을 등록하고, preview 도메인은 별도 허용 목록 정책을 확정한다. credentials/Bearer 사용에 와일드카드 origin을 넣지 않는다. [FastAPI CORS 문서](https://fastapi.tiangolo.com/tutorial/cors/).

대표/주민/기관을 서버 principal로 검증한다. 주차 H와 지원금 A의 권한을 나누며 UI admin 전환이나 클라이언트의 signer/contract 입력으로 권한을 만들지 않는다. API URL 같은 공개 설정과 signer/Fernet/DB 인증정보를 분리한다.

## 6. Health·smoke 게이트

Railway healthcheck는2xx를 성공으로 판단하고, 배포 후 지속 감시는 별도다. [Railway healthcheck 문서](https://docs.railway.com/deployments/healthchecks). 현재 `/health`는 DB/RPC 장애 때도 HTTP200/status=degraded/ready=false를 반환하므로 HTTP 상태만으로 배포 준비 완료를 판정하면 안 된다. 또한 SELECT1은 migration 컬럼 일치까지 검사하지 않는다.

- read-only smoke: /openapi.json200, /health의 ready=true·database=ok·chain=ok·chain_id91342, 권한별 GET /v1/actions, 정책/시계/지원금/잔액, public ledger의 안전한 필드·출처·블록.
- unauthenticated action 목록은401, 잘못된 Bearer는 public view에서도401, 건물 범위 밖은거부. 두 Vercel origin의 OPTIONS·허용 헤더를 확인한다.
- 현재 endpoint 동작을 감안한 수동/외부 JSON readiness gate 또는503을 반환하는 전용 readiness 설계를 별도 작업으로 정한다. 이번에는 앱을 수정하지 않았다.
- **GET /v1/jobs/{id}는 receipt refresh로 DB를 갱신할 수 있다.** 이번 read-only DB 검사는 해당 endpoint를 호출하지 않고 SQL 집계만 했다. POST의 거부/인증 실패도 audit를 쓸 수 있어 이 단계의 운영 smoke에서 제외한다.
- 앱의 실제 migration 적용·RPC 안정성·읽기 smoke가 모두 확인되기 전에는 쓰기 guard를 켜지 않는다. Railway 서비스 실배포/smoke는 이번 미수행이다.

## 7. 최종 차단 항목

**승인 필요:**0003, service RPC 제한 해결, 테스트 배포/주소 사용 예약, 실제 거래 실행 범위. **환경 미제공:** Railway 서비스 설정·키/보관 확인·Fernet/Bearer·두 Vercel origin·서비스 URL. C-2는 이 항목을 준비하고 승인된 읽기 smoke까지 수행한다. C-3은 그 결과와 별도 쓰기 승인 후 시작한다. 데이터 삭제·nonce 초기화·키 덮어쓰기·증거 배포 재사용은 계획에 포함하지 않는다.
