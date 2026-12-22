# Phase 5-C-1 — GIWA Sepolia 실제 읽기 검증

검증 기준일: **2026-11-21 KST**. 코드 기준: Git `49cae6f` 이후 업무 코드 변경 없음. **공식 공개 RPC에서 최신 5은행 integration 배포의 실제 읽기 검증을 완료했다.** 거래 제출·배포·키 생성·DB 변경은 하지 않았다.

기계 판독 증거: [phase5_giwa_read_evidence.json](verification/phase5_giwa_read_evidence.json). 후속 절차: [배포 계획](PHASE5_GIWA_DEPLOYMENT_PLAN.md), [Railway 점검표](RAILWAY_DEPLOYMENT_CHECKLIST.md).

## 1. 판정과 상태

| 항목 | 상태 | 확인 결과 |
|---|---|---|
| 공식 RPC·chainId | 완료 | `https://sepolia-rpc.giwa.io`, 91342. 운영 설정은 바꾸지 않고 검증 프로세스에서만 사용 |
| 고정 블록 코드/ABI/연결 | 완료 | 11개 code 존재, 7종 ABI, 25개 역할, H/A/B/C/D 연결 검사 |
| 업무 상태·시계·잔액 | 완료 | 아래 고정 블록 getter 결과. Anvil 결과를 대체 기재하지 않음 |
| 배포 이후 업무 이력 | 완료 | 배포 시작부터 스냅샷까지 선택 업무 이벤트 전체 구간 조회, 0건 |
| 표준 전송 설정의 읽기 pytest | 실패 | HTTP429. 공개 RPC 요청 한도에 의한 실패이며 ABI 불일치가 아님 |
| 요청 간격을 둔 같은 pytest | 완료 | **1 passed / 86.05초**, 실제 RPC. 응답 Mock·단언 변경 없음 |
| 운영용 RPC 설정 | 환경 미제공 | 로컬 GIWA_RPC_URL/CHAIN_RPC_URL은 미설정. 임시 공개 RPC와 실제 서비스 구성을 구분 |
| PostgreSQL revision/Job/nonce | 완료 | 64442 터널, READ ONLY 조회·ROLLBACK. 아래 결과 |
| migration0003 적용 | 승인 필요 | 현재0002, convert_job_id 없음. 이번에 적용 안 함 |
| GIWA 테스트 signer·Fernet·Bearer | 환경 미제공 | 로컬 설정 없음. Railway 서비스의 실제 secret 등록 여부는 확인 수단 없음 |
| GIWA 쓰기·배포 | 승인 필요 | **전송0건**, 실행 안 함 |

초기에는 환경변수가 없어 기존 opt-in 테스트가 1 skipped였다. 공식 문서의 공개 endpoint를 확인한 뒤 실제 조회했다. 기본 샌드박스의 ProxyError는 네트워크 접근 가능한 읽기 실행으로 해결했고, 원본 pytest의429 실패는 이력으로 남겼다. 요청 간격0.2초·읽기 RPC whitelist를 둔 재실행만 통과했다. 이 전송 제어는 검증 보조본에만 적용했으며 앱의 기본 HTTPProvider를 변경하지 않았다. 따라서 서비스용 쿼터/요청 제어 확정 후 **실제 배포 설정에서 재검증**해야 한다.

## 2. 대상 배포와 버전 고정

- 대상: `contracts-main/deployments/giwa-sepolia-5bank-integration.json`.
- manifest SHA-256: `4f04e37bffb1f9a2c0921795fd3da453793304dffbbbf366660093f3d92d7020`.
- 계약팀 문서의 코드 커밋 표기는 `5bfaf6e`, 배포일은2026-11-20이다. 이 표기를 별도 upstream Git 이력 확인으로 오인하지 않는다. 실제 로컬 소스·ABI SHA와 원격 코드 비교를 아래에 기록했다.
- `giwa-sepolia-5bank.json`은 이미 시연·실패 증거가 있는 **증거용** 배포다. 대상 integration과 다른 주소이며 재사용하지 않는다.
- `giwa-sepolia-integration-1117.json`은 이전2은행 배포이고, 4은행 파일들도 이번 대상이 아니다.
- 대상 manifest에 writeEnabled가 없으며 Registry는 false로 해석한다. 파일을 변경하지 않았다.

## 3. 스냅샷과 코드 검증

- 블록: **41,845,680**.
- 해시: `0xd6682ae49ad13d0564eeb9929dbda4f91ac8f999499db962c85d16fdabb9fa9b`.
- 링크·역할·잔액·프로그램 조회는 이 블록에 고정했다. 마지막에 같은 블록의 해시를 재확인했다. 가스 가격·pending nonce는 별도 최신 관측값으로 구분했다.
- 계약11개 모두 eth_getCode가 존재하고, 실제 배포 receipt48개 status1·기록 블록 일치를 확인했다.
- 각 계약의 배포 블록 코드와 스냅샷 코드가 **11/11 동일**했다.
- 로컬 compile artifact의 immutable 삽입 위치만 양쪽에서 마스킹한 runtime이 **11/11 일치**했다. metadata까지 포함한 비교도 일치했다. immutable의 실제 값 전체를 바이트 단위로 증명했다는 뜻은 아니며 공개 getter의 핵심 연결값을 별도로 대조했다.

허용 RPC는 chain/block/code/call/balance/receipt/logs/nonce/gasPrice 등 읽기 메서드로 제한했다. 서명 키를 로드하지 않았고 sendTransaction/sendRawTransaction/deploy를 호출하지 않았다. 조회 코드와 결과는 ignored 보조 자료 및 공개 가능한 JSON 증거로 보존했다.

## 4. 실제 업무 상태

| 항목 | 값 |
|---|---:|
| DemoClock timestamp / period | 1,790,812,800 / 202610 |
| 활성 정책 / nextProposalId | 0 / 1 |
| nextRequestId | 1 |
| H Vault 주차수익 잔액 | 0 |
| A Issuer 보관 토큰 | 0 |
| 건물 배정 운영보전금 / 인센티브 | 0 / 0 |
| 구청 미배정 예산0 / 1 | 0 / 0 |
| application / enrolled | None(0) / false |
| enrollment(mode,spaces,start,end,enrolled) | (0,0,0,0,false) |
| 프로그램별 issued/spent/returned 누적 | 모두0 |
| 현재 월 getClaim0 / 1 | 모두 Missing(0) |
| 설정 정산 ID ST-2026-10-001 | amount0 / converted=false / exists=false |
| 구청 A 잔액 / depositBalance / allowance | 0 / 0 / 0 |
| 기관용 통화 H/A/B/C/D | 500,000 / 500,000 / 0 / 0 / 0 |

프로그램0: minSpaces5, rate20,000, scope parking-maintenance. 프로그램1: rate10,000, threshold8,000bps, cap100,000, scope parking-lighting. 두 expiry는 **1,798,729,199**이며 DemoClock 기준 아직 유효하다. building/living-convenience는 지원금 scope가 아니다. 서버의 실제 날짜로 만료를 판단하지 않는다.

Vault→H, Issuer·district·보조 건물2/3→A, 청소·렌탈→B, 도색→C, 조명→D 고객 등록을 확인했다. 모든 token.bank/wholesale/settlement/tokenOf와 Vault H·Issuer A·공통 clock/거버넌스/기관 역할을 대조했다. 주민8명은 등록·가중치1, 총 가중치8이다. 현재 활성 정책이 없으므로 정책상 업체 허용 여부는 아직 false이며, 은행 고객 등록과 구분한다.

## 5. 사용 가능성 판정

배포 블록 **41,812,460–41,812,560** 이후 41,845,680까지1,000블록 단위34개 구간에서 정책/투표/합의·정산/지급·예산/신청/등록/실적/심사/발행/사용/반납 이벤트를 조회했다. 선택한 업무 이벤트는 **0건**이다. 외부 실패 TX처럼 이벤트 없는 거래 전체를 열거한 것은 아니다.

현재 코드·상태·업무 이벤트 관측에 따르면 이 integration은 **첫 정상 시연 후보로 사용 가능**하다. 별도 재배포가 지금 필수라는 근거는 없다. 다만 사용 예약·키 소유·자금 준비·DB migration·운영 RPC·별도 쓰기 승인이 필요하다. 이번 점검을 쓰기 승인으로 해석하지 않는다.

nextRequestId는 확정 지급 ID로 사용하지 않는다. 실제 실행에서는 PaymentRequested 이벤트를 사용한다. 정산 getter는 알려진 설정 ID1개를 확인했고, 그 밖의 성공 정산은 전체 SettlementSubmitted 이벤트 검사로 보완했다. 특정 mapping의 모든 키를 임의 추측해 조회했다고 주장하지 않는다.

시연 완료 후 시계는 만료를 넘고 enrollment/월 기록/정산 ID는 남는다. DB 초기화로 온체인을 재실행할 수 없으며 후속 처음부터의 시연에는 별도 배포가 필요할 수 있다. 보류5→3 및 6/10 거절은 별도 초기 fixture로 계획한다.

## 6. 운영 PostgreSQL 읽기 결과

사용자가 제공한 포트64442를 **메모리 연결 인자에만** 반영했다. .env 비밀번호/URL/키를 출력하거나 파일을 수정하지 않았다. 서버 기본 transaction_read_only=on, REPEATABLE READ/READ ONLY, SELECT1 후 ROLLBACK을 확인했다.

- 현재 public revision: **0002_chain_submission**.
- chain_jobs/audit_records/settlements/signer_nonce_states: 각각 **0행**.
- CREATED/SIGNED/SUBMITTED/SUBMISSION_UNKNOWN Job: **0건**.
- nonce state/active nonce Job: **0건**. 원문 서명/암호문은 SELECT하지 않았고 존재 개수만 검사했다.
- settlements.convert_job_id: **없음**. 로컬 head0003이 추가하는 FK/unique 컬럼을 배포 전에 적용해야 한다.
- repo migration은0001/0002/0003뿐이며 이후 새 migration은 없다. 테스트 schema도0개였다.

쓰기 시 기존 서명/nonce를 새 주소로 재바인딩하지 않는다. DB가 비어 있어도 체인 역할 nonce는0이 아니다. 관측한 주요10계정의 latest/pending 차이는0이었으며, 새 거래의 nonce는 기존 DB 잠금과 RPC pending 값을 사용해야 한다. pending 관측은 해당 RPC에서 보이는 범위다.

## 7. 설정 방법·다음 게이트

공식 endpoint와 제한은 [GIWA 연결 문서](https://docs.giwa.io/get-started/connect-to-giwa)를 확인했다. 공개 RPC는 rate-limited라 서비스용으로 보장되지 않는다. 아래는 **안내 예시이며 실제 .env/운영 설정에는 자동 적용하지 않았다.** 기존 키·Fernet 값은 비우거나 대체하지 않는다.

```dotenv
GIWA_RPC_URL=https://sepolia-rpc.giwa.io
GIWA_DEPLOYMENT_FILE=contracts-main/deployments/giwa-sepolia-5bank-integration.json
CHAIN_RPC_URL=https://sepolia-rpc.giwa.io
CHAIN_DEPLOYMENT_FILE=contracts-main/deployments/giwa-sepolia-5bank-integration.json
CHAIN_ID=91342
CONTRACT_ROOT=contracts-main
CHAIN_WRITES_ENABLED=false
CHAIN_SUBMISSION_TESTS=0
```

GIWA_*는 기존 실체인 테스트, CHAIN_*는 앱 설정이다. 읽기 테스트에는 signer/Fernet/쓰기 guard가 필요 없다. 로컬 DB 터널은 재시작 때 변하므로 DATABASE_URL의 포트만 현재 값에 맞추고, Railway 런타임에서는 이 SSH 주소 대신 Private Networking을 사용한다.

**C-1 실제 읽기 완료 / C-2 환경 준비 가능 / C-2 배포·migration 및 C-3 쓰기는 승인 필요.** 실제 서비스 RPC의429 해소와 기본 설정 재검증,0003, 키/인증/Fernet/도메인 준비 전에는 쓰기로 넘어가지 않는다.

## 부록 A. 소스·ABI SHA-256 고정

다음은 이번 검증에서 읽은 실제 파일 바이트의 SHA-256이다. 배포 manifest 및 컴파일 설정·스크립트 해시는 JSON에 함께 보존했다.

| 파일 | SHA-256 |
|---|---|
| `contracts-main/src/BuildingGovernance.sol` | `550b070a859bbf472ca1e81ee1636d4df4ad597ad28869628bedf9f53a649df5` |
| `contracts-main/src/DemoClock.sol` | `3518b6ad91fd84f76f1aad5138315ff3b87874c2fc79fd7fec073ef0c4af1a11` |
| `contracts-main/src/Errors.sol` | `0bf1432fabedfe433dad27a6348473766a8325b249cc704280783c04372de5cb` |
| `contracts-main/src/InterbankSettlement.sol` | `a15e81b37d1424734257156360786f525276f91e24ee6d27e49d8092f6e580e5` |
| `contracts-main/src/IVoucherIssuer.sol` | `739ed321a579a95d175e35b6dede71b040798462428cff383741b17763a7e8bb` |
| `contracts-main/src/MockDepositToken.sol` | `b24d0fe5241cd9e02738539cd400abb1ba9bec85b0b5e14b1a6b65683d34bf8f` |
| `contracts-main/src/MockWholesaleCBDC.sol` | `c4affa7de1b76de8002f966ce6d8205e874334ba8bed6aec3ce434fe294bbc3c` |
| `contracts-main/src/SettlementVault.sol` | `596df0d5a3c6552652a6809dc3db75d0cbcdbeed689058ffde83ea0b624c2c76` |
| `contracts-main/src/VoucherClaims.sol` | `ee636f58d8eb3eddd1754414a4e4a9bda4e613e6a11f4726fbf111af0be6bc16` |
| `contracts-main/src/VoucherIssuer.sol` | `f7c8ead139e2ce82e071de9e76d86536fb025b14efe7285d04c83eae47991fed` |
| `contracts-main/src/VoucherPrograms.sol` | `a00b1fa4052e977e8e782f304e085a81be323ca87b0ae5f2fb2af3f1c012672d` |
| `contracts-main/src/VoucherWallet.sol` | `634b09928db318aad3c78049264ac685fdadf2954ca898a7e39182680ed645ab` |
| `contracts-main/abi/BuildingGovernance.json` | `5992aba6c6960c521a6c3e873289e73e9595563d7e9229e5501c36e1af2ebbd6` |
| `contracts-main/abi/DemoClock.json` | `983d276510f553344ecefcd92fe644027d928b22abd6a59eba8340660ee8a173` |
| `contracts-main/abi/InterbankSettlement.json` | `6577aa952d435e812ef226226fd6ebf5191d6b032f633b546df5b49a3ac95892` |
| `contracts-main/abi/MockDepositToken.json` | `696889b0e1824faccfff9c14899f81f48e8bc61453902fc29b2c5d478f099f87` |
| `contracts-main/abi/MockWholesaleCBDC.json` | `279e80ba256c0ff750d18b3ccda2b0c3f7c443425dbba80b7ec7a77eb77c74dc` |
| `contracts-main/abi/SettlementVault.json` | `fe1b46264a314b50a8e54b3cd27efcb435b074308645d1b203899ac2428385a4` |
| `contracts-main/abi/VoucherIssuer.json` | `b2d09acfe08b43b57dafd7ab85a62615af1a7b435da10c1427ebe637134473bc` |

## 부록 B. 대상 11개 계약

같은 블록의 code 존재·핵심 getter 연결을 검증했다. 은행 A의 기본 ABI 인스턴스 이름은 MockDepositToken이며 H/B/C/D도 동일 ABI를 사용한다.

| 인스턴스 | 주소 |
|---|---|
| BuildingGovernance | `0xc0538b2d682FC632c29D0e1EbF3a7122c921E725` |
| SettlementVault | `0x86ad979D4f6c822671F15aED034177bd3c4701ED` |
| VoucherIssuer | `0x78C96516Aa5677427331E4dba30e7100193C7FD3` |
| MockDepositToken | `0xC14E24A1c03939d6Dd53978e659FFBCD39Cb167f` |
| MockDepositTokenB | `0x5EF08e6a0c1421a05F5f1CB2DC89C00769D06EFB` |
| MockWholesaleCBDC | `0xe491Ae846D25E741E8f48C2B80dd6772Aebf07Cc` |
| InterbankSettlement | `0x6f86557D1B1D74396579EF9235A3abbaed0116BA` |
| DemoClock | `0xae4463b0D783543A07145dD17355Ea490c8b2577` |
| MockDepositTokenH | `0x129d16Ef1425831794d48bA3FD56c189EAc3Dc76` |
| MockDepositTokenC | `0xe68d870E6926422DACf3E6d0445182EdC76B3C84` |
| MockDepositTokenD | `0x94f0b9235D1761B50a00939E60c6373Fe0755bBa` |

## 부록 C. manifest 역할 25개와 가스 잔액

공개 주소이며 개인키는 읽거나 생성하지 않았다. 주소·고객/주민/관리자 연결은 공개 getter로 가능한 범위에서 확인했으며, 모든 역할의 비밀키 보유 여부를 검증한 것은 아니다. ETH 잔액이 양수여도 전체 시연 비용 충족을 보장하지 않는다.

| 역할 | 주소 | ETH 잔액(wei, 조회 블록 기준) |
|---|---|---:|
| deployer | `0x0BBFc48763536CdF5013260Bb4Ed5c618c2E7810` | 3077325328819942 |
| centralBank | `0x81D5605BF32F5827F6575a54B9A16E19A2d8ED55` | 78099495810012 |
| bankA | `0xb4972CEDAA99d59C1B1cDe6Abe16836b82a63716` | 76536654463498 |
| platform | `0x730CC5192aeDF1884387A95A1CdC03208D03d9a8` | 78982093134018 |
| representative | `0x7d0AaFa318746Bf29F5D7344B98CFEda3B2cFD0c` | 76997527968541 |
| operator | `0x4CaAE23Dd595544f85b0d12d6848b34cb2D01363` | 79887941079803 |
| vendor | `0x9CE7C328cDF7F8e0076a5013CF9585EECf4484e3` | 79532467548214 |
| district | `0x8c3d12A08B4C9128cd730d01a13E097eF6018b84` | 77388758045335 |
| paintingVendor | `0xfF043ffd586B79BF93dC1cd54641b022e4654747` | 79692955830911 |
| rentalVendor | `0x2DC8173f97906F63ea2F41f78967C485C86263C9` | 79692955830991 |
| building2 | `0x38666f81515ab94407DbE9609613FB2775ba0a37` | 79593350347150 |
| building3 | `0x04516A19489CD96343A17370f40AE6F6C2024361` | 79593350347150 |
| owner1 | `0x27Fe8448518D17A2a264564f90CE9D86AFF770b8` | 78817607484563 |
| owner2 | `0x6f4C374f5b7B8633C237Ed019AcC84230a32B211` | 79450356217017 |
| owner3 | `0xccA5699e00246370a369326e4090f0c6aebF8a16` | 80000000000000 |
| owner4 | `0xa2684ac9200D4b6418603B87995e603171A193f6` | 80000000000000 |
| owner5 | `0x8C66c07670fabaFEC69D94b2B7Aa090c757dab91` | 80000000000000 |
| owner6 | `0x434eFc180c0c7ee94c7372BeDd0e3Ee6fa8aD443` | 80000000000000 |
| owner7 | `0xFe94cFAc022B63055a435Af3919c30f974D72E81` | 80000000000000 |
| owner8 | `0xCa110F95b0E6e9815f58b421Eee349d279E80bB6` | 80000000000000 |
| bankC | `0x6ecF9e653112c06db57555BB146C0D83D17ff245` | 79410740240473 |
| bankH | `0xDa4D2D536acAAAa5dE59664FCa10C356C0De8650` | 49937786771589 |
| bankD | `0x2c8Dc7645881C0e7a8Ad2f0989dfe4d6439BaEbC` | 49937786771509 |
| bankB | `0xBd6564682a796921268Bd925d40f37b2c67CDa90` | 49846230417266 |
| lightingVendor | `0x666D9686dee0574c8DB691Cb1d514b82c314aA2e` | 49938590994217 |
