# Phase 5-A — 최신 5은행 FastAPI 연결 및 실제 EVM 검증

검증일: 2026-11-20 KST. 기준: [최신 계약 호환성 보고서](CONTRACT_LATEST_COMPATIBILITY_REPORT.md).

**기존 거래 프레임워크를 유지하면서 최신 5은행 연결 검사를 통과했고, FastAPI Job으로 H 토큰 93,120원 전환 및 H→B 청소비 80,000원 지급·잔액 13,120원을 실제 Anvil에서 확인했다.** 실제 GIWA 성공이나 FastAPI 바우처 전체 E2E 완료를 의미하지 않는다.

실행 증거: [phase5_multibank_evidence.json](verification/phase5_multibank_evidence.json). 과거 Phase 4 보고서는 당시 구현·검증 이력으로 유지한다.

## 1. 변경한 파일과 유지한 구조

| 파일 | 변경 |
|---|---|
| `app/config.py`, `.env.example` | `CONTRACT_ROOT`, `CHAIN_ABI_ROOT`. 기본 계약 루트 `contracts-main`, ABI는 해당 루트/abi |
| `app/contract_registry.py` | 7종 ABI 재사용, 5은행 11개 계약·25개 역할의 주소/중복/필수 항목 검증. H/A 재원 매핑·은행별 토큰 조회. VotesAlreadyCast 사유 |
| `app/chain.py` | H/A 연결 분리, 모든 은행 wholesale/settlement/tokenOf 검사, 재원별 Job 바인딩, H 전환·잔액, 5개 토큰 이벤트, 동일 TX 결제 증빙 검증, 합의 조회/인코딩 |
| `app/actions.py`, `app/schemas.py` | 은행 H/C/D 역할, 대표 전용 record_agreement, 합의 조회 필드, 전환·지급 액션 H 지원 |
| `app/main.py` | 생성 시 재원별 contract/signer 저장·권한 검사·거부 감사. 기존 멱등 재조회 우선. 합의 Job의 target_proposal_id 및 액션 목록 |
| `app/business.py`, `app/support.py` | 합의 업무 이력·receipt/getter 대조, 5은행 지급의 원자적 증빙 검사 |
| `app/settlement_api.py`, `app/settlements.py` | H 입금확인 역할, 기존 A 프로필 호환. 최초/재조회 입금확인 시각의 UTC 표기 통일 |
| `app/ledger.py` | H 잔액·입금, 합의 이벤트, 다은행 결제 증빙, 조명 목적, 기관 역할. 공개 evidence 원문 제외 유지 |
| `tests/test_multibank.py` | 주소·역할·재원 바인딩·합의 selector·안전 투영·5은행 이벤트·불완전 결제 증빙 검사 |
| 기존 ABI/조회/통합 테스트 | 새 루트와 오류54/이벤트70 inventory. PostgreSQL 테스트 전용 URL override 및 바인딩/오프라인 멱등 재조회 검사 |
| `tools/verify_contract_evm.py` | 실제 5은행 FastAPI 흐름·거부·장부 대사. 새 UUID schema, 고유 Job 집계, 직접 롤백 fixture 구분·가스 비용 기록 |

`app/transactions.py`의 Job 잠금·nonce 예약·Fernet·서명 영속화·동일 바이트 재전송·receipt 상태 전이는 수정하지 않았다. DB 모델·Alembic migration도 변경하지 않았다. 별도 Worker/Indexer/서비스는 없다.

## 2. 실제 계약·ABI·주소 매핑

7종 ABI는 그대로 사용한다. 5개 MockDepositToken 인스턴스 모두 같은 `MockDepositToken.json`을 사용하며 주소와 은행 연결은 각각 검증한다.

| 내부 인스턴스 | manifest 키 | 용도 |
|---|---|---|
| MockDepositTokenH | MockDepositToken (은행 H) | Vault 주차수익·전환·청소 지급 |
| MockDepositToken | MockDepositToken (은행 A) | Issuer 지원금·구청 예산 승인/충전·반납 |
| MockDepositTokenB | MockDepositToken (은행 B) | 청소·렌탈 업체 토큰 |
| MockDepositTokenC | MockDepositToken (은행 C) | 도색 업체 토큰 |
| MockDepositTokenD | MockDepositToken (은행 D) | 조명 업체 토큰 |

나머지는 BuildingGovernance/SettlementVault/VoucherIssuer/MockWholesaleCBDC/InterbankSettlement/DemoClock이다. 각 주소의 code 존재, chainId 91342, 은행별 token.bank/wholesale/settlement, wholesale 은행 등록 및 settlement.tokenOf, Vault H·Issuer A·거버넌스·주민·시계 연결을 검사한다. `_validate_links`를 우회하거나 제거하지 않았다. 실제 Anvil에서 bankC 역할만 잘못 지정한 별도 로컬 manifest는 서명 전에 ChainMisconfigured로 거부됐다.

기존 2은행 프로필은 A가 주차수익과 지원금을 담당하는 매핑을 유지한다. `record_agreement`는 이 구배포 프로필에서 액션 목록에 노출하지 않고 직접 요청은 501 ACTION_NOT_SUPPORTED다. 최신 ABI만으로 구배포에 신설 함수가 있다고 가정하지 않는다. B 토큰이 없는 4은행 배포는 이번 지원 대상이 아니며 정적 검증에서 거절한다.

원본 Solidity·ABI·배포 manifest는 수정하지 않았다. 기존 감사의 입력 해시와 재대조했다. 쓰기 허용은 **새 Anvil 배포의 ignored 실행용 사본**에만 설정했으며 기존 GIWA 증거 파일에는 추가하지 않았다.

## 3. 신규 합의 등록 API

기존 `POST /v1/actions/record_agreement` → dispatch → Job polling을 사용한다. Bearer는 해당 건물 대표 권한이어야 한다. 서버가 ABI 함수와 대표 signer를 결정하며 클라이언트 signer/contract 입력은 받지 않는다.

```json
{
  "building_id": "building-1",
  "payload": {
    "proposal_id": 1,
    "yes_count": 6,
    "yes_weight": 6,
    "evidence": "0x1111111111111111111111111111111111111111111111111111111111111111"
  }
}
```

`Idempotency-Key`는 기존처럼 필수다. 생성 응답은 UUID `id`, CREATED, action=record_agreement, function=recordAgreement, signer_role=representative, target_proposal_id="1"을 제공한다. 확정 후 AgreementRecorded.id, yesCount/yesWeight/evidence와 ProposalClosedEvent 및 receipt 블록의 proposal getter를 대조한다. 정책·안건 조회에는 `agreement_recorded`, `decision_method`를 추가했다.

- `representative_reported_agreement`: 조회창에서 합의 이벤트 확인. 대표가 제출한 오프체인 집계이며 개별 주민 동의 진위의 온체인 입증이 아니다.
- `onchain_votes`: 개별 체인 투표가 확인되는 경우.
- `unknown`: 현재 조회창/상태만으로 방식 확인 불가. agreement_recorded=false는 조회창 내 이벤트를 확인하지 못했다는 뜻이며 과거 합의 부존재의 증명으로 사용하지 않는다.

기존 vote·close_proposal을 유지했다. 동일 안건에 체인 투표가 있으면 recordAgreement 시뮬레이션이 VotesAlreadyCast/ VOTES_ALREADY_CAST로 거부한다. 실제 API→Anvil에서 이 사례와 TX hash 없음·잔액 불변을 확인했다. 합의 후 closed 안건의 투표/종료 제한도 컨트랙트를 따른다. 원문 증빙을 새 공개 API에 저장·공개하지 않는다. 공개장부에서는 evidence 필드를 제외하고 id·집계 숫자만 투영한다.

## 4. 재원별 signer 결정·보존

Job 생성 시 기존 멱등 키를 먼저 확인한다. 재요청이면 RPC 재조회·재바인딩 없이 기존 Job을 반환한다. 새 전환 Job은 프로필의 주차 토큰/H를, 새 지급 Job은 **확정 블록의 실제 getRequest(request_id).source**를 읽어 결정한다.

| 업무 | signer | 대상 |
|---|---|---|
| 주차수익 전환 | bankH | H.convertSettlement(Vault, settlementId, amount) |
| 주차수익 지급 source=0 | bankH | Vault.executePayment(requestId) |
| 지원금 지급 source=1 | bankA | Vault.executePayment(requestId) |
| 지원금 발행 | bankA | Issuer.issueClaim |
| 구청 승인·충전 | district | A.approve / Issuer.fundBudget |

결정된 contract_name/address·signer_role·actor_role를 기존 CREATED Job에 저장한다. 해당 은행 역할이 principal에 없으면 403과 거부 감사를 남긴다. 두 은행 역할을 가진 principal도 source에 맞는 역할로 저장된다. Dispatch는 그 signer로 기존 nonce 잠금·precheck/eth_call을 다시 수행한다. 요청 source는 체인 요청의 불변 필드이며 정책·승인·한도·잔액은 실행 시 다시 검사한다. Ready 표시는 주민 조건 상태이고 실행 성공 보장이 아니다.

서명된 Job에는 새 바인딩을 적용하지 않는다. 기존 signed deployment/signer 검증과 저장된 바이트 재전송을 유지한다. 배포 교체 시 기존 Job·nonce를 변경하거나 재서명하지 않는다. 새 배포에 맞지 않으면 거절하며 운영 pending 정리는 별도 작업이다.

## 5. 조회·거래 증빙

- 주차수익은 H.balanceOf(Vault), 배정 지원금은 Issuer.voucherBalance(Vault,0/1), 미배정 예산은 Issuer.budget(program)이다. A 예산 승인·충전을 H로 전역 치환하지 않았다.
- H 전환 receipt에서 SettlementConverted(bankH)/H DepositRecorded/DepositIssued/Transfer와 getSettlement·H Vault 잔액을 대조한다. DemoClock 기준 기간과 UTF-8 우측0패딩 bytes32 정산 ID 규칙은 유지한다.
- 5은행 지급은 request 원본·Paid getter·PaymentExecuted의 실제 payerBank/payeeBank·tokenOf를 읽고 동일 receipt의 InterbankSettled 및 소각/wholesale 이전/발행 Transfer 주소·금액·순서를 확인한다. 같은 은행 결제는 SameBankSettled와 단일 Transfer를 검증한다.
- H/A/B/C/D를 모두 디코딩한다. 실 Anvil의 확정 Job에서 unknown 이벤트가 없었고, C/D를 포함한 5개 토큰별 Transfer 디코딩은 별도의 합성 ABI 테스트로 검증했다. C/D 실제 FastAPI 지급은 후속 범위다.
- 공개장부는 기존 `/v1/ledger/{building_id}?include_activity=true`와 익명 `?public=true`를 유지한다. 잘못된/누락된 결제 증빙은 missing_event로 처리하며 effect를 지급 완료로 계산하지 않는다. 원문 evidence·지갑 주소·내부 감사 JSON의 공개 제외는 유지한다.

## 6. 테스트 결과·실패 해결 이력

| 검사 | 결과·범위 |
|---|---|
| Python 전체 app 회귀 | **187 passed / 2 skipped**, 233.54초. `tests --ignore=tests/integration/test_postgres.py` |
| 실제 PostgreSQL | **26 passed**, 60.22초. 신규 로컬 PostgreSQL, UUID codex_pgtest schema에만 migration·테스트. Railway 접속 없음 |
| Foundry | **200 passed / 0 failed / 0 skipped**, 20 suites, exit=0 |
| 계약팀 Python 도구 | **23 passed**, UTF-8 모드. 원본 도구 미수정 |
| FastAPI→Anvil | **고유 확정 Job11 / 고유 사전 거부 Job4**. 멱등 재실행 포함 액션 결과16개. 새 5은행 배포·실서명·실 receipt·실 PostgreSQL UUID schema |
| 실제 Anvil 원자성 실패 | 직접 결제 fixture TX2개 status=0, logs=0, 자산 스냅샷 불변. FastAPI Job 실패 거래로 집계하지 않음 |
| GIWA | 읽기·쓰기 미실행. Python의 opt-in 실체인 테스트2건 skip |

초기 Python 실패1건은 실행 중 ABI inventory 테스트의 record_agreement 입력/반환 기대 항목을 추가하면서 해결했다. 최종 targeted 45건도 별도 통과했다. 초기 PostgreSQL 24 passed/1 failed는 timestamp가 최초 UTC, 재조회 KST로 직렬화되는 차이였다. 기록 시각을 UTC로 정규화한 후 전체25건 재통과, 새 멱등 바인딩 테스트 추가 후 **전체26건을 한 번에 재통과**했다. 과거 실패를 실체인/컨트랙트 결함으로 분류하지 않는다.

PostgreSQL에서는 SELECT 1·dialect를 확인했고 upgrade/downgrade·unique·동시 Job/nonce·암호화 서명 복구·기존 정산/지급/바우처·장부 회귀와 새 H/A 바인딩을 검증했다. 사전/사후 로컬 public 테이블 행 수가 동일하고 codex_pgtest schema는 0개다. 실제 Anvil용 evm_job_UUID도 완료 후 삭제했다. 운영 public에는 연결·migration·데이터 변경이 없으며 DB 비밀번호/전체 접속 URL은 증거에 포함하지 않았다.

재실행은 `python -m pytest tests --ignore=tests/integration/test_postgres.py -q`를 기본으로 한다. PostgreSQL은 POSTGRES_TESTS=1과 비공개 POSTGRES_TEST_DATABASE_URL에 별도 테스트 DB를 지정해 `python -m pytest tests/integration/test_postgres.py -q`로 실행한다. 미지정 시 기존 .env DATABASE_URL fallback이 있으므로 대상 DB를 먼저 확인한다. 실제 EVM 도구는 로컬 전용 18545/55439·비포크 Anvil을 강제하며 EVM_DEPLOYMENT_FILE/EVM_ROLE_KEYS_FILE/EVM_OUTPUT_DIR에는 새 ignored 로컬 자료만 지정한다. 이번에 띄운 Anvil/PostgreSQL은 검증 후 종료하고 재검토용 ignored 데이터 파일은 보존했다.

## 7. 실제 FastAPI→Anvil 실행 증거

새 배포: `phase5-1120-final.local.json`. 이전 GIWA 증거 배포나 이전 시연 상태를 재사용하지 않았다. 비포크 Anvil, chainId91342, 새로운 로컬 전용 역할 키를 사용했다.

1. 대표 정책 제안, 대표 합의6/가중치6 등록, 활성 정책 조회.
2. platform이 매출160,000의 기존 정산 경로로 건물93,120 제출. H의 시연용 입금확인 후 H.convertSettlement. 실제 Vault H 잔액93,120.
3. 주차수익을 도색 scope에 지급하는 요청, 미등록 수취인 요청을 PRECHECK_FAILED로 거절. TX hash/nonce/서명 바이트 없음, 자산 불변.
4. 청소 지급 요청·용역 확인 후 승인 부족의 H 실행을 PRECHECK_FAILED로 거절. A의 주차 지급 요청도 생성 단계에서 403.
5. 주민2명 승인 후 H.executePayment. H 소각→wholesale H→B→B 발행을 동일 receipt에서 대조. Vault13,120, 업체 B80,000.
6. 같은 멱등 키 재요청·재dispatch의 Job ID·TX hash·nonce 일치 및 자산 추가 변동 없음.
7. 별도 안건에 주민 투표 후 합의 등록은 VOTES_ALREADY_CAST. 개별 vote 경로 보존.
8. 정책·지원금 조회 HTTP200, Issuer A 연결·등록 상태 확인. 지급 Job CONFIRMED와 체인 Paid 및 장부 proof_status=confirmed 대사.

지급 TX: `0x96b950de89f0d3880c474a84478c57285a7d94f36ffef5aead2d3f957bb15c62` — **로컬 Anvil 증거이며 GIWA 탐색기 링크를 만들면 안 된다.**

별도 음성 fixture는 실제 A의 구청 예금을 로컬에서만 준비해 InterbankSettlement.pay를 직접 실행했다. 중간 wholesale 부족과 마지막 B mint의 NotRegisteredCustomer를 callTracer·selector·receipt status0으로 확인했다. H/A/B/C/D·wholesale·누적값·예금·프로그램 예산/배정 잔액 스냅샷은 동일하다. 실패 TX의 ETH gas 비용은 실제 지출됐으며 계약 자산 롤백과 구분했다.

이 직접 fixture는 **FastAPI execute_payment에서 precheck를 통과한 뒤 조건이 바뀌어 실제 REVERTED receipt를 받는 E2E**를 대신하지 않는다. 해당 경쟁 상황의 Job 처리는 기존 합성 회귀로 검증됐고, 실제 EVM Job 음성 시나리오는 후속 검증 항목으로 남긴다. 연결 검사나 실제 precheck를 우회해 성공을 만들지 않았다.

## 8. 시연 정책 차이·미검증·다음 단계

최신 배포 기준으로 청소 H→B80,000, 도색 A→C100,000, 조명 A→D20,000을 적용했다. 기존 v1.1의 단일 도색120,000(운영보전금100,000+인센티브20,000)은 최신 프로그램 scope 분리와 다르다. 요구사항 원문을 수정하거나 폐기하지 않았다. 팀에서 최종 발표 시나리오·용어·수취 은행·주민 합의 방식을 확정해야 한다. PG3%·건물93,120 정책은 변경하지 않았다.

남은 범위:

- FastAPI 지원금 예산 준비→심사→발행→A→C/D 지급→만료 반납 전체의 실제 EVM. 이번에는 A Issuer 연결/조회와 source1 signer의 PostgreSQL·합성 검증까지다.
- C/D 실제 지급 receipt·공개장부, 같은 은행 지급의 실제 EVM 검증. 5개 인스턴스 디코딩과 증빙 누락 거부는 합성 테스트로 구분한다.
- 실제 EVM의 post-precheck 경쟁으로 Job이 REVERTED가 되는 시나리오와 실패 Job/공개장부 대사.
- 실제 GIWA 읽기·승인된 disposable 쓰기, 운영 키/가스/고객/예산 준비, 모바일·PC 실화면 인수.
- 운영 migration0003·배포별 기존 settlementId 충돌·pending Job/nonce 보존 계획. 이번에는 운영 변경 없음.
- 공개 범위·증빙 원본 보관/진위 확인·외부 인증 정책, 제한된 로그 조회창 밖 합의/전체 이력 처리는 기존 미결로 유지.

**Phase 5-A의 핵심 완료 기준인 실제 FastAPI H 전환·H→B 지급은 충족했다.** 기존 프레임워크를 유지해 Phase 5-B 지원금·C/D 지급·만료 반납 E2E를 진행할 수 있다. 다만 이 판정은 GIWA 배포·쓰기 승인이나 전체 시연 완료 판정이 아니다.
