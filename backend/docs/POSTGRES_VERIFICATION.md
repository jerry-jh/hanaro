# Railway PostgreSQL 검증 결과

> **최신 Phase 4-4/4-5:** 기존21+지원금3의 **24건 전체 통과(1644.30초)** 후 공개장부를 구현했고, 신규 PostgreSQL 장부 조회·권한·무변경 검사 **1건을 별도로 통과**했다. 같은 단일 실행에서 25건을 실행했다고 주장하지 않는다. 처음 24건 종료 시 public revision 0002·테이블/컬럼/인덱스/unique/FK/check·업무 행 0건이 모두 동일했고 임시 스키마는 0개다. 신규 검사 후 종료 상태는 [최종 보고서](PHASE4_FINAL_INTEGRATION_REPORT.md)와 [검증 증거](verification/phase45_postgres.json)를 따른다. 운영 public 0003 적용은 없다.

> 2026-11-18 Phase 4-4 최초 재실행 이력: localhost SSH 터널 연결 timeout으로 SELECT 1이 실패했다. 기존21+신규3의 24건 회귀를 -x로 시도했으나 첫 fixture에서 **1 setup error** 후 중단했다. 스키마 생성 전 실패했으며 당시 public 변경/0003 적용은 없었다. 이 실패는 새 터널의 최신 24건 통과로 해결됐다. 아래 21 passed와 schema 0/public 0002는 **Phase 4-3 당시 검증 이력**이다.

검증일: 2026-11-17 KST. 기존 FastAPI·Alembic을 유지하며 실제 PostgreSQL에서 연결·마이그레이션·제약조건·동시성을 확인했다. P0 업무 로직과 Solidity는 변경하지 않았다.

아래 본문은 수정 전 최초 실행 기록이다. 이후 코드 보완으로 **Phase 3 실제 PostgreSQL 14 passed**를 확인했다. 최신 상태와 이력은 이 문서 마지막 절 및 [PHASE3_VERIFICATION.md](PHASE3_VERIFICATION.md)를 함께 확인한다.

## 연결 및 마이그레이션

- 로컬 SSH 터널을 통해 `railway` DB의 PostgreSQL 18.6에 연결했다. `SELECT 1`은 1을 반환했고 SQLAlchemy dialect는 `postgresql`이었다.
- 초기 `.env` 연결은 내부 호스트와 기본 psycopg2 드라이버를 선택했다. 비밀번호·사용자·DB는 보존하고 `postgresql+psycopg` 및 현재 로컬 터널 endpoint로 수정했다. URL과 비밀 값은 출력하지 않았다.
- 터널 재실행 시 `.env`의 포트를 현재 값으로 갱신해야 한다. 실행 중인 앱에는 설정 재로딩 또는 재시작이 필요하다.
- 적용 전 `public` 스키마의 사용자 테이블은 없었다. 기존 Alembic `upgrade head`가 성공했고 revision은 `0002_chain_submission`이다. downgrade나 DB 초기화는 실행하지 않았다.

## 실제 스키마 확인

업무 테이블은 `chain_jobs`, `audit_records`, `settlements`, `signer_nonce_states`이며 별도로 `alembic_version`이 존재한다. UUID, BYTEA, NUMERIC(78,0), JSON 등 PostgreSQL 타입을 확인했다.

| 구분 | 확인한 구성 |
| --- | --- |
| 기본키 | 업무 테이블 4개. nonce 상태는 `(chain_id, signer_address)` 복합 기본키 |
| Job 고유 제약 | `uq_chain_job_idempotency`, `uq_chain_job_signer_nonce`, `uq_chain_job_tx_hash` |
| 정산·nonce 고유 제약 | `uq_settlement_building_id`, `uq_signer_nonce_active_job` |
| 일반 인덱스 | `ix_chain_jobs_building_created`, `ix_audit_building_created`, `ix_signer_nonce_active_job` |
| 외래키 | audit·settlement·nonce 상태에서 Job으로 연결하는 3개 |
| CHECK | digest/hash/selector 길이, Job 상태·receipt status·confirmation, 정산 ID·금액, nonce 등 11개 |

모델과 migration 비교에서는 `chain_jobs.receipt_status` 타입 차이 1건을 확인했다. 실제 DB/migration은 SMALLINT, ORM 모델은 Integer다. 현재 0/1 저장에는 문제가 없으나 타입 정리가 필요하다.

## 테스트 결과

| 검증 | 결과 |
| --- | --- |
| 기존 전체 Python 회귀 테스트, 신규 PostgreSQL 모듈 제외 | **52 passed, 3 skipped** |
| 신규 PostgreSQL 전용 테스트 | **5 passed, 2 failed** |
| 전용 테스트: migration·고유 제약 | 통과 |
| 전용 테스트: 순차 Job 멱등 재시도·payload 충돌 | 통과 |
| 전용 테스트: 동일 키 동시 API 생성 | 실패: 202/202 대신 500/202 |
| 전용 테스트: 같은 signer의 서로 다른 Job | 통과: 한 Job 제출, 다른 Job SIGNER_BUSY |
| 전용 테스트: 미리 로드한 같은 Job의 동시 dispatch | 실패: 서명이 1회 대신 2회 발생 |
| 전용 테스트: 새 세션에서 unknown 제출 재시도 | 통과: nonce·hash·ciphertext·서명 bytes 유지 |
| 전용 테스트: 중복 signer nonce의 DB 차단 | 통과 |

기존 skip 3건은 GIWA 읽기·쓰기 통합 테스트와 Foundry 실행파일 의존 테스트다. 성공으로 계산하지 않았다. PostgreSQL 검증은 실제 DB 세션·행 잠금·고유 제약을 사용했지만, 서명과 제출은 메모리 내 가짜 gateway와 유효하지 않은 합성 거래 bytes로 대체했다. 실제 개인키·온체인 제출·프로세스 강제 종료 복구를 검증한 것은 아니다.

## 필요한 수정

1. **Critical — 같은 Job의 중복 서명:** `app/main.py`에서 미리 읽은 Job이 세션 identity map에 남는다. `app/transactions.py`의 `SELECT FOR UPDATE`가 최신 ORM 속성을 강제로 로드하지 않아, 대기 후에도 CREATED로 판단하고 다시 서명할 수 있다. 잠금 조회에 `populate_existing` 등 최신 상태 로딩을 적용하고 refresh 경로도 검토해야 한다. 고유 nonce 제약만으로 같은 행의 nonce 변경을 막을 수는 없다.
2. **High — 동시 생성의 HTTP 500:** `app/main.py`의 `session.flush()`가 `IntegrityError` 처리 구간 밖에 있다. flush부터 commit까지 같은 예외 경계에서 처리하고 rollback 후 기존 Job을 조회해야 한다.
3. **Low — 타입 불일치:** ORM `receipt_status`를 migration의 SMALLINT와 일치시켜 불필요한 autogenerate 변경을 방지한다.

위 결함은 이번 단계에서 앱 코드를 수정하지 않고 재현 테스트로 남겼다. 두 실패를 수정·재검증하기 전에는 PostgreSQL 동시성 검증 완료나 안전한 dispatch 기반으로 판단할 수 없다.

## 격리 및 재실행

`tests/integration/test_postgres.py`는 명시적 `POSTGRES_TESTS=1`에서만 실행된다. `.env`의 DATABASE_URL만 읽고, 테스트마다 UUID를 포함한 새 전용 스키마에 기존 migration을 적용한다. 연결 search_path에서 `public`을 제외하며 테스트 종료 시 생성한 스키마만 정리한다. 기존 DB나 public 업무 테이블을 삭제·초기화하지 않는다.

종료 후 읽기 전용 재조회에서 public 업무 테이블 4개의 행 수가 모두 0건이고, 테스트 스키마가 0개 남아 있으며 revision이 `0002_chain_submission`으로 유지됨을 확인했다.

```powershell
$env:POSTGRES_TESTS = "1"
python -m pytest tests/integration/test_postgres.py -q
Remove-Item Env:POSTGRES_TESTS
```

연결 가능한 터널과 스키마 생성 권한이 필요하다. 최초 실행에서는 위 두 동시성 테스트가 실패했으며, skip이나 xfail로 숨기지 않았다.

## 해결 이력 및 Phase 4-1 재검증

- Phase 3에서 잠금 조회의 `populate_existing`, flush/commit의 공통 IntegrityError 처리, ORM SMALLINT 정합성을 수정했다. 기존 실패 재현을 포함한 실제 PostgreSQL 테스트는 **14 passed**, 모델/마이그레이션 차이는 0건이었다. 최초 실패 기록은 위에 보존한다.
- Phase 4-1 최초 재실행은 SSH 터널 연결 거부/timeout으로 **14 setup errors**였다. 연결 전 실패했으며 이 시도에서는 테스트 본문·스키마 생성이 실행되지 않았다. 이 실패 이력을 보존한다.
- 사용자가 새 포트 51874를 제공한 뒤 `.env`의 포트만 갱신했다. `SELECT 1=1`, dialect PostgreSQL, revision `0002_chain_submission`을 확인하고 동일한 격리 테스트를 재실행하여 **14 passed, 1 warning (455.81초)**를 확인했다. 이번 변경의 PostgreSQL 회귀 검증도 통과했다.
- 실제 public 스키마와 ORM 비교 차이 0건, 기존 인덱스·고유 제약조건을 확인했다. ORM·migration·nonce·서명 처리 코드는 변경하지 않았다. 로컬 회귀는 **117 passed, 3 skipped**다. 비밀번호나 전체 URL은 출력하지 않았고 실제 GIWA 제출은 이 테스트의 검증 범위가 아니다.
- 재검증 종료 후 public 업무 테이블 4개의 행 수는 시작 전과 같이 모두 0건, 잔여 `codex_pgtest_<UUID>` 스키마는 0개, revision은 `0002_chain_submission`으로 유지됨을 읽기 전용으로 확인했다.

## Phase 4-2 거버넌스·지급 회귀

최초 실행은 기존 터널 종료로 15 setup errors였으며 본문/스키마 생성 전 실패했다. 사용자 제공 포트 55034로 `.env`의 포트만 갱신한 후 **15 passed, 1 warning, 701.20초**를 확인했다. 기존 14건과 새 거버넌스·지급·JSON 업무 이력 테스트 1건이 실제 PostgreSQL에서 통과했다. 체인 응답·서명은 합성이며 실제 온체인 거래를 제출하지 않았다.

SELECT 1=1, dialect PostgreSQL, revision `0002_chain_submission`, ORM/public 스키마 차이 0건 및 인덱스·고유 제약조건을 확인했다. 새 migration이나 public DDL은 없고 테스트 전용 UUID 스키마에서만 기존 migration과 합성 데이터 쓰기를 수행했다. 연결 URL·비밀번호·키는 출력하지 않았다. [업무 검증 보고서](PHASE4_GOVERNANCE_PAYMENT_REPORT.md)를 함께 확인한다.

종료 후 public 업무 테이블 4개의 행 수는 시작 전과 동일하게 모두 0건, 남은 테스트 스키마는 0개, revision은 `0002_chain_submission`으로 유지됨을 읽기 전용으로 확인했다.

## Phase 4-3 검증 및 해결 이력 (2026-11-18)

최초 Phase 4-3 시도는 터널 미연결로 1 setup error(-x)였다. 이후 포트 55308을 반영해 SELECT 1=1, public revision 0002, 업무 테이블 4개 각 0건을 확인했다. 기존 회귀 15건은 통과했고, 경합 보완 후 정산 관련 6건도 별도 실행에서 6 passed/15 deselected(457.07초)로 통과했다. 기존 행의 migration 보존·동시 전환/동일 ID 경합을 실제 PostgreSQL에서 검증했다.

이전 전체 명령은 터널 종료로 15 passed/1 failed/6 errors(12751.40초)였다. 실패는 정산 통합 도중 DB 연결 종료, errors는 teardown 1+후속 setup 5다. 해당 6건은 수정 후 별도 실행에서 통과했고, 당시에는 전체 단일 명령의 21 passed로 표시하지 않았다.

수정 후 별도 실행의 schema는 정리됐지만 이전 전체 실행의 테스트 소유 `codex_pgtest_7a11460999e24b50b02e79f4f9180578`는 DROP 중 연결 종료로 당시 정리하지 못했다. 후속 52992 재연결에서 아래와 같이 해결했다. 운영 public 쓰기나 0003 적용은 하지 않았으며 배포 전 0003은 필요하다. [Phase 4-3 보고서](PHASE4_SETTLEMENT_REPORT.md)를 최신 기준으로 사용한다.

52992 재연결 후 위 정확한 schema의 테이블 5개/revision 0003을 확인해 정리했다. 수정된 코드의 **단일 전체 PostgreSQL 실행 21 passed, 1 warning, 1242.48초**를 확인했다. 기존 15+신규 정산 6을 한 명령에서 모두 통과했으므로 이전 연결 오류·분리 검증 상태는 해결됐다.

종료 후 읽기 전용 확인: 잔여 테스트 schema **0개**, public revision **0002_chain_submission**, public convert_job_id 컬럼 **없음**, 업무 테이블 4개 행 수 모두 **0건**으로 시작 전과 동일했다. migration 0003은 격리 테스트 schema에서만 적용/왕복 검증했으며 운영 public에는 적용하지 않았다. 실제 GIWA 전환·지급도 수행하지 않았다.
