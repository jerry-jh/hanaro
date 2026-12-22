# PC 콘솔과 주민 앱의 Real 데이터 연동

Real 화면은 같은 출처의 `/api/hanaro`를 사용한다. Next 서버는 화면의 기관 또는 시연 세대에 대응하는 Bearer 토큰을 업스트림에 보낸다. 대장 및 업무 버튼의 호출 경로는 아래와 같다. 블록 높이는 응답 기준이며 여러 API를 동시에 열면 각 조회의 기준 블록이 다를 수 있다.

| 화면 | API와 원천 |
| --- | --- |
| 공통 공개장부 | `GET /v1/ledger/{building}?view=public`. 금고의 주차은행 토큰 `balanceOf`, `GrantIssuer.grantBalance`, 검증된 이벤트와 공개로 투영된 업무 기록. |
| 구청 · 심사, 배정, 사용·반납, 예산 | `/v1/buildings`, `…/support`, `…/claims`, 청구 상세·이력, `…/grant-activity`, 회원 장부. `GrantIssuer`의 가입·규칙·월 청구·예산 조회와 `MonthRecorded`, `ClaimApproved`, `ClaimHeld`, `ClaimRejected`, `GrantIssued`, `GrantSpent`, `GrantReturned`, `BudgetFunded`, `BudgetReturned`. 한 지급의 사용액은 이벤트의 운영보전금과 인센티브 금액을 각각 사용한다. |
| 미유올 · 월말 정산, 실적 제출, 제출 내역 | `…/settlements`, 정산 상세·이력, `…/claims`, 청구 이력. `SettlementSubmitted`·`SettlementConverted`와 `getSettlement`, `MonthRecorded`와 `getClaim`. 총액·수수료·사업자 몫·제출 근거는 DB 정산 기록이 있는 경우 제공한다. |
| 은행 H·A · 전환·발행·지급, 거래, 계정, 감사 | `…/settlements`, `…/claims`, `…/requests`, `…/audit`, `/v1/banks/accounts`, `/v1/banks/{bank}/transactions`, 회원 장부. 은행 H는 배포의 주차수익 은행, A는 지원금 발행 은행이다. 지급 요청의 원천은 `PaymentRequested`, `getRequest`, `requestStatus`. 확정 지급 경로는 `PaymentExecuted`의 송·수취 은행을 따른다. 감사와 입금 확인 근거는 DB에서 조회한다. |
| 한국은행 · 은행 간 결제, 결제 계정 | `/v1/interbank`, `/v1/banks/accounts`. 실제 송·수취 은행 주소는 `InterbankSettled`, 기관용 잔액·발행은 `MockWholesaleCBDC.balanceOf`와 `WholesaleIssued`. 동일 은행 지급의 `SameBankSettled`는 수취 내역에 사용할 수 있다. |
| 은행 B · 결제 수신, 업체 지갑 | `/v1/interbank`, `/v1/vendors`. 은행 B 수취는 결제 이벤트의 수취 은행으로 판별한다. 고객 등록과 토큰 잔액은 `CustomerRegistered` 및 해당 은행 토큰 `balanceOf`에서 읽는다. |
| 업체 · 입금 내역 | `/v1/vendors`, `/v1/interbank`. 설정된 업체 주소와 실제 등록 은행을 대조하고 결제 수취 주소로 거래를 연결한다. API에서 `recipient`를 지정하면 해당 수취 주소로 먼저 거른 뒤 페이지를 나눈다. |
| 운영자 및 두 앱의 실연동 시연 | `/v1/actions`, `/v1/demo/live-writes`, `/v1/demo/clock`. 잔액과 시연 월은 `balanceOf` 및 `DemoClock`. 제출 예정 금액·모의 동의 수는 서버 시연 설정이며 `scenario.source=configuration`이다. |
| 모바일 102·103·104호 · 홈, 혜택, 관리비, 투표 | `…/residents/{unit}`과 공개장부. `BuildingGovernance`의 세대 수·안건·규칙·체인 결과와 금고의 지급·잔액을 조회한다. 관리비 원금과 개별 찬반은 DB이며 `POST …/residents/{unit}/votes/{proposal_id}`는 해당 세대의 첫 선택을 저장한다. 같은 선택을 재시도하면 처음 저장된 기록을 반환한다. |

기관의 온체인 업무 버튼은 기존 `/v1/actions/{action}` → Job dispatch → Job 영수증 확인을 사용한다. 쓰기 허용은 기존 시연 계약 승인, 백엔드 환경 및 각 Job의 역할 검증에 따른다. 재원 전환과 이체는 포함된 거래의 영수증과 관련 이벤트를 확인하고 화면을 다시 읽는다.

목록의 `source`는 `chain`, `database`, `chain+database` 중 하나다. 사건의 `tx_hash`·`block`은 그 사건의 증빙이며, 단순 조회 잔액은 스냅샷 블록만 있거나 등록 이벤트와 같이 표시된다. `deployment_history=false`이면 응답의 `from_block`에서 시작하는 제한된 기록이다. 등록 주소와 업무 식별자는 설정한 배포 매니페스트의 범위에 따라 달라진다.

## 세대별 산식

현재 시연 월의 확정 지급을 주차수익, 운영보전금, 인센티브로 분리한다. 재원마다 지급액을 `BuildingGovernance.ownerCount`로 균등 배분해 원 미만을 버린 뒤 더한다. API는 배분 분모, 재원별 나머지와 지급 증빙을 제공한다. 관리비는 **DB에 기록된 세대 관리비 − min(주차수익 배분 몫, 기록된 세대 관리비)**로 계산한다. DB 기록이 없으면 관리비 및 납부액은 확인 불가로 표시한다. 개별 찬반 집계와 체인상의 확정 결과는 서로 다른 원천에서 조회한다.

## 배포 설정

- 기존 `HANARO_API_BASE_URL`, `HANARO_BUILDING_ID`, `HANARO_SITE_PASSWORD`, `HANARO_DEMO_TOKENS_JSON`을 두 Next 서버에 등록한다. 시연 사이트 접속자는 설정된 역할을 선택할 수 있으므로 기존 HTTP Basic 보호를 구성한다.
- 시연 토큰 구성에 `district`, `platform`, `bankH`, `bankA`, `bankB`, `centralBank`, `vendor`, `operator`, `representative`, `owner1`, `owner2`, `owner3`의 필요한 역할을 등록한다. 백엔드 `AUTH_TOKEN_HASHES_JSON`에 대응 해시, 단일 역할, 대상 건물을 지정한다. `bankB`, `centralBank`, `vendor`는 읽기용이고 서명 키가 필요 없다. 102·103·104호는 각각 `owner1`, `owner2`, `owner3`으로 조회한다.
- 백엔드 코드를 먼저 배포하고 신규 토큰 해시를 등록한 뒤 백엔드를 다시 배포한다. `alembic upgrade head`로 DB 스키마를 올리고 `/ready`를 확인한다. 프런트 환경을 갱신해 두 앱을 배포한 다음 운영자 GET으로 캐시를 예열한다. [배포 순서와 예열 명령](DEPLOY_VERCEL.md#배포-순서)
- 실제 세대 관리비는 승인된 원천의 금액과 근거 참조를 건물·세대·월별 `resident_maintenance_fees`에 준비한다. [실연동 시연](LIVE_WRITES.md)

배포 이력을 조회하는 기관 목록, 세대 화면, 공개장부는 같은 로그 청크를 공유한다. RPC 최신 블록에서 `CHAIN_LOG_CACHE_CONFIRMATIONS`(기본 64)를 뺀 높이까지 끝난 청크는 DB에 저장한다. 최신 청크는 체인에서 읽는다. 예열을 실행하면 확정 청크가 저장되므로 새 백엔드 인스턴스에서도 재사용할 수 있다.

## 원천 데이터의 한계

- 현재 배포에는 단일 금고 설정만 있다. 별도의 건물·법정동 명부, 미유올의 PG 원장과 일별 개방 원본, 심사 담당자의 개인 메모는 서비스 원천이 없다. 정산의 건물 몫은 체인에서 관측할 수 있으며 나머지는 대조 가능한 DB 기록이 있어야 표시된다. 시연용 입금 확인은 은행 입금 확인서가 아닌 DB 근거다.
- 업체의 실제 은행 예금 전환 및 전환 계좌 조회는 서비스에 연결되어 있지 않다. 체인 토큰의 발행·수취·상환과 은행 계좌에 원화가 입금된 사실은 각각 별개의 증빙이 필요하다.
- 일반 주민 로그인·실명 세대 인증은 시연 역할 전환과 별도의 과제다. 대표는 `recordAgreement`에서 건물 전체의 증빙과 동의 수를 입력한다. 시연 세 세대의 DB 표만으로 건물 전체 정족수를 판정하거나 체인 결과를 변경하지 않는다.
- 운영자 실연동 화면에서 시연 월을 이동할 수 있다. Mock 운영 화면의 초기화, 임의 날짜 선택과 안건 마감 기능은 Real 화면에 제공되지 않는다.
- 테스트넷 배포에 일어나지 않은 지원금·지급·반납은 빈 목록으로 조회된다. 사전 거부는 DB Job, 전송 후 되돌림은 실패 영수증이 근거다. 실패 거래에서 성공 이벤트를 재구성할 수 없다.

## 확인 방법

- 백엔드·계약·프런트엔드 기본 검사 — `scripts/check-all.sh`
- 공용 GIWA 조회 — `backend/.venv/bin/python tools/wire_all_giwa.py --output /tmp/hanaro-giwa-reads.json`. 스크립트는 integration 매니페스트, 임시 SQLite, 로컬 테스트 역할과 루프백 백엔드로 GET을 두 번씩 실행한다. 실 배포 DB와 시연 비밀값은 필요 없다.
- Anvil 및 브라우저 대조 — [실연동 시연의 로컬 도구 준비](LIVE_WRITES.md#로컬-검증) 후 `HANARO_WIRE_ALL=1 node tools/live_writes_browser.mjs`를 실행한다. 로컬 PostgreSQL 서버가 없으면 `HANARO_LIVE_DOCKER=1`을, Playwright 브라우저 대신 설치된 Chrome을 쓰면 `HANARO_CHROME_PATH`를 지정한다. 대조 결과와 탭별 스크린샷은 `.frontend-verification/wire-all/`, 거래 시연 스크린샷은 `.frontend-verification/live-writes/`에 저장된다.

61개 브라우저 화면에서 대조한 값의 불일치는 0건이다. Real 관련 감사 996행과 잔여 항목을 원본 행 번호로 추적할 수 있다. 라우트 단위 API 표본만 있거나 해당 표시값을 개별 확인하지 못한 행은 매트릭스에 표시했다. [Anvil 결과와 스크린샷](verification/wire-all/README.md) · [재분류 매트릭스](verification/wire-all-matrix.tsv) · [잔여 항목](verification/wire-all-remaining.tsv)

공용 GIWA는 integration 매니페스트를 연결한 같은 로컬 프로세스에서 경로별 첫 조회와 즉시 반복 조회를 측정했다. 마지막 실행의 23개 경로는 모두 200이었고 최대 시간은 첫 조회 8.651초, 반복 조회 8.663초였다. 앞선 실행에서는 공용 RPC의 요청 제한이 관측됐다. 서비스는 읽기에만 한정된 재시도를 적용하고, 온체인 스냅샷과 회원 장부에 독립 호출 묶음을 사용한다. 기존 OpenAPI 경로 24개는 그대로이며 경로 11개와 선택 응답 필드를 추가했다. [GIWA 읽기 측정](verification/wire-all-giwa.json) · [OpenAPI 비교](verification/wire-all-openapi.json)
