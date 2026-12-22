# 주민 화면 백엔드 연동

## 현재 연결

1. 통합 저장소의 [백엔드 실행 안내](../../../../backend/README.md)에 따라 백엔드를 실행합니다.
2. 앱의 `.env.example`을 `.env.local`로 복사하고 서버 전용 `HANARO_API_BASE_URL`과 건물 ID를 설정합니다.
3. 이 앱에서 `npm run dev -- --port 3010`을 실행합니다.
4. [104호 Real 화면](http://localhost:3010/?mode=real&resident=104)을 엽니다.

브라우저 → 같은 출처의 `/api/hanaro/v1/ledger/building-1?view=public` → FastAPI → GIWA Sepolia 읽기. 공개장부는 토큰 없이 조회하며 세 재원의 체인 잔액, 조회 블록과 이벤트 범위를 표시합니다. 정책·지원금 상세·주민 합의는 인증 준비 중입니다. 세대별 감액과 혜택은 공개 응답에 포함되지 않습니다.

기존 102·103·104호 시안은 `?mode=mock` 또는 `?preview=1`로 봅니다. `?mode=mock&resident=104&scenario=latest`는 로컬 예상 시나리오를 표시합니다. Real 조회가 실패하면 오류를 표시합니다.

프록시는 운영 금융 쓰기와 Job 조회를 차단합니다. `fixtureWrites`는 `HANARO_LOCAL_MODE=1`이고 백엔드가 루프백인 격리 테스트에서 직접 주입합니다. 인증 토큰은 서버 설정이나 HttpOnly 세션에만 사용합니다. 공개 화면에 접속 코드 입력 기능이 없습니다.

아래 팀 가이드와 연동 이력은 보호 조회 및 시연 화면의 설계 근거입니다. 현재 실행 순서는 위의 절차를 따릅니다.

## 기준

- backend 저장소: https://github.com/INHA-HANARO-2026/backend
- 확인한 main: `49cae6f891c43e1abeab7fd59b1698df4a92e5ae` (2026-11-21)
- 정본: `docs/FE_API_GUIDE.md`, `app/schemas.py`, 실행 중인 `/openapi.json`.
- 통합 저장소 배포 명세: `contracts/deployments/giwa-sepolia-5bank-integration.json`.

### 2026-11-21 TEAM-GUIDE 반영

기준 문서: [contracts TEAM-GUIDE](https://github.com/INHA-HANARO-2026/contracts/blob/main/docs/TEAM-GUIDE.md), 확인한 파일 blob `70b08a6aa7dcefd87a5b8fa2752bfc9e1e6a3544`. 후속 인터페이스와 [5은행 배포 기록](https://github.com/INHA-HANARO-2026/contracts/blob/main/docs/DEPLOYMENT-5BANK.md)도 대조했다. 문서에 있는 화면 문구 제안보다 사용자가 직접 정한 UI·문구 요구를 우선한다. 102호와 기존 시안 모드는 바꾸지 않는다.

| 가이드 내용 | 프론트 처리 |
| --- | --- |
| 미실행 통합 배포와 실행 완료 증거용 배포 구분 | 현재 통합 배포를 유지한다. 증거용 배포의 금액·거래를 새 배포 응답으로 섞지 않는다. |
| H→B 주차 수익, A→C 운영보전금, A→D 과태료 인센티브 | 전환·서명·증거 검증은 백엔드가 담당한다. 프론트는 검증된 재원·용도·확인 이벤트만 표시하며 은행을 요청 본문으로 지정하지 않는다. |
| 지원금 명칭 | 실제 API 화면은 ‘지원금’, ‘운영보전금’, ‘과태료 인센티브’를 사용한다. 코드상의 voucher 키는 API 호환을 위해 유지한다. 0원으로 소비된 프로그램은 해당 지급의 재원으로 표시하지 않는다. |
| 거래 해시·탐색기 | 백엔드 receipt/Job에서 파생된 tx_hash만 사용하며 형식과 chain ID를 검사한다. 이벤트 필드에서 해시를 만들지 않는다. 사전 점검 거부는 receipt·해시를 만들지 않고 실제 실패 receipt는 링크를 유지한다. |
| 지급 사전 점검과 실제 revert | ‘사전 점검 거부’와 ‘실행 실패’를 구분한다. 서버 reason_code/error_name을 한국어로 표시하고 selector 디코딩을 프론트에 중복 구현하지 않는다. 미정 오류는 확인 필요로 표시한다. |
| 청구 hold/reject | ‘보류’·‘반려’ 기록을 자금 내역에서 확인할 수 있다. 청구 결정 자체를 지원금 수령 또는 비용 지급으로 합산하지 않는다. |
| 대표 합의 등록 | 개별 투표 수 votes와 합의 찬성 인원 yes_count를 구분한다. 상세에 찬성 가중치/전체 가중치, 정책 용도·허용 범위·월 한도·필요 승인·등록 수취인을 API 제공 범위 안에서 표시한다. |
| 계약 증빙 | 상세에 실제 제공된 컨트랙트/이벤트 이름, receipt 성공·실패, 블록 번호와 확인 수를 표시한다. 현재 장부 API가 감춘 계약 주소·기관 주소·합의 원문을 추측하거나 우회 조회하지 않는다. |

사용자가 서명키 경로를 모른다고 답하고 비워두라고 요청했다. 따라서 키·트랜잭션 암호화·쓰기용 PostgreSQL·manifest writeEnabled 설정을 추가하거나 쓰기 차단을 해제하지 않았다. 새 합의 등록·지급·발행·반납 트랜잭션은 실행하지 않는다. 팀 가이드의 은행 구청 예금 기록→발행→정확한 금액 승인→프로그램 충전은 백엔드팀이 키와 쓰기 환경을 준비한 뒤 수행해야 한다. 공개 저장소의 문서가 서명 권한을 대신하지 않는다.

검증: 서버 코드의 실제 공개 장부 및 정책 스키마에 대한 변환·표시 테스트 23개. 사전 점검 실패, 실제 실패 receipt, 보류·반려 비금융 처리, 0원 프로그램 제외, 이벤트 해시 오용 방지, 가중치 범위 검사를 포함한다. 테스트 입력은 검증용이며 실제 사용자 화면의 데이터 대체에 사용하지 않는다.

104호/103호는 UI 시안을 선택하는 값이다. 역할 선택으로 백엔드 인증 주체나 서명 권한을 바꾸지 않는다. 102호 기존 시안은 유지한다.

## 실행

1. 백엔드 README에 따라 별도 Python 가상 환경과 DB를 준비하고 `127.0.0.1:8000`에 실행한다.
2. 이 앱의 `.env.example`을 `.env.local`로 복사해 API 주소와 building ID를 설정한다.
3. `HANARO_LOCAL_MODE=1`을 설정하고, `HANARO_LOCAL_ACCESS_TOKEN`에는 백엔드의 SHA-256 `AUTH_TOKEN_HASHES_JSON`에 대응하는 로컬 읽기 토큰을 설정한다. 현재 로컬 연결은 `viewer`, `building-1`, 쓰기 비활성화이며 `.local/frontend-readonly.db`라는 별도 SQLite DB를 사용한다. 운영 PostgreSQL 및 기존 DB를 변경하지 않는다.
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
- 재원별 잔액은 `source=chain` 값만 사용한다. DB 정산 금액을 토큰 잔액으로 넣지 않는다. 확인된 혼합 지원금 지급을 재원별로 중복 합산하지 않는다.
- 혜택은 현재 DemoClock 월의 확정 지급만 대상으로 하며, owner_count로 세대당 금액을 계산한다. 수령·승인·대기·반납을 비용 감액으로 계산하지 않는다. 최근 20개 장부의 확인 범위이며 현재 API에 월별 전체 감액 집계는 없다.
- 기존 월 청구액·감액 후 청구액 API는 없으므로 해당 금액은 `—`로 표시한다. 기존 시안의 67,500/38,360을 실데이터로 섞지 않는다.
- API/RPC 오류는 오류 화면으로 표시하며 예시 금액으로 대체하지 않는다. 60초 간격의 조회는 이전 조회가 끝난 경우에만 수행한다.

## 인증 및 노출 범위

토큰은 서버 측 설정 또는 HttpOnly·SameSite=Strict 쿠키에서만 읽는다. NEXT_PUBLIC 환경 변수나 브라우저 번들에 넣지 않는다. `HANARO_LOCAL_ACCESS_TOKEN`은 `HANARO_LOCAL_MODE=1`이고 백엔드 기본 URL이 루프백일 때만 사용한다. 공개 호스트에서는 로컬 모드를 설정하지 않고, 발급받은 사용자 토큰을 접속 코드 입력으로 등록한다. HTTPS에서는 Secure 쿠키를 사용한다. 백엔드 자체에는 토큰 발급 API가 없으므로 운영 로그인 공급자는 별도 연동해야 한다.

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
