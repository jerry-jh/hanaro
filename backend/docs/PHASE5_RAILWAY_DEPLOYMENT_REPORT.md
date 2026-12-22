# Phase 5-D — Railway 운영 DB migration 사전 검증 및 HTTPS 검증

> **후속 D-2 결과:** Pro 업그레이드 없이 승인된 DPAPI 논리 백업·독립 로컬 복원·복원 DB0003 검증을 완료했다. psql18.7 전체 경로·터널57127의 READ ONLY 접속과 운영0002 유지도 확인했다. 최신 백업 상태는 [D-2 보고서](PHASE5D_BACKUP_RESTORE_VERIFICATION.md)를 우선하며 아래 백업0·복원 미확인 서술은 D단계 당시 이력이다. 운영 적용·배포는 계속 별도 승인 대상이다.

검증일: **2026-11-21 KST**. 작업 브랜치 `phase5-d-railway-verification`. **운영 migration 미실행 / GIWA 쓰기 0 / 운영 데이터·키·Railway 설정·배포 변경 없음 / main push 없음**.

현재 판정: **실제 PostgreSQL·GIWA 읽기 연결 및 익명 장부는 정상. 0003 사전 회귀는 통과. 백업·복원 확보 전 운영 적용 금지. 인증된 업무 조회와 모바일·PC 인수는 설정 미비로 미완료.** 아래 C-2 기록은 과거 이력이며 이 절을 최신 상태로 사용한다.

증거: [대상·변수·운영 DB 읽기](verification/phase5d_audit.json), [실제 HTTPS 21개 관측](verification/phase5d_https.json), [배포 소스·로그 검토](verification/phase5d_runtime.json), [격리 PostgreSQL](verification/phase5d_postgres.json), [미실행 migration SQL](verification/phase5d_migration_0003.sql).

## 1. 기존 기록과 현재 배포의 차이

| 항목 | 이번 확인 |
|---|---|
| GitHub 원격 main | `49cae6f891c43e1abeab7fd59b1698df4a92e5ae`. `git ls-remote`로 확인 |
| 활성 Railway 배포 | `0b4ac8cb-13d2-4c94-aa2f-e37b1289a089`, SUCCESS/RUNNING. 생성 2026-11-21 **13:58:46 KST** |
| 소스·실행 | `INHA-HANARO-2026/backend`, main, **Railpack**. `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, replica 1 |
| 배포 게이트 | Healthcheck path 미설정, pre-deploy command 없음. SUCCESS가 스키마 호환성 인수를 뜻하지 않음 |
| 버전 일치 | GitHub main과 Railway 배포 SHA 일치. 로컬 작업트리와는 다름 |
| 미배포 로컬 변경 | `/ready`, `app/rpc.py` bounded retry, DB URL 정규화, Dockerfile 등 기존 C-2 작업이 아직 commit에 없음. 이번에 임의 push/배포하지 않음 |
| 기존 테스트 수 | 196/26은 Phase 5-B 이력. 그 뒤 C-2 문서에 222/28 기록이 있음. 아래에는 **이번 재실행**을 따로 기록 |
| 공개장부 문서 차이 | 과거 다중은행 보고서의 `?public=true` 대신 실제 Router·최신 FE 가이드의 **`?view=public`** 사용 |

필수 문서 8종과 기존 Railway 보고서, `app/` 18개, `tests/` 21개, migration 3개, alembic.ini를 파일 단위 정적 점검했다. Python 42개/10,241행의 구문·함수·Router·직접 DB 변경 호출 inventory는 증거 JSON에 있다. DB 쓰기 가능성이 있는 POST 전부와 `GET /v1/jobs/{id}`의 TransactionService.refresh 경로를 실제 운영 smoke에서 제외했다.

## 2. Railway 설정·패키지·드라이버·로그

- 실제 등록: CHAIN_ID=91342, CHAIN_RPC_URL(값 비공개), CHAIN_DEPLOYMENT_FILE=`contracts-main/deployments/giwa-sepolia-5bank-integration.json`, CONTRACT_ROOT=`contracts-main`, CHAIN_ABI_ROOT=`contracts-main/abi`, **CHAIN_WRITES_ENABLED=false**. 이름은 Settings와 일치한다. 이 상대 경로는 현재 Railpack 실행에서 동작하므로 `/service` 절대 경로로 바꾸지 않는다.
- **AUTH_TOKEN_HASHES_JSON과 CORS_ORIGINS는 미등록**. principal 0개, 기본 CORS는 localhost:3000/3001이다. signer/Fernet/쓰기 확인값은 조회 준비에 추가할 필요가 없다. 비밀값·해시 원문·토큰을 문서/콘솔에 출력하지 않았다.
- API DATABASE_URL과 Postgres의 project/environment/service 식별자·DB명·사용자·비밀번호를 메모리에서 대조했다. API host는 Postgres의 private domain과 일치한다. 실제 `/health`의 database=ok가 이 실행 설정의 접속 성공을 뒷받침한다. 별도의 직접 SQL 검사는 사용자 제공 기존 터널 62398에서 수행했으며 컨테이너 내 직접 SQL 검사와 구분한다. `.env`는 수정하지 않았다.
- 빌드 로그는 **SQLAlchemy 2.1.9, psycopg/psycopg-binary 3.3.9** 설치를 확인한다. 배포 커밋의 database.py를 동일 SQLAlchemy/psycopg 버전에서 연결 없이 실행한 Engine은 **driver=psycopg**다. SQLAlchemy 2.1의 기본 드라이버가 psycopg3여서 현재 bare postgresql URL이 동작하는 구성과 일치한다. 배포 커밋의 명시적 URL 정규화는 없으며 2.0에서는 기본이 psycopg2이므로 로컬 C-2의 명시적 정규화가 버전 의존성을 줄인다. 실행 중 worker의 Engine 객체를 직접 introspection한 것은 아니며 재현 증거는 runtime JSON에 있다. [SQLAlchemy 공식 변경 안내](https://docs.sqlalchemy.org/en/21/changelog/migration_21.html).
- 배포 commit의 ABI 7개·integration manifest 1개 해시는 로컬과 **8/8 동일**하다. 실제 `/health`의 chain=ok 및 공개장부 성공으로 runtime Registry 로딩·계약 연결을 확인했다. 실행 컨테이너 파일의 해시를 별도로 읽은 것은 아니다. 현재 배포는 Dockerfile 기반이 아니며 `.railwayignore`는 GitHub 소스 배포 제외 규칙으로 간주하지 않는다. 배포 commit에는 .env 실파일/개인키가 없고 예제만 추적된다.
- 최신 표본 빌드·실행 로그에서 알려진 DB 비밀번호/URL/RPC URL/키 값 매칭과 raw Bearer header 매칭은 0건이다. 429·timeout·traceback도 이 표본에서는 0건. 표본 범위 밖 로그나 모든 잠재 비밀의 부재를 보증하지 않는다. 정확한 반환 로그 행 수와 패키지 버전은 runtime JSON 참조.

## 3. 운영 DB READ ONLY 결과

연결 전에 `hanaro / production / Postgres`와 API Reference 연결을 대조했다. `default_transaction_read_only=on`, **REPEATABLE READ / READ ONLY**, public 명시 SELECT 후 **ROLLBACK**. 초기 기존 포트 timeout은 실패 이력이며, 사용자가 제공한 62398로 성공했다. 이번 작업에서 새 proxy·터널·운영 스키마를 만들지 않았다. 대기하던 별도 SSH 진단만 종료했고 기존 사용자 터널은 유지했다.

| 항목 | 현재 확인값 |
|---|---|
| public.alembic_version | **0002_chain_submission** |
| settlements.convert_job_id | **없음** |
| chain_jobs / settlements / audit_records / signer_nonce_states | **각 0행** |
| 상태별 Job / active nonce | 없음 / 0건 |
| signed_tx_ciphertext / tx_hash / nonce가 있는 Job | **0 / 0 / 0건** |
| 모델 head 대비 컬럼 차이 | settlements.convert_job_id 1개만 누락, 나머지 3개 모델의 컬럼 일치 |
| 기존 제약 | Job 멱등·signer/nonce·tx_hash unique, 상태·길이 check, settlement submit_job FK·building/id unique, nonce PK·active_job FK/unique 확인 |

별도 payments 테이블은 없고 지급은 chain_jobs 및 체인 Vault request로 표현된다. 제약 정의 전체와 테이블 fingerprint는 증거에 있다. 원문 서명/암호문·개인정보 행을 출력하지 않았다. DB nonce 0행은 체인 계정 nonce가 0이라는 뜻이 아니다. 현재 0행이어도 적용 직전에 다시 조회해야 한다.

## 4. migration 0003 SQL·위험·격리 검증

head는 **0003_settlement_workflow**, parent는 0002_chain_submission이다. [offline SQL](verification/phase5d_migration_0003.sql)은 실제 PostgreSQL dialect로 생성했으며 운영에 전송하지 않았다.

```sql
ALTER TABLE settlements ADD COLUMN convert_job_id UUID;
ALTER TABLE settlements ADD CONSTRAINT fk_settlement_convert_job
  FOREIGN KEY(convert_job_id) REFERENCES chain_jobs (id);
ALTER TABLE settlements ADD CONSTRAINT uq_settlements_convert_job_id UNIQUE (convert_job_id);
```

Alembic은 같은 트랜잭션에서 version_num을 갱신한다. 새 컬럼은 nullable이며 기존 행에는 NULL이 들어간다. FK는 NULL을 허용하고 PostgreSQL unique는 여러 NULL을 허용한다. 기존 Job·정산 금액·nonce·암호문을 재작성하지 않는다. 그래도 ALTER TABLE lock, 권한, statement/lock timeout, 장기 트랜잭션과의 경합은 확인해야 한다. 금액·서명 데이터가 비어 있다는 이유로 적용 승인을 생략하지 않는다.

새 로컬 PostgreSQL 18.6의 UUID schema에서 **28 passed**. 0002→0003의 SIGNED/SUBMISSION_UNKNOWN, nonce=7/next_nonce=8·active_job, tx_hash, 불투명 **테스트용** 암호문, 정산 93,120·submit_job 보존, 새 컬럼 NULL·FK/unique·readiness를 검증했다. 실제 운영 Fernet 복호화 검증은 아니다. FK/unique 위반·동시성·빈 스키마 roundtrip도 기존 회귀로 확인했다. 종료 후 테스트 schema=0, public 테이블 전후 동일(빈 목록), 이번 클러스터만 종료했다. ignored 로컬 로그/클러스터 파일은 재검토용으로 보존한다.

downgrade는 convert_job_id 연결 정보를 삭제하므로 운영 자동 rollback으로 사용하지 않는다. 성공 후 생성된 업무 연결과 체인 거래는 DB 복원만으로 되돌릴 수 없다. DDL 실패 시 PostgreSQL transactional DDL의 rollback을 확인하고 revision·컬럼·제약을 재조회한 뒤 원인을 해결한다. `stamp head`, create_all, nonce 초기화로 우회하지 않는다.

## 5. 백업·복구 및 운영 적용 승인 게이트

**차단: Postgres volume의 백업 0개, 예약 0개. 복구 가능한 별도 dump/snapshot의 존재·복원 성공도 미확인. 따라서 이번 운영 migration 실행 불가.** volume READY는 백업이 있다는 뜻이 아니다.

Railway volume instance `4ce0e77b-6f0a-4247-be06-a2986ee0abf4`, `/var/lib/postgresql/data`에 대해 공식 read-only backup/schedule API를 조회했다. 생성·복원·예약 변경은 수행하지 않았다. Railway는 volume backup 및 같은 project/environment 복원을 지원하지만 실제 복원은 staged change와 서비스 재배포를 수반하므로 이번에 실행하지 않았다. [공식 백업 문서](https://docs.railway.com/volumes/backups), [공식 조회 API](https://docs.railway.com/integrations/api/manage-volumes).

운영 적용 전 별도 작업에서 담당자·유지보수 시간·RPO/RTO를 정하고, 현재 revision/데이터 fingerprint와 일치하는 backup ID·시각·보존기간을 확보한다. 보안 경로의 PostgreSQL custom dump를 병행할 경우 DB 서버와 호환되는 pg_dump를 사용하고 암호화·접근 제한·비밀 주입으로 보관한다. dump/키를 Git·채팅·프런트에 넣지 않는다. **운영에 덮어쓰지 않는 별도 DB 복원 리허설**에서 revision·제약·건수·금액·기존 암호문 복호화 가능성을 검증한다. 현재 Fernet 키가 있으면 별도 보존하고 자동 생성/교체하지 않는다.

승인할 구체적 대상은 `hanaro / production / Postgres`, schema public, **0002→0003**이며 변경은 위 컬럼·FK·unique뿐이다. 사전 backup/restore 증거, 대상 release/manifest hash, pending/nonce 보존, 트래픽 통제, 실패 중단 기준이 모인 뒤 사용자의 **별도 명시적 승인**을 받는다.

승인 후 실행할 절차(이번 미실행):

1. 쓰기 false와 모든 관련 요청/worker 중지를 확인하고 current revision 및 snapshot을 다시 수집한다. 시작/pre-deploy에 migration을 추가하지 않는다.
2. 승인된 실행 환경에서 DB private 연결과 search_path=public, Alembic head가 정확히0003인지 확인한다. 사용자가 head 적용을 승인한 경우에만 `python -m alembic upgrade head`를 한 번 실행한다. head가 바뀌면 중단하고 재검토한다. 고정 ID `upgrade 0003_settlement_workflow`도 같은 승인 범위에서만 사용한다.
3. `python -m alembic current`, SELECT version_num, information_schema.columns, pg_constraint로 revision/컬럼/FK/unique를 확인하고 이전 데이터 fingerprint와 대조한다.
4. 최신 readiness 코드가 배포되어 있다면 `/ready`200을 확인한다. **현재 배포에는 /ready가 없으므로 migration만으로404가 해결되지 않는다.** 승인된 release 배포와 상태 확인을 따로 계획한다.
5. 실패 시 트래픽을 닫고 rollback 여부·revision·제약을 확인한다. 복원은 새 승인 하에 결정하고 자동 downgrade/기존 Job 재서명/nonce 재할당을 하지 않는다.

## 6. 실제 Railway HTTPS·인증·CORS

주소: https://hanaro-api-production.up.railway.app. 이번 관측 21개는 모두 GET/OPTIONS이며 POST/dispatch/Job GET을 호출하지 않았다.

| 검사 | 실제 결과 |
|---|---|
| /health | **200**, status=ok, ready=true, database=ok, chain=ok, chain_id=91342 |
| /openapi.json | **200**, Hanaro 스키마. 운영 보안 설정으로 비활성화되지 않음 |
| /ready | **404**, 현재 commit에 route 없음. 로컬 코드의 0002에서503과 구분 |
| actions·DemoClock·정책·안건·지급·지원금·청구·회원 장부, Bearer 없음 | **8개 경로 모두401 UNAUTHENTICATED** |
| 잘못된 Bearer /actions 및 익명 장부 요청에 동봉 | **401**, 익명으로 낮추지 않음 |
| 익명 공개장부의 미설정 건물 | **404 BUILDING_NOT_CONFIGURED** |
| 익명 공개장부 building-1 | **200**, source=chain+database, block=41,893,537, audience=public, activity=0, settlements=[] |
| 세 재원 | H 주차수익 / 운영보전금 / 인센티브 **각0**, source=chain. DB/시연 상수로 대체한 값 아님 |
| CORS localhost:3000 및3001 | GET/POST preflight **각200**, Origin echo·credentials true·Authorization/Content-Type/Idempotency-Key 허용 |
| 미등록 HTTPS Origin | GET/POST preflight **각400**, allow-origin 없음 |

공개 투영은 no-store 및 Vary Authorization을 유지했다. 이번 공개 activity가0이므로 개인정보가 있는 실제 행의 투영은 **로컬 synthetic 데이터 회귀로 보완**하며, 운영 데이터에 대한 비어 있지 않은 투영 인수를 완료했다고 하지 않는다.

principal 설정이0개여서 **정상 Bearer로 DemoClock/정책/안건/지급/지원금/청구를 읽는 HTTPS 성공과 대표·주민·기관의 건물/역할403은 미검증**이다. 잘못된 Bearer401이나 공개 건물404를 역할403 검증으로 집계하지 않는다. 로컬 테스트에서 실제 Bearer parser와 synthetic principal/건물 scope를 검증한 결과도 별도로 구분한다. Vercel 실제 두 Origin은 아직 미제공이므로 두 운영 Origin의 성공·브라우저·API_BASE_URL 인수는 차단이다.

## 7. RPC 429·timeout 및 테스트 결과

이번 HTTPS/표본 runtime 로그에서429나 timeout은 관측하지 못했다. 강제 장애는 운영에 주입하지 않았다. 로컬 테스트는 HTTP429/5xx/timeout, JSON-RPC rate limit, 고정 메서드/인자, 제한된 retry/backoff 및 제출 제외를 검증한다.

**중요: 이 bounded 정책은 현재 배포에 없다.** 배포 코드의 기본 web3 Provider 동작과 로컬 C-2의 최초1+추가2회/timeout8초/backoff0.5→1초/상한2초/간격0.2초를 혼동하지 않는다. 현재 commit은 CHAIN_RPC_* 세부 변수를 읽지 않으므로 변수 추가만으로 적용되지 않는다. 사용자 승인을 받은 release에서 기존 C-2 변경을 별도 review·배포한 뒤 서비스 부하를 검증해야 한다. nonce/receipt/submission 자동 재시도나 새 Worker/Indexer는 이번에 추가하지 않았다.

| 실행 | 이번 결과 |
|---|---|
| Python 전체(별도 PostgreSQL 파일 제외) 최종 | **222 passed, 2 skipped**, 322.26초, warning7 |
| 최초 Python 실행 | 221 passed/2 skipped/1 failed. 최신 CORS의 Vary 목록을 단일 문자열로 비교한 테스트 문제 |
| 최소 수정 | tests/test_public_ledger.py에서 Cache-Control=no-store와 Vary의 필수 Authorization token을 검사. Origin 추가를 허용. 인증/거래/공개 투영 로직 변경 없음 |
| PostgreSQL 격리 회귀 | **28 passed**, 79.62초, warning41. 운영 DB 아님 |
| 실제 Railway HTTPS | 21개 관측. 성공·의도된401/404·CORS400과 미검증 정상 인증을 위에 분리 |
| Foundry / FastAPI→Anvil E2E | 이번 미재실행. 계약·ABI가 바뀌지 않아 이전200 passed/E2E 이력을 참조 |
| 실제 GIWA 쓰기 / 운영 upgrade | **미실행** |

skip2개는 opt-in 실제 GIWA 읽기 및 실제 쓰기 환경 미설정이다. 이번 실체인 읽기는 HTTPS smoke이며 pytest의 opt-in 읽기 테스트를 새로 통과한 것으로 집계하지 않는다. deprecation warning은 Starlette/httpx, websockets, Alembic path_separator다. 의존성을 임의 교체하지 않았다.

이번 로컬 테스트는 Windows Python3.12.3/FastAPI0.163.2, 배포 빌드의 FastAPI는0.165.0이다. SQLAlchemy2.1.9/psycopg3.3.9/web3 7.16.0은 일치한다. 따라서 로컬 전체 회귀를 현재 Linux Railway 이미지 전체 회귀와 동일시하지 않는다. requirements가 범위 지정이므로 후속 release에서 dependency resolution 고정/인수 범위를 별도 검토한다.

## 8. 사용자 설정·승인 및 다음 순서

1. **백업 확보·별도 복원 검증**을 별도 작업으로 수행한다. backup0 상태에서는 migration 승인을 요청/실행하지 않는다.
2. DB 대상·현재 revision·release/ABI hash·lock/복구 계획·트래픽 통제를 다시 고정하고 **운영 migration 적용을 별도 승인**받는다. 이번 문서는 실행 승인이 아니다.
3. 승인된0003 적용과 로컬 C-2 운영 개선의 코드 review/승인된 배포를 조율한다. main에 존재하지 않는 변경을 배포됐다고 취급하지 않는다. 준비 후 `/ready`·DB/체인·기존 상태 보존을 확인한다.
4. 두 Vercel Origin과 principal/토큰 배포 정책을 확정하고 AUTH_TOKEN_HASHES_JSON/CORS_ORIGINS를 별도 설정·배포 작업에서 적용한다. 실제 비밀값은 보안 경로로만 전달한다.
5. [화면별 연동 계획](FRONTEND_BACKEND_INTEGRATION_PLAN.md)에 따라 모바일·PC 공통 클라이언트와 읽기 화면을 먼저 구현·인수한다. 쓰기 버튼은 비활성 유지. 실제 쓰기·GIWA E2E는 그 뒤 별도 승인 범위다.

프런트 읽기 클라이언트·로딩/오류 UI의 개발은 migration 대기 중 병행할 수 있지만 정산 스키마/정상 인증/실제 Origin을 포함한 최종 인수는 위 게이트 통과 후 한다. 프런트 코드·화면 디자인은 이번에 변경하지 않았다.

---

아래는 Phase 5-C-2 당시 기록이다. 현재 운영 상태는 위 Phase 5-D를 우선한다.

# Phase 5-C-2 — Railway FastAPI 배포 준비 및 RPC 안정화

검증일: **2026-11-21 KST**. 기존 단일 FastAPI·Job·nonce·Fernet·receipt 구조를 유지했다. 읽기 RPC의 제한된 복구, PostgreSQL URL 호환, 스키마 readiness 및 컨테이너 실행 준비를 추가했다. **실제 Railway 배포·운영 DB migration·GIWA 쓰기·키 생성은 하지 않았다.**

관련 문서: [체크리스트](RAILWAY_DEPLOYMENT_CHECKLIST.md), [프론트 가이드](FE_API_GUIDE.md), [미결 사항](OPEN_ISSUES.md), [C-1 실제 읽기](PHASE5_GIWA_READ_VERIFICATION.md), [후속 GIWA E2E 계획](PHASE5_GIWA_DEPLOYMENT_PLAN.md). C-1의 문서 해시는 당시 스냅샷이며 이번 가이드/미결 문서 개정 전 값이다.

기계 판독 증거: [검증 요약](verification/phase5c2_summary.json), [실제 GIWA 읽기](verification/phase5c2_giwa_smoke.json), [격리 PostgreSQL](verification/phase5c2_postgres.json).

## 1. 상태 판정

| 항목 | 판정 | 확인 범위 |
|---|---|---|
| 읽기 Provider 개선 | 완료 | bounded retry·backoff·호출 간격 및 오류 분류, 거래 수명주기 자동 재시도 제외 |
| 실제 GIWA 읽기 smoke | 완료 | 앱의 새 Provider로 원본 opt-in 테스트1 passed. 응답 Mock/별도 pacing/쓰기 없음 |
| 인증/CORS/readiness | 완료 | 로컬 테스트. 기존 /health 호환, 새 /ready503/200 및 스키마 누락·RPC 장애 확인 |
| migration0003 보존 검증 | 완료 | 전용 로컬 PostgreSQL UUID schema에서만 수행, 운영 public 적용 아님 |
| Railway 실행 구성 | 준비 | Dockerfile·build context·PORT·서비스 설정 절차 작성 |
| Docker 이미지 build/run | 환경 미제공 | Docker 엔진/CLI 없음. Linux/Python3.12 이미지 검증은 미완료 |
| Railway 실제 HTTPS/API | 환경 미제공 | 서비스 URL·현재 서비스 설정·두 Vercel origin 미제공 |
| 운영 DB0003 적용 | 승인 필요 | C-1 당시 public0002. 이번 운영 DB 재접속/변경 없음 |
| 실제 배포/secret 등록 | 승인 필요 | 구체적 설정과 domain·백업·트래픽 계획 확정 후 별도 실행 |
| GIWA 쓰기 E2E | 승인 필요 | 키/가스/재원/DB/manifest guard·허용 액션 범위 확인 뒤 후속 단계 |

프론트는 OpenAPI 기반의 데이터 모델과 공통 클라이언트 구현을 시작할 수 있다. 실제 HTTPS 연결 인수와 금융 업무 쓰기 활성화는 아직 완료가 아니다.

## 2. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| app/rpc.py | 조회 전용 HTTPProvider. 429/timeout/network/일부5xx 복구, 고정 요청 인자 유지, URL 없는 안전한 오류 |
| app/chain.py | 기본 Provider만 교체. 주입된 테스트 Web3와 기존 Gateway·링크 검증·서명·receipt 정책 유지 |
| app/config.py | RPC timeout/retry/backoff/간격 설정 및 유한·상한 검증, RPC URL repr 제외 |
| app/database.py | 기본 PostgreSQL URL을 psycopg3 scheme으로 정규화. 명시한 다른 드라이버/SQLite는 유지 |
| alembic/env.py | 앱과 동일 URL 정규화. migration 내용이나 적용 타이밍 변경 없음 |
| app/main.py, app/schemas.py | GET /ready 및 ReadinessResponse 추가. 기존 /health 스키마·200 동작 유지 |
| Dockerfile, .dockerignore | Python3.12 non-root 단일 Uvicorn, PORT 지원, ABI/integration 포함, 비밀·로컬 도구 제외 |
| tests/test_rpc_transport.py | 제한/복구/고정 블록·인자/연속 호출·제출 제외/드라이버 검증21건 |
| tests/test_readiness.py | revision/컬럼 누락·chain 장애·health 호환·CORS/401 검증5건 |
| tests/integration/test_postgres.py | 기존26건 유지, SIGNED/UNKNOWN migration 보존2건 추가 |
| docs/RAILWAY_DEPLOYMENT_CHECKLIST.md, FE_API_GUIDE.md, OPENAPI.md, OPEN_ISSUES.md | 최신 결과·배포 적용안·HTTPS/역할/폴링 계약·차단 요인 |
| docs/verification/phase5c2_giwa_smoke.json, phase5c2_postgres.json | 인증정보 없는 실제 읽기/격리 PostgreSQL 증거 |

requirements는 기존 설치 범위를 유지했다. 실제 Railway 이미지 빌드에서 dependency resolution을 확인해야 한다. Solidity·ABI·원본 manifest·migration0001/0002/0003·운영 .env는 변경하지 않았다. 작업 전 존재하던 .env.example 편집, v1_img.zip 삭제와 .vscode는 이번 변경에 포함하지 않고 유지했다.

## 3. RPC 제한·오류·복구

### 적용한 정책

- 대상은 web3_clientVersion, eth_chainId, eth_blockNumber, eth_getBlockByNumber/Hash, eth_getCode, eth_call, eth_getBalance, eth_getLogs뿐이다.
- 기본 **최초1회+추가2회**, HTTP 요청 timeout8초, backoff0.5→1초(상한2초), 조회 호출 시작 간격0.2초다. 읽기만 Provider lock으로 직렬화하며 다른 프로세스·서비스 전체를 제한하는 분산 rate limiter는 아니다.
- HTTP429, timeout, 연결 실패, HTTP5xx 및 JSON-RPC -32005/429를 읽기 전송 장애로 분류한다. HTTP401 등은 재시도하지 않는다. 수치 Retry-After가 backoff 상한보다 크면 긴 sleep으로 점유하지 않고 실패한다.
- 같은 메서드·파라미터·블록 식별자를 유지한다. latest를 사용한 조회 자체는 재시도 사이 최신 상태가 바뀔 수 있으므로 기존 업무 조회의 고정 블록 로직을 유지한다. 과거 응답을 캐시해 최신 값으로 반환하지 않는다.
- eth_getTransactionCount, eth_getTransactionReceipt, eth_getTransactionByHash, eth_estimateGas, sendRawTransaction/sendTransaction 등은 Provider에서 **한 번만** 호출한다. web3 기본 implicit exception retry도 비활성화했다. [web3.py Provider 문서](https://web3py.readthedocs.io/en/v7.13.0/providers.html).
- 전송 실패가 곧 업무 revert라는 해석을 추가하지 않았다. 기존 TransactionService가 암호문·hash·nonce를 유지하며 SIGNED/SUBMISSION_UNKNOWN 복구를 담당한다. 이미 서명한 거래를 새 nonce로 바꾸지 않는다.
- 컨트랙트 revert/일반 JSON-RPC 업무 오류는 transport 재시도하지 않는다. 읽기 전송 실패 소진은 기존 ChainUnavailable/503 경로를 사용한다. 원래 requests 예외의 URL·본문·인증정보를 새 오류에 복사하지 않는다.

설정명: CHAIN_RPC_TIMEOUT, CHAIN_RPC_READ_RETRIES, CHAIN_RPC_BACKOFF, CHAIN_RPC_MAX_BACKOFF, CHAIN_RPC_MIN_INTERVAL. 기본값/허용 범위는 app/config.py 및 체크리스트를 따른다. 재시도는 개별 RPC 호출의 범위이며 API 하나가 여러 getter/이벤트를 읽을 때 전체 소요 시간은 더 길다. 전체 요청 deadline·과부하 admission·제공자 SLA/다중 서비스 쿼터는 추가 운영 검토 대상이다.

### 실제 검증의 한계

C-1은 원본 기본 전송에서429 실패, 별도 간격 보조본으로1 passed였다. 이번에는 **앱에 적용된 Provider 자체**로 기존 실제 GIWA 읽기 테스트가 **1 passed / 76.17초**였다. 읽기 RPC367회(메서드별 증거 JSON), 체인91342, 배포 코드·연결, H Vault/프로그램0·1, DemoClock, 정책·지원금·청구를 검증했다. 강제429/timeout 복구는 합성 transport 테스트로 검증했으며, 이번 실체인 실행에서 실제429 재발/복구를 관측했다고 주장하지 않는다. 한번의 smoke 통과는 Railway 서비스 부하와 장시간 안정성 인증이 아니다.

## 4. Railway 실행·보안 준비

- 저장소 root의 Dockerfile을 사용한다. `python -m uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --workers 1`이 image CMD이며 migration을 실행하지 않는다. Dockerfile은 requirements/app/Alembic/ABI7개/5은행 integration 원본만 복사한다. `.env`, 키, 증거용 다른 배포, 로컬 DB·테스트·노드 도구는 제외한다.
- 새 Railway 서비스의 Dockerfile builder, root, replica1, image CMD, healthcheck /ready, 필요한 timeout/변수를 대시보드에서 확정한다. 이번에는 실제 서비스 설정을 바꾸지 않았다.
- [공식 Config as Code 안내](https://docs.railway.com/config-as-code)의 신규 제한/2026-12-01 종료 일정 때문에 새 railway.json/toml은 추가하지 않았다. IaC는 별도 작업이며 이번에 새 인프라 프레임워크를 도입하지 않는다.
- [Railway healthcheck](https://docs.railway.com/deployments/healthchecks)는 배포 시2xx를 확인하며 지속 모니터링이 아니다. PORT 수신과 /ready200, 배포 이후 별도 모니터링을 모두 준비한다.
- APP_ENV·CHAIN_ID91342·private DATABASE_URL·공통 RPC·대상 manifest·CONTRACT_ROOT/ABI·CORS_ORIGINS·Bearer principal·Fernet 보관·향후 signer 매칭을 체크리스트로 확인한다. CHAIN_WRITES_ENABLED=false 및 CHAIN_SUBMISSION_TESTS=0은 유지한다. 읽기 smoke에는 실제 signer/Fernet을 로드하지 않았다.
- URL 정규화는 연결 주소/자격증명을 바꾸지 않는다. PostgreSQL Private Networking·인증·SSL과 실제 런타임 접속은 Railway 환경에서 별도 검증해야 한다. 로컬 SSH 성공을 private DNS 성공으로 간주하지 않는다.

## 5. Migration 및 readiness

운영 revision은 **C-1 당시0002_chain_submission**이 확인값이다. 이번 단계는 해당 DB에 접속하지 않고 전용 로컬 PostgreSQL에서만 실행했다. 0003은 settlements.convert_job_id nullable UUID 및 chain_jobs FK·unique를 추가한다. 이후 migration은 없다.

신규2개 테스트는 UUID schema에서 head→0002로 내린 뒤 기존 정산과 SIGNED 또는 SUBMISSION_UNKNOWN Job·hash·암호문·active nonce를 저장하고 다시0003으로 올렸다. 기존 금액·상태·nonce·hash·암호문 불변, 새 convert_job_id=NULL, FK/unique와 /ready200을 확인했다. 암호문은 **테스트용 불투명 fixture**로, 이번에 실제 서비스 Fernet 복호화를 확인한 것은 아니다. 기존 서명/복구 및 동시성 회귀는 별도 기존 테스트들이 수행했다.

운영 적용은 [체크리스트의 승인 후 migration 절차](RAILWAY_DEPLOYMENT_CHECKLIST.md)를 사용한다. 백업/별도 복원 리허설·pending/nonce/암호문/Fernet 보존→승인→트래픽 제어→명시적 `python -m alembic upgrade 0003_settlement_workflow`→revision/컬럼/FK/unique/건수·nonce 대조→/ready 확인 순서다. 이번에 백업·복원·upgrade 명령을 운영에서 실행하거나 시작 명령에 추가하지 않았다.

새 /ready는 SELECT1뿐 아니라 revision0003과4개 모델의 필수 컬럼 존재를 조회한다. 스키마 미준비/누락은503/schema_status=outdated, DB 불가면 unavailable, chain 불가도503이다. 응답은 상태 요약뿐이며 DB 예외·URL·감사 원문을 노출하지 않는다. FK/unique의 실제 구성은 배포 체크리스트에서 별도 검사한다. readiness는 인증 발급·CORS 실제 도메인·키 보관의 완결성을 보증하지 않는다.

## 6. 프론트 계약·HTTPS

기존 actions·정책·안건·지급·세 재원·지원금·장부 및 Job API를 유지했다. 신규 GET은 /ready 하나다. 공개 장부 외 Bearer/건물 범위와 역할별 allowlist도 유지한다. /openapi.json에 ReadinessResponse와503 응답이 추가된다.

FE 가이드에 API_BASE_URL, 역할별 GET, CORS, 401/403/409/422/503, source/블록·시연 체인 구분, Mock 교체 순서, Job→업무 재조회·폴링 종료/UNKNOWN 복구를 정리했다. Job CONFIRMED와 Paid/Issued/Converted는 다른 상태다. 쓰기 false일 때 거래 생성/dispatch를 smoke로 실행하지 않는다. GET Job도 receipt DB refresh를 수행하므로 운영 read-only smoke에서 제외한다.

실제 Railway HTTPS 주소·인증 secret 설정·두 Vercel origin이 없어 외부 HTTPS, TLS 경로, 브라우저 CORS 및 실제 사용자 통합은 **미수행**이다. 로컬 TestClient 및 실제 GIWA getter 통과를 HTTPS API 배포 성공으로 표시하지 않는다.

## 7. 테스트 결과

| 실행 | 결과 | 구분 |
|---|---|---|
| Python 전체(별도 PostgreSQL 파일 제외) | **222 passed, 2 skipped**, 243.64초 | 기존196+신규26. 합성 RPC/SQLite/로컬 API 포함 |
| 전용 PostgreSQL | **28 passed**, 62.84초 | 기존26+신규 migration 보존2. UUID schema, 테스트 종료 후 schema0 |
| Foundry 전체 | **200 passed, 0 failed, 0 skipped**, 20 suites | 최신 계약 실제 EVM 테스트. ABI/Solidity 변경 없음 |
| 실제 GIWA 읽기 | **1 passed**, 76.17초 | 앱 Provider, 실제 RPC/원본 테스트, 쓰기0·운영 DB 접근0 |
| Docker build/run | 미수행 | Docker 도구 없음 |
| Railway HTTPS | 미수행 | URL/환경 미제공 |
| FastAPI→Anvil E2E | 이번 미재실행 | Phase5-B 성공 이력과 구분 |
| GIWA 쓰기/운영 migration | 미수행 | 사용자 제한·별도 승인 대상 |

Python skip2건은 opt-in GIWA 읽기 환경 미설정과 GIWA 실제 쓰기 비활성화다. 읽기 테스트는 별도 실행에서 통과했고 쓰기는 계속 미검증이다. websockets.legacy deprecation warning1건은 남아 있으며 실패를 skip으로 바꾸지 않았다. PostgreSQL 초기 실행은 Windows sandbox의 restricted token 오류로 실패했고, 네트워크/프로세스 실행 가능한 환경에서 같은 전용 로컬 클러스터를 시작해 해결했다. 운영 Railway로 테스트 대상을 바꾸지 않았다.

재현 명령(선행 환경을 명시하고 비밀 URL/키를 인자로 출력하지 않는다):

```text
python -B -m pytest tests --ignore=tests/integration/test_postgres.py -q -p no:cacheprovider
python -B -m pytest tests/integration/test_postgres.py -q -p no:cacheprovider
forge test --root contracts-main --offline
python -B -m pytest tests/integration/test_giwa_readonly.py -q -p no:cacheprovider
```

공통 PYTHON_DOTENV_DISABLED=1·CHAIN_SUBMISSION_TESTS=0, 로컬 회귀는 POSTGRES_TESTS=0으로 실행한다. PostgreSQL 실행은 POSTGRES_TESTS=1 및 **전용 로컬** POSTGRES_TEST_DATABASE_URL, GIWA 읽기는 GIWA_RPC_URL/GIWA_DEPLOYMENT_FILE만 설정한다. 설정값은 JSON 증거에 포함하지 않는다. Windows subprocess UTF-8로 로그를 보존했다.

전용 PostgreSQL의 public 테이블명 목록은 전후 동일했고 codex_pgtest schema0이었다. 기계 증거의 public 비교 범위는 테이블 목록이며 운영 DB 전체 내용 fingerprint를 검증한 것이 아니다. 테스트 엔진은 codex_pgtest_UUID,pg_catalog search_path만 사용하고 DDL/DML을 이 스키마로 제한했다. 이번 시작한 로컬 서버는 종료하고 사용자의 SSH 터널은 건드리지 않는다.

## 8. 다음 조치와 승인

1. 사용자 설정: Railway 프로젝트·서비스·Dockerfile build/run 확인, 실제 HTTPS URL·모바일/PC origin, private DB·RPC 및 Bearer/Fernet 보관 상태를 확정한다. 비밀값은 채팅/문서 대신 Railway secret에 보관한다.
2. 승인 대상: 운영 백업·0003 migration·트래픽 제어와 실제 서비스 배포. 지금은 적용하지 않았다. 해당 설정/명령은 체크리스트에서 검토할 수 있다.
3. 읽기 인수: /ready200, /openapi.json, actions401/200, 시계·정책·지원금·장부 및 두 origin preflight를 실제 HTTPS에서 검증한다. 부하·쿼터 관측으로 RPC 간격/timeout을 조정하고 provider SLA를 확인한다.
4. GIWA E2E 조건: 읽기 인수+전용 키 주소 매칭/가스/재원/배포 예약+Fernet/DB 보존+허용 금액/액션/실패 실험 범위 승인 후 쓰기 guard를 별도 테스트 실행 설정에서만 활성화한다. 증거 manifest 원본에는 writeEnabled를 추가하지 않는다.

**프론트 공통 클라이언트 개발 착수 가능 / 실제 HTTPS 통합 인수 보류 / GIWA 쓰기 E2E 보류**다. 새로운 Worker·Indexer·P1 금융 업무는 추가하지 않았다.
