# Phase 5-C-2/3 — GIWA 테스트 배포·E2E 실행 계획

기준일: 2026-11-21 KST. [실제 읽기 결과](PHASE5_GIWA_READ_VERIFICATION.md)와 [기계 증거](verification/phase5_giwa_read_evidence.json)를 기준으로 한다. **이번 문서는 실행 계획이며 쓰기 거래·재배포·키 생성·예산 충전은 실행하지 않았다.**

## 1. 시작 게이트

| 조건 | 상태 | 내용 |
|---|---|---|
| 5은행 ABI/코드/연결 | 완료 | 실제 GIWA11개 계약 검증, source/ABI SHA 고정 |
| integration 초기 상태 | 완료 | 성공 업무 이벤트0, clock202610, 정책0, enrollment없음, 잔액0 |
| 서비스 RPC 쿼터 | 승인 필요 | 공개 RPC 기본 전송에서429. 간격을 둔 검증만 통과. 실제 설정 재검증 필요 |
| 공개 지갑·고객 등록 | 완료 | 25개 주소 확인. Vault H / Issuer A / 업체 B/C/D |
| 서명 키 소유/매칭 | 환경 미제공 | 로컬 역할 키 없음. 주소 확인이 키 소유 증명은 아님 |
| 테스트 ETH | 완료 | 스냅샷에서 역할25개 모두 양수. 충분성은 실시간 fee/잔여 액션 수로 재판정 |
| 구청 A 토큰·프로그램 예산 | 승인 필요 | 현재0. 아래 초기화 후 충전 |
| H/A 기관용 결제 재원 | 완료 | 각500,000. C/D/B는 수취용이어서 초기0 자체는 차단이 아님 |
| DB migration0003 | 승인 필요 | 운영0002 확인. 별도 승인·복구 계획 뒤 적용 |
| Bearer/Fernet/CORS/API 배포 | 환경 미제공 | 실제 서비스 변수·도메인 확인 필요 |
| GIWA 쓰기·새 배포 | 승인 필요 | 읽기 성공은 쓰기 승인이 아님 |

현재 integration을 팀이 예약해 첫 정상 시연에 사용하면 재배포를 생략할 수 있다. 증거용 giwa-sepolia-5bank.json은 금지한다. 별도 negative fixture나 시연을 처음부터 다시 해야 한다면 C-2에서 새 배포를 **별도 승인**받는다. 과거 배포를 초기화하지 않는다.

## 2. 계정·키·ETH·보존

- 실제 서명: representative, platform, district, operator, bankH, bankA, 주민1/2. 주민 전체8명은 계약 등록/가중치를 유지한다. 개별8인 투표 실험을 추가하면 해당 주민 키도 필요하다.
- bankB/C/D는 현재 업체 등록이 유지되면 단순 수취 결제에 별도 서명하지 않는다. 신규 고객 등록/새 배포에서는 B 청소/렌탈, C 도색, D 조명 은행 및 고객 동의 키가 필요하다. deployer/centralBank는 재배포·추가 기관용 발행 시에만 필요하다.
- 신뢰된 테스트 담당자가 향후 승인된 보안 환경에서 키를 생성/수령하고 암호화 보관·secret 주입한다. 이번에 키를 만들지 않았다. Anvil 일회용 키, 채팅·콘솔 출력, 저장소·프론트 배포변수의 개인키 등록은 사용하지 않는다.
- 기존 manifest 사용이면 기존 주소에 일치하는 키를 안전하게 확보해야 한다. 다른 새 키를 만들어 기존 주소의 키라고 등록할 수 없다. 새 키 집합을 원하면 새 계약 배포와 역할 설정이 필요하다.
- 키의 공개 주소만 도출해 manifest와 대조한다. Bearer hash principal의 역할·건물 범위와 실제 signer 역할을 독립 검증한다. admin UI 전환은 은행 쓰기 권한을 부여하지 않는다.
- Fernet은 첫 서명 전에 준비하고 배포/재시작 동안 동일하게 보존한다. 기존 암호문이 있으면 키를 새로 생성해 덮어쓰지 않는다. 현재 DB는 암호문0건이지만 Railway secret 자체의 존재 여부는 미확인이다.
- 테스트 ETH는 [공식 faucet 안내](https://docs.giwa.io/get-started/faucets)에 따라 확보하거나 승인된 테스트 재원으로 분배한다. 실제 faucet 요청·송금은 이번에 하지 않았다. 수수료는 ETH이며 원화 단위 모의 예금토큰과 다르다.

## 3. 초기 재원

1. H: platform의 정산 제출93,120, H의 시연용 입금확인 근거, H.convertSettlement. 실제 계좌/PG 입금 검증이 아니다. 설정 정산 ID는 현재 미사용이지만 실행 직전에 재확인하고 새 UTF-8≤32바이트/우측0패딩 ID를 예약한다. 해시로 바꾸지 않는다.
2. A: bankA가 테스트 fixture의 recordDeposit(district,새 referenceId,1,000,000) 및 issue(district,1,000,000). 이 준비는 현재22개 업무 action 밖에 있으므로 별도 승인된 초기화 거래로 추적한다. DB 잔액으로 대체하지 않는다.
3. district: 승인0(300,000) 확정→allowance 확인→fundBudget(0) 확정→승인1(200,000) 확정→fundBudget(1). approve0/approve1을 먼저 연달아 보내 allowance를 덮어쓰지 않는다. 각각 한 번용 승인 Job ID를 저장한다.
4. H/A wholesale는 현재500,000씩이다. H80,000·A120,000 결제 전에 다시 확인하고 필요하면 centralBank의 별도 테스트 발행 승인을 받는다. 수취은행 초기 잔액0을 임의 입금으로 보정하지 않는다.

## 4. 정상 시나리오·가스·판정

아래 gas는 **이전 실제 Anvil gasUsed**, GIWA estimate가 아니다. 실행 전 현재 상태에서 eth_estimateGas와 fee를 재확인한다. 계획 예비량은 관측 최대×1.3 수준이며 런타임의 기존 gas 산정 로직을 자동 변경하지 않는다. 관측 최신 gasPrice는1,000,288 wei였으나 고정 가격으로 사용하지 않는다. GIWA는 실행 비용 외 L1 데이터 관련 비용도 있어 단순 곱만으로 ETH 충분성을 단정하지 않는다. [공식 수수료 설명](https://docs.giwa.io/network-information/transaction-fees).

| 단계·초기 상태 | signer / 계약 | 관측 gas | 성공 판정·재실행 한계 |
|---|---|---:|---|
| 1 정책없음→제안/합의 | 대표 / Governance | propose397,384 + agreement121,946 | ProposalRegistered ID→AgreementRecorded·PolicyActivated. 새 정책 ID는 생성되며 개별 vote와 혼용 불가 |
| 2 새 정산 ID→제출/전환 | platform / Vault, H / H token | 67,999 + 147,122 | SettlementSubmitted/Converted·H93,120. 같은 ID 중복 전환 불가 |
| 3 청소 요청/확인/승인/지급 | 대표·주민1/2·H / Vault | 요청176,294–185,641, 확인53,206, 승인61,056–78,156×2, 실행295,572 | H→B 세 Transfer·Paid·H13,120. 같은 요청 재지급 불가 |
| 4 A 예금 초기화·충전 | A / A token, district / A·Issuer | 초기화 별도 추정, approve46,402–46,414 + fund60,394–94,582/프로그램 | A Transfer/Approval/BudgetFunded·예산300,000/200,000. 새 승인 ID 없이 재충전 안 함 |
| 5 미등록 지원→신청/enroll/월 기록 | 대표·district·platform / Vault·Issuer | 86,077 / 174,691 / 110,203–110,204×2 | H 건물 enrollment5·전월 전체 약정·월202610 기록. enrollment/월 기록 수정 불가 |
| 6 심사/발행 | district·A / Issuer | 승인111,713–114,168 + 발행112,587–142,413/프로그램 | Approved는 배정0, Issued 후100,000/40,000. 동일 월 중복 발행 불가 |
| 7 도색 요청·주민 조건·지급 | 대표·주민·A / Vault→Issuer→Settlement | 요청/확인/승인 위 범위 + 실행360,933 | A→C100,000, VoucherSpent0=100,000, 세 Transfer, Paid, 잔액0/40,000 |
| 8 조명 요청·주민 조건·지급 | 대표·주민·A / 동일 경로 | 공통 단계 + 실행353,180 | A→D20,000, VoucherSpent1=20,000, 잔액0/20,000 |
| 9 만료·배정액 반납 | operator / Clock·Issuer | advance28,007 + return82,147 | timestamp==expiry는 불가, >expiry에20,000 반납. 시계 뒤로/배정액 복원 불가 |
| 10 장부·receipt 대사 | 조회 역할 / 공통 API | 온체인 쓰기 gas없음 | Job/업무 ID·실제 receipt·세 Transfer·잔액·출처·블록. 미배정 예산 반납은 별도 Job75,892–80,680/프로그램 |

recordAgreement는 대표 제출 집계이며 개별 동의의 진위를 체인이 입증하지 않는다. 최신 도색100,000/조명20,000을 사용하고 기존 v1.1 단일 도색120,000을 임의 재현하지 않는다. 마감·월 한도·만료 기준은 DemoClock이다.

## 5. 실패 시나리오·복구 한계

| 사례·초기 상태 | signer / 대상 | 판정·가스·재실행 |
|---|---|---|
| 승인부족: 요청/용역만 확인 | H 또는 A / Vault | PRECHECK_FAILED/APPROVALS_MISSING, TX없음·gas0. 주민 승인 후 새 요청 Job 또는 기존 업무의 새 실행 Job |
| scope위반: 운영보전금만 배정 후 조명 | A / Vault/Issuer | SCOPE_NOT_ALLOWED. 사전 거부 gas0. 목적을 슬쩍 바꾸지 않고 정책/재원 정합성을 해결 |
| 미등록 업체 | 대표 / Vault | UNREGISTERED_RECIPIENT, TX없음. 실제 등록/주민 정책 없는 지갑을 강제 허용하지 않음 |
| 예산부족: 프로그램0예산1,000, 승인청구100,000 | A / Issuer | BUDGET_EXCEEDED, gas0. 별도 승인/추가 충전 후 새 발행 Job. 본 정상 fixture와 섞을지 사전 결정 |
| 중복 지급/반납 | H/A/operator / 기존 ID | 같은 키는 같은 Job/TX·nonce; 새 키의 이미 지급된 요청은 ALREADY_PAID, 빈 반납은 EMPTY_VOUCHER_BALANCE. 이중 자산 이동 없음 |
| 만료 후 지급 | A / Vault | VOUCHER_EXPIRED, gas0. 시계를 되돌려 재사용하지 않음 |
| 실제 revert | 별도 disposable 음성 fixture | 정상 API는 알려진 실패를 사전 거부한다. 미리 실패할 TX를 운영 경로로 강제 제출하지 않음. 별도 승인된 직접 음성 TX는 실제 status0·gas 소비·자산 롤백을 확인하고 FastAPI Job 성공과 구분. 정상 precheck 후 실제 상태 경쟁이 관측되면 실제 Job REVERTED 증거만 집계 |
| 제출 결과 불명 | 해당 원래 signer / 기존 Job | RPC 장애가 실제 발생하면 같은 hash/nonce/암호문으로 조회·복구. 새로운 지급/전환 Job으로 우회하지 않음. 자연 발생이 없으면 실환경 해당 케이스는 미검증으로 남김 |

Anvil의 send hook·조회 숨김·시계 경쟁 주입을 GIWA 운영 프로세스에 복사하지 않는다. 의도적 네트워크 장애나 강제 실패 실험은 별도 승인된 disposable 환경으로 분리한다. 실제 revert는 사용 gas×가격 및 체인 부가 수수료가 소모되며 원자적 자산 롤백과 다르다. source=1의 A 소각/기관용 이전/C·D 발행은 한 TX를 유지하고 세 건으로 나누지 않는다.

보류5→3/거절6·10은 별도 초기 enrollment5/10을 사용하는 fixture가 필요하다. 같은 enrollment/월 기록을 덮어쓸 수 없다. 영구 이력은 삭제하거나 원상복구할 수 없고 이후 새 배포·새 ID·새 기간으로 분리해야 한다.

## 6. C-2와 C-3 실행 순서

**C-2 환경 구성:** 담당자·배포 버전/주소 예약 → 서비스용 RPC/기본 읽기 재검증 → 현재 또는 새 integration 선택(재배포는 별도 승인) → 테스트 전용 키/주소 확인·가스 준비 → 분리 DB/migration0003·기존 key/nonce 보존 → Bearer/CORS/API·읽기 smoke → 허용 쓰기 액션/금액/기간/오류 실험 범위의 승인.

**C-3 실제 E2E:** 읽기 snapshot 재확인 → 승인된 새 테스트 설정의 쓰기 guard만 활성화 → 정책 → 정산/H→B → A 초기화/예산 → 신청/등록/기록/심사/발행 → A→C/D → 만료·반납 → 장부/receipt/잔액/nonce 대사 → 쓰기 비활성화·키/Job 증거 보존. 증거용 원본 manifest에는 writeEnabled를 추가하지 않는다. 동일 배포를 쓰려면 별도 승인된 실행용 설정 사본을 관리하고 원본 해시/주소를 고정한다.
