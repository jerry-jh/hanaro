# 모바일·PC 프런트엔드와 FastAPI 연동 계획

기준: 2026-11-21 Phase 5-D. API_BASE_URL=`https://hanaro-api-production.up.railway.app`. 같은 FastAPI를 사용하며 화면 디자인·프런트 코드는 이번에 변경하지 않았다. [실측 보고서](PHASE5_RAILWAY_DEPLOYMENT_REPORT.md), [FE 계약](FE_API_GUIDE.md), runtime `/openapi.json`을 함께 확인한다.

## 1. 구현 전 게이트와 공통 클라이언트

- 두 실제 Vercel Origin을 수집한다. 브라우저 `window.location.origin`과 Railway CORS_ORIGINS를 일치시킨다. 현재 미등록이므로 운영 Origin의 성공을 가정하지 않는다. HTTPS/host/port만 등록하고 경로·끝 /·wildcard를 넣지 않는다.
- API base는 공개 설정으로 공유한다. 개인키·DB URL·Fernet 키·Bearer 원문을 프런트 배포 공개 변수/저장소/콘솔로 전달하지 않는다. 인증 토큰의 지급·보관·회수는 팀의 보안 경로/정책으로 확정한다.
- 서버 AUTH_TOKEN_HASHES_JSON에 대표·개별 주민·기관 principal의 역할/building_ids를 준비한다. 현재 principal0이므로 화면에서 임의 토큰이나 역할로 성공을 만들지 않는다. 정상 Bearer·건물403·타인 Job 비노출·역할 allowlist를 실제 HTTPS에서 검증한다.
- 공통 클라이언트는 Authorization Bearer, JSON Content-Type, 후속 승인된 쓰기의 Idempotency-Key를 지원한다. 토큰·Authorization을 로그로 남기지 않는다. 401 로그인/인증갱신,403 범위/권한,404 미존재,409 업무/멱등 충돌,422 입력,503 RPC/DB 불가를 분리한다.
- 요청 취소·로딩·재연결·타임아웃과 오래된 값의 조회시각을 표시한다. API timeout을 REVERTED로 바꾸거나 시연 데이터로 자동 대체하지 않는다. CORS는 인증이 아니며 직접 API 접근의 권한을 대신하지 않는다.

## 2. 화면별 실제 API 작업 목록

| 화면 | 대상/경로 | 구현·인수 항목 / 현재 차단 |
|---|---|---|
| 공통 연결 상태 | GET /health, /openapi.json; 향후 /ready | health ok가0003 호환성을 뜻하지 않음. 현재 /ready404. 승인된 readiness release와 migration 이후200 인수 |
| 로그인 후 메뉴·버튼 | GET /v1/actions | 서버 allowlist로 표시. chain_writes_enabled=false면 생성/승인/dispatch 버튼 비활성. role 선택 UI로 권한 만들지 않음. 정상 Bearer 필요 |
| 시연 시계/공통 헤더 | GET /v1/demo/clock?building_id=building-1 | DemoClock timestamp/period를 월·마감·만료 기준으로 사용. PC/모바일 장치 시각으로 판정하지 않음. 인증 성공 미검증 |
| 대표·주민 정책 | GET /v1/buildings/{id}/policy, /proposals/{proposal_id}, /policy/rules/{purpose} | 활성정책 없음·Missing·Voting/Passed/Rejected·대표 집계/개별 투표 구분. 목적은 bytes32 계약. proposal_id는 확정 이벤트 ID로만 연결 |
| 주민·기관 지급 | GET /v1/buildings/{id}/requests/{request_id}, /requests/{request_id}/history | 실제 ID/PaymentRequested 근거 사용. source0 H / source1 A, AwaitingApproval/Ready/Paid 및 Job 상태 구분. nextRequestId를 확정 ID로 쓰지 않음 |
| 세 재원 대시보드 | 인증 GET /v1/ledger/{id}; 공개는 ?view=public | H 주차수익·운영보전금·인센티브 분리. 지원금 미배정 예산과 건물 배정액도 분리. 회원 조회는0003 영향. 현재 익명 세 잔액0 확인 |
| 구청·기관 지원금 | GET /v1/buildings/{id}/support 및 /support/history | 신청·enrollment·프로그램0/1·scope·expiry·budget과 voucher_balance 표시. Approved와 Issued를 같은 완료로 표시하지 않음 |
| 청구 심사 | GET /v1/buildings/{id}/claims/{program}/{period} 및 /history | Missing/Recorded/Held/Rejected/Approved/Issued 표시. program0/1, YYYYMM 검증. hold/reject 사유는 안전한 code만 해석 |
| 기관 월말 정산 | GET /v1/buildings/{id}/settlement?settlement_id=... 및 /settlement/history | **migration0003 선행**. 제출·시연용 입금근거·전환·지급 분리. conversion_verified와 실제 getter/receipt 증거로 전환 표시. PG/실계좌 검증처럼 표현하지 않음 |
| 익명 공개장부 | GET /v1/ledger/{id}?view=public | 실제 HTTPS200 확인. source/block/조회창/페이지 표시. 주소·사용자·Job/업무 ID·원문 증빙 미노출. activity0과 전체 이력0을 혼동하지 않음 |
| 회원/기관 장부·감사 | ?include_activity=true, GET /v1/buildings/{id}/audit, GET /v1/jobs/{job_id}/audit | 정상 Bearer·건물/본인 범위 필요. admin/auditor 외 타인 Job 접근 확대 금지. 감사 GET과 receipt 갱신 Job GET을 구분 |
| 거래 진행 모달(후속 승인 범위) | POST /v1/actions/{action} → POST /v1/jobs/{id}/dispatch → GET /v1/jobs/{id} | 이번 단계 실행 금지. POST 및 Job GET은 DB 쓰기 가능. 읽기 전용 smoke에 포함하지 않음 |

목록/탐색 API가 없는 정책·지급 ID는 프런트에서 임의 추측하거나 새 금융 API를 만들지 않고, 확정 생성 이벤트·기존 업무 이력에서 받은 ID를 사용한다. 이번 실서비스는 principal이 없어 업무 조회의 정상200은 검증하지 못했다.

## 3. Job polling 및 상태 표시 — 향후 별도 쓰기 승인 후

| 상태 | UI 의미·다음 동작 |
|---|---|
| CREATED | DB Job 생성. 체인 제출/업무 완료로 표시하지 않음 |
| SIGNED | 서명 저장, 제출 확인 전. 새로운 Job/nonce로 우회하지 않음 |
| SUBMITTED | 동일 Job receipt 대기. 초기2~3초 polling에 제한된 backoff·최대 대기·탭 비활성 중단 적용 |
| SUBMISSION_UNKNOWN | 결과 불명. 성공/실패 확정 아님. 동일 Job의 조회·승인된 복구 절차 사용, 새 금융 요청 금지 |
| PRECHECK_FAILED | 제출 전 거부. TX 없음. 안전한 error_code 표시·poll 종료 |
| REVERTED | 실제 실패 TX/receipt. 상태·탐색기·가스 비용을 구분하고 poll 종료 |
| CONFIRMED | receipt 확정. poll 종료 후 업무 GET 재조회로 Paid/Issued/Converted를 별도 확인 |

동일 사용자 의도의 네트워크 재시도에는 같은 Idempotency-Key를 유지한다. 새 클릭마다 키를 바꾸어 이중 요청을 만들지 않는다. 멱등 재전송과 새로운 업무 시도를 구분한다. 알 수 없는 상태는 성공 처리하지 않는다.

## 4. 실제 데이터와 시연 데이터

실제 GIWA는 chain91342의 integration manifest, 실측 블록·hash·receipt·source를 사용한다. 같은 chain ID의 로컬 Anvil과 구분하려고 API 환경과 explorer 기준도 함께 관리한다. Anvil TX를 GIWA 탐색기에 연결하지 않는다. 과거 시연 금액은 예시로만 표시하고 실제 API0을 성공 시연 상수로 덮지 않는다. 증빙의 simulation_only와 실제 PG/은행 연결 여부를 명시한다.

## 5. 권장 구현·승인 순서

1. 백업 생성·별도 복원 검증 → target/revision/snapshot/lock/복구 계획 고정.
2. 별도 사용자 승인 후 운영0003 적용. 기존 pending/nonce/암호문 보존 검증. readiness/RPC 개선 release는 별도 코드 review·배포 승인 후 반영.
3. 실제 모바일·PC Origin 및 Bearer principal 확정 → 별도 변수 적용/배포 → 두 Origin preflight·정상 인증·건물403·역할검증.
4. 공통 API 클라이언트 → 익명 장부/상태 → 시계·정책·재원·지원금·청구 → 기관 정산/이력 순으로 실제 GET 연결. 작은 화면부터 PC·모바일 각각 로딩/빈값/권한/장애 인수.
5. 읽기 인수 후에만 별도 GIWA 쓰기/E2E 승인을 검토한다. 현재 false와 기존 키/원본 manifest는 유지한다.

본 문서는 구현 작업 목록이며 프런트 코드 변경·거래 제출·실브라우저 인수 완료 보고가 아니다.
