# 프론트 담당자용 테스트 화면 실행 안내

이 문서는 GitHub `INHA-HANARO-2026/backend`의 **`integrated` 브랜치** 기준이다. PC 기존 목업, 저장된 컨트랙트 검증 결과, 모바일 Preview를 로컬에서 실행한다. 목업과 저장 결과 보기에는 백엔드·PostgreSQL·Anvil·지갑·토큰이 필요 없다.

## 1. 소스 받기

새 작업 폴더에서:

```sh
git clone --branch integrated --single-branch https://github.com/INHA-HANARO-2026/backend.git hanaro-integrated
cd hanaro-integrated
node --version
npm --version
```

Node.js **22.18 이상**과 npm이 필요하다. 모바일·PC는 각각 독립 Next.js 앱이다. 아래 앱 폴더에서 명령을 실행한다. 저장소 최상위나 `frontend-district/`, `frontend-resident/` 바로 아래의 과거 앱을 실행하면 화면이 다르다.

| 대상 | 실행할 폴더 | 로컬 포트 |
|---|---|---|
| PC 기관 화면 | `frontend-district/apps/console` | 3102 |
| 모바일 주민 화면 | `frontend-resident/apps/frontend-v2` | 3101 |

## 2. PC 테스트 화면 실행 — 먼저 이것부터

저장소 루트에서:

```sh
cd frontend-district/apps/console
npm ci
node node_modules/next/dist/bin/next dev -H 127.0.0.1 -p 3102
```

터미널을 켜 둔 채 브라우저에서 연다. **목업 실행에는 `.env.local`을 만들지 않아도 된다.** URL의 `mode=mock`이 모드를 명시한다.

| 확인할 화면 | 주소 |
|---|---|
| 구청 기존 목업 | http://127.0.0.1:3102/district?mode=mock |
| 은행 A 기존 목업 | http://127.0.0.1:3102/bank-a?mode=mock |
| 은행 H 기존 목업 | http://127.0.0.1:3102/bank-h?mode=mock |
| 한국은행 | http://127.0.0.1:3102/bok?mode=mock |
| 은행 B | http://127.0.0.1:3102/bank-b?mode=mock |
| 미유올 | http://127.0.0.1:3102/miyuol?mode=mock |
| 업체 | http://127.0.0.1:3102/vendor?mode=mock |
| 시연 운영 | http://127.0.0.1:3102/operator?mode=mock |
| 저장된 컨트랙트 검증 결과 | http://127.0.0.1:3102/district?mode=mock&results=contract |

상단 및 하단의 **Demo / 예시 데이터** 표시를 확인한다. 기관 선택 메뉴로 이동하거나 새로고침해도 목업 모드를 유지한다. 목업의 조작은 브라우저 예시 상태에만 반영되며 실제 API·거래를 호출하지 않는다.

상단 버튼:

- **테스트**: Real 화면에서 현재 기관·탭의 기존 목업으로 이동한다.
- **컨트랙트 검증 결과**: 목업에서 저장된 검증 기록을 연다.
- **기존 목업 화면**: 검증 기록에서 기존 목업으로 돌아간다.
- **실연동으로 돌아가기**: `mode=real`로 돌아간다. 인증·CORS 준비 상태에 따라 조회 오류가 표시될 수 있다.

일부 Next.js 환경에서는 `npm run dev -- --port ...`의 인수가 셸에 따라 다르게 전달될 수 있어 위 명령은 Next 실행 파일을 직접 호출한다. Windows PowerShell·macOS/Linux에서 동일하게 사용할 수 있다.

## 3. 컨트랙트 검증 결과에서 볼 내용

이 화면은 **2026-11-20에 저장된 로컬 FastAPI → Anvil → receipt → PostgreSQL 검증 결과**다. 현재 GIWA 잔액이나 새로 실행한 컨트랙트 테스트를 뜻하지 않는다.

- Foundry 200 / Contract Python kit 23 / Backend Python 196 / Local PostgreSQL 26 통과 기록. 각 검증군은 따로 표시한다.
- 주차수익 전환 93,120원 → H→B 청소비80,000원 → 잔액13,120원.
- 운영보전금100,000원·인센티브40,000원 발행 → A→C 도색비100,000원·A→D 조명비20,000원 → 잔여 인센티브20,000원 반납.
- 구청 미배정 예산 반납360,000원은 건물 보유 자금 반납과 별도다.
- 대표가 보고한 찬성 집계6/8과 실제 개별 온체인 투표 기록0건을 구분한다.
- 사전 거부·실제 REVERTED·자금 불변·업무 Ready 상태를 구분한다. Job CONFIRMED가 모든 업무 완료를 뜻하지 않는다.

화면 데이터는 `frontend-district/apps/console/src/lib/contract-results.ts`에 포함되어 있어 생성기를 실행하지 않아도 열린다. 원본 검증 증거는 저장소 `back/docs/verification/phase5_voucher_evm_evidence.json`에 있다. 백엔드 문서·테스트·검증 자료는 현재 `back/` 아래에 배치되어 있다. SHA-256은 생성 당시 원본 파일 바이트 기준이므로 줄바꿈이 달라진 checkout과는 다를 수 있다.

선택 사항: Python이 있으면 저장소 루트에서 다음 명령으로 표시 데이터를 재생성할 수 있다. 컨트랙트·ABI 등23개 입력 파일의 해시와 금액 대사를 검사하며 네트워크나 DB를 사용하지 않는다. 소스가 검증 당시와 다르면 생성을 중단한다.

```sh
python tools/generate_contract_results.py
```

컨트랙트 소스 변경 후에는 새 검증 산출물을 확보한 뒤 재생성한다. 이 프론트 생성기는 컨트랙트 테스트 실행 명령이 아니다.

## 4. 모바일 Preview 실행

**별도 터미널**을 열고 저장소 루트에서:

```sh
cd frontend-resident/apps/frontend-v2
npm ci
node node_modules/next/dist/bin/next dev -H 127.0.0.1 -p 3101
```

| 화면 | 주소 |
|---|---|
| 기존 102호 Preview | http://127.0.0.1:3101/?resident=102 |
| 기존 103호 시안 | http://127.0.0.1:3101/?resident=103&mode=mock |
| 기존 104호 시안 | http://127.0.0.1:3101/?resident=104&mode=mock |
| 최신 5은행 기대 시나리오 | http://127.0.0.1:3101/?resident=104&mode=mock&scenario=latest |

기기 프레임을 없애려면 주소 끝에 `&frame=off`를 붙인다. 개발자 도구의 모바일 뷰포트를390×844 정도로 설정하면 확인하기 쉽다. 모바일 최신 기대 시나리오와 PC의 저장된 검증 결과 보기는 서로 다른 출처임을 구분한다.

## 5. 실제 공개장부를 확인하려면 — 선택 사항

PC는 http://127.0.0.1:3102/district?mode=real 을 연다. 브라우저가 Railway로 직접 요청하므로 **실제 Origin CORS 설정이 필요**하다. CORS 오류·기관 인증 준비 중이 보여도 목업 서버가 고장 난 것은 아니다. 테스트 화면으로 돌아가려면 상단 **테스트**를 누른다. API 실패 때문에 자동으로 목업으로 바뀌지는 않는다.

모바일은 `frontend-resident/apps/frontend-v2/.env.local`에 다음 **서버 전용** 값만 넣고 모바일 서버를 재시작한다.

```dotenv
HANARO_API_BASE_URL=https://hanaro-api-production.up.railway.app
HANARO_BUILDING_ID=building-1
```

http://127.0.0.1:3101/?resident=104&mode=real 의 **자금 내역** 탭에서 본다. 브라우저→같은 출처 `/api/hanaro/*`→Railway 서버 프록시 경로다. 공개 조회에는 토큰이 필요 없다. 실제 잔액이0원이면0원 그대로 표시한다.

개인키·DB URL·공유 관리자 Bearer를 프론트 설정에 넣지 않는다. 보호된 업무는 인증 준비 중, 정산은 migration0003 인수 전 차단 상태다. 운영 쓰기·dispatch·Job GET polling·DB migration·배포는 이 문서의 실행 범위에 없다.

## 6. 타입·린트·테스트·production build

각 앱 폴더에서:

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

production 화면은 실행 중인 dev 서버를 Ctrl+C로 종료한 뒤 다음처럼 띄운다.

```sh
# PC 앱 폴더
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3102
```

모바일은 모바일 앱 폴더에서 같은 명령의 포트를3101로 바꾼다. `next start` 전에는 반드시 해당 앱의 build가 있어야 한다. 이번 검증은 모바일24개·PC17개 테스트와 양쪽 타입·lint·build가 통과했고, PC 목업/결과/복귀 브라우저7건도 통과했다. 저장 로그는 `docs/verification/local-checks.json`, `pc-test-mode-browser.json`을 참고한다.

## 7. 자주 겪는 문제

| 증상 | 확인할 것 |
|---|---|
| 다른 화면·명령을 찾을 수 없음 | 현재 폴더가 위 `apps/console` 또는 `apps/frontend-v2`인지 확인 |
| 테스트 버튼 대신 실연동으로 돌아가기 표시 | 이미 Mock이다. 기존 목업을 그대로 확인하면 됨 |
| 변경이 안 보임 | Ctrl+Shift+R. production 실행 중이면 rebuild 후 서버 재시작 |
| EADDRINUSE | 같은 포트의 기존 dev/start 서버를 Ctrl+C로 종료하거나 다른 포트로 실행 |
| next start에서 production build 없음 | 해당 앱 폴더에서 `npm run build` 실행 |
| Real에서401·403·CORS 오류 | 현재 운영 인수 대기 상태. `mode=mock`으로 테스트 가능 |
| `.env.example`이 기본 모드를 바꾸지 않음 | 예시 파일은 자동 로드되지 않음. 필요한 값만 `.env.local`로 복사하고 NEXT_PUBLIC 변경 후 rebuild |
| 목업 예시 조작이 이전 상태로 남음 | 시연 운영 화면의 초기화 기능을 사용하거나 해당 localhost 사이트 저장소를 초기화 |
| 컨트랙트 생성기 해시 불일치 | 저장 검증과 현재 컨트랙트 버전이 다름. 새 증거 확보 전 임의 우회 금지 |

저장소에는 기존 백엔드와 계약 소스도 들어 있지만, 위 **프론트 테스트 실행에는 해당 서비스 설치·실행이 필요 없다.**
