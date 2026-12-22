# Phase 5-D-2 — PostgreSQL 논리 백업·독립 복원 검증 완료

검증일: **2026-11-21 KST**. 작업 브랜치 `phase5-d-railway-verification`.

**승인된 논리 백업·암호화 보관·독립 로컬 복원·복원 DB0002→0003 검증을 완료했다. 운영 DB는 여전히0002이며 운영 migration/Restore·서비스 중단·요금제 변경·GIWA 쓰기·main push는 하지 않았다.** 이는 선택한 논리 복구 경로의 기술적 검증이며 전체 재해 복구나 운영 migration 실행 승인을 뜻하지 않는다.

관련: [백업 준비](PHASE5D_BACKUP_RESTORE_REPORT.md), [운영 migration 계획](PHASE5D_MIGRATION_EXECUTION_PLAN.md), [release Diff](PHASE5D_RELEASE_DIFF.md).

## 1. 요금제 제한과 사용자 승인

사용자가 현재 Backups 화면의 “Upgrade to Pro to create new backups, set up automated schedules, or enable point-in-time recovery.”를 확인했다. 이 계정·요금제에서 네이티브 백업·예약·PITR을 사용할 수 없는 조건으로 처리했고, Pro 업그레이드나 백업 API 우회를 시도하지 않았다.

사용자는 `.evm-verification/secure-backups/phase5d2`의 현재 Windows 사용자·SYSTEM 전용 ACL과 **DPAPI CurrentUser** 암호화 저장을 명시적으로 승인했다. 기존 Windows 사용자 프로필 의존성과 다른 PC 재해 복구 미검증을 설명한 뒤 승인받았다. 이후 사용자가 제공한 실제 터널 포트 **57127**에서 접속했다. 저장 방식 승인을 반복 요구하거나 기존 Fernet 키를 변경하지 않았다.

## 2. psql 준비 및 전체 경로 검증

기존 클라이언트 폴더에는 pg_dump/pg_restore만 추출되어 있었고 psql은 없었다. 기존 공식 EDB PostgreSQL18.7 ZIP의 **`pgsql/bin/psql.exe`**를 선택해 같은 로컬 도구 디렉터리에 추가했다. pgAdmin에 포함된 별도 사본은 사용하지 않았다. ZIP SHA-256과 기존 DLL 해시를 대조했으며 시스템 installer·PATH·기존 PostgreSQL 설치는 변경하지 않았다.

```powershell
& 'C:\Users\kaebi\lab\hanaro\.evm-verification\phase5d2\pg18-client\psql.exe' --version
```

실제 출력: **`psql (PostgreSQL) 18.7`**. pg_dump/pg_restore도18.7이다. PATH는 그대로이므로 `psql`만 입력했을 때의 CommandNotFoundException을 시스템 PATH 추가로 해결한 것은 아니다. 위 전체 경로를 사용한다.

도구 출처: [PostgreSQL Windows 안내](https://www.postgresql.org/download/windows/), [EDB 공식 바이너리](https://www.enterprisedb.com/download-postgresql-binaries). 클라이언트는 ignored workspace 내부에만 보관했다.

## 3. 원본 식별과 READ ONLY 접속

대상은 **hanaro / production / Postgres**, 실제 DB명은 **railway**다. project=`6616726f-b990-4e81-b320-ba4a380e6f51`, environment=`41bb2770-5d67-4b8e-8161-0e977d87d81d`, DB service=`2807253b-fb58-42b3-9883-c5ed205ab641`를 대조했다. API의 Postgres private Reference와 터널 자격증명을 메모리에서 비교한 뒤 접속했다. DB URL·비밀번호·키는 출력하거나 파일에 저장하지 않았다.

| psql 검사 | 실제 결과 |
|---|---|
| 전체 경로 psql 실행 | exit0, version18.7 |
| 터널 포트 | 사용자 제공57127, 명시적 host/port 적용 |
| SELECT 1 | **1** |
| current_database() | **railway** |
| transaction_read_only | **on** |
| public.alembic_version | **0002_chain_submission** |
| 트랜잭션 | REPEATABLE READ / READ ONLY 후 ROLLBACK |
| 최종 재확인 | **15:39:51 KST**, 동일 결과·exit0 |

psql startup 파일을 읽지 않는 `-X`, 비밀번호 prompt를 띄우지 않는 `--no-password`, ON_ERROR_STOP을 적용했다. 인증은 자식 프로세스의 일시적 환경으로만 전달하고 URL/비밀번호를 명령 인자·로그에 쓰지 않았다. 운영 연결과 pg_dump 모두 default_transaction_read_only=on을 적용했다.

## 4. 실제 논리 백업 결과

**원본 PostgreSQL18.6**, snapshot/백업 실행은 **15:33~15:34 KST**다. 동일한 READ ONLY snapshot에서 schema·데이터 비교 기준을 수집하고 pg_export_snapshot으로 pg_dump와 공유했다. 백업 후 source 트랜잭션은 ROLLBACK했다. 서비스는 중단하지 않았다.

| 항목 | 결과 |
|---|---|
| 형식 | pg_dump custom archive, 단일 DB 전체 |
| pg_dump 종료 코드 | **0**, warning 없음 |
| 평문 archive 크기 | **13,511 bytes** — 메모리에서만 취급 |
| archive SHA-256 | `1b2ff299466adf4bf16e6c78f09a348de821df2a96d0d67fd6e392b3cfb37f67` |
| 암호화 파일 크기 | **13,782 bytes** |
| 암호화 파일 SHA-256 | `9197e5e886b46afe4f429af6e8b04bd182515c62c57e4bce9ea11e1988eca833` |
| TOC | pg_restore --list **exit0**, **26개 entry** |
| 무결성 | PGDMP 헤더, archive hash, DPAPI 복호화 원문 일치 확인 |
| 후속 독립 프로세스 확인 | 저장 파일을 새 프로세스에서 복호화해 동일 hash 재확인 |
| 평문 dump 파일 | **생성하지 않음** |

보관 파일:

```text
C:\Users\kaebi\lab\hanaro\.evm-verification\secure-backups\phase5d2\20261121T063322Z_b2c168\hanaro-0002.dump.dpapi
```

NTFS ACL 상속은 차단했고 현재 Windows 사용자와 SYSTEM만 허용한다. 실제 archive 파일의 ACL도 재검사했다. snapshot·TOC·검증 metadata도 DPAPI로 저장했다. 원본 archive는 비교 과정에서 추가 dump를 수행하지 않고 재사용했다. `.evm-verification/.gitignore`의 `*` 및 Docker/CLI allowlist로 Git·배포에서 제외된다. 백업을 commit·업로드하지 않았다.

## 5. 독립 복원 및 원본 비교

새 로컬 PostgreSQL18.6, loopback55445, 최종 검증 DB **`hanaro_restore_5d2_f37e94e05063`**를 사용했다. 실제 data_directory가 이번 보안 폴더 아래의 새 경로인지 확인했고, 원본과 다른 system_identifier·포트·DB명을 대조했다. **localhost만으로 분리됐다고 판단하지 않았다.** 빈 클러스터 초기화 후 SCRAM 인증을 설정하고 나서 운영 백업 데이터를 복원했다.

pg_restore는 메모리에서 복호화한 archive를 stdin으로 받아 **exit0**, warning 없이 완료했다. `--single-transaction --exit-on-error --no-owner --no-privileges`를 사용했다. production 소유권/ACL metadata는 archive에 남아 있지만 테스트 대상에 적용하지 않았으므로 그 권한 복구까지 실증한 것은 아니다.

| 비교 항목 | 실제 결과 |
|---|---|
| 순수 복원 revision | **0002_chain_submission**, 원본 일치 |
| 사용자 schema·테이블 | public, 테이블5개 일치 |
| alembic_version | 1행 및 데이터 SHA-256 일치 |
| chain_jobs·settlements·audit_records·signer_nonce_states | **각0행**, 각 데이터 SHA-256 일치 |
| Job 상태·서명/tx_hash/nonce 존재 수 | 상태 없음, **0/0/0**, 원본 일치 |
| signer nonce·active Job | 없음, 원본 일치 |
| 컬럼·PK/FK/unique·index | 일치. 아래 상태 CHECK 표현 차이는 별도 검토 |
| sequence·뷰·사용자 함수·trigger | 양쪽 동일 |
| extension | plpgsql1.0 일치 |
| large object | 양쪽0개 |
| enum/domain·사용자 aggregate·RLS policy·foreign server | 지원 범위 밖 객체가0개임을 확인 |

**검토한 표현 차이:** `ck_chain_job_status` 한 개가 원본의 varchar 배열 전체를 text[]로 cast하는 표현에서, 복원 후 각 원소를 text로 cast하는 표현으로 deparse됐다. 이름·허용값7개·연산은 동일하다. 이 차이를 발견했을 때0003 전에 중단했고, 백업을 재사용한 독립 복원에서 허용값7개·잘못된 값5개·NULL의 SELECT 진리표 **13건**을 비교해 모두 동일함을 확인했다. 다른 제약은 정확히 일치한다. 임의의 차이를 무시하거나 모든 제약을 느슨하게 비교하지 않았다.

DB locale은 원본 **en_US.utf8**, 로컬 **C**다. OS/locale 및 소유권 차이는 별도로 기록하며 Linux locale의 정렬·운영 권한 인수까지 검증한 것으로 해석하지 않는다. 현재 실제 업무 데이터가0행인 범위의 복원이다.

## 6. 복원 DB에서만0003 적용·보존 검증

순수 복원이 원본과 동등함을 확인한 뒤, 로컬 DB에 고정된 Engine의 data_directory·DB명을 다시 확인하고 그 Engine만 Alembic에 주입했다. **운영 Engine이나 운영 URI로 migration을 실행하지 않았다.**

- 로컬 revision **0002→0003_settlement_workflow** 확인.
- settlements.convert_job_id: **UUID·nullable**, 기존 행의 값은 NULL 조건 확인.
- **fk_settlement_convert_job** 및 **uq_settlements_convert_job_id** 존재 확인.
- 로컬 fixture에서 없는 Job 참조가 실제 FK 위반으로 거절되는지 확인.
- 동일 Job 중복 연결이 실제 Unique 위반으로 거절되는지, 여러 NULL은 허용되는지 확인.
- 위 fixture 변경은 rollback하고 실제 복원 데이터·제약이 그대로인지 재확인.
- alembic_version과 의도된 새 컬럼/제약 외 원래 데이터 fingerprint·Job·nonce·암호문 존재 수 보존 확인. settlements는 새 컬럼을 제외한 원래 컬럼을 비교했다.

별도 UUID 스키마에서 기존 PostgreSQL 회귀를 추가로 실행했다: SIGNED/SUBMISSION_UNKNOWN의 nonce·hash·불투명 시험 암호문 보존2건과 migration/제약1건, **총3 passed, warning9, 3.83초**. 테스트 스키마는0개로 정리됐으며 복원 public 데이터도 그대로였다. 이는 실제 서명 키/Fernet을 사용한 테스트가 아니다.

**실제 원본 암호문은0건**이므로 기존 키로 실데이터를 복호화하는 검증은 불가능했다. synthetic 보존 성공을 실제 Fernet 키 보유·복호화 성공으로 표현하지 않는다. 이전 Python222/PG28/Foundry200은 과거 결과이며 이번에 전체를 재실행하지 않았다.

## 7. 정리·보존 및 실패 이력

이번에 만든 로컬 클러스터를 종료하고 PID 파일 부재·pg_ctl의 중지 상태·허용된 절대 경로를 확인한 뒤 복원 data_directory **4개**를 제거했다. 운영 서비스·DB·기존 사용자 터널은 건드리지 않았다. 암호화 archive와 암호화 metadata는 보존했다. 현재 복원 data_directory는 남아 있지 않다.

초기 포트62398 timeout·59058 reset 이력과 별도로, psql 보조 코드가 URI를 PGDATABASE 환경 기본값에 넣어 지정 host/port 적용을 보장하지 못하는 문제를 발견했다. 이를 개별 libpq 환경 파라미터로 수정한 뒤57127에서 성공했다. 초기 psql 실패를 모두 사용자 터널 문제로 분류하지 않는다. PostgreSQL18 locale metadata 조회도 pg_database 카탈로그 방식으로 수정했다. 제약 비교의 최초 중단과 동등성 검토 이력은 위에 기록했다. 이런 실패를 최종 성공으로 덮지 않았으며, 최초 실제 DB 백업은 재사용했다.

## 8. 복구 범위·남은 운영 승인 조건

**완료된 범위:** 해당 snapshot의 단일 DB 논리 백업, 현재 Windows 사용자에서의 암호화 파일 복호화, 독립 PostgreSQL18 로컬 복원, 실제 schema/data 비교와 복원 DB0003 리허설.

**미검증·범위 밖:** Railway volume/네이티브 Restore·예약·PITR/WAL, 클러스터 역할/tablespace·TLS·네트워크·서버 설정, 생산 환경 소유권/ACL 적용, Linux locale의 실제 업무 데이터 정렬, 다른 PC/계정에서의 재해 복구, 실데이터 Fernet 복호화. dump의 역할·ACL metadata가 있다고 클러스터 비밀번호/역할 전체가 백업된 것은 아니다.

DPAPI 복호화는 기존 Windows 사용자 프로필에 의존한다. 프로필·PC 손실 대비 복구 사본/키 보관은 별도 결정이 필요하다. 명시적 평문 dump 파일은 만들지 않았지만 메모리·OS pagefile/crash dump 보호 정책은 이번 범위 밖이다. 임시 복원 DB 파일은 제한 ACL로 격리했고 검증 후 삭제했다. 명시적 보존 기간·독립 보관 사본 정책은 아직 확정하지 않았으므로 승인 없이 백업을 삭제하지 않는다.

서비스를 중지하지 않았기 때문에 snapshot 이후 쓰기가 있었다면 이 백업으로 그 변경까지 복구할 수 없다. 운영 migration 직전에 원본 revision·데이터·Job/nonce/암호문·장기 TX/잠금·backup freshness를 다시 확인한다. 필요하면 승인된 같은 방식으로 새 일관된 백업을 만든다. RPO/RTO·복구 담당자·운영 권한/환경 재구성·유지보수/트래픽 계획을 확정하고 **별도 명시적 운영 migration 승인**을 받아야 한다.

최종 판정: **논리 백업·독립 로컬 복원·복원 DB0003 검증 통과 / 운영은0002 유지 / 운영 적용·배포는 미실행이며 별도 승인 필요.**
