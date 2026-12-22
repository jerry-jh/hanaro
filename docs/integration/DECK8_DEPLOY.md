# 은행 8개 GIWA Sepolia 배포 절차

승인된 배포 세션에서 실행한다. 대상 체인 ID는 `91342`다. 로컬 검증 결과는 [기술 아키텍처 요약](DECK8_SUMMARY.md)에 기록한다.

## 서명 역할 준비

배포와 장표 재현은 `DECK8_ROLE_SIGNER_PRIVATE_KEYS_JSON`의 역할별 서명자를 사용한다. 모든 역할은 서로 다른 EOA여야 한다. 아래의 재사용은 이전 배포의 계정이 해당 역할의 주체로 승인된 경우에 가능하다.

| 역할 | 주소 준비 |
| --- | --- |
| `deployer`, `centralBank`, `district`, `platform`, `operator` | 동일 주체라면 기존 주소 사용 가능 |
| `bankA`, `bankB`, `bankC`, `bankD`, `bankH` | 해당 은행 주체로 승인된 주소. 은행 문자의 의미가 달라졌으므로 아래 표 기준으로 확인 |
| `bankE`, `bankF`, `bankG` | 이전 매니페스트에 없는 은행 역할의 서로 다른 주소 |
| `representative`, `owner1` … `owner8` | 건물 2 관리단과 세대 역할. 기존 주소 재사용 가능 |
| `building1Representative`, `building1Owner1`, `building1Owner2`, `building3Representative`, `building3Owner1`, `building3Owner2` | 건물 1과 건물 3의 대표·세대 역할별 주소 |
| `vendor`, `paintingVendor`, `lightingVendor` | 청소·수선도색·조명 업체. 기존 업체 주소 재사용 가능 |

`building1`, `building2`, `building3` 주소는 배포 후 생성되는 금고 지갑이다. 각 은행의 체인 계정에 지급할 기관용 디지털화폐 잔액과 서명자의 네이티브 가스 잔액은 별도로 관리한다.

| 역할 ID | 기존 배포 | 새 배포 |
| --- | --- | --- |
| `bankA` | 구 지원금 조달 | A은행 미추홀구 구금고 |
| `bankB` | 청소·임대 수취 | B은행 미유올 정산은행 |
| `bankC` | 도색 수취 | C은행 건물 1 아파트 관리단 |
| `bankD` | 조명 수취 | D은행 건물 2 빌라 관리단 |
| `bankE` | — | E은행 건물 3 주택 관리단 |
| `bankF` | — | F은행 청소업체 수취 |
| `bankG` | — | G은행 수선·도색업체 수취 |
| `bankH` | 주차수익 전환·지급 | H은행 조명업체 수취 |

기존 역할 ID는 기존 매니페스트를 선택하면 기존 의미로 동작한다. 새 배포에서 동일 업무를 이어갈 때는 기존 주차수익 `bankH` → `bankD`, 청소업체 `bankB` → `bankF`, 도색업체 `bankC` → `bankG`, 조명업체 `bankD` → `bankH`에 맞춰 principal과 signer를 설정한다. `bankA`는 구금고를 유지한다. 건물 2의 102·103·104호는 각각 `owner1`, `owner2`, `owner3`이다.

## 체인 배포와 증빙 생성

세션에 `DECK8_RPC_URL`, `DECK8_ROLE_SIGNER_PRIVATE_KEYS_JSON`을 주입한다. 2026년 11월 24일 GIWA Sepolia 실측 `gasPrice`는 약 **0.001 gwei**였다. 거래 영수증의 L2 수수료는 10만 gas당 약 `1e-7 ETH`, L1 수수료는 거래당 약 `1e-16 ETH`였다. 로컬 Anvil 실측은 배포 약 **3,652만 gas**(이 중 `deployer` 약 3,528만 gas), 시나리오 약 **768만 gas**다. 시나리오에서 `bankA`는 역할별 최대인 약 162만 gas, `district`는 약 143만 gas, 건물 2·3 대표는 각각 약 100만 gas를 사용했다. 주소에 따라 가스 사용량이 달라진다.

GIWA 배포는 `deployer`가 다른 30개 역할의 잔액을 각각 기본 **50,000,000,000,000 wei (0.00005 ETH)**까지 충전한다. 기준 이상인 역할은 건너뛴다. `--fund-wei`로 기준을 바꾸거나 `--fund-wei 0`으로 충전을 생략할 수 있다. 첫 충전 전에 송금당 21,000 gas와 배포 여유분 5,000만 gas에 현재 `gasPrice`를 적용해 수수료를 추산한다. `deployer` 잔액이 전체 충전액과 추산 수수료의 합보다 적으면 어떤 거래도 보내기 전에 중단한다. `--local`에서는 기본 기준이 **1 ETH**이며, `deployer`를 포함해 기준 미만인 역할의 잔액을 Anvil에서 직접 설정한다. 로컬에서는 충전 후 예상 `deployer` 잔액이 배포 여유분을 충당하는지 확인한다.

`deploy --dry-run`은 거래를 보내지 않고 역할별 공개 주소·현재 잔액·충전 예정액, `deployer` 필요액과 현재 `gasPrice`를 JSON으로 출력한다. 실제 배포에 `--fund-wei`를 지정할 경우 미리보기에도 같은 값을 지정한다.

저장소 루트에서 실행한다.

```sh
cd contracts
python3 tools/deck8.py deploy --dry-run --manifest deployments/giwa-sepolia-deck8.json
python3 tools/deck8.py deploy --manifest deployments/giwa-sepolia-deck8.json
python3 tools/deck8.py scenario \
  --manifest deployments/giwa-sepolia-deck8.json \
  --evidence deployments/giwa-sepolia-deck8-evidence.json \
  --local-evidence ../docs/integration/verification/deck8/scenario.json
```

배포 명령이 거래 영수증에서 계약 주소·배포 블록·가스 사용량을 수집해 [배치 템플릿](../../contracts/deployments/giwa-sepolia-deck8.template.json)에 대응하는 새 매니페스트를 작성한다. `banks`의 예금토큰 8개, `buildings`의 금고·거버넌스 3쌍, `roles`의 실제 서명 주소, `vendorBanks`, `defaultBuilding`, `scenarioPeriod`를 확인한다. 증빙 파일에서 해시·블록·영수증 상태·전후 잔액을 대조한다. 받는 은행 발행이 중단된 경우의 상태 0 영수증과 같은 요청의 재실행 상태 1 영수증을 각각 확인한다. RPC가 실행 트레이스를 제공하지 않는 경우 도구는 `--local-evidence`의 로컬 재현 트레이스를 별도로 기록한다.

시나리오를 적용한 뒤 `contracts`에서 `python3 tools/deck8.py refusal-proof --manifest deployments/giwa-sepolia-deck8.json --evidence refusal-proof.json --dry-run`으로 미리 확인한다. `--program`은 기본 `parking`(80,000원), `operating`(100,000원), `incentive`(40,000원) 중 하나다. 미리보기는 `eth_call` 거부 사유와 예정 서명 주소·nonce·gas를 출력한다. `--dry-run`을 빼고 실행하면 `UnregisteredRecipient`를 확인한 뒤 건물 2 대표가 고정 gas 300,000으로 거래 한 건을 보낸다. 증빙 JSON에서 상태 0 영수증, 같은 블록에서 재현한 거부 사유, 거래 직전과 거래 블록의 잔액, GIWA 탐색기 링크를 확인할 수 있다. 전송 뒤 증빙 생성에 실패하면 출력된 `transactions.jsonl`의 확정 해시를 먼저 확인한다.

배포 또는 시나리오를 실행하면 `contracts/.local-kit/deck8/` 아래의 실행별 로그 경로가 출력된다. `transactions.jsonl`에 서명 해시, nonce, 확정 블록과 상태를 남긴다. Forge는 거래 계획을 시뮬레이션하고, 배포 도구가 각 거래를 순서대로 서명해 영수증을 확인한다.

Forge와 Cast의 RPC 요청은 50ms 이상 간격으로 전송한다. 요청 제한이나 블록 조회 지연이 발생하면 `--retries`와 `--interval` 설정에 따라 해당 요청을 다시 보낸다. 도구 실행이 실패하면 stderr에서 하위 명령과 비밀값을 가린 마지막 40줄을 확인할 수 있다.

부분 배포에서 중단된 경우 같은 작업 폴더에서 `deploy`를 다시 실행하면 직전 충전의 확정 여부를 확인하고 지갑별 부족분만 충전한다. 도구는 확인된 nonce와 현재 pending nonce를 기준으로 새 계약 세트를 처음부터 배포한다. 이전 실행에서 확정된 계약은 체인에 남고 로그도 보존된다. 새 매니페스트에는 새 배포에서 확인한 계약 주소만 기록된다.

장표 시나리오는 정산 ID와 심사 월이 정해진 재현 절차다. 이미 체인에 일부 거래가 확정된 중단 상황에서는 블록과 영수증을 먼저 확인한다. 별도 빈 배포를 쓰기 시연용으로 준비하면 UI에서도 청소비 지급 직전 93,120원, 지급 직후 13,120원, 업체 80,000원을 재현할 수 있다. 같은 증빙 배포에서 시연하면 이전 누적액이 반영된다.

## 백엔드와 두 앱 전환

| 프로세스 | 환경변수 | 형식 |
| --- | --- | --- |
| 백엔드 | `CHAIN_DEPLOYMENT_FILE` | 배포된 백엔드에서 읽을 수 있는 Deck8 매니페스트 JSON 경로 |
| 백엔드 | `LEDGER_BUILDING_ID` | 기본 장부 대상의 건물 ID 문자열. 매니페스트의 `defaultBuilding`과 일치 |
| 백엔드 | `AUTH_TOKEN_HASHES_JSON` | Bearer 토큰 원문을 UTF-8로 인코딩한 바이트의 SHA-256 해시(64자리 hex)를 키로 하는 한 줄 JSON 객체. principal마다 `user_id` 문자열, `roles`와 `building_ids` 문자열 배열을 지정. 역할과 범위는 아래 표 참조 |
| 백엔드 | `ROLE_SIGNER_PRIVATE_KEYS_JSON` | 역할명을 키로, 해당 매니페스트 역할 주소의 32바이트 개인 키를 hex 문자열로 지정하는 한 줄 JSON 객체. 쓰기 키는 `representative`, `platform`, `bankD`, `bankA`, `owner1`, `owner2`, `district`, `operator`에 등록 |
| PC·모바일 서버 | `HANARO_BUILDING_ID` | 프록시와 모바일 화면에 사용하는 건물 ID 문자열. `LEDGER_BUILDING_ID`와 일치 |
| PC 빌드 | `NEXT_PUBLIC_BUILDING_ID` | PC 화면의 공개 장부·시연용 건물 ID 문자열. `HANARO_BUILDING_ID`와 일치. 변경 시 PC 재빌드 |
| PC·모바일 서버 | `HANARO_DEMO_TOKENS_JSON` | 역할명을 키로, 고유한 16자 이상의 Bearer 토큰 원문을 값으로 하는 한 줄 JSON 객체. 아래 표의 역할명을 사용하고 각 토큰의 해시를 백엔드의 해당 principal에 연결. Base64url 형식 사용 가능 |

PC 기관 화면에서 세 건물을 조회하고 두 앱에서 건물 2를 시연하는 구성이다. 역할별 토큰과 principal을 하나씩 등록한다. 은행 계좌와 거래 목록 API는 기본 건물에 대한 접근 권한을 확인한다.

| principal 역할과 Next 토큰 키 | `building_ids` | 사용처 |
| --- | --- | --- |
| `district`, `platform`, `operator` | `["building-1", "building-2", "building-3"]` | 구청의 세 건물 지원금 심사 결과, 미유올 정산, 운영자 화면 |
| `bankA`, `bankB`, `bankC`, `bankD`, `bankE`, `bankF`, `bankG`, `bankH` | `["building-1", "building-2", "building-3"]` | 은행별 고객, 계좌와 건물별 거래 조회 |
| `centralBank`, `vendor` | `["building-1", "building-2", "building-3"]` | 한국은행 은행 간 결제, 업체별 입금 내역 |
| `representative` | `["building-2"]` | 건물 2 관리단 결의와 지급 요청 |
| `owner1`, `owner2`, `owner3` | `["building-2"]` | 각각 모바일 102·103·104호. 지급 시연의 확인과 승인은 `owner1`, `owner2` |
| `owner4`, `owner5`, `owner6`, `owner7`, `owner8` (선택) | `["building-2"]` | 추가 주민을 실연동 시연에서 선택할 때 등록 |

`bankD`는 주차수익 전환·지급을, `bankA`는 지원금 발행·지급을 서명한다. `operator`는 다음 시연 월 이동과 만료 반납을 서명한다. `owner3`부터 `owner8`까지는 해당 역할로 온체인 투표·용역 확인·지급 승인을 실행할 때 서명 키를 추가한다. 모바일 102·103·104호의 조회와 앱 내 투표는 principal 토큰으로 연결한다.

1. 승인된 Vercel 백엔드 빌드에 새 매니페스트와 `contracts/abi`를 포함한다. 백엔드의 `CHAIN_DEPLOYMENT_FILE`을 `contracts/deployments/giwa-sepolia-deck8.json`으로, `LEDGER_BUILDING_ID`를 `building-2`로 지정한다. `CHAIN_RPC_URL`, `CHAIN_ID` 및 기존 Supabase `DATABASE_URL`을 확인하고 `CHAIN_PUBLIC_LEDGER_TO_BLOCK`을 비운다. 먼저 `CHAIN_WRITES_ENABLED=false`로 시작한다.
2. 표에 따라 백엔드 principal과 두 Next 서버의 대응 토큰을 설정한다. 백엔드 `/health`, `/ready`, `/v1/deployment`와 구청 역할의 `/v1/support/outcomes?period=202611`을 확인한다.
3. 두 앱의 `HANARO_API_BASE_URL`, `HANARO_BUILDING_ID`를 전환한다. PC 빌드에서도 `NEXT_PUBLIC_BUILDING_ID`를 맞춘다. Real 모드에서 구청 심사, 은행별 보유 잔액과 건물 2의 모바일 세대를 검증한다. [Vercel 배포 환경변수](DEPLOY_VERCEL.md#환경변수)
4. 실연동 쓰기가 승인된 경우에 `ROLE_SIGNER_PRIVATE_KEYS_JSON`을 매니페스트의 쓰기 역할 주소와 맞춘다. 기존 Job의 `TRANSACTION_ENCRYPTION_KEY`를 유지하고 `CHAIN_WRITE_CONFIRMATION`, `CHAIN_WRITES_ENABLED`, 매니페스트의 `writeEnabled`를 확인한다. PC와 모바일에서 각 확정 Job의 해시와 D→F 단계 영수증을 대조한다. [실연동 시연의 설정](LIVE_WRITES.md)

## 되돌리기

쓰기를 먼저 끄고 확정 여부가 남은 Job은 새 배포의 매니페스트와 영수증을 사용해 확인한다. `CHAIN_DEPLOYMENT_FILE`을 보존된 `contracts/deployments/giwa-sepolia-grant-integration.json` 또는 이전 승인 사본으로 복원한다. 이전 `LEDGER_BUILDING_ID`와 앱의 건물 ID, 이전 블록 조회 범위, 역할 토큰·signer 설정을 함께 복원한다. 이전 백엔드와 두 앱의 Vercel 버전으로 롤백해야 하는 경우 배포 ID 기준 절차를 따른다. `/ready`와 다섯 은행 공개장부를 확인한 후 쓰기 설정을 다시 검토한다. [Vercel 롤백](DEPLOY_VERCEL.md#롤백)

## 로컬 재현

저장소 루트에서 `scripts/check-all.sh`를 실행해 계약, 백엔드와 두 앱의 빌드를 준비한다. [브라우저 검증 준비](LIVE_WRITES.md#로컬-검증)를 마친 뒤 아래 명령을 실행한다.

```sh
HANARO_DECK8=1 HANARO_LIVE_DOCKER=1 node tools/live_writes_browser.mjs
```

스크립트가 루프백 Anvil과 임시 PostgreSQL을 띄운다. 위 명령은 PostgreSQL 서버와 브라우저를 Docker에서 실행한다. 표준 화면 대조는 장표 시나리오를 반영한 배포를 사용하고, PC·모바일 실연동 시연은 같은 구조의 빈 배포를 사용한다. 매니페스트와 시나리오 증빙, 화면별 비교와 스크린샷은 `.frontend-verification/deck8/`에 저장된다.
