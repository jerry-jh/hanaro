# 지급 증거 수집

`tools/local_kit.py evidence`는 다섯 은행 배치에서 지급 거부, 정상 지급, 수취 은행의 발행 실패와 재실행에 대한 거래 영수증과 전후 상태를 수집한다. 실패 사례에는 수취 은행이 자기 예금토큰 계약에 설정하는 발행 정지 스위치를 사용한다. [계약 인터페이스](INTERFACE.md)

## 로컬 리허설

저장소 루트에서 `anvil --host 127.0.0.1 --port 8545 --silent`를 실행한다. 다른 터미널에서 다음 명령을 실행한다.

```sh
export RPC_URL=http://127.0.0.1:8545
python3 tools/local_kit.py keys --local
python3 tools/local_kit.py fund --local
python3 tools/local_kit.py deploy --name grant-rehearsal --local
python3 tools/local_kit.py scenario --name grant-rehearsal --local --prepare-evidence
python3 tools/local_kit.py evidence --name grant-rehearsal --local
```

로컬 역할 키는 `.local-kit/roles.json`에 생성한다. `--keys` 또는 `LOCAL_KIT_KEYS`로 다른 키 파일을 지정할 수 있다. `--deployment`를 생략하면 이름과 환경이 일치하는 배포 파일을 사용한다. `scenario --prepare-evidence`는 조명 지급액 20,000을 각각 10,000인 두 요청으로 준비해 G5 정상 지급과 G6 실패 후 재실행에 사용한다. `evidence`는 이 배포에서 실패·재실행·만료 검증을 이어서 수행한다. 요약은 `deployments/grant-rehearsal-evidence.local.json`, 사례별 파일은 `deployments/grant-rehearsal-evidence.local/`에 기록된다. 다시 수집할 때는 새 이름으로 배포하고 리허설을 마치면 anvil을 종료한다.

## G4~G8 거래 증거

| 절차 | 사례 폴더 | 기대 status | 확인할 값 |
|---|---|---:|---|
| G4 미등록 업체 거부 | `g4-unregistered-recipient` | 0 | 건물 대표가 가스 한도를 지정해 `requestPayment`를 전송한다. 직전 블록의 `precheckRequest`는 `UnregisteredRecipient`를 반환하고 관련 잔액과 요청 수가 유지된다. |
| G4′ 구청 허용 범위 밖 거부 | `g4-out-of-scope` | 0 | 정수기 대여의 `precheckExecution`은 `ScopeNotAllowed`를 반환하고 관련 잔액과 요청 상태가 유지된다. |
| G5 정상 A→D 조명 지급 | `g5-a-to-d` | 1 | 한 영수증에서 A 예금토큰 소각, 기관용 자산 A→D 이전, D 예금토큰 발행 순서를 확인한다. 과태료 인센티브 잔액이 지급액만큼 감소하고 요청이 `Paid`가 된다. |
| G5 정상 H→B 청소 지급 | `g5-h-to-b` | 1 | 시나리오 영수증에서 H 예금토큰 소각, 기관용 자산 H→B 이전, B 예금토큰 발행을 확인한다. |
| G6 D 발행 정지 중 A→D 조명 지급 | `g6-issuance-held` | 0 | 사전 점검은 통과한다. 트레이스에서 `settlementBurn → settle → settlementMint`와 `IssuanceHeld`를 확인한다. 예금토큰·기관용 자산·지원금 배정액·요청 상태가 유지된다. |
| G6 정지 해제 뒤 같은 요청 재실행 | `g6-retry` | 1 | 실패 건과 같은 요청 ID를 사용한다. 세 단계의 결제가 완료되고 요청이 `Ready`에서 `Paid`로 바뀐다. |
| 과태료 인센티브 만료 거부 | `g-expired` | 0 | `precheckExecution`은 `GrantExpired`를 반환하고 관련 잔액과 요청 상태가 유지된다. |

요약 JSON의 `payments`에는 거래 해시, 서명 역할, 대상 주소와 함수, 기대 사유, 영수증 상태와 블록을 담는다. `controls`에는 발행 정지·해제, 시계 이동, 만료 지원금 반환 거래를 담는다. `before`는 거래 포함 직전 블록, `after`는 거래 포함 블록의 값이다. 요청 상태는 `0=AwaitingApproval`, `1=Ready`, `2=Paid`다.

G8의 사례별 폴더에는 다음 파일이 들어간다.

| 파일 | 확인할 값 |
|---|---|
| `evidence_01_input.json` | 사례 ID, 요청 또는 정산 ID, 금액, 수취 주소, 용도, 적용 정책 버전과 승인 거래 참조 |
| `evidence_02_receipt.json` | 체인 ID, 거래 해시, 포함 블록, status, 발신·수신 주소, 가스 사용량 |
| `evidence_03_balances.csv` | 직전·포함 블록의 지급자와 수취인 예금토큰, 은행별 기관용 자산, 건물별 지원금 잔액과 요청 관련 상태 |
| `evidence_05_offchain.csv` | 업무 ID, 온체인 요청·정산 ID, 거래 해시 사이의 연결. 현재는 청구서 ID가 비어 있고 시연 운영 기록(`demo_operating_record`)으로 표시된다. |
| `evidence_06_trace.json` | G6 발행 정지 실패 거래의 원본 트레이스. 요약의 `trace.source`에서 수집 방법을 확인한다. |

## 로컬 리허설 결과

Anvil 체인 31337에서 `rename-1122-fix1-final` 배포로 리허설을 실행했다. 일곱 사례에 01·02·03·05 파일을 각각 생성했다. 전체 거래 해시와 자산의 전후 값은 사례별 영수증과 잔액 파일에서 확인할 수 있다.

| 사례 | 요청 ID | 포함 블록 | status | 관측한 전후 값 |
|---|---:|---:|---:|---|
| `g4-unregistered-recipient` | — | 215 | 0 | H 예금토큰 13,120 유지, 수취 주소의 다섯 토큰 잔액 0 유지, 요청 수 6 유지 |
| `g4-out-of-scope` | 5 | 216 | 0 | A 예금토큰 400,000과 대여 업체 B 예금토큰 0 유지, 요청 `Ready` 유지 |
| `g5-a-to-d` | 3 | 217 | 1 | A 예금토큰·기관용 자산 각각 400,000→390,000, D 각각 0→10,000, 건물 인센티브 40,000→30,000 |
| `g5-h-to-b` | 1 | 170 | 1 | H 예금토큰 93,120→13,120, H 기관용 자산 500,000→420,000, B 예금토큰·기관용 자산 각각 0→80,000 |
| `g6-issuance-held` | 4 | 219 | 0 | A 예금토큰·기관용 자산 각각 390,000, D 각각 10,000, 건물 인센티브 30,000과 요청 `Ready` 유지 |
| `g6-retry` | 4 | 221 | 1 | A 예금토큰·기관용 자산 각각 390,000→380,000, D 각각 10,000→20,000, 건물 인센티브 30,000→20,000, 요청 `Ready`→`Paid` |
| `g-expired` | 6 | 223 | 0 | A 예금토큰 380,000, D 예금토큰 20,000, 건물 인센티브 20,000과 요청 `Ready` 유지 |

## 은행 배치 대응

교수님 문서 §5의 네 은행과 팀의 다섯 은행은 업무 역할을 기준으로 대응한다.

| 교수님 문서의 은행과 역할 | 팀의 은행과 시연 경로 |
|---|---|
| A · 미유올 운영사의 주차 수익 정산계좌 | H · 건물 공용 지갑에서 건물 몫을 전환해 청소비를 지급 |
| B · 구청 운영보전금·성과 인센티브 계좌 | A · 구청 금고와 지원금 발행자가 운영보전금·과태료 인센티브를 지급 |
| C · 관리단·전기업체 및 적격 운영보전금 수급권자 | C · 운영보전금으로 도색 업체에 지급하는 용역 수취 경로. D · 조명 용역 수취 역할. 관리단 지정 계좌와 적격 신청인의 직접 수취는 별도 업무다. |
| D · 청소업체와 별도 적격 신청인 | B · 주차 수익으로 청소 업체에 지급하는 경로. D · 과태료 인센티브로 조명 업체에 지급하는 지원 경로. |

교수님 문서의 A→D 청소비는 팀의 H→B 청소비에 대응한다. 팀의 A→D 시연은 과태료 인센티브로 조명비를 지급하며 G5·G6에서 같은 세 단계의 결제를 검증한다.

## 교수님 모의 패키지의 18개 사례

사례명은 동봉 패키지 `output/test_summary.csv`의 `case` 열을 따른다. GIWA 거래로 재현하는 항목은 위 절차의 사례 ID로 확인한다.

| 사례 | 검증 방법 | 대응 근거 |
|---|---|---|
| `A_관리단_정산` | 범위 밖 | 관리단 지정 계좌로 직접 정산하고 관리비 장부에 반영하는 업무는 팀의 건물 금고 전환·업체 지급과 별개다. |
| `B_미등록_업체_거부` | GIWA 거래로 재현할 사례 `g4-unregistered-recipient` | 미등록 주소로 요청을 보내 `UnregisteredRecipient`와 요청·잔액 불변을 확인한다. |
| `B_승인한도_초과_거부` | Forge `testOverMonthlyLimit` | 월 한도 80,000을 초과한 청소비 요청을 `MonthlyLimit`으로 거부한다. |
| `B_승인권한_위반_거부` | Forge `testWrongCallerEveryVaultFunctionAndRepresentativeCannotApprove` | 건물 대표의 승인 호출을 `ForbiddenRole`로 거부하고 요청과 잔액을 유지한다. |
| `B_정상_청소비_지급` | GIWA 거래로 재현할 사례 `g5-h-to-b` | 팀 배치의 H→B 청소비 80,000 지급에서 토큰과 기관용 자산의 이동을 확인한다. |
| `C_실제고장_단건_수선비` | 범위 밖 | 공용등 고장·단건 수선 청구를 원인으로 주차 수익 45,000을 집행하는 업무는 팀 시나리오에 포함되지 않는다. |
| `C_증빙없는_수선비_거부` | 범위 밖 | 수선 청구서 검증은 체인 밖 업무다. |
| `구청_개방승인_월지급_가정` | Forge `testT11FiveSpacesKeptAllMonthIssues100000` | 개방 조건 충족과 구청 승인 뒤 월 운영보전금 100,000을 건물에 배정한다. |
| `구청_개방승인_없음` | Forge `testT13NoDistrictApprovalCannotIssue` | 지원 프로그램에 공통인 청구 승인 규칙에 따라 구청 승인 기록이 없으면 발행을 거부한다. |
| `신규_성과_인센티브_승인` | Forge `testT14T28EightyPercentApprovedIssues40000` | 이용률 80% 실적을 승인한 뒤 성과 인센티브 40,000을 건물에 배정한다. |
| `신규_성과_60퍼센트_미달` | Forge `testT13UsageBelowThresholdRejected` | 팀 배치에서는 5면 중 3면 이용(60%)이 설정된 80% 기준에 못 미쳐 승인을 거부하고 인센티브 배정액을 유지한다. |
| `은행처리오류_정상복구` | GIWA 거래로 재현할 사례 `g6-issuance-held`, `g6-retry` | 수취 은행 발행 실패 때 관련 상태가 원복되고 스위치를 해제하면 같은 요청이 성공한다. |
| `응답소실_상태조회` | 범위 밖 | 거래 전송 응답 소실과 업무 ID 기준 상태 조회는 RPC·백엔드 복구 업무다. |
| `서로다른_지급ID_동일청구서_중복` | 범위 밖 | 서로 다른 지급 요청을 동일 청구서에 연결하는 중복 검사는 체인 밖 청구 장부의 책임이다. |
| `동일_지급ID_재호출` | Forge `testSecondExecutionRefused` | 이미 지급된 동일 요청의 재실행을 `AlreadyPaid`로 거부해 추가 지급을 막는다. |
| `정산후_5000원_환불_별도조정` | 범위 밖 | 지급 후 환불을 차기 조정채무로 기록하는 업무는 체인 밖 정산에 해당한다. |
| `B_규칙버전_불일치` | Forge `testNewPolicyLimitUsedAtExecution`, `testNewPolicyRecipientUsedAtExecution` | 계약은 실행 시 현재 활성 정책을 적용해 구 정책의 한도·수취인으로 승인된 요청을 거부한다. 모형의 호출자 제공 버전 필드 대신 온체인 정책을 참조한다. |
| `은행D_수취인_사칭` | Forge `testNewPolicyRecipientUsedAtExecution` | 기존 수취인이 은행 고객으로 계속 등록되어 있어도 현재 정책의 허용 수취인에서 빠졌으면 실행을 거부한다. |

## API 모형 대조

교수님 패키지의 `output/test_summary.csv`에서 API와 로컬 토큰 모형은 각각 18개 사례의 예상 상태와 수취 잔액 검사를 통과했다. 은행 처리오류의 경우 API 모형은 자금 이동 전 거절(`FAILED_NO_TRANSFER`), 토큰 모형은 수취 발행 단계의 오류 뒤 상태 복원(`FAILED_ROLLED_BACK`)을 기록했다. 이 수치는 Python 메모리 모형의 기능 결과다. 출처는 `parking_conditional_payment_validation_final.docx` §9·§12-2와 모의 패키지의 `output/test_summary.csv`다.

## GIWA 실행

공개 테스트넷에서 다시 수집하려면 별도의 역할 키 파일을 `LOCAL_KIT_KEYS`로, 블록 번호를 지정해 상태를 조회할 수 있는 GIWA RPC를 `RPC_URL`로 지정한다. [인터페이스의 테스트넷 키와 가스 준비](INTERFACE.md#직접-띄우기)

```sh
python3 tools/local_kit.py deploy --name grant-evidence-rehearsal
python3 tools/local_kit.py scenario --name grant-evidence-rehearsal --prepare-evidence
python3 tools/local_kit.py evidence --name grant-evidence-rehearsal
```

매회 새 이름을 사용한다. 배포에 맞는 역할 키, RPC, 이름을 유지하고 미완료 수집만 이어가려면 마지막 명령에 `--resume`을 붙인다. 보고서에 기록된 사례와 통제 거래는 다시 보내지 않는다. 완료한 보고서는 보존된다. G6에서 발행 정지 직후 실행이 끊겼다면 재개 명령으로 실패 거래와 발행 재개까지 진행한다.

상태를 바꾼 거래 뒤 도구는 영수증 블록을 기준으로 읽는다. G6 실패 거래는 `cast run`으로 추적한 뒤, 실행에 실패하면 RPC의 `debug_traceTransaction`과 `callTracer`를 사용한다. 실패한 발행의 `IssuanceHeld()`와 세 결제 호출의 순서를 확인하고, 사용한 방법을 `trace.source`에 기록한다. 두 방법으로 트레이스를 얻지 못하면 `--local-evidence`로 로컬 리허설 보고서를 지정할 수 있다. 요약의 `complete: false`는 보고서가 미완료라는 뜻이다.

### GIWA Sepolia 결과 (2026-11-22, 코드 `32d1a77`)

잔액은 거래 직전 블록과 포함 블록에서 읽었다. 끝 상태 18개 검사는 GIWA RPC에서 통과했다. [배포 기록](../deployments/giwa-sepolia-grant.json) · [증거 요약](../deployments/giwa-sepolia-grant-evidence.json) · [사례별 입력·영수증·잔액·업무 연결 파일](../deployments/giwa-sepolia-grant-evidence/) · [G6 원본 트레이스](../deployments/giwa-sepolia-grant-evidence/g6-issuance-held/evidence_06_trace.json)

| 사례 | 거래 | status | 보내는 쪽 예금토큰 | 받는 쪽 예금토큰 | 기관용 디지털화폐 (보내는 은행 / 받는 은행) |
| --- | --- | ---: | --- | --- | --- |
| G5 정상 · 청소 80,000 H→B (주차 수익) | [`0x1a5aed68…`](https://sepolia-explorer.giwa.io/tx/0x1a5aed685b28a04435688ddf55cf0ce42cd26fcc40e36b7fe1f86a425849383b) | 1 | 93,120 → 13,120 | 0 → 80,000 | 500,000 → 420,000 / 0 → 80,000 |
| G4 거부 · 미등록 업체로 지급 요청 | [`0xa8f5731b…`](https://sepolia-explorer.giwa.io/tx/0xa8f5731b9ac9494dae888826fd89dc07484169141263974157a7fc1ef43f01e7) | 0 | 13,120 → 13,120 | - | 420,000 → 420,000 / - |
| G4′ 거부 · 구청 허용 범위 밖 용도(렌탈) | [`0xd2301356…`](https://sepolia-explorer.giwa.io/tx/0xd230135633ec0cd4eba2c0270b05cea6882597efd6f1c1a01fa3030b369c46ac) | 0 | 400,000 → 400,000 | 0 → 0 | 400,000 → 400,000 / 80,000 → 80,000 |
| G5 정상 · 조명 10,000 A→D (과태료 인센티브) | [`0x7b155037…`](https://sepolia-explorer.giwa.io/tx/0x7b1550374cf5188b833dd76cb708e90acd84be505fdcd10241774ec323e41896) | 1 | 400,000 → 390,000 | 0 → 10,000 | 400,000 → 390,000 / 0 → 10,000 |
| G6 중간 실패 · D은행 발행 정지 중 조명 10,000 A→D | [`0x683e66b3…`](https://sepolia-explorer.giwa.io/tx/0x683e66b3ec588fb806112d11c66d4e1a89d9eca5efc53df4450cdc9d9dfe52ab) | 0 | 390,000 → 390,000 | 10,000 → 10,000 | 390,000 → 390,000 / 10,000 → 10,000 |
| G6 재실행 · 정지 해제 후 같은 요청 | [`0xbb72c087…`](https://sepolia-explorer.giwa.io/tx/0xbb72c0872b53ba0bb9c04086f476d259a8163ee61075bae023173f505a7d7ce9) | 1 | 390,000 → 380,000 | 10,000 → 20,000 | 390,000 → 380,000 / 10,000 → 20,000 |

보조 거래: D은행 발행 정지 [`0x3d4aedd5…`](https://sepolia-explorer.giwa.io/tx/0x3d4aedd54cd96e95195f786c71a07836488ec4f194ba2e00aceb3bf36eb95013), 해제 [`0x48451365…`](https://sepolia-explorer.giwa.io/tx/0x48451365d1c6e055afa0b54931e615994349925175a801fd947303f9708a1e31), 기한 경과 지원금 지급 거부(status 0, `GrantExpired`) [`0x30f41d11…`](https://sepolia-explorer.giwa.io/tx/0x30f41d1163b58ac17351cedf474f18add47f1537e84413dfa4c12925ba29089c), 미사용 인센티브 반납 [`0xd2ea74a7…`](https://sepolia-explorer.giwa.io/tx/0xd2ea74a7912c8c8bb6d5a2939a97d2252f830fef3f2bae6d707337fa1e45bcea).

G6 실패 거래의 GIWA `debug_traceTransaction`(callTracer) 결과: `executePayment → spend → pay` 안에서 `settlementBurn` 성공, `settle`(기관용 A→D) 성공, `settlementMint`가 `IssuanceHeld()`로 실패해 거래 전체가 되돌았다. 직전·포함 블록의 A·D 예금토큰, 기관용 A·D, 건물 인센티브 잔액, 요청 상태가 모두 같다. (`cast run`은 GIWA 블록 형식을 읽지 못해 RPC trace를 썼다.)

`evidence` 명령은 시계 이동 직후 RPC가 `block not found`를 돌려준 뒤 요청 6의 사전 점검을 옛 상태로 읽어 멈췄다. 이후 `latest`에서 `GrantExpired`를 확인하고 남은 두 거래(기한 경과 거부, 반납)는 같은 도구 서명기로 세션이 보냈다. 이 경위는 증거 JSON의 `completionNote`에 있다.

계약 주소

| 계약 | 주소 |
| --- | --- |
| `DemoClock` | [`0x73e29ed92625711a0490eca0e2390ca46e7fb28c`](https://sepolia-explorer.giwa.io/address/0x73e29ed92625711a0490eca0e2390ca46e7fb28c) |
| `MockWholesaleCBDC` | [`0x0a99aeac3d7cae4ed916f1ea37f4e22211f08939`](https://sepolia-explorer.giwa.io/address/0x0a99aeac3d7cae4ed916f1ea37f4e22211f08939) |
| `MockDepositToken (은행 H)` | [`0x72d5c22a139db6df62f12a820a7c4b3b90d03e14`](https://sepolia-explorer.giwa.io/address/0x72d5c22a139db6df62f12a820a7c4b3b90d03e14) |
| `MockDepositToken (은행 A)` | [`0xff3d8648d6cb988adc062d3b1d2e467912ffa2e2`](https://sepolia-explorer.giwa.io/address/0xff3d8648d6cb988adc062d3b1d2e467912ffa2e2) |
| `MockDepositToken (은행 B)` | [`0x6e7c54891079b89236e534295772e8aa38111299`](https://sepolia-explorer.giwa.io/address/0x6e7c54891079b89236e534295772e8aa38111299) |
| `MockDepositToken (은행 C)` | [`0xd81eac4376240cf75cf91b2ad512d053ff947e67`](https://sepolia-explorer.giwa.io/address/0xd81eac4376240cf75cf91b2ad512d053ff947e67) |
| `MockDepositToken (은행 D)` | [`0x9748842b874056cc78aedfc598d0257681a352e5`](https://sepolia-explorer.giwa.io/address/0x9748842b874056cc78aedfc598d0257681a352e5) |
| `InterbankSettlement` | [`0x5d25e0be0e8e12b9a0efbe28108db7780c77806c`](https://sepolia-explorer.giwa.io/address/0x5d25e0be0e8e12b9a0efbe28108db7780c77806c) |
| `BuildingGovernance` | [`0xeed340875ff358b129996f0e2437357ff50d9f7c`](https://sepolia-explorer.giwa.io/address/0xeed340875ff358b129996f0e2437357ff50d9f7c) |
| `SettlementVault` | [`0xb45f1a48e04875340079804233b5484f7e348335`](https://sepolia-explorer.giwa.io/address/0xb45f1a48e04875340079804233b5484f7e348335) |
| `GrantIssuer` | [`0xa7d80ae23f34c3761450b0d9d40502e3b3911710`](https://sepolia-explorer.giwa.io/address/0xa7d80ae23f34c3761450b0d9d40502e3b3911710) |
