# 하나로

하나로는 건물의 주차 수익과 조건부 지원금으로 공용 비용을 지급하고, 주민과 기관이 공개장부에서 그 흐름을 확인하는 모의 시연입니다. 실제 예금이나 결제에 사용하지 않습니다.

## 구조

```text
hanaro-all-in-one/
├── contracts/                Solidity 계약, ABI, GIWA 배포 및 증거
├── backend/                  FastAPI, 장부 조회, ABI·배포 연결
├── frontend/
│   ├── apps/console/         기관용 PC 콘솔
│   └── apps/frontend-v2/     주민용 모바일 화면
├── docs/integration/         연동 보고서, 실행 안내, 검증 자료
├── tools/                    프런트 검증·타입 생성 도구
├── scripts/                  통합 검사와 원본 동기화
├── sync/upstream.json        마지막으로 가져온 원본 커밋
└── .github/workflows/        CI와 원본 동기화 PR
```

두 프런트의 Real 모드는 FastAPI의 `GET /v1/ledger/building-1?view=public`을 조회합니다. PC는 API를 직접 호출하고 모바일은 같은 출처의 Next.js 서버를 경유합니다. 백엔드는 `contracts/abi/`의 ABI와 `contracts/deployments/`의 배포 정보를 사용해 GIWA Sepolia의 잔액과 이벤트를 읽습니다. Mock 모드에서는 예시 데이터로 화면을 시연합니다.

[GIWA 거래 증거](contracts/docs/EVIDENCE.md) · [Grant 전환 및 공개 API 실측](docs/integration/GRANT_SWITCH.md) · [프런트·백엔드 통합 보고서](docs/integration/FRONTEND_BACKEND_INTEGRATION_REPORT.md)

## 실행

Foundry, Python 3.11, Node.js 22.18 이상과 npm을 준비합니다. 저장소 루트에서 통합 검사를 실행하면 컨트랙트, SQLite 백엔드, PC, 모바일 순서로 검사합니다.

```sh
scripts/check-all.sh
```

컨트랙트만 검사하려면 다음 명령을 실행합니다. `contracts/lib/`에 Foundry 의존 파일이 들어 있습니다.

```sh
cd contracts
forge build && forge test
forge fmt --check
python3 tools/local_kit.py check
```

백엔드는 새 SQLite DB로 로컬에서 실행할 수 있습니다. OpenAPI 문서는 [로컬 Swagger](http://127.0.0.1:8000/docs)에서 확인할 수 있습니다.

```sh
cd backend
python3.11 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
export DATABASE_URL="sqlite:///$(mktemp -d)/hanaro.sqlite"
export PYTHON_DOTENV_DISABLED=1
export CHAIN_WRITES_ENABLED=false
export CORS_ORIGINS=http://127.0.0.1:3102
python -m alembic upgrade head
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

GIWA 증거 배포의 공개장부를 읽으려면 백엔드를 시작하기 전에 `CHAIN_RPC_URL=https://sepolia-rpc.giwa.io`, `CHAIN_DEPLOYMENT_FILE=../contracts/deployments/giwa-sepolia-grant.json`, `CHAIN_PUBLIC_LEDGER_TO_BLOCK=41986275`를 추가로 설정합니다. 최초 장부 캐시 생성에는 시간이 걸릴 수 있습니다. [백엔드 설정과 테스트](backend/README.md) · [공개장부 블록 기준](docs/integration/GRANT_SWITCH.md#블록-범위와-증거-대조)

PC와 모바일은 각각 별도 터미널에서 실행합니다. 필요할 때 각 앱의 `.env.example`을 `.env.local`로 복사하면 로컬 백엔드 주소를 사용합니다.

```sh
# PC
cd frontend/apps/console
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3102
```

```sh
# 모바일
cd frontend/apps/frontend-v2
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3101
```

- PC는 [Mock 화면](http://127.0.0.1:3102/district?mode=mock)과 [Real 공개장부](http://127.0.0.1:3102/district?mode=real)를 엽니다.
- 모바일은 [Mock 화면](http://127.0.0.1:3101/?resident=104&mode=mock)과 [Real 공개장부](http://127.0.0.1:3101/?resident=104&mode=real)를 엽니다.

[프런트 테스트 실행 안내](docs/integration/FRONTEND_TEST_RUNBOOK.md)

## 원본 동기화

| 원본 | 브랜치 | 이 저장소 |
| --- | --- | --- |
| [contracts](https://github.com/INHA-HANARO-2026/contracts) | `main` | `contracts/` |
| [backend](https://github.com/INHA-HANARO-2026/backend) | `integrated` | `back/`을 분리해 `backend/`에 반영 |
| [frontend](https://github.com/INHA-HANARO-2026/frontend) | `main` | `frontend/` |

원본 세 곳에 접근할 수 있는 GitHub CLI 로그인이나 `GH_TOKEN`을 준비합니다. 작업 트리가 깨끗한 동기화 브랜치에서 먼저 들어올 커밋을 확인한 뒤 적용합니다.

```sh
scripts/sync-upstream.sh --dry-run
scripts/sync-upstream.sh
```

스크립트는 원본 커밋을 subtree로 가져오고 [동기화 상태](sync/upstream.json)를 갱신합니다. 충돌하면 원본 브랜치와 충돌 파일을 출력하고 멈춥니다. 충돌을 해결해 병합을 완료한 뒤 같은 명령을 다시 실행하면 상태를 기록할 수 있습니다.

GitHub Actions에서 수동 또는 30분 간격으로 실행합니다. 원본 세 비공개 저장소에 Contents 읽기 권한이 있는 fine-grained PAT를 `HANARO_SYNC_TOKEN`에 등록합니다. 대상 저장소는 Actions의 PR 생성 권한을 허용해야 합니다. 새 커밋을 가져오면 `sync/upstream-YYYYMMDD-HHMM` 브랜치로 검토용 PR을 열며 병합은 검토자가 합니다.

프런트의 Real 연동 커밋은 이 저장소에만 있어 원본의 후속 화면 변경과 충돌할 수 있습니다. 화면과 스타일은 원본의 최신 설계를, API와 데이터 처리는 통합 기능을 기준으로 검토합니다. 원본 반영 절차와 PR 초안은 [프런트 원본 반영](docs/integration/frontend-upstream-pr.md)에 있습니다.

## 팀

| 영역 | 담당 |
| --- | --- |
| 컨트랙트 | 박범찬 |
| 백엔드 | 김예인 |
| 프런트 | 최재현·성철 |
