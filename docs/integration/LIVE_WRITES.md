# 실연동 시연

PC의 **운영자 → 실연동 시연** (`/operator?mode=real`) 또는 모바일 Real 화면의 **실연동 시연** (`/live-demo`)을 연다. 역할 선택은 시연 전용이다. 해당 Next 서버에 접속할 수 있는 사람은 등록된 역할을 모두 선택할 수 있으므로, 접근이 제한된 시연 호스트에서 사용한다. 화면의 **기관 역할 모의 승인**과 입금 근거는 시연용이며, 성공한 Job의 거래와 잔액은 설정한 체인에서 확인한다.

## 실행 환경

| 프로세스 | 변수 | 값 또는 형식 |
|---|---|---|
| 백엔드 | `CHAIN_ID`, `CHAIN_RPC_URL` | `91342`, 운영자가 선택한 GIWA Sepolia RPC URL. 로컬 검증은 같은 체인 ID의 독립 Anvil RPC를 사용한다. |
| 백엔드 | `CHAIN_DEPLOYMENT_FILE` | 서비스가 읽을 수 있는 승인된 배포 매니페스트의 절대 경로. GIWA 시연에는 `contracts/deployments/giwa-sepolia-grant-integration.json`의 사본을 사용하고, 사본의 최상위 `writeEnabled`를 `true`로 지정한다. |
| 백엔드 | `CHAIN_WRITES_ENABLED`, `CHAIN_WRITE_CONFIRMATION` | `true`, `I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES`. 매니페스트 승인과 함께 쓰기를 제어한다. |
| 백엔드 | `ROLE_SIGNER_PRIVATE_KEYS_JSON` | `{"representative":"<비밀>","platform":"<비밀>","bankH":"<비밀>","owner1":"<비밀>","owner2":"<비밀>","operator":"<비밀>"}` 형식의 역할별 키. 매니페스트 주소와 일치하는 키를 런타임 환경변수에만 주입한다. 반복 시연에 `operator` 키가 필요하다. |
| 백엔드 | `TRANSACTION_ENCRYPTION_KEY` | Fernet 키. 프로젝트 가상환경의 `Fernet.generate_key()`로 생성해 시크릿 저장소에 넣고, 재시작과 복구 후에도 같은 키를 사용한다. |
| 백엔드 | `AUTH_TOKEN_HASHES_JSON` | SHA-256 소문자 hex를 키로, `{ "user_id": "demo-owner1", "roles": ["owner1"], "building_ids": ["building-1"] }` 형태의 principal을 값으로 사용한다. |
| 백엔드 | `DATABASE_URL` | 지속 PostgreSQL URL. Job, 서명 암호문, nonce, 정산 및 감사 기록을 저장한다. SQLite나 임시 DB로 교체하면 쓰기 게이트 또는 재시도 시 상태 복구가 실패한다. 승인된 DB에 `alembic upgrade head`를 한 번 적용하고 `/ready`가 200인지 확인한다. |
| 백엔드 | `LEDGER_BUILDING_ID`, `CHAIN_CONFIRMATIONS`, `CORS_ORIGINS` | `building-1`, 기본 `1`, 필요 시 PC·모바일의 정확한 origin을 쉼표로 구분해 지정한다. 시연 요청은 동일 출처의 Next 프록시를 통하므로 이 요청에는 브라우저 CORS가 적용되지 않는다. PC의 기존 직접 공개장부 조회에는 대상 origin을 허용한다. |
| 두 Next 서버 | `HANARO_API_BASE_URL`, `HANARO_BUILDING_ID` | 예를 들어 `https://<백엔드 호스트>`, `building-1`. 프록시는 HTTPS를 사용하고 루프백에 한해 HTTP를 허용한다. |
| 두 Next 서버 | `HANARO_LOCAL_MODE` | 로컬 검증 전용. 공개 시연 호스트에서는 미설정 |
| 두 Next 서버 | `HANARO_SITE_PASSWORD` | 시연 사이트의 HTTP Basic 비밀번호. 서버 런타임 시크릿으로 등록한다. |
| 두 Next 서버 | `HANARO_DEMO_TOKENS_JSON` | `{"representative":"<비밀>","platform":"<비밀>","bankH":"<비밀>"}` 형식의 역할별 원문 토큰. 전체 시연 역할을 등록한다. 값은 고유한 16자 이상의 Bearer 문자열이며 서버 런타임 시크릿에만 등록한다. |

시연에 `representative`, `platform`, `bankH`, `owner1`, `owner2`가 필요하다. 다음 달 이동에는 `operator`가 필요하다. `bankA`, `owner3`~`owner8`, `district`도 역할 목록에 표시할 수 있다. 역할당 별도 토큰과 principal을 사용한다. 브라우저는 역할명만 보내며, 백엔드는 프록시가 붙인 Bearer의 해시와 principal의 건물·역할을 검증한다. 두 Next 서버에 값을 같은 방식으로 등록하며 `NEXT_PUBLIC_*`, URL, 브라우저 저장소에 시크릿을 넣지 않는다.

### Supabase 연결

`alembic upgrade head`에는 직접 연결 또는 Session pooler(포트 5432)를 사용한다. 런타임에서 Transaction pooler(포트 6543)를 사용하면 트랜잭션이 끝날 때 서버 세션이 바뀔 수 있다. 세션 설정이나 임시 테이블을 여러 트랜잭션에서 공유해야 하는 작업에는 직접 연결 또는 Session pooler를 사용한다.

공유 Transaction pooler(Supavisor)에서는 서버 측 prepared statement를 사용할 수 없고, 전용 풀러(PgBouncer)의 지원 여부는 버전과 설정에 따라 달라진다. 백엔드와 Alembic은 Supabase 대시보드 Connect에 표시되는 표준 Transaction pooler 주소(`*.pooler.supabase.com:6543`, `db.*.supabase.co:6543`)에 psycopg의 `prepare_threshold=None`을 자동으로 적용한다. [Supabase 연결 방식](https://supabase.com/docs/guides/database/connecting-to-postgres) · [psycopg의 풀러 호환 조건](https://www.psycopg.org/psycopg3/docs/advanced/prepare.html#using-prepared-statements-with-pgbouncer)

### 역할 토큰과 해시 생성

아래 명령은 현재 사용자만 접근 가능한 임시 디렉터리에 두 JSON을 만든다. 값을 터미널에 출력하지 않고 각 호스트의 시크릿 등록에 사용한 뒤 임시 파일을 지운다. 서명 키는 이 과정에서 생성하거나 저장하지 않는다.

```sh
umask 077
HANARO_DEMO_CONFIG_DIR=$(mktemp -d)
python3 - "$HANARO_DEMO_CONFIG_DIR" <<'PY'
import hashlib
import json
from pathlib import Path
import secrets
import sys

directory = Path(sys.argv[1])
roles = ('representative', 'platform', 'bankH', 'bankA', 'owner1', 'owner2', 'district', 'operator')
tokens = {role: secrets.token_urlsafe(32) for role in roles}
principals = {
    hashlib.sha256(token.encode()).hexdigest(): {
        'user_id': f'demo-{role}', 'roles': [role], 'building_ids': ['building-1'],
    }
    for role, token in tokens.items()
}
for name, data in (('HANARO_DEMO_TOKENS_JSON', tokens), ('AUTH_TOKEN_HASHES_JSON', principals)):
    (directory / name).write_text(json.dumps(data), encoding='utf-8')
PY
```

`TRANSACTION_ENCRYPTION_KEY` 역시 프로젝트 Python의 `from cryptography.fernet import Fernet`과 `Fernet.generate_key()`를 사용해 별도로 생성한다. 시크릿을 등록한 상태에서 PC와 모바일은 `npm run build`와 `npm run start`, 백엔드는 `python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1`로 실행할 수 있다. PC의 기존 공개장부를 위한 `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_BUILDING_ID`, `NEXT_PUBLIC_HANARO_MODE`는 빌드 시 설정한다. `/ready` 확인, 역할 목록 확인, RPC의 체인 ID와 매니페스트 주소 확인 후 시연을 시작한다.

Next는 요청마다 서버에서 인증과 프록시를 처리하므로 Node 서버리스 함수에도 올릴 수 있다. 두 앱을 빌드할 때 `frontend/shared/`가 빌드 컨텍스트에 포함되어야 한다. 프록시는 업스트림 요청당 최대 60초를 사용한다. 역방향 프록시를 쓰면 브라우저의 `Host`를 보존하고, TLS 종료 시 신뢰할 수 있는 프록시가 `X-Forwarded-Proto`를 덮어쓴다. 백엔드는 서명·전송을 HTTP dispatch에서 처리하고 Job 조회에서 영수증을 갱신한다. 별도 상주 큐 워커는 필요 없으며, 시연에서는 콜드 스타트와 타임아웃을 줄이기 위해 상시 실행 ASGI 프로세스를 권장한다. 서버리스 ASGI를 쓰려면 각 요청에 매니페스트·ABI와 안정적인 RPC 및 지속 PostgreSQL 연결을 제공하고 요청 제한 시간을 검증한다. 기존 백엔드 컨테이너 이미지를 쓸 때 승인된 매니페스트 사본은 런타임 경로에 별도로 제공한다.

## 시연 순서

각 단계에서 해당 역할을 선택하고 버튼을 누른다. 앞 단계의 영수증 상태가 `CONFIRMED`가 되면 다음 단계로 진행한다.

| 단계 | 선택할 역할 | 화면에서 수행할 작업 |
|---|---|---|
| 1 | 건물 대표 | 청소비 정책을 제안하고 주민 합의 결과를 등록한다. 두 거래 해시가 나온다. |
| 2 | 플랫폼 | 주차수익 160,000원을 현재 시연 월에 새 정산 ID로 제출한다. |
| 3 | 은행 H | 93,120원 입금 근거를 시연용 DB에 기록한 뒤 건물 몫을 예금토큰으로 전환한다. 거래 해시는 전환에서 나온다. |
| 4 | 건물 대표 | 은행 B 등록 업체에 청소비 80,000원을 요청한다. 먼저 **미등록 업체 요청 거절 확인**을 누르면 사전 거절과 `UNREGISTERED_RECIPIENT`를 볼 수 있다. |
| 5 | 주민 1, 주민 2 | 주민 1로 용역을 확인하고 첫 승인을 한다. 주민 2로 바꿔 두 번째 승인을 한다. |
| 6 | 은행 H | 지급을 실행한다. 성공 시 같은 영수증에서 은행 H 예금토큰 소각, 은행 간 결제, 은행 B 예금토큰 발행을 확인한다. 건물 잔액은 80,000원 줄고 업체 잔액은 80,000원 늘어난다. |

각 확정 Job에 거래 해시와 GIWA Sepolia 탐색기 링크가 표시된다. 로컬 검증 해시는 로컬 Anvil에서 발행된다. 첫 시연에서 빈 배포의 전환 직후 건물 잔액은 93,120원, 지급 후 건물 잔액은 13,120원, 업체 잔액은 80,000원이다.

## 반복과 복구

- 완료 후 **새 정산 ID로 다시 시연**을 누른다. 새 화면에서 시작해도 새 정산 ID가 생성된다. 같은 배포·같은 월에 한도를 사용했다면 단계 2 전에 역할을 **시연 운영자**로 바꾸고 다음 달로 이동한다. `DemoClock`은 전진만 가능하다.
- 기본 로컬 배포의 은행 H 결제 유동성 500,000원은 회당 80,000원 지출 기준으로 여섯 번까지 지급할 수 있다. 이후에는 운영자가 결제 유동성을 확인하거나 새 빈 배포를 준비한다. 별도 승인된 배포 세션에서 역할 주소와 가스 잔액을 준비하고 `contracts/`에서 `python3 tools/local_kit.py deploy --name <고유 이름>`을 실행한다. 생성한 매니페스트의 승인 사본, 그 배포의 signer 환경변수, 전용 PostgreSQL을 함께 준비한다. [테스트넷 배포 절차](../../contracts/docs/INTERFACE.md#직접-띄우기)
- `CHAIN_WRITES_DISABLED` 또는 `READ_ONLY_MODE`이면 환경변수, 매니페스트의 `writeEnabled`, PostgreSQL URL, Fernet 키를 확인한다. `ROLE_FORBIDDEN`이면 화면 역할과 백엔드 principal 및 signer 주소를 확인한다. `PRECHECK_FAILED`는 사전 거절이며 해시가 비어 있다. `REVERTED`는 영수증의 `status 0`과 해시를 확인한다.
- 응답이 끊기거나 서명·전송 상태가 남으면 같은 탭에서 **같은 Job 다시 확인**을 사용한다. 새로고침했다면 같은 역할을 다시 선택한다. 애매한 제출 상태는 Job의 해시와 영수증을 확인하고 해당 Job을 재개한다. 새 정산 ID로 같은 업무를 다시 제출하면 이중 지급 판단에 영향을 줄 수 있다. 창을 닫아 화면 진행 상태가 사라졌다면 백엔드의 기존 Job과 정산 기록을 먼저 확인한다.

## 로컬 검증

`scripts/check-all.sh`로 계약, 백엔드, 두 앱 테스트와 프로덕션 빌드를 준비한다. PostgreSQL의 `initdb`와 `pg_ctl`, Foundry의 `anvil`·`cast`·`forge`, Node 22.18 이상, Chromium 또는 Chrome이 필요하다. 기존 브라우저 검증 도구 설치 위치를 사용한다.

```sh
npm install --prefix .frontend-verification --no-save --package-lock=false playwright@1.58.2
HANARO_CHROME_PATH="/path/to/chrome" node tools/live_writes_browser.mjs
```

Playwright 관리 Chromium이 설치되어 있으면 `HANARO_CHROME_PATH`를 생략할 수 있다. 검증 스크립트는 루프백 Anvil과 임시 PostgreSQL을 직접 시작하고, `local_kit.py`로 빈 배포를 생성한다. 두 Next 서버는 `HANARO_LOCAL_MODE`를 켜고 루프백 백엔드에 연결한다. 두 앱에서 쓰기 비활성 및 역할 오용 거절을 검사하고, 같은 배포에서 PC 시연과 모바일 재시연을 끝까지 수행한다. 각 단계 스크린샷과 영수증 해시 목록을 `.frontend-verification/live-writes/`에 남긴다.

호스트에서 PostgreSQL 서버나 Chromium을 실행하기 어려우면, 호스트 네트워크를 지원하는 Docker에서 `HANARO_LIVE_DOCKER=1 node tools/live_writes_browser.mjs`를 사용한다. 이 경우 `postgres:16-alpine`, `mcr.microsoft.com/playwright:v1.58.2-noble` 이미지와 호스트의 `pg_isready`가 필요하다.

이번 실행에서는 PC 지급 후 건물 13,120원·업체 80,000원, 같은 배포의 모바일 재시연 후 건물 26,240원·업체 160,000원을 확인했다. [단계별 거래 해시와 스크린샷 목록](verification/live-writes/results.json) · [PC 지급 완료](verification/live-writes/pc-balances.png) · [모바일 지급 완료](verification/live-writes/mobile-balances.png)
