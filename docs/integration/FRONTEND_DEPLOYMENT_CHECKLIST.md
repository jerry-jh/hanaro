# FE-3·FE-4 배포 전 인수 체크리스트

2026-11-21 KST. 이번 작업은 `frontend-fe1-fe2-readonly`의 로컬 구현·검증까지다. Vercel/Railway 운영 배포, main push, DB migration, GIWA 거래 제출을 수행하지 않았다. [화면 매핑](FRONTEND_API_MAPPING.md), [통합 보고서](FRONTEND_BACKEND_INTEGRATION_REPORT.md)를 함께 본다.

## 이번 단계에서 준비한 것

- [x] 모바일·PC 프로젝트 분리, 기존 CSS·프레임·메뉴 구조·102 Preview 보존.
- [x] 배포 OpenAPI 캡처와 generated wire 타입, 실제 공개 응답 타입 검사.
- [x] 공개장부 실제 경로, 0원 보존, 세 재원 분리, source/block/event_window 표시.
- [x] Mock/Real 구분, Real 실패 시 Mock 대체 금지, 로딩·빈 데이터·401/403/503 처리.
- [x] 은행 H 주차수익 전환·지급과 A 지원금 발행·지급 구분, C/D 수취 역할과 최신 분리 지급 fixture.
- [x] 보호된 policy/support/claim/payment/settlement 읽기 인터페이스 준비. 정상 인증 성공은 제외.
- [x] 운영 POST/dispatch/Job GET 전송 차단. Job 7개 상태와 동일 업무 재시도 fixture 검증.
- [x] 두 앱 typecheck/lint/tests/build. 결과 원문은 [local-checks.json](verification/local-checks.json).
- [x] 승인된 Railway 익명 조회 smoke. 실제 Origin의 CORS·기관 인증·GIWA 쓰기 성공은 제외.
- [x] 모바일 Next 프록시→Railway 실제 익명 GET200. 직접 HTTPS 캡처와 별도 증거로 기록.

## 로컬 재현·환경변수

| 앱 | 프로젝트 루트 | 환경변수 | 역할 |
|---|---|---|---|
| 모바일 | `frontend/apps/frontend-v2` | `HANARO_API_BASE_URL=https://hanaro-api-production.up.railway.app`, `HANARO_BUILDING_ID=building-1` | 서버 전용, NEXT_PUBLIC로 복제 금지 |
| PC | `frontend/apps/console` | `NEXT_PUBLIC_HANARO_MODE=mock` 또는 `real`, `NEXT_PUBLIC_API_BASE_URL=https://hanaro-api-production.up.railway.app`, `NEXT_PUBLIC_BUILDING_ID=building-1` | 공개 Base URL만 허용. NEXT_PUBLIC 변경 후 rebuild 필수 |

두 앱에서 기존 lockfile로 `npm ci` 후 `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`를 실행한다. PC의 원래 scripts에는 typecheck/test가 없어서 이번에 추가했다. 모바일 원본 engines에 맞는 Node>=22.18.0을 사용한다. 이번 host Node22.17에서는 mobile test에만 필요한 TypeScript stripping을 `NODE_OPTIONS=--experimental-strip-types`로 켜서 검증했다. 운영 대상 Node에서 재검증한다.

현재 root scripts는 별도 기존 앱이므로 두 프로젝트의 **apps 하위 경로**에서 실행해야 한다. 둘을 합치거나 Vercel root를 저장소 최상위로 추측하지 않는다. `node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3101`처럼 로컬 실행할 수 있다.

모바일:

- 기본 서버 URL 설정 시 104호 Live. `?resident=103&mode=real` / `?resident=104&mode=real`.
- `?resident=102`는 보존된 Preview. Real의 인증·잔액을 의미하지 않는다.
- 기존 시안은 `?resident=104&mode=mock` 또는 `preview=1`.
- 최신 시나리오는 `?resident=104&mode=mock&scenario=latest`이며 외부 API를 호출하지 않는다.
- `HANARO_LOCAL_ACCESS_TOKEN`은 `HANARO_LOCAL_MODE=1`이고 백엔드 기본 URL이 루프백인 로컬 검증에서만 사용한다. 원격 Railway에 공유 관리자로 사용하지 않는다.

PC:

- Mock 상단 **컨트랙트 검증 결과**는 저장된 로컬 검증 증거를 표시한다. 직접 주소는 `/district?mode=mock&results=contract`다. **기존 목업 화면**으로 돌아가 기존 시연 화면을 유지할 수 있다. 저장 결과를 갱신하려면 작업공간 루트에서 `python tools/generate_contract_results.py`를 실행한다. 생성기는 기록 당시 컨트랙트 정본의 입력 해시를 Git 이력에서 확인한다.

- PC 상단 **테스트** 버튼은 현재 기관·탭을 유지한 `?mode=mock`으로 이동한다. 기존 목업 화면을 사용하며 새로고침·기관 변경에도 Mock을 유지한다. **실연동으로 돌아가기**는 `?mode=real`로 복귀한다. 모드 전환은 페이지를 다시 불러와 이전 데이터·인증 메모리가 섞이지 않게 한다.
- URL 모드는 build 기본값보다 우선한다. Mock에서는 HTTP transport도 실제 API 호출을 차단한다. API 오류 때문에 Mock으로 자동 전환하지 않는다.

- `.env.example`의 기본 mode는 mock이다. Real build는 `NEXT_PUBLIC_HANARO_MODE=real`로 빌드한다.
- 환경변수 미지정 때는 기존 호환 동작(기존 API Base URL 설정이면 Real, 없으면 Mock)이지만 인수에서는 mode를 명시한다.
- `/bank-h`는 기존 은행 화면 재사용. `/bank-a`는 지원금 업무. `/bank-c`, `/bank-d` 전용 업무 페이지는 없다.
- Mock build의 `?scenario=latest`는 최신 기대 시나리오 readout이다. 기존 다건 Demo 화면과 다른 자료이며 실제 지급 실행이 아니다.

정적 wire 타입 재생성: 작업공간 루트 `python tools/generate_frontend_contract.py`. 캡처를 새로 받을 때는 승인된 읽기만 사용하고 source/시각을 함께 기록한다. 전체 로컬 checks: `python tools/check_frontends.py` (PC Real build). 브라우저 fixture 재현은 임시 경로에 `npm install --prefix .frontend-verification --no-save --package-lock=false playwright@1.58.2` 후 두 localhost 서버에서 `node tools/frontend_browser_smoke.mjs --real-pc`. Playwright Chromium을 설치하거나 `HANARO_CHROME_PATH`에 설치한 Chrome 실행 파일 경로를 지정한다. PC 앱은 브라우저 검사에서 가로챌 `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000`을 적용해 시작한다. 실행 결과는 `.frontend-verification/results/`에 기록한다.

## FE-3 운영 인증·CORS 인수 — 실배포 차단 사항

- [ ] 실제 모바일·PC Vercel 프로젝트와 root directory·정확한 HTTPS Origin을 확정한다. 운영 배포는 별도 요청·승인 범위다.
- [ ] 사용자·기관별 principal과 building_ids, owner/대표/은행 H/A/B/C/D/district/platform/operator 역할을 확정한다. UI 역할 선택은 권한 부여가 아니다.
- [ ] 서버 측 토큰 발급·안전한 전달·만료·회수·갱신·로그아웃 방식을 결정한다. 장기 공유 관리자 토큰의 브라우저 노출을 허용하지 않는다.
- [ ] 모바일 HttpOnly 수동 세션 저장을 완전한 인증 공급과 연결한다. 공개 조회는 계속 익명으로 분리한다. 기존 session POST는 발급 API가 아니라 후보 검증이다.
- [ ] PC의 메모리 `setAccessTokenProvider`에 실제 사용자별 공급자를 연결한다. BFF 도입 여부를 결정하고 token을 localStorage/NEXT_PUBLIC에 넣지 않는다.
- [ ] AUTH_TOKEN_HASHES_JSON 미등록이라는 기존 기준을 운영 담당자가 확인한 뒤 별도 승인으로 설정한다. 이번 단계에서 설정을 변경하지 않았다.
- [ ] 실제 Origin을 확정한 뒤에만 CORS_ORIGINS 인수를 진행한다. 모바일 same-origin 프록시와 PC 직접 호출의 차이를 유지한다.
- [ ] PC public GET 응답의 Access-Control-Allow-Origin과 protected Authorization/Content-Type/Idempotency-Key preflight를 실제 HTTPS 브라우저에서 확인한다. 로컬 fixture 또는 curl 성공을 CORS 인수로 보지 않는다.
- [ ] 무토큰401, 잘못된 주체/건물403, 백엔드503, 만료·로그아웃 후 재조회, 토큰 교체 때 이전 사용자 데이터 제거를 확인한다.
- [ ] 운영 DB revision·백업·복원 검증과 migration0003 적용은 운영 담당자의 별도 절차로 인수한다. `/health.ready=true`로 이를 생략하지 않는다.
- [ ] `/ready` 개선 배포가 완료되면 실제 status/schema_status를 확인한다. 현재 `/ready`404를 성공으로 해석하지 않는다.
- [ ] 입금확인 응답 actor_role=bankA와 실제 bankH 권한의 메타데이터 불일치를 백엔드 담당자가 검토하고 정본 계약을 확정한다.
- [ ] 0003 이후 실제 settlement record의 building_share/pg_fee_amount/operator_share/offchain_reference를 legacy 화면에 연결하는 adapter를 인수한다. 그전에는 SCHEMA_NOT_READY/Demo를 유지한다.
- [ ] 정산·지급 요청 목록·내부 매출·업체 계좌·기관 결제계정·관리비 계산 등 없는 API는 계속 미지원으로 둔다. 별도 요구사항 확정 없이 새 금융 API를 만들지 않는다.
- [ ] 지원 Node 버전에서 lockfile 설치·타입·lint·테스트·production build 및 기존 시연영상 화면을 재검증한다.

## FE-4 GIWA 쓰기 통합 — 별도 승인 후

- [ ] FE-3 인증·CORS·스키마 게이트를 먼저 통과한다.
- [ ] 운영 키·signer·가스·manifest·역할을 운영 담당자가 확인하고 별도 승인된 환경에서 CHAIN_WRITES_ENABLED 정책을 결정한다. 이번 단계에서는 false 기준 유지다.
- [ ] 운영 POST/dispatch/Job GET 차단을 해제할 범위·환경을 명시적으로 검토한다. 단순 backend flag=true만으로 FE-2 UI가 쓰기를 시작하지 않게 한다.
- [ ] H 전환·H→B 청소 / A 지원금 발행·A→C 도색·A→D 조명 / incentive 만료 반납을 격리 환경부터 검증한다. 금액은 기대값과 실제 chain 결과를 별도로 기록한다.
- [ ] 120,000 단일 도색과 최신100,000 도색+20,000 조명의 목적·scope 정책 차이를 팀이 확정한다.
- [ ] 대표 보고 합의의 원문 보관·확인·공개 범위를 확정한다. 개별 주민 투표 증거로 표현하지 않는다.
- [ ] 같은 업무의 Idempotency-Key·payload fingerprint·Job ID를 재시도·응답 유실·새로고침·복수 탭에서도 보존하는 영속 복구 방식을 인수한다. PC 현재 구현은 탭 수명 내 보존이다.
- [ ] CREATED/SIGNED 재개, SUBMITTED 제한 polling, UNKNOWN 수동 확인·복구, PRECHECK_FAILED/REVERTED 종료를 인수한다. UNKNOWN을 성공·실패로 자동 확정하지 않는다.
- [ ] CONFIRMED/receipt=1 이후 실제 Paid·Issued·Converted 업무 GET을 확인한다. receipt 확정만으로 업무 완료 toast를 인수하지 않는다.
- [ ] Job GET이 DB receipt를 변경함을 포함해 운영 읽기/쓰기 smoke의 승인 범위를 정한다.
- [ ] 실제 GIWA TX/receipt/event·fund별 증감·source/block·공개 개인정보 비노출을 검증한다. Mock/Anvil hash를 실제 GIWA 증거로 사용하지 않는다.

기존 작업트리의 파일 이동·삭제와 비밀 파일을 포함하는 전체 staging을 하지 않는다. 프론트 변경만 검토하고 배포·main push는 별도 요청 범위에서 수행한다.
