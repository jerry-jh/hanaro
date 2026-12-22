# Phase 5-D-1 — Railway PostgreSQL 백업·복원 준비 보고서

> **Phase 5-D-2 갱신:** 사용자가 확인한 현재 Backups 화면은 네이티브 백업·예약·PITR에 Pro를 요구한다. 요금제는 변경하지 않으며 아래 B-01/B-02는 이번 경로에서 실행하지 않는다. 승인된 DPAPI 논리 백업·독립 로컬 복원·복원 DB0003 검증은 완료했다. 운영은0002를 유지하며 운영 적용은 별도 승인 대상이다. 최신 실제 결과와 복구 범위는 [논리 백업·복원 검증 보고서](PHASE5D_BACKUP_RESTORE_VERIFICATION.md)를 우선한다. 아래 D-1 본문은 당시 준비 이력이다.

기준일: **2026-11-21 KST**. 현재 작업 브랜치: `phase5-d-railway-verification`. 이번 작업은 조회와 실행 준비 문서 작성이다. **백업 생성·예약 변경·dump 생성·DB 복원·운영 migration·배포를 실행하지 않았다.** 백업 및 실제 복원 검증이 완료되지 않아 **0003 실행 가능 상태가 아니다**.

관련: [기존 Phase 5-D 보고서](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md), [migration 실행안](PHASE5D_MIGRATION_EXECUTION_PLAN.md), [별도 배포 Diff](PHASE5D_RELEASE_DIFF.md).

## 1. 현재 확인한 대상과 사실

**2026-11-21 14:43:56 KST**에 Railway와 GitHub를 새로 조회했다. 원시 비밀값은 출력하거나 문서에 저장하지 않았다.

| 항목 | 확인값 |
|---|---|
| 프로젝트 | hanaro / `6616726f-b990-4e81-b320-ba4a380e6f51` |
| 환경 | production / `41bb2770-5d67-4b8e-8161-0e977d87d81d` |
| Postgres 서비스 | `2807253b-fb58-42b3-9883-c5ed205ab641` |
| 볼륨 | postgres-volume / `9d335d08-fe8e-4c53-b3ff-27b555861592` |
| 볼륨 인스턴스 | **`4ce0e77b-6f0a-4247-be06-a2986ee0abf4`** |
| 마운트·상태 | `/var/lib/postgresql/data`, READY |
| 조회 시 용량 | 사용 약117.59 MB / 할당500 MB |
| 백업·예약 | **0개 / 0개**, 공식 API 새 조회 결과 |
| 활성 API 배포 | `0b4ac8cb-13d2-4c94-aa2f-e37b1289a089`, SUCCESS, Railpack |
| GitHub main / 배포 commit | 모두 `49cae6f891c43e1abeab7fd59b1698df4a92e5ae` |
| 설정 | CHAIN_WRITES_ENABLED=false, AUTH_TOKEN_HASHES_JSON·CORS_ORIGINS 없음 |

볼륨 READY는 백업 완료를 뜻하지 않는다. 예약이 없으므로 자동 백업이 실행된다고 가정할 수 없다. 별도 보관 dump나 복원 성공 증거도 제공되지 않았다. API의 healthcheck path와 pre-deploy command는 현재 미설정이다.

DB 행 자체는 이번에 다시 조회하지 않았다. **직전 Phase 5-D의 실제 READ ONLY 확인값**은 public revision0002, convert_job_id 없음, chain_jobs/settlements/audit_records/signer_nonce_states 각0행, 서명 암호문0건이다. 백업 시점과 적용 직전에 반드시 갱신한다. Python222/2 skipped 및 격리 PG28 passed도 직전 단계 결과이며 이번 재실행 결과가 아니다.

현재 조회 자료는 ignored 로컬 `.evm-verification/phase5d1/current-state.json`에 보관했다. Git Diff와 백업 조회만 수행했으며 기존 사용자 작업트리 변경은 유지했다.

## 2. 백업 방식과 승인 범위

| 방식 | 목적 | 실행 전 조건 | 이번 상태 |
|---|---|---|---|
| Railway 수동 볼륨 백업 | 운영 볼륨의 복구 지점 확보 | 아래 B-01 대상·비용 승인, 여유 용량 확인 | 미생성 |
| PostgreSQL custom dump | 별도 DB로 옮길 수 있는 논리 백업, 복원 리허설 | 소스 식별, 클라이언트 도구, 보안 보관 위치·담당자 확정 | 미생성 |
| Railway 자동 예약 | 이후 지속적인 복구 지점 확보 | B-02 빈도·비용 승인 | 미설정 |
| 별도 로컬 PG 복원 | 백업을 실제로 읽어 revision/데이터/제약 재구성 확인 | 새 로컬 클러스터·DB 식별, dump 검증, 대상 guard | 미실행 |
| 별도 Railway 테스트 DB | 로컬 대신 호스팅된 복원 대상 | B-03 서비스·볼륨·환경·비용·삭제 범위 승인 | 미생성 |

**권장안:** 운영 수동 볼륨 백업 1개와 보안 경로의 논리 dump를 확보하고, 논리 dump를 완전히 별도의 로컬 PostgreSQL에 복원한다. Railway 테스트 DB는 필요할 때만 별도 승인한다. 네이티브 백업은 운영 볼륨 복구 수단, 논리 dump 복원은 이번 격리 검증 수단으로 구분한다. 논리 복원 성공이 Railway 네이티브 복원 자체의 실측 성공을 증명하지는 않는다.

현재 PATH와 기존 embedded PostgreSQL 도구 경로에서 **pg_dump / pg_restore 실행파일을 찾지 못했다**. 서버 도구가 있다고 백업 클라이언트도 있다고 가정하지 않는다. 실제 서버의 server_version_num을 재확인하고, 같은 메이저의 공식 PostgreSQL 클라이언트를 신뢰할 수 있는 실행 환경에 준비해야 한다. 현재 서비스 이미지 계열은 PostgreSQL18이며 다른 버전으로 바뀌면 재검토한다. 이번에 도구를 설치하거나 컨테이너를 띄우지 않았다.

### 필요한 운영 승인 대상

- **B-01 수동 백업 1회:** 위 hanaro / production / Postgres의 **volume instance `4ce0e77b-6f0a-4247-be06-a2986ee0abf4`**에 대해 `volumeInstanceBackupCreate` 1회. 저장 비용 발생 가능. 백업만 생성하며 Restore, Deploy, volume resize/delete, 변수 변경을 포함하지 않는다.
- **B-02 예약:** 같은 볼륨의 Daily 예약 추가 여부와 지속 비용. B-01 승인과 독립이다. 이번에 자동 등록하지 않는다.
- **B-03 호스팅 복원 대상(선택):** 새 테스트 환경/프로젝트·Postgres 서비스·새 볼륨·예산·보존/삭제 시점을 승인해야 한다. 기존 production Postgres를 복원 대상으로 삼지 않는다. 로컬 독립 복원을 선택하면 Railway 새 서비스 생성은 필요 없다.
- **B-04 실제 운영 복구:** 장애 시 원래 Postgres의 volume 교체·서비스 재배포는 별도 복구 승인이다. 백업 생성/격리 복원 승인에 포함되지 않는다.

이번 준비 요청을 B-01~B-04의 실행 승인으로 해석하지 않았다. 운영 migration 승인 역시 별도다.

## 3. 생성·보존·완료 검증 절차

### Railway 네이티브 백업 — B-01 승인 후

1. 프로젝트/환경/service ID와 volume instance ID를 다시 대조하고 현재 백업 목록·사용량을 기록한다. 해당 서비스의 Backups 화면에서 수동 백업하거나, 승인된 대상에 공식 `volumeInstanceBackupCreate`를 한 번 요청한다.
2. 생성 요청의 성공 응답만으로 완료 처리하지 않는다. 목록에 새 backup ID가 나타나는지 확인하고 생성 시각·만료 시각·대상 볼륨·사용/참조 용량을 보관한다. UI의 성공/오류 표시도 확인한다.
3. 현재 공개 `VolumeInstanceBackup` API 타입에는 별도의 `status`/`completed` 필드가 없다. 이 필드를 임의로 조회하거나 생성 응답을 `COMPLETED`로 기록하지 않는다. 목록·UI 확인 이후에도 실제 복구 가능성은 별도 복원 검증으로 판단한다. 용량 수치는 캐시될 수 있으므로 byte 수 하나를 성공 판정으로 삼지 않는다.
4. 실패·대기·만료라면 다음 단계로 진행하지 않는다. 오류 원인·시각·backup ID만 비밀값 없이 기록하고 비용/재시도 여부를 결정한다.

Railway의 공식 예약 보존은 **Daily 6일 / Weekly 27일 / Monthly 89일**이다. 시연 운영에는 Daily를 검토하되 비용·RPO에 대해 팀이 결정한다. 수동 백업의 보존을 무기한으로 가정하지 말고 실제 expiresAt·계정 정책을 확인한다. 논리 dump는 제안상 배포 인수 후 최소7일의 rollback 관찰 기간까지 보존하고 최종 기간·삭제 담당자를 확정한다. 이 7일은 Railway 기본 보존 정책이 아니다.

수동 백업은 볼륨 용량 대비50% 크기 제한이 안내되어 있다. 현재 수치만으로 향후 생성 성공을 보장하지 않으며, 제한에 걸려도 승인 없이 볼륨 크기를 바꾸지 않는다. [Railway 공식 백업 문서](https://docs.railway.com/volumes/backups), [공식 백업 조회·생성 API](https://docs.railway.com/integrations/api/manage-volumes).

### 논리 dump — 실행 환경·보관 위치 확정 후

백업 파일은 DB 행·증빙·암호화된 서명 데이터를 포함할 수 있다. Git/채팅/프런트 배포 경로가 아닌 승인된 보안 저장 위치와 접근권한·암호화 방식을 먼저 정한다. 암호화 수단과 키 보관이 확인되지 않은 평문 파일을 만들어 두지 않는다. 키는 dump와 분리하고 기존 Fernet 키를 변경하지 않는다.

1. 운영 DDL과 DB 쓰기 요청을 통제하는 시간대를 정한다. CHAIN_WRITES_ENABLED=false만으로 DB 쓰기가 막히지는 않는다.
2. 소스 ID·DB명·schema·revision을 READ ONLY로 확인한다. 별도 pg_dump 연결과 비교 기준 snapshot을 맞추려면 REPEATABLE READ / READ ONLY 트랜잭션에서 `pg_export_snapshot()`을 호출하고 그 트랜잭션을 유지한다. 같은 snapshot에서 revision/행 수/컬럼/제약/데이터 fingerprint를 수집한다. snapshot 식별자는 별도 기록하되 접속 자격증명은 출력하지 않는다.
3. pg_dump는 **한 DB 전체**를 custom format으로 export한다. 역할/테이블스페이스 같은 클러스터 전역 객체는 dump 범위 밖이며, 별도 복원 대상의 소유권·권한 매핑을 명시한다. public4개 테이블만 백업한 것을 전체 DB 백업으로 표시하지 않는다.
4. 보안 service/passfile로 인증하고 URL·비밀번호를 명령 인자로 넣지 않는다. 아래는 **미실행 템플릿**이다. 같은 snapshot의 export 트랜잭션이 살아 있어야 한다.

```powershell
# 별도 승인된 작업 환경에서만 실행. service/passfile은 보안 경로에 사전 준비.
# $phase5dDumpPath와 $phase5dSnapshot은 승인된 실제 값으로 설정해야 한다.
if (-not $phase5dDumpPath -or -not $phase5dSnapshot) { throw 'Backup destination/snapshot not configured' }
pg_dump --dbname='service=hanaro_prod_readonly' --format=custom --no-privileges --snapshot=$phase5dSnapshot --lock-wait-timeout=5s --file=$phase5dDumpPath
if ($LASTEXITCODE -ne 0) { throw 'Backup failed; do not migrate' }
pg_restore --list $phase5dDumpPath
if ($LASTEXITCODE -ne 0) { throw 'Archive cannot be listed; do not migrate' }
Get-FileHash -Algorithm SHA256 -LiteralPath $phase5dDumpPath
```

5. export 트랜잭션은 성공·실패 모두 ROLLBACK하고 연결을 닫는다. 장시간 snapshot이 vacuum을 지연시키지 않도록 제한 시간을 둔다. 실패한 파일을 성공 백업으로 승격하지 않는다.
6. 종료 코드0, TOC 조회 성공, 파일 크기·SHA-256·도구/서버 버전·소스 식별·snapshot 시각·보안 보관 위치를 기록한다. `pg_restore --list`는 TOC 확인일 뿐 데이터 복원 성공 증거가 아니다.

전체 DB가 다른 업무에도 사용되는지, extension/large object/추가 schema가 있는지도 사전 inventory로 확인한다. 현재4개 모델 검사만으로 전체 DB 백업 범위를 확정하지 않는다. [PostgreSQL pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html).

## 4. 운영이 아닌 대상에 복원하는 절차

### 권장 대상: 새 로컬 PostgreSQL18 클러스터

이름 예시 `hanaro_restore_5d1_<run_id>`, 새 data_directory와 전용 loopback 포트를 실행 시 결정한다. **localhost도 운영 터널일 수 있다. 현재62398은 운영 접속 포트이므로 복원 대상으로 사용하면 안 된다.**

1. 별도 클러스터의 실제 data_directory·프로세스·포트·접속 DB명을 확인하고, 대상이 새 로컬 경로임을 증명한다. 소스/대상 service alias·주소·DB명이 다름을 대조한다. 이름이 다르다는 이유만으로 안전하다고 판단하지 않는다.
2. 대상 DB가 이번 run에서 생성한 빈 DB인지 확인한다. 승인된 Railway 테스트 DB라면 environment/service/volume ID가 production과 모두 다른지도 확인한다. 어느 검증이든 실패하면 restore/create/drop을 중단한다.
3. 소스 인증 환경과 분리된 대상 전용 실행 환경을 사용한다. 운영 DATABASE_URL이나 PGSERVICE 기본값을 상속해 복원하지 않는다. 아래 **미실행 템플릿**은 검증된 대상 alias에만 실행한다.

```powershell
pg_restore --dbname='service=hanaro_restore_5d1' --single-transaction --exit-on-error --no-owner --no-privileges $phase5dDumpPath
if ($LASTEXITCODE -ne 0) { throw 'Restore failed; do not approve migration' }
```

`--clean`/운영 DB 덮어쓰기를 사용하지 않는다. 복원 권한은 새 대상에만 부여한다. `--no-owner --no-privileges`의 소유권/ACL 차이는 의도된 별도 환경 매핑으로 기록하며, 실제 운영 권한 복구 계획까지 검증됐다고 주장하지 않는다. [PostgreSQL pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html).

4. **migration 전에** 아래 비교를 완료해 순수 restore 결과를 남긴다. 이후 이 격리 대상에서만0002→0003 리허설을 수행하고, restore 검증과 migration 검증을 별도 기록한다.
5. 완료 후 source는 READ ONLY 재확인하고 이번에 만든 대상 DB/스키마만 정리한다. 삭제 직전 target guard를 다시 통과해야 하며 운영 backup·볼륨·사용자 터널은 정리 대상이 아니다. 백업 원본은 보존 정책에 따라 남긴다.

### Railway의 운영 Restore는 리허설이 아님

공식 네이티브 Restore는 새 볼륨으로 교체할 변경을 stage하고 Deploy 시 서비스 재배포를 수행한다. 기존 볼륨은 unmounted로 남는다. **production/Postgres의 Restore 버튼을 별도 테스트 복원으로 사용하지 않는다.** 별도 대상에 네이티브 snapshot을 적용하려면 지원 범위·대상 식별·추가 비용을 확인하고 B-03 승인을 받아야 하며, 이 작업에서 교차 서비스 복원 지원을 확인했다고 주장하지 않는다.

## 5. 비교·인수 체크리스트

비교 기준은 직전 Phase 5-D의0행이라는 추정이 아니라 **이번 dump와 동일한 source snapshot**이다. 시간대는 UTC로 통일하고 OID·물리 파일 경로·새 DB명·역할 이름처럼 환경에 따라 달라지는 값은 비교 기준에서 구분한다.

| 항목 | 소스 snapshot → 순수 복원 대상 기대 |
|---|---|
| DB 범위 | schema/table/extension/sequence/large object inventory에 누락 없음 |
| revision | 0002_chain_submission 일치 |
| convert_job_id | source가0002라면 양쪽 모두 없음 |
| 모델 테이블 행 수 | chain_jobs / settlements / audit_records / signer_nonce_states 각각 일치 |
| 지급·서명·nonce | Job 상태별 수, hash/nonce/암호문 존재 수, active_job 연결·next_nonce 일치 |
| 정산 | 건수, 금액/상태/submit_job 연결, 업무 식별자 일치 |
| 제약 | 컬럼 타입/NULL, PK/FK/unique/check 정의 일치. 제약 OID는 비교하지 않음 |
| 데이터 fingerprint | 같은 canonical/UTC 규칙의 테이블 단위 값 일치. 기존 MD5 보조값은 진위 인증으로 쓰지 않고 archive SHA-256도 별도 보관 |
| Fernet | 암호문이 있다면 보존된 기존 키로 격리 환경에서 복호화 가능성만 확인. 원문/키 출력 금지.0건이면 이 항목은 실데이터 검증 불가로 기록 |
| 앱 읽기 | 격리 DB의 인증/조회 테스트. Job GET·POST가 필요한 합성 테스트는 운영 아닌 대상에만 수행 |

그 뒤 격리 대상에서0003을 적용해 새 컬럼 NULL·FK/unique와 기존 데이터 불변을 확인한다. 앞 단계의 synthetic PG28통과는 이 **실제 dump 복원**을 대신하지 않는다.

### 소스·복원 대상 공통 READ ONLY 비교 SQL — 미실행

아래를 소스 snapshot과 순수 복원 대상에서 각각 수집한다. 소스 snapshot export를 사용하는 경우에는 해당 source 트랜잭션 안에서 수집하고 dump 완료까지 유지한다. 아래 SQL 자체는 snapshot export나 복원을 수행하지 않는다. 접속 identity guard를 통과한 뒤에만 실행한다.

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT current_database(), current_schema(),
       current_setting('server_version_num') AS server_version_num,
       current_setting('transaction_read_only') AS read_only;
SHOW search_path;
SELECT version_num FROM public.alembic_version;
SELECT 'chain_jobs' AS table_name, count(*) AS rows FROM public.chain_jobs
UNION ALL SELECT 'settlements', count(*) FROM public.settlements
UNION ALL SELECT 'audit_records', count(*) FROM public.audit_records
UNION ALL SELECT 'signer_nonce_states', count(*) FROM public.signer_nonce_states;
SELECT status, count(*) FROM public.chain_jobs GROUP BY status ORDER BY status;
SELECT count(*) FILTER (WHERE signed_tx_ciphertext IS NOT NULL) AS encrypted_jobs,
       count(*) FILTER (WHERE tx_hash IS NOT NULL) AS hashed_jobs,
       count(*) FILTER (WHERE nonce IS NOT NULL) AS nonce_jobs
  FROM public.chain_jobs;
SELECT chain_id, count(*) AS signer_states,
       count(*) FILTER (WHERE active_job_id IS NOT NULL) AS active_jobs,
       min(next_nonce), max(next_nonce)
  FROM public.signer_nonce_states GROUP BY chain_id ORDER BY chain_id;
SELECT table_name, column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_schema='public'
   AND table_name IN ('chain_jobs','settlements','audit_records','signer_nonce_states')
 ORDER BY table_name, ordinal_position;
SELECT c.relname AS table_name, k.conname, k.contype, pg_get_constraintdef(k.oid)
  FROM pg_constraint k
  JOIN pg_class c ON c.oid=k.conrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public'
   AND c.relname IN ('chain_jobs','settlements','audit_records','signer_nonce_states')
 ORDER BY c.relname, k.conname;
ROLLBACK;
```

DB명·서버 위치 등 identity는 환경별 차이를 별도 기록하고 revision·행 수·제약 정의를 정렬해 비교한다. source의 전체 DB inventory와 데이터 fingerprint는 이 모델4개 비교에 더해 수집한다. 결과가 불일치하면 migration 게이트를 열지 않는다. 암호문 원문·signer 주소별 원문 행·사용자 payload를 보고서로 덤프하지 않는다.

## 6. 최종 상태와 다음 승인

- **검증 완료:** 현재 대상·배포 SHA·백업/예약0 새 조회, migration SQL 재검토, 격리 복원 guard/비교 항목/별도 배포 순서 문서화.
- **사용자 설정 필요:** 보안 백업 저장 위치·관리자·보존기간/RPO/RTO, PostgreSQL 클라이언트 실행 환경, 로컬/호스팅 복원 대상 선택.
- **운영 승인 필요:** B-01 대상의 수동 백업1회와 비용, 원하면 B-02 Daily 예약, 호스팅 복원이라면 B-03 새 리소스. migration·운영 Restore·배포는 모두 별도 승인.
- **아직 미실행:** 백업 생성·dump·복원·원본/복원 비교·복원 DB에서의0003 리허설·운영0003·release 배포.

현재는 **준비 문서 작성 완료 / 복구 가능한 백업 확보 및 복원 검증 미완료 / 운영 migration 차단**이다.
