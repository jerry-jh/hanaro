# Phase 5-D-1 — 운영 migration 0003 실행 준비안

> **Phase 5-D-2 갱신:** 네이티브 backup ID는 현재 요금제 제한과 사용자 결정에 따라 이번 경로에서 제외한다. 승인된 DPAPI 논리 archive·TOC·SHA-256·독립 복원 비교·복원 DB0003 검증은 완료했다. [D-2 검증 보고서](PHASE5D_BACKUP_RESTORE_VERIFICATION.md) 참조. 현재 Windows 사용자 프로필 의존성·소유권/locale 등 검증 범위를 확인하고, 운영 적용 직전 snapshot/freshness·잠금·복구/트래픽 계획을 갱신한 뒤 별도의 명시적 migration 승인을 받아야 한다. 운영은0002이며 아래 D-1 본문은 초기 준비안이다. 이번 단계에서 서비스 중단·운영 migration은 실행하지 않았다.

2026-11-21 KST. **실행 계획이며 실행 승인이나 적용 결과가 아니다.** 현재 백업0·복원 미검증이므로 운영 migration은 차단한다. [백업·복원 보고서](PHASE5D_BACKUP_RESTORE_REPORT.md), [release Diff](PHASE5D_RELEASE_DIFF.md), [이전 READ ONLY 결과](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md)를 함께 사용한다.

## 1. 고정할 대상과 선행 조건

- 대상: hanaro / production / **Postgres**, public schema. project=`6616726f-b990-4e81-b320-ba4a380e6f51`, environment=`41bb2770-5d67-4b8e-8161-0e977d87d81d`, DB service=`2807253b-fb58-42b3-9883-c5ed205ab641`.
- 마지막 실제 DB 확인은 Phase5-D의 **0002_chain_submission**, convert_job_id 없음, 모델4개 테이블 각0행·암호문0이다. 이번 D-1에서는 DB를 재조회하지 않았으므로 적용 전 값으로 재사용하지 않는다.
- 적용 ID는 **0003_settlement_workflow** 하나. migration0001/0002/0003은 GitHub main과 로컬에서 변경되지 않았다. 미래의 head가 바뀌면 이 계획의 승인은 유효하지 않으며 다시 검토한다.
- backup ID·snapshot 시각·archive SHA-256·순수 복원 비교·격리0003 결과·키 보존 상태를 먼저 확보한다. 실제 복원 확인 없이 PG28성공만으로 진행하지 않는다.
- 적용할 release commit과 부모 commit, ABI7종 및 integration manifest hash를 기록한다. 현재 로컬 변경은 아직 commit이 아니며 GitHub main49cae6f에 포함되지 않았다.
- migration 실행용 패키지는 API와 독립적으로 실행할 수 있어야 한다. 검토된 Alembic 파일과 그 파일이 import하는 app/config.py·app/database.py·app/models.py 등을 함께 고정하고, 동일 패키지로 복원 DB 리허설을 통과시킨다. migration 실행과 API release 배포의 시점을 분리하되 파일 의존성을 누락하지 않는다.

## 2. 변경 SQL과 영향

현재 head/parent 및 실제 migration 소스를 재확인했다. PostgreSQL offline SQL은 다음 범위다. **이 SQL을 운영에 실행하지 않았다.**

```sql
BEGIN;
ALTER TABLE settlements ADD COLUMN convert_job_id UUID;
ALTER TABLE settlements ADD CONSTRAINT fk_settlement_convert_job
  FOREIGN KEY(convert_job_id) REFERENCES chain_jobs (id);
ALTER TABLE settlements ADD CONSTRAINT uq_settlements_convert_job_id
  UNIQUE (convert_job_id);
UPDATE alembic_version SET version_num='0003_settlement_workflow'
 WHERE version_num='0002_chain_submission';
COMMIT;
```

이 예시는 Alembic이 생성하는 SQL 설명이다. 승인된 적용은 아래 Alembic 절차 하나로 수행하며 SQL과 Alembic을 중복 실행하지 않는다. 실행 schema는 public으로 고정한다.

| 변경 | 영향·검증 |
|---|---|
| nullable UUID 컬럼 | 기존 행의 값은 NULL. 기존 데이터 재작성/backfill 없음 |
| chain_jobs.id FK | NULL은 허용. 이후 non-NULL은 존재 Job만 참조 |
| convert_job_id unique | 여러 NULL 허용. 같은 Job의 여러 정산 연결 방지 |
| alembic_version | 모든 DDL이 성공한 같은 트랜잭션에서0003으로 전진 |

기존 Job·nonce·tx_hash·signed_tx_ciphertext·정산 금액을 변경하지 않는다. 새 금융 API·서명 키·Worker·Indexer도 필요 없다. 그러나 ALTER TABLE은 강한 테이블 잠금을 요구하고 unique 생성은 데이터·index 작업을 수반하므로 온라인 무중단이라고 가정하지 않는다. 현재 배포 모델도 convert_job_id를 기대하므로 추가형0003은 기존 코드와 호환되는 방향이다.

downgrade는 FK/unique/컬럼을 제거해 전환 연결 정보를 잃는다. 자동 rollback 수단으로 사용하지 않는다. 코드 rollback과 DB downgrade는 별개다.

## 3. 적용 직전 snapshot과 트래픽 통제

아래 작업은 승인된 유지보수 창에서 담당자를 정해 실행한다. 이 문서 작성 중에는 트래픽을 막거나 서비스를 중지하지 않았다.

1. CHAIN_WRITES_ENABLED=false를 재확인한다. 이 설정만으로 DB가 읽기 전용이 되지는 않는다. POST와 `GET /v1/jobs/{id}`가 DB를 바꿀 수 있다.
2. **권장 통제:** 담당자가 API 요청 유입을 막고 현재 hanaro-api 배포를 승인된 절차로 중지한다. 다른 SQL 클라이언트/실행 중 작업도 확인한다. 새 Worker를 추가하지 않는다. native PG 백업만으로 API 중지까지 승인됐다고 간주하지 않는다.
3. API 중지 시 migration을 실행할 독립적인 승인된 네트워크/클라이언트 경로를 사전에 확보한다. API 컨테이너 SSH만 실행 경로로 두면 API 중지 후 작업할 수 없으므로 금지한다. 기존 사용자 터널은 READ ONLY 검증 경로일 뿐, 쓰기 적용 경로로 자동 승격하지 않는다.
4. 같은 일관된 READ ONLY snapshot에서 대상 identity·current_database/current_schema·search_path·server_version_num, revision·컬럼·제약, 네 테이블 행 수·업무별 Job/nonce/암호문 존재 수·fingerprint를 수집한다. snapshot은 종료 후 ROLLBACK한다.
5. 장기/idle in transaction, settlements/chain_jobs 잠금과 대기자를 점검한다. 다른 세션의 쿼리·키·본문을 로그에 복사하지 않는다. blocker가 있으면 중단하고 소유자와 해결하며 임의 terminate하지 않는다.
6. 마지막 backup/dump가 이 정지 상태를 반영하는지 확인한다. backup 이후 쓰기가 있었다면 새 일관된 backup을 확보하거나 동등한 복구 시점을 명시하고 다시 승인받는다. 현재0행이라는 이유로 건너뛰지 않는다.

예상 유지보수 시간·RPO/RTO의 실제 수치는 backup/restore 리허설의 측정값으로 확정한다. 작은 DB라는 이유만으로 수초 완료를 약속하지 않는다. 제안 초기 한계는 lock_timeout=5초, statement_timeout=60초이나 리허설에서 확인하고 승인된 값으로 고정한다. 이 설정은 migration 실행 연결에만 적용하고 Railway 전역 변수는 바꾸지 않는다.

## 4. 운영 실행 승인 게이트

다음 모두를 채운 뒤 **별도의 명시적 운영 migration 승인**을 받는다.

| 필수 증거 | 현재 상태 |
|---|---|
| 정확한 project/environment/DB/schema·출발 revision | 대상 확인, 적용 직전 재조회 필요 |
| 네이티브 backup ID/시각/유효기간 | **미확보** |
| 실제 논리 dump 및 SHA-256/보안 보관 | **미확보** |
| 별도 DB 순수 restore 비교와 복원 DB0003 리허설 | **미실행** |
| 금액·기존 Job/nonce/암호문 보존 계획 | 작성, 실제 snapshot은 갱신 필요 |
| 유지보수 담당자·트래픽 중지·실행 경로·timeout | 결정 필요 |
| migration 파일 해시·고정 head0003·release rollback ID | 파일 확인, 실행 시 고정 필요 |
| 오류 시 연락·중단·복구 책임과 RPO/RTO | 결정 필요 |

승인에 포함될 동작은 public0002→0003의 컬럼/FK/unique 추가와 Alembic version 갱신뿐이다. DB 초기화·키 변경·Job/nonce 수정·GIWA 쓰기·운영 백업 Restore·main push는 포함되지 않는다. 배포와 healthcheck 설정도 별도 승인 범위를 명시한다.

## 5. 승인 후 실행·적용 후 검증 템플릿 — 이번 미실행

인증정보는 승인된 비밀 주입 경로로 전달하고 URL/비밀번호를 인자나 stdout에 쓰지 않는다. 실행 환경에서 DATABASE_URL·PGOPTIONS가 올바른 대상에만 적용되는지 점검한다. read-only 검증용 연결을 쓰기 연결로 임의 변경하지 않는다.

```text
python -m alembic heads
python -m alembic current
# heads=0003, current=0002, 대상 public, backup/restore/승인 확인 후에만:
python -m alembic upgrade 0003_settlement_workflow
python -m alembic current
```

사용자가 `upgrade head`를 승인한 경우에도 head가0003 하나임을 먼저 확인한다. 이미0003이거나 예상과 다른 schema·컬럼·제약 상태이면 자동 재시도하지 않고 원인을 확인한다. `stamp head`, metadata.create_all, 기존 데이터를 지워 재시도하는 방식은 금지한다. Start/Pre-deploy command에 자동 migration을 추가하지 않는다.

적용 후 SELECT만으로 확인할 항목:

```sql
SELECT version_num FROM public.alembic_version;
SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_schema='public' AND table_name='settlements'
   AND column_name='convert_job_id';
SELECT conname, contype, pg_get_constraintdef(oid)
  FROM pg_constraint
 WHERE conrelid='public.settlements'::regclass
   AND conname IN ('fk_settlement_convert_job','uq_settlements_convert_job_id');
```

기대값은 revision0003, convert_job_id=uuid/nullable, 올바른 FK·unique 정의다. 기존 행의 convert_job_id는 NULL이어야 한다. 기존 컬럼의 값·Job/nonce/암호문 fingerprint를 비교하되, 컬럼이 추가된 settlements의 전체 행 JSON을 이전과 그대로 비교해 오탐하지 않는다. 금액·state·submit_job 보존과 새 컬럼 NULL을 별도로 검사한다. 제약 위반 INSERT 시험은 운영이 아닌 복원 DB에서만 수행한다.

## 6. migration과 신규 /ready 배포 순서

**권장 순서:** 백업·복원 실증 → 별도 migration 승인 → 트래픽 중지·최종 snapshot → **0003 적용** → DB 보존 확인 → 승인된 신규 release 시작·배포 → /health·/ready·익명 GET 확인 → 승인된 healthcheck=/ready 설정 → 트래픽 재개.

현재49cae6f에는 /ready가 없어서404다. migration만으로 route가 생기지 않는다. 반대로 로컬 신규 /ready는0002에서503이다. **0003보다 먼저 신규 /ready를 필수 healthcheck로 설정하면 정상 코드도 배포 승격에 실패할 수 있다.** 독립 staging에서 route·DB·RPC를 먼저 검증하고 운영에서는 migration을 선행한다.

신규 release는 우선 Railpack을 유지하는 안을 권장한다. Dockerfile 도입과 Python/runtime 변경은 별도 release로 분리한다. 현재 healthcheck가 없다는 사실을 성공 보장으로 취급하지 않고, route와 schema가 준비된 뒤 승인된 healthcheck 설정을 적용한다. 설정 변경으로 재배포가 발생할 가능성도 승인 범위에 포함한다.

## 7. 오류와 복구 판단

| 상황 | 대응 |
|---|---|
| 백업 없음·만료·복원 비교 불일치 | migration을 시작하지 않고 백업·복원 단계로 돌아감 |
| snapshot 이후 새 Job·nonce·암호문 증가 | 중지 후 경합 경로와 백업 시점을 다시 확인 |
| lock timeout·장기 TX | transaction rollback과 revision0002 유지를 확인. blocker 임의 종료 금지 |
| DDL·권한·연결 실패 | 새 READ ONLY 연결로 transactional DDL 결과 확인. 상태 불명일 때 재실행하지 않음 |
| 0003 성공 후 신규 API 시작 실패 | 0003을 유지하고 호환성 확인된 이전 API release로 code rollback 검토. 자동 downgrade 금지 |
| /ready503 | schema_status·DB·chain을 분리해 진단. /ready가 인증·CORS까지 검증한다고 해석하지 않음 |
| 데이터 이상으로 복구 필요 | 트래픽을 닫은 채 승인된 backup ID·손실 범위에 대해 별도 운영 복구 승인을 받음 |

운영 네이티브 Restore는 production/Postgres의 볼륨 교체·재배포를 수반한다. 기존 볼륨 보존을 확인하고, 복구할 DB revision과 API release의 호환성을 대조한다. Fernet 키는 기존 값을 보존한다. DB 복원으로 온체인 거래를 취소할 수 없다. 이번 작업과 향후 migration 작업 모두 GIWA 쓰기 활성화의 근거가 아니다.

## 8. 완료 기록 조건

담당자·승인 ID와 범위·실행 시각, source snapshot, 백업·dump·복원 검증 ID, 적용 전후 revision·제약·데이터 비교, release commit/deployment ID, health/ready 결과, 트래픽 재개 판단을 기록한다. 비밀값이나 암호문 원문은 첨부하지 않는다.

이번에 완료한 것은 SQL·영향 및 실행·중단·복구 절차의 준비다. **운영 migration, 백업 생성, 복원, release 배포는 미실행**이다. 이 계획을 적용 완료 보고서로 사용하지 않는다.
