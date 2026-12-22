# 하나로 공유주차 PoC · FastAPI 백엔드

Latest five-bank integration: [Phase 5-A report](docs/PHASE5_MULTIBANK_BACKEND_REPORT.md).
Latest voucher EVM verification: [Phase 5-B report](docs/PHASE5_VOUCHER_EVM_REPORT.md).

최신 상태: Phase 4-4 PostgreSQL 전체24건 통과 후 Phase 4-5 공개장부·시연 통합을 구현했습니다. 로컬188 passed/2 skipped, 추가 PostgreSQL 장부1건·Foundry177건·Anvil 금융/장부 검증이 통과했습니다. 실제 GIWA와 운영 migration 0003은 별도 작업입니다. [최종 통합 보고서](docs/PHASE4_FINAL_INTEGRATION_REPORT.md)를 먼저 확인하세요.

하나금융 × 인하대학교의 예금토큰 기반 공유주차 PoC 백엔드입니다. 모바일·PC Next.js 프론트엔드가 하나의 FastAPI를 사용하며, PostgreSQL에 작업·정산·감사 기록을 저장하고 web3.py로 GIWA Sepolia(Chain ID `91342`)와 연동합니다.

주차 수익, 운영보전금, 인센티브를 구분해 조회하고 주민 합의·지급·공공지원 관련 컨트랙트 호출을 역할별 액션으로 제공합니다. 모든 자산과 기관 역할은 시연용 모의 구현이며 실제 금융망·PG와 연동하지 않습니다.

## 현재 구현

- Bearer 토큰 기반 역할·건물 접근 검사와 액션 allowlist
- 세 재원 잔액 조회, PG 3% 공제 후 건물 60% / 운영사 40% 정산 계산
- DemoClock, 정책·안건·규칙, 지급 요청, 지원 프로그램·월 청구 조회
- 멱등 키를 사용하는 Job 생성, 역할별 서명, 암호화된 서명 거래 저장
- 트랜잭션 제출, receipt·이벤트 조회 및 Job 상태 관리
- 거버넌스·조건부 지급의 업무별 Job 이력과 DemoClock·재원 잔액 감사 증거

Phase 4-1 업무 조회 API를 구현했고, 당시 로컬 117건과 터널 복구 후 PostgreSQL 회귀 14건이 통과했습니다. [Phase 4-1 보고서](docs/PHASE4_READ_API_REPORT.md)는 해당 단계의 검증 이력입니다. 이후 정산·지원금 실행 및 최소 공개장부를 구현했으며 실제 GIWA 읽기·쓰기는 미검증입니다.

Phase 4-2에서는 기존 액션으로 제안→투표→정책 활성화→지급 요청→용역 확인→승인→은행 A 실행 흐름을 연결했습니다. 로컬 130건과 실제 PostgreSQL 15건이 통과했습니다. 검증 제한은 [Phase 4-2 보고서](docs/PHASE4_GOVERNANCE_PAYMENT_REPORT.md)를 참고하세요. 실제 GIWA 지급·전체 시연 완료를 의미하지 않습니다.

Phase 4-3은 정산 제출·시연 입금 확인·예금토큰 전환을 기존 지급 흐름과 연결했습니다. 로컬 146건과 PostgreSQL 단일 전체 실행 21건이 통과했고 테스트 schema 정리·운영 데이터 보존 확인도 완료했습니다. 배포 전 migration 0003이 필요하며 운영 DB에는 적용하지 않았습니다. [정산 검증 보고서](docs/PHASE4_SETTLEMENT_REPORT.md)를 참고하세요.

## 코드 구성

| 경로 | 역할 |
| --- | --- |
| `app/main.py` | FastAPI 앱, API 라우팅 및 Job 생성 |
| `app/read_api.py` | 건물 범위를 검증하는 P0 온체인 업무 조회 라우터 |
| `app/business.py` | 기존 Job·감사 JSON의 업무 참조와 관측 증거 구성 |
| `app/settlement_api.py` | 시연 입금 근거 기록과 정산 상태·이력 조회 |
| `app/auth.py`, `app/actions.py`, `app/schemas.py` | 인증·역할, 허용 액션 및 요청·응답 스키마 |
| `app/contract_registry.py`, `app/chain.py` | ABI·배포 설정 검증, 체인 조회·서명·receipt 처리 |
| `app/transactions.py` | Job 상태 전이, nonce 관리, 서명 거래 저장·제출 |
| `app/ledger.py`, `app/support.py` | 공개장부 허용 필드 투영과 지원금 선행 증거·업무 연결 |
| `app/models.py`, `app/database.py` | SQLAlchemy 모델 및 DB 세션 |
| `app/settlements.py`, `app/config.py` | 정산 계산·ID 인코딩 및 환경 설정 |
| `alembic/` | DB 마이그레이션 |
| `tests/` | 백엔드 단위·API·통합 테스트 |
| [`../contracts/`](../contracts/) | Solidity 소스, ABI, 배포 설정 및 컨트랙트 테스트 |
| `docs/` | API 연동, 설계, 구현 계획 및 검증 기록 |

## 로컬 실행

Python 3.10 이상과 실행 중인 PostgreSQL이 필요합니다. 아래 명령은 `backend/`에서 실행합니다.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

`.env`의 `DATABASE_URL`을 준비한 PostgreSQL에 맞게 설정한 뒤 실행합니다. 인증 API를 사용하려면 `AUTH_TOKEN_HASHES_JSON`에 토큰의 SHA-256 해시와 사용자·역할·건물 매핑을 설정합니다. GIWA 시연 증거 조회에는 `CHAIN_RPC_URL`과 `CHAIN_DEPLOYMENT_FILE=../contracts/deployments/giwa-sepolia-grant.json`을 사용합니다. `CONTRACT_ROOT` 기본값은 `../contracts`이고 `CHAIN_ABI_ROOT`를 비워 두면 그 아래 `abi/`를 읽습니다.

아래 migration 명령은 새 로컬/개발 DB용입니다. 현재 Railway 운영 public은 0002로 보존 중이므로 그대로 실행하지 말고 [운영 0003 적용 계획](docs/PHASE4_FINAL_INTEGRATION_REPORT.md#7-운영-migration-0003-계획--이번에-실행하지-않음)을 별도 작업으로 진행합니다.

```powershell
python -m alembic upgrade head
python -m uvicorn app.main:app --reload
```

- 상태 확인: <http://localhost:8000/health>
- Swagger UI: <http://localhost:8000/docs>
- OpenAPI JSON: <http://localhost:8000/openapi.json>

기본 쓰기는 비활성화되어 있습니다. 저장소의 GIWA 배포 manifest는 기존 시연 증거용으로 쓰기가 차단되어 있습니다. 쓰기 설정과 별도 테스트 배포 조건은 [OPENAPI.md](docs/OPENAPI.md)를 참고하세요. `.env`와 개인키는 Git에 포함하지 않습니다.

공개장부의 기본 조회는 GIWA RPC에서 최신 확정 블록의 잔액, 이벤트, 영수증을 읽습니다. 블록 범위를 지정하지 않은 최신 조회는 페이지별 응답을 프로세스 안에서 10초간 재사용합니다. 유효 시간이 지나면 최신 확정 블록을 다시 읽습니다. 고정 블록을 처음 조회할 때도 같은 실시간 RPC 경로에서 해당 블록의 데이터를 읽습니다. 독립 읽기는 JSON-RPC 묶음으로 보내고, 한 조회에서 같은 높이의 블록과 같은 거래의 영수증을 재사용합니다.

고정 블록 조회는 프로세스별 보조 캐시를 사용합니다. `PUBLIC_LEDGER_CACHE_TTL_SECONDS`의 기본값은 300초이며 양의 정수만 허용됩니다. 잘못된 값은 기동 시 설정 오류를 일으킵니다. 만료된 항목은 즉시 반환하고, 같은 조회 조건의 갱신은 백그라운드에서 한 번만 진행합니다(stale-while-revalidate). 갱신에 실패하면 기존 값을 유지하고 경고를 기록합니다.

## 로컬 테스트

저장소 루트의 `scripts/check-all.sh`는 가상환경을 준비하고 SQLite 테스트를 실행합니다. 백엔드만 확인하려면 `backend/`에서 다음을 실행합니다.

```bash
env PYTHON_DOTENV_DISABLED=1 DATABASE_URL=sqlite:// CHAIN_RPC_URL= \
  CHAIN_DEPLOYMENT_FILE= CHAIN_WRITES_ENABLED=false CHAIN_SUBMISSION_TESTS=0 \
  POSTGRES_TESTS=0 GIWA_RPC_URL= python -m pytest -q
```

PostgreSQL 멱등성·nonce 동시성 검증은 `.env`의 `DATABASE_URL`에 `postgresql+psycopg` 연결을 설정하고 실행합니다.

```powershell
$env:POSTGRES_TESTS = "1"
python -m pytest tests/integration/test_postgres.py -q
Remove-Item Env:POSTGRES_TESTS
```

각 PostgreSQL 테스트는 무작위 이름의 전용 스키마를 생성해 기존 Alembic 마이그레이션을 적용하고, 종료 시 해당 스키마만 정리합니다. `public`의 업무 데이터는 사용하지 않으며, 온체인 제출은 메모리 내 가짜 gateway로 대체합니다. DB 계정에 스키마 생성 권한이 필요하고, 로컬 연결에는 SSH 터널이 유지되어야 합니다.

통합 테스트의 환경 설정은 [OPENAPI.md](docs/OPENAPI.md), Solidity 테스트는 [컨트랙트 README](../contracts/README.md)에 있습니다.

## Docker 이미지

저장소 루트에서 `docker build -f backend/Dockerfile -t hanaro-backend .`를 실행합니다. 이미지의 작업 디렉터리는 `/service/backend`입니다. 시연 증거 조회용 배포 manifest는 `/service/contracts/deployments/giwa-sepolia-grant.json`에 있으며 `CHAIN_DEPLOYMENT_FILE`에 이 경로를 설정할 수 있습니다.

## 문서 안내

프론트엔드 연동은 **FE_API_GUIDE → OPENAPI**, 개발 인계는 **BACKEND_ARCHITECTURE → IMPLEMENTATION_PLAN → OPEN_ISSUES** 순서로 읽으면 됩니다.

| 문서 | 내용 |
| --- | --- |
| [FE_API_GUIDE](docs/FE_API_GUIDE.md) | 프론트엔드용 API·액션·인증·오류·Job 상태 안내 |
| [OPENAPI](docs/OPENAPI.md) | 실행 방법, 체인 설정, 쓰기 조건 및 API 개요 |
| [BACKEND_ARCHITECTURE](docs/BACKEND_ARCHITECTURE.md) | 단일 FastAPI 구조와 모듈별 책임 |
| [IMPLEMENTATION_PLAN](docs/IMPLEMENTATION_PLAN.md) | 개발 순서와 단계별 완료 기준 |
| [OPEN_ISSUES](docs/OPEN_ISSUES.md) | 미해결 정책·운영 결정 및 검증 과제 |
| [PHASE3_VERIFICATION](docs/PHASE3_VERIFICATION.md) | 기존 3단계 검증 기록과 미검증 범위 |
| [PHASE4_READ_API_REPORT](docs/PHASE4_READ_API_REPORT.md) | Phase 4-1 조회 API·스키마·권한·검증 결과와 Phase 4-2 작업 |
| [PHASE4_GOVERNANCE_PAYMENT_REPORT](docs/PHASE4_GOVERNANCE_PAYMENT_REPORT.md) | Phase 4-2 거버넌스·지급 실행 흐름, 이력·감사와 검증 결과 |
| [PHASE4_SETTLEMENT_REPORT](docs/PHASE4_SETTLEMENT_REPORT.md) | Phase 4-3 정산·전환·지급 연결, migration 및 검증 범위 |
| [PHASE4_VOUCHER_SUPPORT_REPORT](docs/PHASE4_VOUCHER_SUPPORT_REPORT.md) | Phase 4-4 지원금·바우처 업무와 재검증 이력 |
| [PHASE4_FINAL_INTEGRATION_REPORT](docs/PHASE4_FINAL_INTEGRATION_REPORT.md) | 최신 PostgreSQL·공개장부·장면0~6·FE 통합 및 배포 차단 사항 |
| [CONTRACT_EVM_VERIFICATION](docs/CONTRACT_EVM_VERIFICATION.md) | 독립 Foundry·Anvil 실행 검증 및 실제 범위 |
| [POSTGRES_VERIFICATION](docs/POSTGRES_VERIFICATION.md) | Railway PostgreSQL 연결·스키마·동시성 검증 결과와 재현 방법 |
| [CONTRACT_INTERFACE_AUDIT](docs/CONTRACT_INTERFACE_AUDIT.md) | 컨트랙트 인터페이스 검토 |
| [REQUIREMENTS_TRACEABILITY](docs/REQUIREMENTS_TRACEABILITY.md) | 요구사항과 컨트랙트·백엔드 대응 관계 |
| [API_CONTRACT_DRAFT](docs/API_CONTRACT_DRAFT.md) | 후속 API 설계 초안 |
| [DB_SCHEMA_DRAFT](docs/DB_SCHEMA_DRAFT.md) | 현재 DB 모델 설명과 확장 설계 초안 |

문서에는 과거 상태와 설계 초안이 포함되어 있습니다. 현재 API는 실행 중인 OpenAPI와 소스코드, 컨트랙트 함수·이벤트·권한은 실제 Solidity와 ABI를 기준으로 확인합니다.
