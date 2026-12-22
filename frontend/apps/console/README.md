# 기관 업무 화면 시안 (구청 · 은행 A · 미유올 · 한국은행 · 은행 B · 업체 · 시연 운영)

인하대 × 하나금융TI 공유주차 프로젝트의 기관 업무 화면입니다. 통합 저장소에서 PC 앱 경로는 `frontend/apps/console`입니다.

## 실행

앱 폴더에서 실행합니다.

```bash
npm ci
npm run dev -- --port 3000
```

[기존 시안](http://localhost:3000/?mode=mock)은 백엔드 없이 시연할 수 있습니다. [공개장부 실연동](http://localhost:3000/?mode=real)을 실행하려면 `.env.example`을 `.env.local`로 복사하고 백엔드 주소를 설정합니다. [통합 실행 안내](../../../docs/integration/FRONTEND_TEST_RUNBOOK.md)에 검증 절차가 있습니다.

## 기관별 주소

| 주소 | 기관 | 메뉴 (주소 뒤 `#`) |
|---|---|---|
| `/district` | 구청 | 대시보드, `#op` 운영보전금, `#inc` 과태료 연계 인센티브, `#voucher` 운영보전금 사용·반납, `#history` 승인 내역, `#budget` 예산 |
| `/bank-a` | 은행 A | 운영 대시보드, `#settle` 정산 전환, `#issue` 운영보전금 발행, `#pay` 지급 실행, `#interbank` 은행 간 결제, `#account` 결제 계정, `#wallet` 고객 지갑, `#ledger` 거래 내역, `#audit` 감사 기록 |
| `/miyuol` | 미유올 | 대시보드, `#settle` 월말 정산, `#record` 실적 제출, `#history` 제출 내역 |
| `/bok` | 한국은행 | 대시보드, `#interbank` 은행 간 결제, `#account` 결제 계정 |
| `/bank-b` | 은행 B | 대시보드, `#receive` 결제 수신, `#wallet` 고객 지갑 |
| `/vendor` | 업체 | 입금 내역, `#convert` 예금 전환 (상단에서 청소 업체 · 도색 업체 전환) |
| `/operator` | 시연 운영 | 대시보드 |

- 기관 선택: 사이드바 맨 위 로고 (`src/lib/orgs.ts`)
- **`/operator`는 진행자 전용.** 기관 선택 목록에 없고 주소로만 들어감. 시연 시간 넘기기(advance_clock), 안건 마감(close_proposal), 처리 내용 초기화(mock), 장면 6 지표, 모든 기관의 최근 거래. 돈을 움직이는 버튼 없음
- 한국은행 · 은행 B · 업체는 조회 화면 (실제 API 쓰기 없음). '기관 역할 모의 승인'은 승인 버튼이 있는 구청 · 은행 A · 미유올 · 시연 운영에만
- 모든 화면이 같은 예시 상태를 봄 (브라우저 저장소 `console-mock-v4` 한 곳)

## 시연 순서 (처리 내용 초기화 후)

1. 미유올 월말 정산 제출: 160,000 → PG 4,800 → 155,200 → 건물 몫 93,120
2. 은행 A 입금 확인 → 전환: 빌라 1동 일반 예금토큰 93,120
3. 은행 A 청소비 80,000 지급 → 잔액 13,120. 은행 A · 한국은행 · 은행 B · 업체(청소)에 같은 거래 해시
4. 미유올 실적 제출: 빌라 1동 운영보전금 · 인센티브, 빌라 2동, 아파트 1동
5. 구청: 빌라 1동 두 건 승인, 빌라 2동 보류(CAPACITY_REDUCED), 아파트 1동 반려(USAGE_BELOW_THRESHOLD) → 예산 잔액 불변
6. 은행 A 운영보전금 발행 100,000 · 40,000
7. 은행 A 정수기 렌탈 30,000 → 사전 거절 PURPOSE_NOT_ALLOWED · 잔액 불변
8. 은행 A 도색비 120,000 → 운영보전금 100,000 + 인센티브 20,000, 네 화면 같은 해시
9. 시연 운영: 기한 다음 날(2027.01.01) → 시간 넘기기
10. 구청 운영보전금 반납 처리 → 빌라 1동 20,000 구청 지갑 (기한 지난 운영보전금 지급은 VOUCHER_EXPIRED 사전 거절)
11. 시연 운영 장면 6 지표: 지급 거부 2 · 미지급 처리 1 · 인센티브 지급 1 · 반려 1 · 빌라 1동 월 거래 6 (기록에서 계산)

새로 처리한 거래의 시각은 시연 날짜의 미리 넣은 마지막 거래 뒤로 5분씩 (11.10이면 14:10, 14:15 …). 모든 표는 최신이 맨 위.

## 예시 데이터 테스트 주소 (mock)

- `?mock_job=precheck`: 모든 쓰기가 사전 거절 (error_code, 잔액 불변)
- `?mock_job=reverted`: 처리 실패 (tx_hash 있음)
- `?mock_writes=off`: 체인 쓰기 꺼짐 (쓰기 버튼 비활성)

예: http://localhost:3000/district?mock_job=precheck#op

## API 연결

- 기본 모드는 Mock입니다. `NEXT_PUBLIC_HANARO_MODE=real` 또는 `?mode=real`로 공개장부 조회를 선택합니다.
- 주소는 `NEXT_PUBLIC_API_BASE_URL`, 건물은 `NEXT_PUBLIC_BUILDING_ID`로 설정합니다. 기본 건물은 `building-1`입니다. PC의 직접 조회를 위해 백엔드 CORS에서 브라우저 원점을 허용해야 합니다.
- Real의 공개장부에는 인증 토큰이 필요 없습니다. 보호 업무는 인증 인수 대기 중이며 Real은 금융 쓰기와 Job 조회를 차단합니다.
- 다음 표는 화면에 대응하는 API와 Mock 시나리오 업무를 나타냅니다.

| 화면 | 읽기 | 쓰기 |
|---|---|---|
| 구청 심사 | getClaim, getClaimHistory | approve_claim / hold_claim / reject_claim |
| 구청 운영보전금 | getSupport, getLedger | return_expired |
| 구청 예산 | getSupport, getClaim | fund_budget_approve → fund_budget |
| 은행 A 정산 전환 | getSettlement, getSettlementHistory | confirmDeposit (Job 없음) → convert_settlement |
| 은행 A 운영보전금 발행 | getClaim | issue_claim |
| 은행 A 지급 실행 | getRequest, getRequestHistory, getLedger | execute_payment |
| 은행 A 감사 기록 | getAudit | |
| 미유올 | getSettlementHistory, getClaimHistory | submitSettlement, submitRecord |
| 한국은행 · 은행 B · 업체 | getLedger | 없음 |
| 시연 운영 | getClock, getGovernance, getLedger, getClaim | advance_clock, close_proposal |
| 공통 | getActions (chain_writes_enabled) | |

### mock 전용 (API에 없음, 실제 연결 시 빈 값)

- 건물 목록 (현재 API는 설정 건물 하나): `listBuildings`
- 정산 ID · 지급 요청 ID 목록, 업체 이름 · 목적 문구: `listSettlements`, `listPaymentRequests`
- 결제 계정 (기관용 디지털화폐, 은행 A · B): `getSettlementAccount`, `getSettlementAccounts`
- 업체 이름 · 시작 잔액 · 예금 전환: `listVendors`, `convertVendorDeposit`
- 미유올 원천 데이터 (정산 계산 · 월 실적 값): `listPlatformSettlements`, `listPlatformRecords`
- 미유올 일별 개방 면수: `getRecordEvidence`
- 처리 내용 초기화: `mockControls.reset`
- 모바일 쪽 예시 데이터: 안건 #1 (찬성 6 · 반대 1 · 미투표 1), 미등록 업체 지급 요청 거절 1건 (`src/lib/data.ts`)

## 파일

- `src/lib/api.ts`: 데이터 읽기 · 쓰기 창구 (화면은 이 파일만 부름). `src/lib/data.ts`: mock 재료 (실제 데이터 아님)
- `src/lib/*-store.tsx`: 기관별 화면 상태. `src/lib/labels.ts`: 문구 · 표시 규칙. `src/lib/jobs.ts`: Job 흐름. `src/lib/interbank.ts`: 은행 간 결제 묶기 (지급 1건 = 거래 1건, 네 화면 같은 해시)
- `src/components/shell.tsx`: 공통 틀 (사이드바 · 상단바 · 하단 고정 표기 · 토스트). `src/components/common.tsx`: 공통 조각
