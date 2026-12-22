# 다섯 은행 GIWA 테스트넷 배포 기록
> 기록용. 최신은 [README ‘지금 기준’](../README.md#지금-기준). 이 기록의 계약 이름은 11-22 이름 변경 전의 `Voucher*`이며, 새 이름과의 대응표는 [팀 가이드](TEAM-GUIDE.md)에 있다.

## 발표·영상용 대표 거래

- **2번 주민 합의 등록** `recordAgreement`로 찬성 6명과 가중치 6을 기록해 제안을 가결하고 정책을 활성화한다. [`0x936afbc0…`](https://sepolia-explorer.giwa.io/tx/0x936afbc0814dca10d19f3bfbf1fb6ff9479f7ba75625fa52165fa9fd10270c55)
- **10번 청소비 80,000원 지급** `executePayment`로 주차 수익을 지급한다. 은행 H의 예금토큰 소각, 기관용 디지털화폐 H → B 이전, 은행 B의 예금토큰 발행이 한 거래에 기록된다. [`0x922bc81f…`](https://sepolia-explorer.giwa.io/tx/0x922bc81f1ae1eb0ccc61c92902e6711a63d618910d756f27c95de03967221f63)
- **33번 도색비 100,000원 지급** `executePayment`로 은행 A에서 은행 C로 운영보전금을 지급한다. [`0x2314c4f7…`](https://sepolia-explorer.giwa.io/tx/0x2314c4f716bd0f5d054207327255a5f08f6836371f786aa774b0b1e616fe3e69)
- **43번 조명비 20,000원 지급** `executePayment`로 은행 A에서 은행 D로 과태료 인센티브를 지급한다. [`0xa688dff0…`](https://sepolia-explorer.giwa.io/tx/0xa688dff0655c462e356113a5799c6288c7b6d50604040fa15e67b99bfe784b98)
- **53번 과태료 인센티브 20,000원 반납** `returnExpired`로 미사용 인센티브를 은행 A의 구청 반납 지갑에 돌려준다. [`0x5fc93fae…`](https://sepolia-explorer.giwa.io/tx/0x5fc93fae982cbb1ad12304e8ce76f225892c4b85a9656267c14e7747c2c8cd91)
- **실패 · 은행 A의 렌탈비 지급 실행** 주민 2명이 승인한 20,000원 렌탈비(요청 4)에 대해 은행 A가 `executePayment(4)`를 호출했다. 영수증 상태는 `0x0`이고 포함 블록은 `41812609`이다. 구청 허용 범위 밖이라 직전 블록의 `precheckExecution` 조회 결과는 `ScopeNotAllowed`였다. [`0x1dac464d…`](https://sepolia-explorer.giwa.io/tx/0x1dac464dd2ed928cc20c7b8a5aff383d15571732f7434e93517073a044c172ce)
- **실패 · 은행 B의 렌탈비 지급 실행** 은행 B가 같은 요청에 `executePayment(4)`를 호출했다. 영수증 상태는 `0x0`이고 포함 블록은 `41812618`이다. 지급 은행 권한이 없어 직전 블록의 `precheckExecution` 조회 결과는 `ForbiddenRole`이었다. [`0x31ac63a5…`](https://sepolia-explorer.giwa.io/tx/0x31ac63a5981d22bbd9b516ed5d0302fa116cd0f304459fb5b4fc78cd199f7d6f)

각 거래의 직전 블록과 포함 블록을 비교했다. 금액 단위는 원이며 요청 상태 `1`은 `Ready`다.

| 항목 | 은행 A 직전 (41812608) | 은행 A 직후 (41812609) | 은행 B 직전 (41812617) | 은행 B 직후 (41812618) |
| --- | ---: | ---: | ---: | ---: |
| 지원금 보관(은행 A 토큰) | 360,000 | 360,000 | 360,000 | 360,000 |
| 렌탈 업체(은행 B 토큰) | 0 | 0 | 0 | 0 |
| 기관용 디지털화폐 A | 380,000 | 380,000 | 380,000 | 380,000 |
| 기관용 디지털화폐 B | 80,000 | 80,000 | 80,000 | 80,000 |
| 요청 4 상태 | 1 | 1 | 1 | 1 |

돈·상품·참여자는 모두 가상이며 실제 예금이나 실제 결제망과 연결되어 있지 않다. 기관 역할의 서명 키를 한 곳에서 관리해 시연했다. 화면과 발표에서는 기관 서명을 ‘기관 역할 모의 승인’으로 표시한다.

- 네트워크는 [GIWA Sepolia](https://docs.giwa.io/get-started/connect-to-giwa), 체인 ID는 `91342`다.
- 두 배포의 배포일은 2026-11-20(한국 시간), 코드 커밋은 `5bfaf6e`다.
- 증거용 배포 거래 48건과 기준 시나리오 거래 53건은 모두 성공했다. 대표 거래의 실패 2건은 이후에 별도로 실행했다.
- 탐색기는 [GIWA Sepolia Explorer](https://sepolia-explorer.giwa.io)다.

## 증거용 배포 계약 주소

기계가 읽는 기록은 [`giwa-sepolia-5bank.json`](../deployments/giwa-sepolia-5bank.json)에 있다.

| 계약 | 역할 | 주소 |
| --- | --- | --- |
| `DemoClock` | 시연 시계 | [`0x58944e19825b4e3fdf529fa20f369d57f62031b7`](https://sepolia-explorer.giwa.io/address/0x58944e19825b4e3fdf529fa20f369d57f62031b7) |
| `MockWholesaleCBDC` | 기관용 디지털화폐 | [`0x24c301321f581c93941989cc686d1c65f6b4c870`](https://sepolia-explorer.giwa.io/address/0x24c301321f581c93941989cc686d1c65f6b4c870) |
| `MockDepositToken (은행 H)` | 은행 H 일반 예금토큰 | [`0x38ea31db528ef5ab786d8782668394de3a37f69d`](https://sepolia-explorer.giwa.io/address/0x38ea31db528ef5ab786d8782668394de3a37f69d) |
| `MockDepositToken (은행 A)` | 은행 A 일반 예금토큰 | [`0xc3474a9ac8fc617ea297339f16af79dae0b36522`](https://sepolia-explorer.giwa.io/address/0xc3474a9ac8fc617ea297339f16af79dae0b36522) |
| `MockDepositToken (은행 B)` | 은행 B 일반 예금토큰 | [`0xc8cf3806235b8e7e285b81afc07389e10cdc4967`](https://sepolia-explorer.giwa.io/address/0xc8cf3806235b8e7e285b81afc07389e10cdc4967) |
| `MockDepositToken (은행 C)` | 은행 C 일반 예금토큰 | [`0xe174545f822a5bd58cf3f19a16bca1e9271b61ea`](https://sepolia-explorer.giwa.io/address/0xe174545f822a5bd58cf3f19a16bca1e9271b61ea) |
| `MockDepositToken (은행 D)` | 은행 D 일반 예금토큰 | [`0x04141ce900f2c879c6a29c5093057416d2ed2307`](https://sepolia-explorer.giwa.io/address/0x04141ce900f2c879c6a29c5093057416d2ed2307) |
| `InterbankSettlement` | 은행 간 결제 | [`0x6ab313c30f396211fcb99a830da13ffe74685ddb`](https://sepolia-explorer.giwa.io/address/0x6ab313c30f396211fcb99a830da13ffe74685ddb) |
| `BuildingGovernance` | 주민 합의와 정책 관리 | [`0x4266d13690e64a1978c6387e0f98e5aade3b3a65`](https://sepolia-explorer.giwa.io/address/0x4266d13690e64a1978c6387e0f98e5aade3b3a65) |
| `SettlementVault` | 건물 공용 지갑(건물 1, 은행 H 고객) | [`0x9aeb8fc8a2a650c39fab2ea56201cfe5185cafc9`](https://sepolia-explorer.giwa.io/address/0x9aeb8fc8a2a650c39fab2ea56201cfe5185cafc9) |
| `VoucherIssuer` | 지원금 배정과 보관(은행 A 고객) | [`0x9421d8fbdb181af8c8cfebf3ce75326834143d9b`](https://sepolia-explorer.giwa.io/address/0x9421d8fbdb181af8c8cfebf3ce75326834143d9b) |

## 증거용 배포 역할 주소

등록 은행은 배포 거래의 `registerCustomer`를 기준으로 적었다. 건물 1 공용 지갑과 지원금 보관 계약의 등록 은행은 계약 주소 표에 있다.

| 역할 | 배포 파일의 키 | 등록 은행 | 주소 |
| --- | --- | --- | --- |
| 배포자 | `deployer` | — | [`0x0BBFc48763536CdF5013260Bb4Ed5c618c2E7810`](https://sepolia-explorer.giwa.io/address/0x0BBFc48763536CdF5013260Bb4Ed5c618c2E7810) |
| 중앙은행 역할 | `centralBank` | — | [`0x81D5605BF32F5827F6575a54B9A16E19A2d8ED55`](https://sepolia-explorer.giwa.io/address/0x81D5605BF32F5827F6575a54B9A16E19A2d8ED55) |
| 은행 H | `bankH` | — | [`0xDa4D2D536acAAAa5dE59664FCa10C356C0De8650`](https://sepolia-explorer.giwa.io/address/0xDa4D2D536acAAAa5dE59664FCa10C356C0De8650) |
| 은행 A | `bankA` | — | [`0xb4972CEDAA99d59C1B1cDe6Abe16836b82a63716`](https://sepolia-explorer.giwa.io/address/0xb4972CEDAA99d59C1B1cDe6Abe16836b82a63716) |
| 은행 B | `bankB` | — | [`0xBd6564682a796921268Bd925d40f37b2c67CDa90`](https://sepolia-explorer.giwa.io/address/0xBd6564682a796921268Bd925d40f37b2c67CDa90) |
| 은행 C | `bankC` | — | [`0x6ecF9e653112c06db57555BB146C0D83D17ff245`](https://sepolia-explorer.giwa.io/address/0x6ecF9e653112c06db57555BB146C0D83D17ff245) |
| 은행 D | `bankD` | — | [`0x2c8Dc7645881C0e7a8Ad2f0989dfe4d6439BaEbC`](https://sepolia-explorer.giwa.io/address/0x2c8Dc7645881C0e7a8Ad2f0989dfe4d6439BaEbC) |
| 플랫폼 | `platform` | — | [`0x730CC5192aeDF1884387A95A1CdC03208D03d9a8`](https://sepolia-explorer.giwa.io/address/0x730CC5192aeDF1884387A95A1CdC03208D03d9a8) |
| 건물 대표 | `representative` | — | [`0x7d0AaFa318746Bf29F5D7344B98CFEda3B2cFD0c`](https://sepolia-explorer.giwa.io/address/0x7d0AaFa318746Bf29F5D7344B98CFEda3B2cFD0c) |
| 시연 운영 | `operator` | — | [`0x4CaAE23Dd595544f85b0d12d6848b34cb2D01363`](https://sepolia-explorer.giwa.io/address/0x4CaAE23Dd595544f85b0d12d6848b34cb2D01363) |
| 구청(반납 지갑 겸용) | `district` | A | [`0x8c3d12A08B4C9128cd730d01a13E097eF6018b84`](https://sepolia-explorer.giwa.io/address/0x8c3d12A08B4C9128cd730d01a13E097eF6018b84) |
| 청소 업체 | `vendor` | B | [`0x9CE7C328cDF7F8e0076a5013CF9585EECf4484e3`](https://sepolia-explorer.giwa.io/address/0x9CE7C328cDF7F8e0076a5013CF9585EECf4484e3) |
| 렌탈 업체 | `rentalVendor` | B | [`0x2DC8173f97906F63ea2F41f78967C485C86263C9`](https://sepolia-explorer.giwa.io/address/0x2DC8173f97906F63ea2F41f78967C485C86263C9) |
| 도색 업체 | `paintingVendor` | C | [`0xfF043ffd586B79BF93dC1cd54641b022e4654747`](https://sepolia-explorer.giwa.io/address/0xfF043ffd586B79BF93dC1cd54641b022e4654747) |
| 조명 업체 | `lightingVendor` | D | [`0x666D9686dee0574c8DB691Cb1d514b82c314aA2e`](https://sepolia-explorer.giwa.io/address/0x666D9686dee0574c8DB691Cb1d514b82c314aA2e) |
| 보조 건물 지갑 2 | `building2` | A | [`0x38666f81515ab94407DbE9609613FB2775ba0a37`](https://sepolia-explorer.giwa.io/address/0x38666f81515ab94407DbE9609613FB2775ba0a37) |
| 보조 건물 지갑 3 | `building3` | A | [`0x04516A19489CD96343A17370f40AE6F6C2024361`](https://sepolia-explorer.giwa.io/address/0x04516A19489CD96343A17370f40AE6F6C2024361) |
| 주민 1 | `owner1` | — | [`0x27Fe8448518D17A2a264564f90CE9D86AFF770b8`](https://sepolia-explorer.giwa.io/address/0x27Fe8448518D17A2a264564f90CE9D86AFF770b8) |
| 주민 2 | `owner2` | — | [`0x6f4C374f5b7B8633C237Ed019AcC84230a32B211`](https://sepolia-explorer.giwa.io/address/0x6f4C374f5b7B8633C237Ed019AcC84230a32B211) |
| 주민 3 | `owner3` | — | [`0xccA5699e00246370a369326e4090f0c6aebF8a16`](https://sepolia-explorer.giwa.io/address/0xccA5699e00246370a369326e4090f0c6aebF8a16) |
| 주민 4 | `owner4` | — | [`0xa2684ac9200D4b6418603B87995e603171A193f6`](https://sepolia-explorer.giwa.io/address/0xa2684ac9200D4b6418603B87995e603171A193f6) |
| 주민 5 | `owner5` | — | [`0x8C66c07670fabaFEC69D94b2B7Aa090c757dab91`](https://sepolia-explorer.giwa.io/address/0x8C66c07670fabaFEC69D94b2B7Aa090c757dab91) |
| 주민 6 | `owner6` | — | [`0x434eFc180c0c7ee94c7372BeDd0e3Ee6fa8aD443`](https://sepolia-explorer.giwa.io/address/0x434eFc180c0c7ee94c7372BeDd0e3Ee6fa8aD443) |
| 주민 7 | `owner7` | — | [`0xFe94cFAc022B63055a435Af3919c30f974D72E81`](https://sepolia-explorer.giwa.io/address/0xFe94cFAc022B63055a435Af3919c30f974D72E81) |
| 주민 8 | `owner8` | — | [`0xCa110F95b0E6e9815f58b421Eee349d279E80bB6`](https://sepolia-explorer.giwa.io/address/0xCa110F95b0E6e9815f58b421Eee349d279E80bB6) |

## 기준 시나리오 거래

가상 빌라 1동의 2026년 10월 시나리오다. 표는 실행 순서다.

| 번호 | 장면 | 서명 역할 | 계약 | 처리 | 거래 |
| ---: | --- | --- | --- | --- | --- |
| 1 | 1 합의 결과 등록 | 건물 대표 | `BuildingGovernance` | 운영보전금 지원 모드와 네 가지 지급 목적 제안 | [`0x6f6f1952…`](https://sepolia-explorer.giwa.io/tx/0x6f6f1952b6e299c025f455aa18dd9fd3ed80efdbafba06fa58b6c326b436e943) |
| 2 | 1 합의 결과 등록 | 건물 대표 | `BuildingGovernance` | 체인 밖 주민 합의 등록과 정책 활성화 | [`0x936afbc0…`](https://sepolia-explorer.giwa.io/tx/0x936afbc0814dca10d19f3bfbf1fb6ff9479f7ba75625fa52165fa9fd10270c55) |
| 3 | 1 합의 결과 등록 | 시연 운영 | `DemoClock` | 시연 시계를 10월 31일 09:00으로 이동 | [`0x98bd830f…`](https://sepolia-explorer.giwa.io/tx/0x98bd830fb8b3f2bd9319614ed3096a1bd85a440803e818667eaff5498a57ad91) |
| 4 | 2 주차 수익 | 플랫폼 | `SettlementVault` | 주차 정산 ID와 건물 몫 93,120원 제출 | [`0x95ca2ed0…`](https://sepolia-explorer.giwa.io/tx/0x95ca2ed06ae379917045f6f10edcfffedb5596a7f1fc75444f8635ba94c270f3) |
| 5 | 2 주차 수익 | 은행 H | `MockDepositToken (은행 H)` | 건물 몫 93,120원을 은행 H 예금토큰으로 전환 | [`0x7250eb0b…`](https://sepolia-explorer.giwa.io/tx/0x7250eb0b9e6053cc7aa10fe9b27e7d40d3dc3945aa90fe274d2459067302271b) |
| 6 | 2 주차 수익 | 건물 대표 | `SettlementVault` | 청소비 80,000원 지급 요청(요청 1) | [`0xdf931eb5…`](https://sepolia-explorer.giwa.io/tx/0xdf931eb577071b493c8e41a002eaf197b7c7e893e452b1ef9db43ed2be9a1f51) |
| 7 | 2 주차 수익 | 주민 1 | `SettlementVault` | 청소 용역 완료 확인 | [`0x36cd33e7…`](https://sepolia-explorer.giwa.io/tx/0x36cd33e7c37271feb9deff55ec30fe9748c9e69e4197bbd94860024de6f10fcf) |
| 8 | 2 주차 수익 | 주민 1 | `SettlementVault` | 청소비 지급 승인 | [`0xcffde3b0…`](https://sepolia-explorer.giwa.io/tx/0xcffde3b0f9ff9ced23b76c24cc1e4ebf24ac7dfd0f8d15b4d36011d29ad2398f) |
| 9 | 2 주차 수익 | 주민 2 | `SettlementVault` | 청소비 지급 승인 | [`0x01ee2524…`](https://sepolia-explorer.giwa.io/tx/0x01ee25245c059acb2b939074811c1cc5f9cb3a7ad7fc26bee253e7b1ffe57bfb) |
| 10 | 2 주차 수익 | 은행 H | `SettlementVault` | 청소비 80,000원 지급(H → B) | [`0x922bc81f…`](https://sepolia-explorer.giwa.io/tx/0x922bc81f1ae1eb0ccc61c92902e6711a63d618910d756f27c95de03967221f63) |
| 11 | 2 주차 수익 | 청소 업체 | `MockDepositToken (은행 B)` | 청소 업체의 은행 B 예금토큰 80,000원 상환 | [`0xca72db21…`](https://sepolia-explorer.giwa.io/tx/0xca72db21f5215a7325b4985d1bfe9a945914313c7a18ee6e8491337aa7927496) |
| 12 | 준비 · 구청 예산과 가입 | 은행 A | `MockDepositToken (은행 A)` | 구청 예금 1,000,000원 입금 기록 | [`0x16806f8b…`](https://sepolia-explorer.giwa.io/tx/0x16806f8b8fefe7394b4d72571967b887dbe1f1055fedf698811f93b3a22b1f25) |
| 13 | 준비 · 구청 예산과 가입 | 은행 A | `MockDepositToken (은행 A)` | 구청에 은행 A 예금토큰 1,000,000원 발행 | [`0xb3744cde…`](https://sepolia-explorer.giwa.io/tx/0xb3744cded8a015b77cb6a761e7e538eb51ea353f8da667fb4fb4537320c9696d) |
| 14 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `MockDepositToken (은행 A)` | 운영보전금 충전액 300,000원 승인 | [`0x19d36b12…`](https://sepolia-explorer.giwa.io/tx/0x19d36b12c0a7d75632763b6db5dc6197249385059509ded57983c7c29d8a198c) |
| 15 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 운영보전금 예산 300,000원 충전 | [`0x393f3191…`](https://sepolia-explorer.giwa.io/tx/0x393f3191b5557f7ff3b04d3d0439de924cb72087aa6ac6ff8a2b9fdb58be15a7) |
| 16 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `MockDepositToken (은행 A)` | 과태료 인센티브 충전액 200,000원 승인 | [`0x8841e8f2…`](https://sepolia-explorer.giwa.io/tx/0x8841e8f28367ad02b1a2b8104defa18e305abacb67343c7b07f5d0493aaa4108) |
| 17 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 과태료 인센티브 예산 200,000원 충전 | [`0xd059edfd…`](https://sepolia-explorer.giwa.io/tx/0xd059edfddfbfd8a4b164816eaa0ae6a9868305439a8f9132032106c196a7d396) |
| 18 | 준비 · 구청 예산과 가입 | 건물 대표 | `SettlementVault` | 건물 1 지원 신청과 정책의 지원 모드 전달 | [`0x4439effb…`](https://sepolia-explorer.giwa.io/tx/0x4439effbc0c6daad8614ce866600f16e99425def920d35af4e4eef39768b2ba7) |
| 19 | 준비 · 구청 예산과 가입 | 보조 건물 지갑 2 | `VoucherIssuer` | 보조 건물 2 지원 신청 | [`0x86e7a0bb…`](https://sepolia-explorer.giwa.io/tx/0x86e7a0bb75d92eba6db589f8e1c3ebc919e266871d28ab8aa3e98c276b589190) |
| 20 | 준비 · 구청 예산과 가입 | 보조 건물 지갑 3 | `VoucherIssuer` | 보조 건물 3 지원 신청 | [`0x7a9c6f9b…`](https://sepolia-explorer.giwa.io/tx/0x7a9c6f9b8f0e2a1e49b60ac90ef410f7dd70e7a9340e16c271aaeef515ad3ec8) |
| 21 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 건물 1 가입 승인 | [`0x9e6efb5b…`](https://sepolia-explorer.giwa.io/tx/0x9e6efb5bf8a01776cfafea7bbb21ff21a0bab488f247d48660f0a8bebb865ed8) |
| 22 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 보조 건물 2 가입 승인 | [`0xbdc87023…`](https://sepolia-explorer.giwa.io/tx/0xbdc87023ab29a0df254a774df49ff3c014cdb0a3e4cba5579847b8e9319ee6ee) |
| 23 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 보조 건물 3 가입 승인 | [`0xa1991d48…`](https://sepolia-explorer.giwa.io/tx/0xa1991d486667413595d20539c8207025522ddc487a81e0e124284c8ed9e20920) |
| 24 | 3 운영보전금과 도색 | 플랫폼 | `VoucherIssuer` | 건물 1의 10월 운영 기록 제출 | [`0x9b695e72…`](https://sepolia-explorer.giwa.io/tx/0x9b695e72902d4a0e0ff07600e38ab5f2eab5a31556becc80bfe2d81da89c2d95) |
| 25 | 3 운영보전금과 도색 | 플랫폼 | `VoucherIssuer` | 보조 건물 2의 10월 운영 기록 제출 | [`0xe3ad4003…`](https://sepolia-explorer.giwa.io/tx/0xe3ad40036ae9623ac1da108ebda17ed244c93d680a513a6636f1eb7e809aa84d) |
| 26 | 3 운영보전금과 도색 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 건물 1의 운영보전금 청구 승인 | [`0x6a105143…`](https://sepolia-explorer.giwa.io/tx/0x6a1051430c16f457f8a6cd9105b8ea21515638fcee59079b1c48228a13d1f93e) |
| 27 | 3 운영보전금과 도색 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 보조 건물 2의 운영보전금 청구 보류 | [`0x0f69d2cd…`](https://sepolia-explorer.giwa.io/tx/0x0f69d2cd0ba67b2e99890f25322ce6c5e211fde9458a2b02d286e899ca3d963c) |
| 28 | 3 운영보전금과 도색 | 은행 A | `VoucherIssuer` | 건물 1에 운영보전금 100,000원 배정 | [`0xe1eda68d…`](https://sepolia-explorer.giwa.io/tx/0xe1eda68d2b545eaeffdb9883c7d1146d0717fdbf8497d2032cdb681b52e977f6) |
| 29 | 3 운영보전금과 도색 | 건물 대표 | `SettlementVault` | 운영보전금으로 도색비 100,000원 지급 요청(요청 2) | [`0xee7832b7…`](https://sepolia-explorer.giwa.io/tx/0xee7832b7b7ad0c1e50c722de14f92da4f7cdb50335e99c5a7413cc7681c78bba) |
| 30 | 3 운영보전금과 도색 | 주민 1 | `SettlementVault` | 도색 용역 완료 확인 | [`0x727ece94…`](https://sepolia-explorer.giwa.io/tx/0x727ece94df29f6a41b4234fe805a482452317f7ef1b1c085807a879eba9f7396) |
| 31 | 3 운영보전금과 도색 | 주민 1 | `SettlementVault` | 도색비 지급 승인 | [`0x163c568d…`](https://sepolia-explorer.giwa.io/tx/0x163c568da1c74ff29d1490837dd5f8687d09f91480e3ec34bda42927b94d4851) |
| 32 | 3 운영보전금과 도색 | 주민 2 | `SettlementVault` | 도색비 지급 승인 | [`0xfc46afeb…`](https://sepolia-explorer.giwa.io/tx/0xfc46afeb8fd987bae8627ddd485047497394781ea90dba74d47466f2176d1ae9) |
| 33 | 3 운영보전금과 도색 | 은행 A | `SettlementVault` | 운영보전금으로 도색비 100,000원 지급(A → C) | [`0x2314c4f7…`](https://sepolia-explorer.giwa.io/tx/0x2314c4f716bd0f5d054207327255a5f08f6836371f786aa774b0b1e616fe3e69) |
| 34 | 4 과태료 인센티브와 조명 | 플랫폼 | `VoucherIssuer` | 건물 1의 10월 판매·개방 기록 제출 | [`0x361beff6…`](https://sepolia-explorer.giwa.io/tx/0x361beff6290657c4f2c47751f653367aff88be28a1ff9f8fc4571a02796547ea) |
| 35 | 4 과태료 인센티브와 조명 | 플랫폼 | `VoucherIssuer` | 보조 건물 3의 10월 판매·개방 기록 제출 | [`0x4bcf4df3…`](https://sepolia-explorer.giwa.io/tx/0x4bcf4df30bb5e4a36299359e805d5dd55213560fef4439546c5b7712c8c5df7f) |
| 36 | 4 과태료 인센티브와 조명 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 건물 1의 과태료 인센티브 청구 승인 | [`0x8d46d0e0…`](https://sepolia-explorer.giwa.io/tx/0x8d46d0e0740995bb7d1cfc2a8ecaa87f08d563e2def190344771de20783a7428) |
| 37 | 4 과태료 인센티브와 조명 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 보조 건물 3의 과태료 인센티브 청구 반려 | [`0x8b3c8933…`](https://sepolia-explorer.giwa.io/tx/0x8b3c89333c28aa7fb423e1702f33f0f8a3c19e3591d6fb453506960c5946e3b0) |
| 38 | 4 과태료 인센티브와 조명 | 은행 A | `VoucherIssuer` | 건물 1에 과태료 인센티브 40,000원 배정 | [`0xf097f1c3…`](https://sepolia-explorer.giwa.io/tx/0xf097f1c3dbadc189d123a0b0f206a7aea65564943df9d0f30805e1753411279b) |
| 39 | 4 과태료 인센티브와 조명 | 건물 대표 | `SettlementVault` | 과태료 인센티브로 조명비 20,000원 지급 요청(요청 3) | [`0x27867247…`](https://sepolia-explorer.giwa.io/tx/0x2786724782936051de324a4fc08fa09c55cb9ed76733a8d3b63e4fdd9278c15a) |
| 40 | 4 과태료 인센티브와 조명 | 주민 1 | `SettlementVault` | 조명 용역 완료 확인 | [`0xe28730f7…`](https://sepolia-explorer.giwa.io/tx/0xe28730f7a7df3a7d2e9b3b51111fd49db3fedb70337df581a1f985464fefea3e) |
| 41 | 4 과태료 인센티브와 조명 | 주민 1 | `SettlementVault` | 조명비 지급 승인 | [`0x9de5e2a5…`](https://sepolia-explorer.giwa.io/tx/0x9de5e2a5fe68aafe6f145c7376d7978561fdf59dc0241e7bc74a476aee39dbdf) |
| 42 | 4 과태료 인센티브와 조명 | 주민 2 | `SettlementVault` | 조명비 지급 승인 | [`0x3e55c53f…`](https://sepolia-explorer.giwa.io/tx/0x3e55c53f984c05d9105c23713c2cfefdd8b47cfebe1ce51433b36088d90484eb) |
| 43 | 4 과태료 인센티브와 조명 | 은행 A | `SettlementVault` | 과태료 인센티브로 조명비 20,000원 지급(A → D) | [`0xa688dff0…`](https://sepolia-explorer.giwa.io/tx/0xa688dff0655c462e356113a5799c6288c7b6d50604040fa15e67b99bfe784b98) |
| 44 | 5 지급 거절과 반납 | 건물 대표 | `SettlementVault` | 구청 허용 범위 밖 렌탈비 20,000원 지급 요청(요청 4) | [`0x8ddbfb3f…`](https://sepolia-explorer.giwa.io/tx/0x8ddbfb3f9dccfc82bc889a6b4a7b53bd64c19154ee1de7b16811eb94306cfcc0) |
| 45 | 5 지급 거절과 반납 | 주민 1 | `SettlementVault` | 렌탈 용역 완료 확인 | [`0xeee2f5ce…`](https://sepolia-explorer.giwa.io/tx/0xeee2f5ceed1a607afaa242f6751760b087f4e98928b62ba2c8ae0b5f760f7e6b) |
| 46 | 5 지급 거절과 반납 | 주민 1 | `SettlementVault` | 렌탈비 지급 승인 | [`0xbf989677…`](https://sepolia-explorer.giwa.io/tx/0xbf989677685a8cb635f32fff75412f04b335a2edfaf4ae536a8dbb4ff142dfc8) |
| 47 | 5 지급 거절과 반납 | 주민 2 | `SettlementVault` | 렌탈비 지급 승인 | [`0x607fdbe0…`](https://sepolia-explorer.giwa.io/tx/0x607fdbe0a9e8ee3aaf49789cf1c7f3b577c84429bda1b8f377ca39d0a5884b5b) |
| 48 | 5 지급 거절과 반납 | 건물 대표 | `SettlementVault` | 기한 검사용 조명비 20,000원 지급 요청(요청 5) | [`0xac62c54b…`](https://sepolia-explorer.giwa.io/tx/0xac62c54bc202be344a4bfcd7e8e34773ee5c39a6192201b392674263c4da5c81) |
| 49 | 5 지급 거절과 반납 | 주민 1 | `SettlementVault` | 기한 검사용 조명 용역 완료 확인 | [`0xf78c2666…`](https://sepolia-explorer.giwa.io/tx/0xf78c26661bcbdb22f8a72f6687c3c3373df25e403b21d1675f368a75dd818196) |
| 50 | 5 지급 거절과 반납 | 주민 1 | `SettlementVault` | 기한 검사용 조명비 지급 승인 | [`0xf8b41d7d…`](https://sepolia-explorer.giwa.io/tx/0xf8b41d7d9549419b37e5ab6fd95fac0db70e6a09cfe4113252795e4aab19033a) |
| 51 | 5 지급 거절과 반납 | 주민 2 | `SettlementVault` | 기한 검사용 조명비 지급 승인 | [`0x53de5d7e…`](https://sepolia-explorer.giwa.io/tx/0x53de5d7e4ccec9f419659477917c78818c24dfe42f7ddb6ea59f8ed257ef9a67) |
| 52 | 5 지급 거절과 반납 | 시연 운영 | `DemoClock` | 시연 시계를 2027-01-01 09:00(한국 시간)으로 이동 | [`0xe494af82…`](https://sepolia-explorer.giwa.io/tx/0xe494af828d2fdda8c0351ce2b6d63baf8aa395699d19c5aff8a438693359b735) |
| 53 | 5 지급 거절과 반납 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 남은 과태료 인센티브 20,000원을 구청에 반납 | [`0x5fc93fae…`](https://sepolia-explorer.giwa.io/tx/0x5fc93fae982cbb1ad12304e8ce76f225892c4b85a9656267c14e7747c2c8cd91) |

27번 청구 보류 전에는 `MinimumOpenSpacesNotMet`를, 37번 청구 반려 전에는 `UsageBelowThreshold`를 `precheckApproval`로 확인했다.

44~47번 렌탈비 요청과 48~51번 기한 검사용 조명비 요청은 용역 확인과 주민 승인까지 진행했다. 시나리오의 `precheckExecution`은 각각 `ScopeNotAllowed`와 `VoucherExpired`를 반환했다.

## 시나리오 끝 상태

53번 거래가 포함된 GIWA Sepolia 블록 `41811467`에서 `cast call --block 41811467`로 도구의 18개 항목을 다시 조회했다. 금액 단위는 원이다.

| 항목 | 값 |
| --- | ---: |
| 건물 공용 지갑 예금토큰(은행 H) | 13,120 |
| 구청 지갑 예금토큰(은행 A) | 520,000 |
| 지원금 보관 예금토큰(은행 A) | 360,000 |
| 청소 업체 예금토큰(은행 B, 상환 후) | 0 |
| 청소 업체 예금 잔액(은행 B, 상환 후) | 80,000 |
| 도색 업체 예금토큰(은행 C) | 100,000 |
| 조명 업체 예금토큰(은행 D) | 20,000 |
| 기관용 디지털화폐(은행 H) | 420,000 |
| 기관용 디지털화폐(은행 A) | 380,000 |
| 기관용 디지털화폐(은행 B) | 80,000 |
| 기관용 디지털화폐(은행 C) | 100,000 |
| 기관용 디지털화폐(은행 D) | 20,000 |
| 건물 1 운영보전금 잔액 | 0 |
| 건물 1 과태료 인센티브 잔액 | 0 |
| 운영보전금 누적 지급액 | 100,000 |
| 과태료 인센티브 누적 지급액 | 20,000 |
| 과태료 인센티브 누적 반납액 | 20,000 |
| 시연 시계 | 2027-01-01 09:00 (UTC+9), `1798761600` |

## 백엔드 통합용 배포

시나리오 미실행. 배포 거래 48건은 모두 성공했다. 백엔드 쓰기 테스트에는 [다섯 은행 전환 단계](TEAM-GUIDE.md#다섯-은행-배치에서-백엔드가-바꿀-곳)를 마친 뒤 [`giwa-sepolia-5bank-integration.json`](../deployments/giwa-sepolia-5bank-integration.json)을 사용한다. 전환 전의 백엔드는 은행 A·B 구성을 전제로 하므로 이 파일을 쓰지 않는다. 전환 시점과 절차는 [팀 가이드](TEAM-GUIDE.md#어느-배포를-쓰나)를 따른다.

역할 주소는 증거용 배포와 같은 25개다.

| 계약 | 역할 | 주소 |
| --- | --- | --- |
| `DemoClock` | 시연 시계 | [`0xae4463b0d783543a07145dd17355ea490c8b2577`](https://sepolia-explorer.giwa.io/address/0xae4463b0d783543a07145dd17355ea490c8b2577) |
| `MockWholesaleCBDC` | 기관용 디지털화폐 | [`0xe491ae846d25e741e8f48c2b80dd6772aebf07cc`](https://sepolia-explorer.giwa.io/address/0xe491ae846d25e741e8f48c2b80dd6772aebf07cc) |
| `MockDepositToken (은행 H)` | 은행 H 일반 예금토큰 | [`0x129d16ef1425831794d48ba3fd56c189eac3dc76`](https://sepolia-explorer.giwa.io/address/0x129d16ef1425831794d48ba3fd56c189eac3dc76) |
| `MockDepositToken (은행 A)` | 은행 A 일반 예금토큰 | [`0xc14e24a1c03939d6dd53978e659ffbcd39cb167f`](https://sepolia-explorer.giwa.io/address/0xc14e24a1c03939d6dd53978e659ffbcd39cb167f) |
| `MockDepositToken (은행 B)` | 은행 B 일반 예금토큰 | [`0x5ef08e6a0c1421a05f5f1cb2dc89c00769d06efb`](https://sepolia-explorer.giwa.io/address/0x5ef08e6a0c1421a05f5f1cb2dc89c00769d06efb) |
| `MockDepositToken (은행 C)` | 은행 C 일반 예금토큰 | [`0xe68d870e6926422dacf3e6d0445182edc76b3c84`](https://sepolia-explorer.giwa.io/address/0xe68d870e6926422dacf3e6d0445182edc76b3c84) |
| `MockDepositToken (은행 D)` | 은행 D 일반 예금토큰 | [`0x94f0b9235d1761b50a00939e60c6373fe0755bba`](https://sepolia-explorer.giwa.io/address/0x94f0b9235d1761b50a00939e60c6373fe0755bba) |
| `InterbankSettlement` | 은행 간 결제 | [`0x6f86557d1b1d74396579ef9235a3abbaed0116ba`](https://sepolia-explorer.giwa.io/address/0x6f86557d1b1d74396579ef9235a3abbaed0116ba) |
| `BuildingGovernance` | 주민 합의와 정책 관리 | [`0xc0538b2d682fc632c29d0e1ebf3a7122c921e725`](https://sepolia-explorer.giwa.io/address/0xc0538b2d682fc632c29d0e1ebf3a7122c921e725) |
| `SettlementVault` | 건물 공용 지갑(건물 1, 은행 H 고객) | [`0x86ad979d4f6c822671f15aed034177bd3c4701ed`](https://sepolia-explorer.giwa.io/address/0x86ad979d4f6c822671f15aed034177bd3c4701ed) |
| `VoucherIssuer` | 지원금 배정과 보관(은행 A 고객) | [`0x78c96516aa5677427331e4dba30e7100193c7fd3`](https://sepolia-explorer.giwa.io/address/0x78c96516aa5677427331e4dba30e7100193c7fd3) |

이전 통합 배포 시도 한 건은 거래 22건에서 중단됐으므로 사용 대상에서 제외한다.
