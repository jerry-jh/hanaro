# Vercel 배포

개인 Hobby 스코프에 백엔드, PC 콘솔, 모바일을 각각 생성한다. 아래 명령은 배포 세션에서 승인된 커밋과 Vercel CLI 로그인으로 실행한다. 비공개 저장소는 CLI로 소스를 업로드한다. 세 프로젝트는 서로 다른 `.vercel/` 링크를 사용한다. [Vercel CLI 배포](https://vercel.com/docs/deployments)

## 프로젝트 설정

| 프로젝트 | Vercel Root Directory | 빌드 및 런타임 |
|---|---|---|
| 백엔드 | 저장소 루트 (Root Directory 미지정) | FastAPI, Python, Fluid Compute |
| PC 콘솔 | `frontend/apps/console` | Next.js, Node.js 26.x, `npm ci`, `frontend/shared` 포함 |
| 모바일 | `frontend/apps/frontend-v2` | Next.js, Node.js 26.x, `npm ci`, `frontend/shared` 포함 |

백엔드는 `backend/app`과 같은 저장소에 있는 `contracts/abi`, `contracts/deployments`를 함수에서 읽는다. 루트의 `vercel.json`과 `main.py`를 사용해 두 경로를 같은 함수 번들에 포함한다. 최대 실행 시간은 Hobby Fluid Compute 상한인 300초다. 공개장부 콜드 조회는 기존 실측에서 7~19초가 걸렸다. Python 함수의 표준 번들 한도는 압축 해제 기준 500MB다. [Python 런타임](https://vercel.com/docs/functions/runtimes/python) · [FastAPI](https://vercel.com/docs/frameworks/backend/fastapi) · [실행 시간 한도](https://vercel.com/docs/functions/configuring-functions/duration#duration-limits)

두 Next 앱의 Root Directory는 각 앱의 lockfile을 기준으로 설치할 수 있게 지정한다. `sourceFilesOutsideRootDirectory`를 켜서 두 앱이 `frontend/shared`를 읽을 수 있게 한다. [Vercel 모노레포 FAQ](https://vercel.com/docs/monorepos/monorepo-faq#can-i-share-source-files-between-projects-are-shared-packages-supported)

저장소 루트에서 배포할 커밋을 세 디렉터리에 각각 푼다. `HANARO_VERCEL_SCOPE`에 개인 Hobby 스코프를, `HANARO_API_PROJECT`, `HANARO_PC_PROJECT`, `HANARO_MOBILE_PROJECT`에 프로젝트 이름을 지정한다.

```sh
hanaro_vercel() { npx -y vercel@66.6.0 "$@"; }

HANARO_RELEASE=$(mktemp -d)
for service in backend console mobile; do
  mkdir "$HANARO_RELEASE/$service"
  git archive HEAD | tar -x -C "$HANARO_RELEASE/$service"
done

hanaro_vercel project create "$HANARO_API_PROJECT" --scope "$HANARO_VERCEL_SCOPE"
hanaro_vercel project create "$HANARO_PC_PROJECT" --scope "$HANARO_VERCEL_SCOPE"
hanaro_vercel project create "$HANARO_MOBILE_PROJECT" --scope "$HANARO_VERCEL_SCOPE"

hanaro_vercel project update "$HANARO_API_PROJECT" --scope "$HANARO_VERCEL_SCOPE" \
  --framework fastapi --auto-detect root-directory --fluid-compute
hanaro_vercel project update "$HANARO_PC_PROJECT" --scope "$HANARO_VERCEL_SCOPE" \
  --framework nextjs --root-directory frontend/apps/console --node-version 26.x \
  --source-files-outside-root-directory
hanaro_vercel project update "$HANARO_MOBILE_PROJECT" --scope "$HANARO_VERCEL_SCOPE" \
  --framework nextjs --root-directory frontend/apps/frontend-v2 --node-version 26.x \
  --source-files-outside-root-directory

hanaro_vercel link --yes --project "$HANARO_API_PROJECT" \
  --scope "$HANARO_VERCEL_SCOPE" --cwd "$HANARO_RELEASE/backend"
hanaro_vercel link --yes --project "$HANARO_PC_PROJECT" \
  --scope "$HANARO_VERCEL_SCOPE" --cwd "$HANARO_RELEASE/console"
hanaro_vercel link --yes --project "$HANARO_MOBILE_PROJECT" \
  --scope "$HANARO_VERCEL_SCOPE" --cwd "$HANARO_RELEASE/mobile"
```

소스 업로드는 세 경우 모두 압축을 푼 저장소 루트에서 시작한다. [프로젝트 CLI](https://vercel.com/docs/cli/project) · [Node.js 런타임](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)

프런트에 접속한 사용자는 등록된 시연 역할을 선택할 수 있다. 시연 토큰을 등록하기 전에 PC·모바일의 Vercel Authentication을 **All Deployments**로 설정한다. 백엔드의 **Standard Protection**은 PC 브라우저와 두 Next 프록시가 Production 도메인에 접근할 수 있게 한다. [Vercel 배포 보호](https://vercel.com/docs/deployment-protection) · [인증 설정 API](https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication#how-to-manage-vercel-authentication-with-the-api)

```sh
printf '%s\n' '{"ssoProtection":{"deploymentType":"all_except_custom_domains"}}' |
  hanaro_vercel api "/v9/projects/$HANARO_API_PROJECT" --scope "$HANARO_VERCEL_SCOPE" \
    -X PATCH --input - --silent
for project in "$HANARO_PC_PROJECT" "$HANARO_MOBILE_PROJECT"; do
  printf '%s\n' '{"ssoProtection":{"deploymentType":"all"}}' |
    hanaro_vercel api "/v9/projects/$project" --scope "$HANARO_VERCEL_SCOPE" \
      -X PATCH --input - --silent
done
```

## 환경변수

| 이름 | 프로젝트 | 비밀 여부 | 형식 |
|---|---|---|---|
| `DATABASE_URL` | 백엔드 | 비밀 | `postgresql://<user>:<password>@<transaction-pooler>:6543/<db>?sslmode=require` |
| `CHAIN_ID` | 백엔드 | 서버 설정 | GIWA Sepolia 체인 ID 정수 |
| `CHAIN_RPC_URL` | 백엔드 | 비밀 | `https://<rpc-host>/<provider-path>` |
| `CHAIN_DEPLOYMENT_FILE` | 백엔드 | 서버 설정 | `contracts/deployments/<manifest>-vercel.local.json` |
| `CHAIN_WRITES_ENABLED` | 백엔드 | 서버 설정 | 불리언 문자열 |
| `CHAIN_WRITE_CONFIRMATION` | 백엔드 | 서버 설정 | `LIVE_WRITES.md`의 GIWA Sepolia 쓰기 확인 문자열 |
| `ROLE_SIGNER_PRIVATE_KEYS_JSON` | 백엔드 | 비밀 | `{"<role>":"<private-key>"}` 형식의 한 줄 JSON |
| `TRANSACTION_ENCRYPTION_KEY` | 백엔드 | 비밀 | Fernet 키, 배포 및 롤백에서 동일 키 유지 |
| `AUTH_TOKEN_HASHES_JSON` | 백엔드 | 비밀 | `{"<sha256-hex>":{"user_id":"<id>","roles":["<role>"],"building_ids":["<building-id>"]}}` |
| `LEDGER_BUILDING_ID` | 백엔드 | 서버 설정 | 건물 ID 문자열 |
| `CHAIN_CONFIRMATIONS` | 백엔드 | 서버 설정 | 1 이상의 정수 |
| `CHAIN_LOG_CACHE_CONFIRMATIONS` | 백엔드 | 서버 설정 | 로그 청크의 영속 저장 전 확인 여유. 선택 항목, 기본 64블록 |
| `CHAIN_PUBLIC_LEDGER_TO_BLOCK` | 백엔드 | 서버 설정 | 선택 항목. 증거 조회 종료 블록 정수. 최신 장부와 쓰기 시연에는 미설정 |
| `CORS_ORIGINS` | 백엔드 | 서버 설정 | `https://<pc-host>,https://<mobile-host>` |
| `HANARO_API_BASE_URL` | PC·모바일 | 서버 설정 | `https://<backend-host>` |
| `HANARO_BUILDING_ID` | PC·모바일 | 서버 설정 | 백엔드와 같은 건물 ID |
| `HANARO_LOCAL_MODE` | PC·모바일 | 서버 설정 | 로컬 검증 전용. Vercel에서는 미설정 |
| `HANARO_SITE_PASSWORD` | PC·모바일 | 비밀 | 시연 사이트의 HTTP Basic 비밀번호 |
| `HANARO_DEMO_TOKENS_JSON` | PC·모바일 | 비밀 | `{"<role>":"<bearer-token>"}` 형식의 한 줄 JSON |
| `NEXT_PUBLIC_API_BASE_URL` | PC | 공개 빌드 변수 | `https://<backend-host>` |
| `NEXT_PUBLIC_BUILDING_ID` | PC | 공개 빌드 변수 | 백엔드와 같은 건물 ID |
| `NEXT_PUBLIC_HANARO_MODE` | PC | 공개 빌드 변수 | `real` 또는 `mock` |

프로젝트의 연결 디렉터리에서 `hanaro_vercel env add <NAME> --environment production --sensitive`로 비밀을 등록하고, 값을 로컬 비밀 저장소에서 표준 입력으로 전달한다. 비밀 이외의 설정에는 `--no-sensitive`를 사용한다. 이미 등록된 변수를 덮어쓸 때는 `--force`를 붙인다. Preview는 별도 환경이다. `NEXT_PUBLIC_*`는 빌드에 삽입되므로 변경 후 PC를 다시 빌드해 배포한다. 시연 역할과 토큰 해시는 [실연동 시연](LIVE_WRITES.md)의 대응 관계대로 등록한다. [Vercel 환경변수 CLI](https://vercel.com/docs/cli/env)

시연 토큰을 등록하기 전에 두 Next 프로젝트에 `HANARO_SITE_PASSWORD`를 서버 시크릿으로 등록한다. 설정하면 페이지, 정적 자원, API 요청에 HTTP Basic 인증이 적용되며 사용자 이름은 임의로 입력할 수 있다. 미설정 시 이 인증은 적용되지 않는다.

## Supabase 마이그레이션

런타임은 Supabase Connect에 표시된 Transaction pooler 포트 `6543`을 쓴다. 승인된 DB의 스키마를 준비할 때는 직접 연결 또는 Session pooler 포트 `5432`의 URL을 별도로 주입한다. 배포 세션에서 저장소 루트 기준으로 한 번 실행한다. [Supabase 연결 방식](https://supabase.com/docs/guides/database/connecting-to-postgres)

```sh
(
  cd backend
  python3 -m venv .venv
  .venv/bin/python -m pip install -r requirements.txt
  export DATABASE_URL="${HANARO_MIGRATION_DATABASE_URL:?마이그레이션용 DB URL 필요}"
  PYTHON_DOTENV_DISABLED=1 .venv/bin/python -m alembic upgrade head
)
```

`HANARO_MIGRATION_DATABASE_URL`은 명령 실행 전에 세션의 비밀 저장소에서 준비한다. Alembic 적용은 이 수동 단계에서만 수행한다. `0004_resident_data`가 세대 관리비와 투표 테이블을 만들고, `0005_chain_log_cache`가 확정 로그와 읽기용 배포 검증 결과를 공유하는 테이블을 만든다.

## 배포 순서

이 릴리스에서는 아래 4단계의 `alembic upgrade head`로 `0006_job_nonce_conflict`를 2단계 백엔드 배포 전에 먼저 적용하고, 4단계에서는 `/ready`만 확인한다.

1. 쓰기 시연용으로 `contracts/deployments/giwa-sepolia-grant-integration.json`에서 최상위 `writeEnabled`가 `true`인 승인 사본을 준비한다. 이를 `$HANARO_RELEASE/backend/contracts/deployments/giwa-sepolia-grant-integration-vercel.local.json`에 두고, `CHAIN_DEPLOYMENT_FILE`에는 저장소 루트 기준 `contracts/deployments/giwa-sepolia-grant-integration-vercel.local.json`을 등록한다. `CHAIN_WRITES_ENABLED`를 켜고 signer 주소와 쓰기 확인 문자열을 설정한다. [실연동 시연](LIVE_WRITES.md) · [Python 상대 경로](https://vercel.com/docs/functions/runtimes/python#reading-relative-files)
2. 백엔드 환경변수를 등록하고 `hanaro_vercel deploy --prod --archive=tgz --cwd "$HANARO_RELEASE/backend"`를 실행한다. `hanaro_vercel inspect`에 배포 URL을 넘겨 고정 Production 도메인을 확인하고, 그 도메인에서 `/health`를 확인한다.
3. 새 백엔드 코드가 배포된 뒤 `AUTH_TOKEN_HASHES_JSON`에 `vendor`를 포함한 신규 역할의 해시, 역할 및 건물 범위를 추가하고 백엔드를 같은 명령으로 재배포한다. `vendor`가 추가되기 전 백엔드에서는 해당 역할의 토큰 구성을 파싱할 때 기동이 실패한다. [역할과 건물 지정](WIRE_ALL.md#배포-설정)
4. 바로 `alembic upgrade head`를 실행하여 `0006_job_nonce_conflict`까지 적용하고 `/ready`가 200인지 확인한다. 백엔드와 DB의 revision이 다른 동안 `/ready`는 503이므로 백엔드 배포와 마이그레이션을 같은 작업 창에서 연이어 진행한다. [Supabase 마이그레이션](#supabase-마이그레이션)
5. 두 Next 프로젝트의 `HANARO_API_BASE_URL`과 PC의 `NEXT_PUBLIC_API_BASE_URL`에 백엔드 Production URL을 등록한다. 나머지 변수도 등록하고 `hanaro_vercel deploy --prod --archive=tgz --cwd "$HANARO_RELEASE/console"`, `hanaro_vercel deploy --prod --archive=tgz --cwd "$HANARO_RELEASE/mobile"`을 실행한다. 두 프런트의 Production origin을 콤마로 연결해 백엔드 `CORS_ORIGINS`를 갱신해야 하면 백엔드를 재배포한다. origin에 경로나 끝 슬래시를 붙이지 않는다.
6. 체인 로그 캐시를 예열하고 배포 후 확인을 진행한다. 확인이 끝난 뒤 백엔드와 두 프런트의 정상 Production Deployment ID를 기록한다. [캐시 예열](#캐시-예열)

## 캐시 예열

승인된 배포 세션에서 백엔드 HTTPS origin을 `HANARO_API_BASE_URL`로 지정하고, 대상 건물의 운영자 Bearer 토큰을 비밀 저장소에서 `HANARO_WARM_OPERATOR_TOKEN`으로 주입한다. 두 값은 아래 프로세스에 전달한다. 저장소 루트에서 실행한다.

```sh
backend/.venv/bin/python backend/tools/warm_cache.py
```

이 도구는 백엔드에 `GET /v1/interbank?limit=1`을 보내 기관 목록, 세대 화면, 공개장부가 공유하는 확정 로그 청크를 Supabase에 채운다. 실행 결과는 경로와 HTTP 상태를 출력하며 200에서 종료 코드 0을 반환한다. RPC 혼잡으로 실패하면 부하가 가라앉은 뒤 다시 실행한다. 저장된 청크는 다음 실행에서 재사용된다.

## 배포 후 확인

`HANARO_API_URL`과 `HANARO_PC_URL`에는 각 Production origin을, `HANARO_BUILDING_ID`에는 대상 건물 ID를 지정한다.

```sh
curl -fsS "$HANARO_API_URL/health"
curl -fsS "$HANARO_API_URL/ready"
curl -fsS -D - -H "Origin: $HANARO_PC_URL" \
  "$HANARO_API_URL/v1/ledger/$HANARO_BUILDING_ID?view=public"
```

- `/health`에서 `database`와 `chain`이 `ok`인지 확인한다. HTTP 200과 함께 `degraded`가 응답될 수 있다. `/ready`는 HTTP 200과 `schema_status=ok`가 필요하다.
- 공개장부 응답은 HTTP 200과 `access-control-allow-origin`의 PC origin을 확인한다. PC의 Real 화면과 모바일 Real 화면에서 같은 건물의 공개 잔액과 활동을 확인한다.
- PC·모바일에서 로그아웃한 브라우저로 `/api/hanaro/demo`를 열면 Vercel 인증이 필요한지 확인한다. 로그인 후 PC `/operator?mode=real`, 모바일 `/live-demo`에서 역할 목록과 조회를 확인한다. 쓰기 검증은 승인된 시연에서 [실연동 시연](LIVE_WRITES.md) 순서대로 진행하고 Job 상태, 거래 영수증, 장부 잔액을 확인한다.

## 롤백

장애가 발생한 프로젝트의 연결 디렉터리에서 `hanaro_vercel rollback <이전-정상-Deployment-ID>`를 실행한다. Hobby에서는 바로 이전 Production 배포로 되돌릴 수 있다. 정상 배포가 더 오래된 경우 해당 커밋 및 환경변수로 다시 빌드해 배포한다. 변경한 프로젝트 환경변수도 다음 배포에 사용할 설정으로 복원한다. 롤백 후 `/ready`, 공개장부, PC·모바일 프록시를 확인한다. [Vercel 롤백 CLI](https://vercel.com/docs/cli/rollback)

Vercel 롤백의 범위는 배포다. DB 스키마와 확정된 체인 거래는 유지된다. 이전 배포의 스키마 호환성과 기존 Job에 필요한 Fernet 키를 확인하고, 응답이 끊긴 Job은 기존 Job ID와 거래 영수증으로 상태를 확인한다.
