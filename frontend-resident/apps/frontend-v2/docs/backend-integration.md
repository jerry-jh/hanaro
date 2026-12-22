# FE-1·FE-2 현재 연결 상태 — 2026-11-21

이 절이 아래 과거 연동 설명보다 우선합니다. 상세 산출물은 작업공간 루트 `docs/FRONTEND_API_MAPPING.md`, `docs/FRONTEND_BACKEND_INTEGRATION_REPORT.md`, `docs/FRONTEND_DEPLOYMENT_CHECKLIST.md`입니다.

- `HANARO_API_BASE_URL=https://hanaro-api-production.up.railway.app`는 서버 전용입니다.
- 103/104 초기 조회는 `/api/hanaro/v1/ledger/building-1?view=public` 하나입니다. 정책·지원금 상세·주민 합의는 인증 준비 중입니다.
- 102 Preview는 보존합니다. `?mode=mock` 또는 `preview=1`은 기존 시안, `?resident=104&mode=mock&scenario=latest`는 최신 H→B/A→C/A→D 로컬 예상 시나리오입니다.
- `?mode=real&resident=104`는 실모드이며 서버 주소 미설정도 503으로 표시합니다. 실패 시 Mock 대체는 없습니다.
- 세대별 관리비 감액·혜택 계산 API가 없어 세대수로 나눈 임의 금액을 표시하지 않습니다.
- 운영 쓰기와 Job GET은 프록시에서 차단합니다. `fixtureWrites`는 직접 주입한 양쪽 loopback 격리 테스트에서만 유효하고 환경변수로 켤 수 없습니다.
- 기존 HttpOnly 세션 코드가 있지만 로그인·발급·회수 기능은 없습니다. 사용자 인증이 완성되었다고 간주하지 않습니다. 접속 코드 입력 UI도 공개 조회 오류에 표시하지 않습니다.

---

아래 내용은 FE-2 이전 구현 이력이며 현재 운영 실행 지침이 아닙니다.

# 주민 화면 백엔드 연동

## 기준

- backend 저장소: https://github.com/INHA-HANARO-2026/backend
- 확인한 main: `49cae6f891c43e1abeab7fd59b1698df4a92e5ae` (2026-11-21)
- 정본: `docs/FE_API_GUIDE.md`, `app/schemas.py`, 실행 중인 `/openapi.json`.
- 현재 로컬 배포 manifest: `contracts-main/deployments/giwa-sepolia-5bank-integration.json`.

104호/103호는 UI 시안을 선택하는 값이다. 역할 선택으로 백엔드 인증 주체나 서명 권한을 바꾸지 않는다. 102호 기존 시안은 유지한다.

## 실행

1. 백엔드 README에 따라 별도 Python 가상 환경과 DB를 준비하고 `127.0.0.1:8000`에 실행한다.
2. 이 앱의 `.env.example`을 `.env.local`로 복사해 API 주소와 building ID를 설정한다.
3. 로컬 읽기 토큰을 백엔드의 SHA-256 `AUTH_TOKEN_HASHES_JSON`과 같은 주체로 설정한다. 현재 로컬 연결은 `viewer`, `building-1`, 쓰기 비활성화이며 `.local/frontend-readonly.db`라는 별도 SQLite DB를 사용한다. 운영 PostgreSQL 및 기존 DB를 변경하지 않는다.
4. 앱 폴더에서 `npm run build` 후 `npm run start -- --hostname 127.0.0.1 --port 3010`을 실행한다.
5. http://127.0.0.1:3010/?resident=104 에서 확인한다.

API 주소가 설정되면 103/104호는 실제 API를 사용하며 첫 화면 기본값은 104호다. 기존 시안은 `/?resident=104&preview=1`로 확인할 수 있다. 환경 변수를 바꾸면 앱 서버를 재시작한다.

## 데이터 경로

브라우저 → 같은 출처 `/api/hanaro/*` → FastAPI → GIWA Sepolia 읽기.

- 초기 조회: `GET /v1/actions`, `GET /v1/ledger/{building_id}?include_activity=true&limit=20`, `GET /v1/buildings/{building_id}/policy`.
- 103호는 수익금으로 충당한 관리비 감액을, 104호는 재원별 확정 지급을 합친 혜택을 표시한다. 102호는 기존 시안을 유지한다.
- `decision_method=representative_reported_agreement`는 대표 집계로 표시한다. 이 경우 `votes=0`이어도 `yes_count`가 유효하며, 개별 반대·미투표 수를 만들어내지 않는다.
- 역할별 action 목록과 `chain_writes_enabled`가 모두 허용하고 현재 안건이 투표 가능할 때만 제출 버튼을 활성화한다.
- 투표: `POST /v1/actions/vote` → 같은 Job의 `/dispatch` → 같은 Job 조회. `Idempotency-Key`를 sessionStorage에 보존하고 생성 응답 유실 시에도 같은 키로 재시도한다. 인증 토큰은 sessionStorage/localStorage에 저장하지 않는다.
- Job ID를 받은 후에는 새 Job을 만들지 않는다. CREATED/SIGNED/SUBMISSION_UNKNOWN 재개는 같은 Job을 조회하고 필요할 때만 재dispatch한다. SUBMITTED는 조회만 한다.
- `CONFIRMED` 및 `receipt_status=1` 이후에 정책·잔액을 재조회한다. PRECHECK_FAILED/REVERTED/결과 불명을 성공으로 표시하지 않는다.
- 재원별 잔액은 `source=chain` 값만 사용한다. DB 정산 금액을 토큰 잔액으로 넣지 않는다. 확인된 혼합 운영보전금 지급을 재원별로 중복 합산하지 않는다.
- 혜택은 현재 DemoClock 월의 확정 지급만 대상으로 하며, owner_count로 세대당 금액을 계산한다. 수령·승인·대기·반납을 비용 감액으로 계산하지 않는다. 최근 20개 장부의 확인 범위이며 현재 API에 월별 전체 감액 집계는 없다.
- 기존 월 청구액·감액 후 청구액 API는 없으므로 해당 금액은 `—`로 표시한다. 기존 시안의 67,500/38,360을 실데이터로 섞지 않는다.
- API/RPC 오류는 오류 화면으로 표시하며 예시 금액으로 대체하지 않는다. 60초 간격의 조회는 이전 조회가 끝난 경우에만 수행한다.

## 인증 및 노출 범위

토큰은 서버 측 설정 또는 HttpOnly·SameSite=Strict 쿠키에서만 읽는다. NEXT_PUBLIC 환경 변수나 브라우저 번들에 넣지 않는다. `HANARO_LOCAL_ACCESS_TOKEN`은 프론트와 백엔드가 **둘 다 loopback**일 때만 허용한다. 공개 호스트에서는 이 토큰을 사용하지 않고, 발급받은 사용자 토큰을 접속 코드 입력으로 등록한다. HTTPS에서는 Secure 쿠키를 사용한다. 백엔드 자체에는 토큰 발급 API가 없으므로 운영 로그인 공급자는 별도 연동해야 한다.

릴레이는 고정된 백엔드 주소와 건물의 조회, 주민 투표 및 Job 조회/dispatch만 허용한다. 은행 지급·관리자 작업·임의 URL·다른 건물로 통하는 범용 프록시가 아니다. 상태 변경 요청은 동일 출처 Origin을 요구한다.

## 로컬 확인 결과와 한계

2026-11-21 로컬 FastAPI의 actions/ledger/policy에서 HTTP 200 응답을 확인했다. 최신 통합 배포의 주차 수익·운영보전금·인센티브 잔액은 모두 0이다. 읽기는 실제 GIWA 공용 RPC를 이용한다. 과다 요청으로 HTTP 429가 발생해, 로컬의 읽기 전용 RPC relay에서 요청 간격과 재시도를 적용했다. 업무 값은 캐시하거나 조작하지 않는다.

현재 프로세스:

- 프론트: `127.0.0.1:3010`
- FastAPI: `127.0.0.1:8000`
- 요청 간격을 조절하는 읽기 전용 RPC relay: `127.0.0.1:8546` → 문서의 `https://sepolia-rpc.giwa.io`

공용 RPC를 쓰는 개발 환경에서 429가 발생하면 백엔드 가상 환경의 Python으로 이 앱의 `scripts/readonly-rpc-relay.py`를 먼저 실행한 뒤 백엔드 `.env`의 `CHAIN_RPC_URL=http://127.0.0.1:8546`을 설정한다. 이 relay는 서명·전송 메서드를 받지 않으며 토큰이나 지갑 키를 요구하지 않는다. 최초 배포 검증에는 많은 읽기 요청이 필요하므로 백엔드 장부 조회가 한 번 완료된 뒤 프론트엔드를 열면 된다. 별도의 안정적인 RPC가 있으면 이 relay 대신 해당 주소를 백엔드에 설정한다.

백엔드는 `CHAIN_WRITES_ENABLED=false`, viewer 인증으로 실행한다. 실제 투표 제출·서명·지급은 수행하지 않았다. 이를 시험하려면 백엔드에서 명시적으로 준비한 쓰기 가능 환경, 주체별 인증, PostgreSQL, 서명키 및 트랜잭션 암호화 설정이 필요하다. 프론트에서 이 설정을 우회하지 않는다.

기존 chatgpt.site는 정적 시안이다. 이번 Next.js 서버 경로를 해당 정적 파일에 넣었다고 간주하거나 자동 게시하지 않는다. 배포 API 주소 및 운영 로그인 준비 후 별도 서버 배포에서 연결한다.

## 검사

`npm test` / `npm run lint` / `npm run build`.

테스트는 실제 API 계약의 재원 분리·상태·확인 증빙, 월 범위, 안전한 정수, 인증 전달, Origin, 경로 제한, 토큰 비노출과 투표 재시도 멱등성을 검증한다. 단위 테스트는 체인 거래 성공의 증거가 아니다.
