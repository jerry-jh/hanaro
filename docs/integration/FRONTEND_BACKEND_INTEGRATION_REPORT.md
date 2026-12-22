# FE-1·FE-2 프론트·백엔드 통합 보고서

이 문서는 원본 `backend:integrated`의 `327fc9e`에서 보존한 기록이다. 본문의 폴더명과 실측 결과는 당시 작업공간 기준이다. [all-in-one 실행 안내](../../README.md) · [프런트 테스트 실행 안내](FRONTEND_TEST_RUNBOOK.md)

2026-11-21 KST. 구현 브랜치 `frontend-fe1-fe2-readonly`, 최초 공유 브랜치 `intergrated`, 현재 로컬 `hanaro/` 구조를 반영한 브랜치는 **`integrated`**다. 백엔드 소스·문서·테스트는 `back/`, 계약은 `contracts-main/`, 프론트 실행 앱은 각각 기존 `apps` 경로를 유지한다. 모바일·PC 프로젝트를 각각 유지하고 공개 읽기 통합, 계약 타입, 안전한 미준비 상태, 로컬 Job 흐름을 구현했다. 프론트 담당자 실행 방법은 [테스트 실행 안내](FRONTEND_TEST_RUNBOOK.md)를 따른다. 운영 배포·인증 성공·정산 성공·GIWA 쓰기 E2E 완료 보고가 아니다.

## 구현 결과

컨트랙트 결과 반영: PC Mock 상단 **컨트랙트 검증 결과**에서 2026-11-20 저장 증거를 재현한다 (`?mode=mock&results=contract`). 원본은 `back/docs/verification/phase5_voucher_evm_evidence.json`이며, `tools/generate_contract_results.py`가 현재 컨트랙트·ABI 등 23개 입력 파일의 SHA-256 일치와 재원 대사를 확인한 뒤 안전한 표시 필드만 추출한다. Foundry200/Contract Python kit23/Backend Python196/Local PostgreSQL26 통과는 당시 기록이다. 현재 테스트를 새로 실행한 수치나 GIWA 쓰기 성공으로 표시하지 않는다. H→B80,000/A→C100,000/A→D20,000, 건물 인센티브20,000 반납과 구청 미배정 예산360,000 반납을 구분한다. REVERTED receipt=0에도 업무 Ready·자금 불변인 검증을 함께 표시한다. 원본 주소·증빙·감사 JSON·TX 링크는 번들에 포함하지 않는다. 기존 목업·Real 조회는 별도 유지한다.

후속 UI 반영: PC 하단은 `GIWA Sepolia · Real · 공개장부 실연동 / 보호 업무 인증 준비 중`으로 정리했다. 프론트의 한국어 표시 용어는 운영보전금으로 통일하고 API의 voucher 식별자는 유지했다. PC 상단 테스트 버튼은 명시적으로 기존 목업에 진입하며 `mode=mock/real`로 전환한다. 기관 전환 시 모드를 보존하고 Mock transport의 외부 API 호출을 차단한다. 모드·저장 결과 대사 테스트를 포함한 PC 총17개와 버튼·결과 보기 브라우저 검증7건은 `pc-test.log`, `pc-test-mode-browser.json`에 기록한다.

- 모바일은 기존 Next catch-all 서버 프록시를 유지한다. 브라우저 → `/api/hanaro/v1/ledger/building-1?view=public` → Railway. 공개 초기 조회는 보호된 policy/actions와 분리되어 인증 없이 잔액을 표시한다. 103/104의 기존 프레임·탭·카드 CSS를 재사용하고 102 Preview 파일은 수정하지 않았다.
- PC는 `api.ts`·stores·기존 shell을 유지한다. shell에 독립 공개장부 카드를 두어 기관 업무의 인증/스키마/미지원 오류가 공개 잔액을 숨기지 않게 했다. `setAccessTokenProvider`가 없으면 보호 요청을 로컬 401로 거부한다. 익명 공개 요청에는 provider·Authorization을 사용하지 않는다.
- 실제 API의 0원을 그대로 표시한다. 세 재원과 프로그램 전체 미배정 예산을 구분하며 DB 정산 기록으로 chain 잔액을 채우지 않는다. 공개 표시는 선택된 필드만 사용하여 원시 JSON·지갑 주소·원문 증빙·내부 감사 정보를 추가 노출하지 않는다.
- `source`, chain ID, block number, 제한된 event_window와 전체 이력이 아니라는 설명을 표시한다. malformed 응답, 잘못된 chain/building/audience, 누락·중복 재원, 음수·안전하지 않은 정수는 오류다.
- 모바일/PC 모두 Mock과 Real을 구분한다. Real 실패 시 fixture로 바꾸지 않는다. 정책·주민 합의·지원금 상세는 인증 준비 중이며, 세대별 관리비 감액·혜택 계산 API가 없어 임의 세대별 금액을 생성하지 않는다.
- 배포 OpenAPI로 전체 wire 타입을 생성하고 실제 공개 응답을 TS satisfies로 검사한다. PC는 support/policy/payment/ledger에 표시 모델 adapter를 추가했다. 정산 legacy 표시 모델은 스키마/인증 인수 전 사용하지 않는다.

## 5은행·시연 정책

은행 H가 주차수익 전환·지급을 담당하고 A는 지원금 발행·지급을 담당한다. 기존 bank-a 화면을 공통 `components/bank/page.tsx`로 재사용하여 bank-h route를 추가했다. H에는 지원금 발행 task가 없고 A에는 정산 전환 task가 없으며 지급 목록도 payment_source로 나눈다. C/D는 수취 역할 타입과 비활성 기관 항목만 두고 전용 업무 화면을 만들지 않았다.

최신 로컬 예상 fixture는 매출160,000 / PG4,800 / 순액155,200 / 건물93,120 / 운영사62,080, H→B 청소80,000 후 주차수익13,120이다. 운영보전금100,000·인센티브40,000 발행, A→C 도색100,000, A→D 조명20,000, 잔여 인센티브20,000 만료 반납 후 두 바우처 잔액은0이다. 이 값은 API fallback에 사용하지 않는다.

기존 다건 기관 Demo와 102/103/104 시연 시안은 보존했다. 구형 도색120,000 단일 지급과 최신 목적별 분리 지급은 다른 시나리오다. 모바일 최신 모드는 `?mode=mock&resident=104&scenario=latest`, PC는 Mock build의 `?scenario=latest`로 선택하며 기존 다건 업무 본문과 최신 readout을 동시에 표시하지 않는다. 기존 시연영상 시안은 일반 Mock/preview 경로에 남아 있다. 최신 readout은 예상값 표시이며 체인 거래 재현 기능이 아니다.

대표 합의 `representative_reported_agreement`는 대표 보고 yes_count만 표시한다. PC adapter와 운영자 카드, 모바일 집계에서 개별 반대·미투표를 생성하지 않는다. 기존 Preview의 개별 투표 예시는 Mock임을 구분한다.

## 인증·CORS·스키마

모바일 `gateway.ts`에는 수동 후보 토큰을 `/v1/actions`로 검증한 뒤 `hanaro_access` 쿠키에 넣는 구현이 있었다. HttpOnly / SameSite=Strict / HTTPS Secure / Path=/api/hanaro / Max-Age=3600이며 DELETE로 제거한다. 로그인 발급·사용자 식별·회수·갱신·역할 연결은 구현되지 않았다. 공개 화면에서 토큰 입력 폼을 제거했고 공유 관리자 토큰을 넣지 않았다. localToken은 앞뒤 양쪽 loopback에서만 동작한다.

PC `setAccessTokenProvider()`는 모듈 메모리의 콜백만 저장한다. 현재 호출하는 로그인 구현은 없다. 원본 토큰을 localStorage·sessionStorage·환경변수에 저장하지 않는다. 기존 브라우저 저장소는 Mock 상태·기관 선택·업무 키/ID용이다. FE-3에서 개별 주체 인증 공급, 만료·로그아웃·갱신, 서버 권한 인수를 결정해야 한다.

모바일 서버→Railway 조회에는 브라우저 CORS가 적용되지 않는다. PC는 브라우저→Railway 직접 조회여서 실제 배포 Origin의 허용이 필요하다. 이번에는 Origin을 추측해 등록하지 않았으며 브라우저 fixture 가로채기는 실제 Vercel CORS 성공의 증거가 아니다. PC public GET은 Bearer가 없어도 응답의 CORS 허용이 필요하다.

운영 revision0002 기준을 유지하고 migration0003을 적용하지 않았다. 정산 조회/입금확인·Job 기록 의존 기능은 SCHEMA_NOT_READY 또는 명시 Demo 상태다. 배포 health.ready=true는 스키마 준비 보증이 아니다. `/ready` 404는 로컬 개선이 미배포라는 기존 결과와 일치한다.

배포 OpenAPI와 로컬 schema 모두 입금확인 `actor_role`를 bankA Literal로 정의하지만, 실제 5은행 권한·주차수익 역할은 H다. wire 타입을 임의로 bankH로 바꾸지 않았다. 백엔드 응답 메타데이터 수정·배포는 후속 검토 사항이다.

## Job 준비 및 실행 경계

CREATED / SIGNED / SUBMITTED / SUBMISSION_UNKNOWN / PRECHECK_FAILED / REVERTED / CONFIRMED 타입과 서로 다른 UI 문구를 준비했다. CONFIRMED는 거래 확정이며 Paid/Issued/Converted 업무 GET과 다르다고 표시한다. PC 공통 Job 실행기는 주입 가능한 `job-flow.ts`로 격리하고 대기 횟수를 제한했다. UNKNOWN은 성공·실패로 바꾸거나 자동 완료하지 않는다.

PC useJobs는 같은 업무의 Idempotency-Key를 보존하고 runAction은 같은 키의 fingerprint/Job ID를 보존한다. dispatch 응답 유실 시 같은 Job을 재조회한다. 모바일 기존 vote attempt도 동일 키/Job ID를 sessionStorage에 보존하는 fixture 검증을 유지한다. PC의 키/ID 복구는 현재 탭 실행 수명 내이며 새로고침·로그인 변경·중복 탭의 영속 복구는 FE-4 인수 항목이다.

운영 POST/dispatch 및 Job GET은 전송하지 않았다. 모바일 gateway는 운영 경로에서 둘 다 차단하며 fixtureWrites는 코드에서 직접 주입하고 양쪽 loopback을 확인한 격리 테스트에만 허용한다. PC http transport는 모든 POST와 `/v1/jobs/*` GET을 fetch 전에 거부하고 Real runAction도 거부한다. Real 업무 버튼은 backend writes flag와 관계없이 비활성이다.

## 변경 파일

| 영역 | 파일 (앱 루트 상대 경로) |
|---|---|
| 모바일 읽기·프록시 | `src/lib/hanaro/client.ts`, `gateway.ts`, `model.ts`, `public-ledger.ts`, `contract.ts`, `contract-fixture.ts`, `public-ledger.fixture.json` |
| 모바일 화면·시나리오 | `src/app/page.tsx`, `src/components/resident-demo.tsx`, `resident-live.tsx`, `latest-scenario.tsx`, `src/lib/hanaro/scenario.ts` |
| 모바일 검증·설정 | `src/lib/hanaro/gateway.test.mjs`, `public-ledger.test.mjs`, `.env.example`, `docs/backend-integration.md` |
| PC 읽기·계약 | `src/lib/api.ts`, `readonly.ts`, `read-adapters.ts`, `public-ledger.ts`, `contract.ts`, `contract-fixture.ts`, `public-ledger.fixture.json` |
| PC Job·기관 상태 | `src/lib/job-flow.ts`, `jobs.ts`, `orgs.ts`, `interbank.ts`, `scenario.ts`, `store.tsx`, `bank-store.tsx`, `miyuol-store.tsx`, `operator-store.tsx` |
| PC 화면 | `src/app/bank-a/page.tsx`, `bank-h/page.tsx`, `src/components/bank/page.tsx`, `Work.tsx`, `Lookup.tsx`, `src/components/public-ledger.tsx`, `latest-scenario.tsx`, `shell.tsx`, `common.tsx`, `operator/Dashboard.tsx`, `views/DashboardView.tsx`, `views/VoucherView.tsx`, `payments/parts.tsx`, `payments/Bok.tsx`, `payments/BankB.tsx` |
| PC 검증·설정 | `src/lib/readonly.test.mjs`, `read-adapters.test.mjs`, `package.json` (확인 후 typecheck/test 추가), `.env.example` |
| 공통 산출물 | 이 문서·API 매핑·배포 체크리스트, `tools/generate_frontend_contract.py`, `check_frontends.py`, `frontend_browser_smoke.mjs`, `docs/verification`의 공개 캡처·로컬 로그·스크린샷 |

초기 Git 상태는 루트 백엔드 파일들이 삭제되고 `back/`, 두 프론트 디렉터리가 미추적으로 존재하는 상태였다. 사용자 이동/삭제를 복원하거나 함께 staging하지 않았다. GitHub 공유 시 확인한 브랜치 기반 HEAD는500730b이며, Railway 배포 기준49cae6f와 구분한다. 초기 구현 단계에는 commit/push를 하지 않았고, 이후 사용자의 요청으로 `intergrated`에 프론트·문서·선별된 검증 자료를 공유한다. 루트 백엔드·contracts-main의 기존 Git 내용은 유지하고 main은 변경하지 않는다. CSS·Solidity·ABI·manifest·백엔드 금융 로직·운영 설정을 변경하지 않았다.

## 검증 증거와 한계

| 구분 | 방법·결과 |
|---|---|
| 로컬 의존성 | 각 앱의 기존 lockfile로 npm ci 성공. 설치 첫 시도는 제한된 캐시 ENOTCACHED, 허용된 네트워크 재시도로 해결 |
| 환경 | Windows / Node22.17.0 / npm10.9.2. 모바일 engines는 >=22.18.0이므로 현재 host는 하위 patch다. 원본 mobile test에는 NODE_OPTIONS=--experimental-strip-types를 사용했다. 배포 전 지원 Node에서 재검증 필요 |
| 타입·lint·production build | 두 앱에서 실행. 최종 exit code와 로그는 [local-checks.json](verification/local-checks.json) 및 해당 `*-typecheck/lint/build.log`를 정본으로 확인 |
| 단위·격리 테스트 | 모바일24개·PC10개 통과. mobile client/gateway/model/public parser·상태·시나리오, PC transport guard/7개 Job 상태/응답 유실/은행·분리 지급 및 wire adapter. 최종 `*-test.log` 참조 |
| 최초 Windows 격리 테스트 실패 | test runner spawn EPERM은 코드 실패가 아니며 승인된 로컬 실행으로 재실행 후 통과. 최초 PC lint effect 오류·타입 어댑터 오류는 수정 후 재검증 |
| 브라우저 Mock/fixture | Chrome headless, 390×844 모바일 및 1440×1000 PC. 외부 호출은 fixture로 가로채며 실제 금융 쓰기 없음. [기존 시안/Mock 결과](verification/browser-mock.json), [Real 화면 fixture 결과](verification/browser-real.json) |
| 실제 Railway HTTPS | 17:31 KST `/health`200, `/ready`404, `/openapi.json`200, `/v1/ledger/building-1?view=public`200. chain91342/block41904799, 잔액0/0/0, entries0. [증거](verification/https-smoke.json) |
| 실제 모바일 프록시→Railway | 18:12 KST localhost Next `/api/hanaro/v1/ledger/building-1?view=public` → Railway HTTPS GET200. chain91342/block41907218, 잔액0/0/0, entries0. [프록시 실측](verification/mobile-proxy-https-smoke.json) |
| 실행하지 않은 검증 | 보호 API 성공, 운영 DB 직접 조회·migration、GIWA 쓰기、운영 POST/dispatch/Job polling、실제 Vercel CORS、배포/푸시 |

최종 Real 브라우저 fixture 검증19건과 이전 Mock 화면 검증15건이 통과했고 pageerror는 없었다. 스크린샷은 현재 렌더 확인이며 원본 영상과 pixel diff 검증은 아니다. 보호 기능의 정상 200과 실제 브라우저의 Railway CORS는 완료로 간주하지 않는다. 전체 화면별 미지원 범위는 [매핑](FRONTEND_API_MAPPING.md), 후속 차단 사항은 [체크리스트](FRONTEND_DEPLOYMENT_CHECKLIST.md)에 있다.
