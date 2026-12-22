> 기록용. 최신은 [README ‘지금 기준’](../README.md#지금-기준). 이 기록의 계약 이름은 11-22 이름 변경 전의 `Voucher*`이며, 새 이름과의 대응표는 [팀 가이드](TEAM-GUIDE.md)에 있다.
# 네 은행 GIWA 테스트넷 배포 기록

## 발표·영상용 대표 거래

- **2번 주민 합의 등록** `recordAgreement`로 찬성 6명과 가중치 6을 기록해 제안을 가결하고 정책을 활성화한다. [`0x03e065be…`](https://sepolia-explorer.giwa.io/tx/0x03e065bed1c87efcb27974fe0bad1e1fa9ee0fe23bb7cb0e8f1b78f3e139851c)
- **10번 청소비 80,000원 지급** `executePayment` 한 건에서 은행 H 예금토큰 소각, 기관용 디지털화폐 H → C 이전, 은행 C 예금토큰 발행이 일어난다. [`0x1c600e73…`](https://sepolia-explorer.giwa.io/tx/0x1c600e735c0f1bff73912ec15e828fd182377e643cef836f099d0009bb9c6412)
- **38번 지원금 도색비 120,000원 지급** `executePayment` 한 건에서 은행 A 예금토큰 소각, 기관용 디지털화폐 A → D 이전, 은행 D 예금토큰 발행이 일어난다. [`0xe067ea57…`](https://sepolia-explorer.giwa.io/tx/0xe067ea5746f3c7d498611733f5cc1e1d78aad5f84aa4c6747d51db3f9068e4cf)

돈·상품·참여자는 모두 가상이며 실제 예금이나 실제 결제망과 연결되어 있지 않다. 기관 역할의 서명 키를 한 곳에서 관리해 시연했다. 화면과 발표에서는 기관 서명을 ‘기관 역할 모의 승인’으로 표시한다.

- 네트워크는 [GIWA Sepolia](https://docs.giwa.io/get-started/connect-to-giwa), 체인 ID는 `91342`다.
- 두 배포의 배포일은 2026-11-20(한국 시간), 코드 커밋은 `b52e68c`다.
- 증거용 배포 거래 42건과 시나리오 거래 48건은 모두 성공했다.
- 탐색기는 [GIWA Sepolia Explorer](https://sepolia-explorer.giwa.io)다.

11-15 배포 파일의 `deployTransactions`는 거래 건수이며, 이번 배포 파일 두 개에서는 거래 목록 배열이다.

## 증거용 배포 계약 주소

기계가 읽는 기록은 [`giwa-sepolia-4bank.json`](../deployments/giwa-sepolia-4bank.json)에 있다.

| 계약 | 역할 | 주소 |
| --- | --- | --- |
| `DemoClock` | 시연 시계 | [`0xf78d17f019ba0f600f6ac3b3c4470517dea60845`](https://sepolia-explorer.giwa.io/address/0xf78d17f019ba0f600f6ac3b3c4470517dea60845) |
| `MockWholesaleCBDC` | 기관용 디지털화폐 | [`0x60360b0176cc13bc7c8dabd431a659b4501373a3`](https://sepolia-explorer.giwa.io/address/0x60360b0176cc13bc7c8dabd431a659b4501373a3) |
| `MockDepositToken (은행 H)` | 은행 H 일반 예금토큰 | [`0xa77f94b134226b9f3a713985af823be2d16be0fe`](https://sepolia-explorer.giwa.io/address/0xa77f94b134226b9f3a713985af823be2d16be0fe) |
| `MockDepositToken (은행 A)` | 은행 A 일반 예금토큰 | [`0x4738aeb92a5bc4d8231a42b7bfbd5b292e6efa34`](https://sepolia-explorer.giwa.io/address/0x4738aeb92a5bc4d8231a42b7bfbd5b292e6efa34) |
| `MockDepositToken (은행 C)` | 은행 C 일반 예금토큰 | [`0x9043639c5862a294fb9716b6d39fab7530f105a2`](https://sepolia-explorer.giwa.io/address/0x9043639c5862a294fb9716b6d39fab7530f105a2) |
| `MockDepositToken (은행 D)` | 은행 D 일반 예금토큰 | [`0xce8835d4b02c0f642b7c875779fa2f2eef54d72a`](https://sepolia-explorer.giwa.io/address/0xce8835d4b02c0f642b7c875779fa2f2eef54d72a) |
| `InterbankSettlement` | 은행 간 결제 | [`0x24544f71abb28ee5a61b40ae06c0eada69936389`](https://sepolia-explorer.giwa.io/address/0x24544f71abb28ee5a61b40ae06c0eada69936389) |
| `BuildingGovernance` | 주민 합의와 정책 관리 | [`0xfe06c30733d6afb1ba560dd46d52041c5ec85ce0`](https://sepolia-explorer.giwa.io/address/0xfe06c30733d6afb1ba560dd46d52041c5ec85ce0) |
| `SettlementVault` | 건물 공용 지갑(건물 1, 은행 H 고객) | [`0xdef5d55af3c0fc1864c707480af3537c4743f029`](https://sepolia-explorer.giwa.io/address/0xdef5d55af3c0fc1864c707480af3537c4743f029) |
| `VoucherIssuer` | 지원금 배정과 보관(은행 A 고객) | [`0x553d0ed54fb8b5ae993cfb02e78a90624f62b042`](https://sepolia-explorer.giwa.io/address/0x553d0ed54fb8b5ae993cfb02e78a90624f62b042) |

## 증거용 배포 역할 주소

고객의 등록 은행은 [팀 가이드의 은행 표](TEAM-GUIDE.md#네-은행-배치에서-백엔드가-바꿀-곳)를 따른다.

| 역할 | 배포 파일의 키 | 등록 은행 | 주소 |
| --- | --- | --- | --- |
| 배포자 | `deployer` | — | [`0x0BBFc48763536CdF5013260Bb4Ed5c618c2E7810`](https://sepolia-explorer.giwa.io/address/0x0BBFc48763536CdF5013260Bb4Ed5c618c2E7810) |
| 중앙은행 역할 | `centralBank` | — | [`0x81D5605BF32F5827F6575a54B9A16E19A2d8ED55`](https://sepolia-explorer.giwa.io/address/0x81D5605BF32F5827F6575a54B9A16E19A2d8ED55) |
| 은행 H | `bankH` | — | [`0xDa4D2D536acAAAa5dE59664FCa10C356C0De8650`](https://sepolia-explorer.giwa.io/address/0xDa4D2D536acAAAa5dE59664FCa10C356C0De8650) |
| 은행 A | `bankA` | — | [`0xb4972CEDAA99d59C1B1cDe6Abe16836b82a63716`](https://sepolia-explorer.giwa.io/address/0xb4972CEDAA99d59C1B1cDe6Abe16836b82a63716) |
| 은행 C | `bankC` | — | [`0x6ecF9e653112c06db57555BB146C0D83D17ff245`](https://sepolia-explorer.giwa.io/address/0x6ecF9e653112c06db57555BB146C0D83D17ff245) |
| 은행 D | `bankD` | — | [`0x2c8Dc7645881C0e7a8Ad2f0989dfe4d6439BaEbC`](https://sepolia-explorer.giwa.io/address/0x2c8Dc7645881C0e7a8Ad2f0989dfe4d6439BaEbC) |
| 플랫폼 | `platform` | — | [`0x730CC5192aeDF1884387A95A1CdC03208D03d9a8`](https://sepolia-explorer.giwa.io/address/0x730CC5192aeDF1884387A95A1CdC03208D03d9a8) |
| 건물 대표 | `representative` | — | [`0x7d0AaFa318746Bf29F5D7344B98CFEda3B2cFD0c`](https://sepolia-explorer.giwa.io/address/0x7d0AaFa318746Bf29F5D7344B98CFEda3B2cFD0c) |
| 시연 운영 | `operator` | — | [`0x4CaAE23Dd595544f85b0d12d6848b34cb2D01363`](https://sepolia-explorer.giwa.io/address/0x4CaAE23Dd595544f85b0d12d6848b34cb2D01363) |
| 구청(반납 지갑 겸용) | `district` | A | [`0x8c3d12A08B4C9128cd730d01a13E097eF6018b84`](https://sepolia-explorer.giwa.io/address/0x8c3d12A08B4C9128cd730d01a13E097eF6018b84) |
| 청소 업체 | `vendor` | C | [`0x9CE7C328cDF7F8e0076a5013CF9585EECf4484e3`](https://sepolia-explorer.giwa.io/address/0x9CE7C328cDF7F8e0076a5013CF9585EECf4484e3) |
| 도색 업체 | `paintingVendor` | D | [`0xfF043ffd586B79BF93dC1cd54641b022e4654747`](https://sepolia-explorer.giwa.io/address/0xfF043ffd586B79BF93dC1cd54641b022e4654747) |
| 렌탈 업체 | `rentalVendor` | C | [`0x2DC8173f97906F63ea2F41f78967C485C86263C9`](https://sepolia-explorer.giwa.io/address/0x2DC8173f97906F63ea2F41f78967C485C86263C9) |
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
| 1 | 1 합의 결과 등록 | 건물 대표 | `BuildingGovernance` | 지원 모드와 지급 규칙 제안 | [`0x44147657…`](https://sepolia-explorer.giwa.io/tx/0x44147657fa6c33d6b0175de9f7ddc874715f04559eb4d505d7313728530300ba) |
| 2 | 1 합의 결과 등록 | 건물 대표 | `BuildingGovernance` | 체인 밖 주민 합의 등록과 정책 활성화 | [`0x03e065be…`](https://sepolia-explorer.giwa.io/tx/0x03e065bed1c87efcb27974fe0bad1e1fa9ee0fe23bb7cb0e8f1b78f3e139851c) |
| 3 | 1 합의 결과 등록 | 시연 운영 | `DemoClock` | 시연 시계를 10월 31일 09:00으로 이동 | [`0xc409d3b5…`](https://sepolia-explorer.giwa.io/tx/0xc409d3b5664e4bc9b8f9e0640ebb1fc3e898c4f762ffb005565c62a01eed03f6) |
| 4 | 2 주차 수익 | 플랫폼 | `SettlementVault` | 주차 정산 ID와 건물 몫 93,120원 제출 | [`0x5f8a632a…`](https://sepolia-explorer.giwa.io/tx/0x5f8a632a3ede4c6bf70b6927800022b7fc004abe109a49ac944503a4ff614a8e) |
| 5 | 2 주차 수익 | 은행 H | `MockDepositToken (은행 H)` | 건물 몫 93,120원을 은행 H 예금토큰으로 전환 | [`0xc40782ce…`](https://sepolia-explorer.giwa.io/tx/0xc40782ce351e486dcad08511d9f8efb066a071b21d95088d5508aa2559bed5f4) |
| 6 | 2 주차 수익 | 건물 대표 | `SettlementVault` | 청소비 80,000원 지급 요청 | [`0x3b235c87…`](https://sepolia-explorer.giwa.io/tx/0x3b235c87a44f5c2be5c8b3d5b14533dd7504670fd6fe5e8afc0988f1ebacd670) |
| 7 | 2 주차 수익 | 주민 1 | `SettlementVault` | 청소 용역 완료 확인 | [`0x5a14b854…`](https://sepolia-explorer.giwa.io/tx/0x5a14b854a100c68f45a34410b3baf742236bc36b2d94cccab815327e99039d1f) |
| 8 | 2 주차 수익 | 주민 1 | `SettlementVault` | 청소비 지급 승인 | [`0xd5704ff1…`](https://sepolia-explorer.giwa.io/tx/0xd5704ff1de0d0174d179d8ce1da7c12a339c8ac0e36212047459767a15991ea0) |
| 9 | 2 주차 수익 | 주민 2 | `SettlementVault` | 청소비 지급 승인 | [`0x5396ebf4…`](https://sepolia-explorer.giwa.io/tx/0x5396ebf4989f8e8dd4f3ac482ce9a4f46d9f12b0c1bfcef7c649fa590b51ddc2) |
| 10 | 2 주차 수익 | 은행 H | `SettlementVault` | 청소비 80,000원 지급(H → C) | [`0x1c600e73…`](https://sepolia-explorer.giwa.io/tx/0x1c600e735c0f1bff73912ec15e828fd182377e643cef836f099d0009bb9c6412) |
| 11 | 2 주차 수익 | 청소 업체 | `MockDepositToken (은행 C)` | 청소 업체의 은행 C 예금토큰 80,000원 상환 | [`0xeabad66a…`](https://sepolia-explorer.giwa.io/tx/0xeabad66a24a1c90ea7817dbe132acf030931e4b87fffed4deadae2b5753baa0a) |
| 12 | 준비 · 구청 예산과 가입 | 은행 A | `MockDepositToken (은행 A)` | 구청 예금 1,000,000원 입금 기록 | [`0xd70076fa…`](https://sepolia-explorer.giwa.io/tx/0xd70076fa5b59124cbb025618caa5088266e9fcece12832429b81fe94d07da082) |
| 13 | 준비 · 구청 예산과 가입 | 은행 A | `MockDepositToken (은행 A)` | 구청에 은행 A 예금토큰 1,000,000원 발행 | [`0x88610264…`](https://sepolia-explorer.giwa.io/tx/0x8861026443f490934a8a00ec4dbb6241dce1fe5010b12f291731bad0c6e58e99) |
| 14 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `MockDepositToken (은행 A)` | 운영보전금 충전액 300,000원 승인 | [`0xf388e27d…`](https://sepolia-explorer.giwa.io/tx/0xf388e27d8c9bd5b30dc359774c50a38b145da3ceba2944e2f3d6a892d372ef5b) |
| 15 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 운영보전금 예산 300,000원 충전 | [`0xdea8a246…`](https://sepolia-explorer.giwa.io/tx/0xdea8a246fd4a116ad8fddaae1a6dfa69c524f49eba59f7482cbfb4f2d7a78817) |
| 16 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `MockDepositToken (은행 A)` | 과태료 인센티브 충전액 200,000원 승인 | [`0x7b206dbb…`](https://sepolia-explorer.giwa.io/tx/0x7b206dbb30781cf0c7c445edba0a983bcc2d8c43354f0e5f28aa6ae5cc41b2f2) |
| 17 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 과태료 인센티브 예산 200,000원 충전 | [`0x4586975b…`](https://sepolia-explorer.giwa.io/tx/0x4586975b534010b4679384ed218e3f0d2205357ad4bb2b1d66f15daad6b4dd02) |
| 18 | 준비 · 구청 예산과 가입 | 건물 대표 | `SettlementVault` | 건물 1 지원 신청과 정책의 지원 모드 전달 | [`0x6851039f…`](https://sepolia-explorer.giwa.io/tx/0x6851039f9d6ab59397a0b1c9cf0388934a4ad9062c0c7c96d8ef3b292bc3d235) |
| 19 | 준비 · 구청 예산과 가입 | 보조 건물 지갑 2 | `VoucherIssuer` | 보조 건물 2 지원 신청 | [`0xd8bc8ea6…`](https://sepolia-explorer.giwa.io/tx/0xd8bc8ea60f17e392f0ec9e58df7798b16dcfb1062a29a80429f24e935f0acd35) |
| 20 | 준비 · 구청 예산과 가입 | 보조 건물 지갑 3 | `VoucherIssuer` | 보조 건물 3 지원 신청 | [`0x7e5d21d6…`](https://sepolia-explorer.giwa.io/tx/0x7e5d21d63a97d67dc225b08f855f759ca5e5785c854c21d4ece95bac877a93d1) |
| 21 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 건물 1 가입 승인 | [`0x055e2e72…`](https://sepolia-explorer.giwa.io/tx/0x055e2e7299bd860a10259ac2cf48454b0aedab7cf509486cdee9a7c5792e1fcb) |
| 22 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 보조 건물 2 가입 승인 | [`0x11ae12ca…`](https://sepolia-explorer.giwa.io/tx/0x11ae12ca9522cfbdcf1293bca82f46979da125eb66db54c677e478a4ff816ace) |
| 23 | 준비 · 구청 예산과 가입 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 보조 건물 3 가입 승인 | [`0x31f385f5…`](https://sepolia-explorer.giwa.io/tx/0x31f385f53cabf6cda0967115540cfce558ce24e68aefa38f882eb89a9eb2d692) |
| 24 | 3 운영보전금 | 플랫폼 | `VoucherIssuer` | 건물 1의 10월 운영 기록 제출 | [`0x90d5cbf5…`](https://sepolia-explorer.giwa.io/tx/0x90d5cbf5b49027d32d060a57a32712307ad8e71fb1670105f5f6870da4d3d218) |
| 25 | 3 운영보전금 | 플랫폼 | `VoucherIssuer` | 보조 건물 2의 10월 운영 기록 제출 | [`0x483d0bd9…`](https://sepolia-explorer.giwa.io/tx/0x483d0bd9ffd711445e3fbb98141fb1d1f6beab41c7ed4a132d8c82a19030c62c) |
| 26 | 3 운영보전금 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 건물 1의 운영보전금 청구 승인 | [`0xe1a8d9ee…`](https://sepolia-explorer.giwa.io/tx/0xe1a8d9ee158de5063b87715202ecd3cfad539e7052d734eb5be575b161a73c41) |
| 27 | 3 운영보전금 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 보조 건물 2의 청구 보류 | [`0x7a5faafb…`](https://sepolia-explorer.giwa.io/tx/0x7a5faafb7d6afdd192d79a9646275d90ba3b71b6f56962ec4356116c96b56bfc) |
| 28 | 3 운영보전금 | 은행 A | `VoucherIssuer` | 건물 1에 운영보전금 배정 | [`0x2bfc55d9…`](https://sepolia-explorer.giwa.io/tx/0x2bfc55d938368f7391310249f6e128607b9433d9290fd15e6e5e0f761d6b48a8) |
| 29 | 4 과태료 인센티브 | 플랫폼 | `VoucherIssuer` | 건물 1의 10월 판매·개방 기록 제출 | [`0x60fe6680…`](https://sepolia-explorer.giwa.io/tx/0x60fe6680ee72415eb75232bafdffa3206990f0b06a9cca556235d5e99b8b2272) |
| 30 | 4 과태료 인센티브 | 플랫폼 | `VoucherIssuer` | 보조 건물 3의 10월 판매·개방 기록 제출 | [`0x3bf71380…`](https://sepolia-explorer.giwa.io/tx/0x3bf713801169c2882147e3864c394d7cb3b89ac35a2a6d7d79dc319e5a4bd8b5) |
| 31 | 4 과태료 인센티브 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 건물 1의 인센티브 청구 승인 | [`0x169fdfd2…`](https://sepolia-explorer.giwa.io/tx/0x169fdfd2e88d265a4e8b3d49bf55a7b17d43d0d378880d8d4fbdfd72fa5ebc44) |
| 32 | 4 과태료 인센티브 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 보조 건물 3의 청구 반려 | [`0x3582c395…`](https://sepolia-explorer.giwa.io/tx/0x3582c39524fb1fe82094ddb1458b86de49d767f2161edfd1169b83a02fbcbea5) |
| 33 | 4 과태료 인센티브 | 은행 A | `VoucherIssuer` | 건물 1에 과태료 인센티브 배정 | [`0xeb83f5b5…`](https://sepolia-explorer.giwa.io/tx/0xeb83f5b510fc1bc007fec5ec04cc35772134b97e71b63e28015770c81e85d7a3) |
| 34 | 5 지원금 사용과 반납 | 건물 대표 | `SettlementVault` | 지원금으로 도색비 120,000원 지급 요청 | [`0xd70d3502…`](https://sepolia-explorer.giwa.io/tx/0xd70d3502bff371400cee7964ae45bc2854763ae0ba19150d5d79a4d475d6fb05) |
| 35 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 도색 용역 완료 확인 | [`0x498f0738…`](https://sepolia-explorer.giwa.io/tx/0x498f07388dfaa30703e6b99c3fc6db842ec6a481771bb48d7f22d650273b3e05) |
| 36 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 도색비 지급 승인 | [`0xcfbabc72…`](https://sepolia-explorer.giwa.io/tx/0xcfbabc72a8cd066613edde68cef35342a8f5e9d2b65a8977ad97b0ce921e5324) |
| 37 | 5 지원금 사용과 반납 | 주민 2 | `SettlementVault` | 도색비 지급 승인 | [`0x24b1e472…`](https://sepolia-explorer.giwa.io/tx/0x24b1e472a8efe204c2e549eba9d5bd1fa425a745a44f6c42ac56650058938456) |
| 38 | 5 지원금 사용과 반납 | 은행 A | `SettlementVault` | 지원금으로 도색비 120,000원 지급(A → D) | [`0xe067ea57…`](https://sepolia-explorer.giwa.io/tx/0xe067ea5746f3c7d498611733f5cc1e1d78aad5f84aa4c6747d51db3f9068e4cf) |
| 39 | 5 지원금 사용과 반납 | 건물 대표 | `SettlementVault` | 허용 범위 밖 렌탈비 20,000원 지급 요청 | [`0xeb082c78…`](https://sepolia-explorer.giwa.io/tx/0xeb082c787e784c16ffc502e9575995a9ade40ebbc86d713a3179e3573526fb03) |
| 40 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 렌탈 용역 완료 확인 | [`0xa16c333e…`](https://sepolia-explorer.giwa.io/tx/0xa16c333eac05ee37eba18a7ded02a7e4058fc9eac970b4e27d29ce3ee5d99250) |
| 41 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 렌탈비 지급 승인 | [`0x8185a7d7…`](https://sepolia-explorer.giwa.io/tx/0x8185a7d7a619a1536618b30d505bd1d759abb73431aa5fafe0fe72be33c2565b) |
| 42 | 5 지원금 사용과 반납 | 주민 2 | `SettlementVault` | 렌탈비 지급 승인 | [`0xe62d1315…`](https://sepolia-explorer.giwa.io/tx/0xe62d13154efc75dcd4848fcdab5187c0c4c4803a3c77aa8d7a2fac15af249f1a) |
| 43 | 5 지원금 사용과 반납 | 건물 대표 | `SettlementVault` | 기한 검사용 도색비 20,000원 지급 요청 | [`0xb017b624…`](https://sepolia-explorer.giwa.io/tx/0xb017b62472bfb0b0f60d6bea6ae48d1dcca248756a470ecf0bb532f1e88d268a) |
| 44 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 기한 검사용 도색 용역 완료 확인 | [`0xb6a32239…`](https://sepolia-explorer.giwa.io/tx/0xb6a32239b437865fe35cdc7d74b6274fbe96f28fe1d0620d959a5ba276889a2f) |
| 45 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 기한 검사용 도색비 지급 승인 | [`0xa89dfd58…`](https://sepolia-explorer.giwa.io/tx/0xa89dfd58144d69d2983a6c58203b95178bb4f0aa2293a83f28c1f1d959b91dfb) |
| 46 | 5 지원금 사용과 반납 | 주민 2 | `SettlementVault` | 기한 검사용 도색비 지급 승인 | [`0xc2daf5ba…`](https://sepolia-explorer.giwa.io/tx/0xc2daf5ba25aa088c8609416ed072c51b2622b3d665119af53519ab717dc34452) |
| 47 | 5 지원금 사용과 반납 | 시연 운영 | `DemoClock` | 시연 시계를 지원금 사용 기한 이후로 이동 | [`0x561da66b…`](https://sepolia-explorer.giwa.io/tx/0x561da66b3386bbe02e936fb679ee1748393e25d2da1b6b27c4d13f20c088a8fc) |
| 48 | 5 지원금 사용과 반납 | 구청(반납 지갑 겸용) | `VoucherIssuer` | 남은 과태료 인센티브 20,000원을 구청에 반납 | [`0xfd4fcd69…`](https://sepolia-explorer.giwa.io/tx/0xfd4fcd69c9b505c07f8cd09820a46ae2ce0833ff645c6fca184f5556cd099966) |

27번 청구 보류 전에는 `MinimumOpenSpacesNotMet`를, 32번 청구 반려 전에는 `UsageBelowThreshold`를 조회용 `precheckApproval`로 확인했다.

39~42번 렌탈비 요청과 43~46번 기한 검사용 도색비 요청은 주민 확인·승인까지 진행했다. 지급 거부 사유 `ScopeNotAllowed`와 `VoucherExpired`는 조회용 사전 점검으로 확인했다.

## 시나리오 끝 상태

마지막 시나리오 거래가 포함된 GIWA Sepolia 블록 `41773309`에서 `cast call`로 11개 값을 조회했다. 금액 단위는 원이다.

| 항목 | 값 |
| --- | ---: |
| 건물 공용 지갑의 일반 예금토큰(은행 H) | 13,120 |
| 구청 지갑의 일반 예금토큰(은행 A) | 520,000 |
| 도색 업체의 일반 예금토큰(은행 D) | 120,000 |
| 청소 업체의 일반 예금토큰(은행 C, 상환 후) | 0 |
| 기관용 디지털화폐(은행 H) | 420,000 |
| 기관용 디지털화폐(은행 A) | 380,000 |
| 기관용 디지털화폐(은행 C) | 80,000 |
| 기관용 디지털화폐(은행 D) | 120,000 |
| 건물 1의 운영보전금 잔액 | 0 |
| 건물 1의 과태료 인센티브 잔액 | 0 |
| 시연 시계 | 2027-01-01 09:00 (UTC+9), `1798761600` |

## 백엔드 통합용 배포

시나리오 미실행, 백엔드 쓰기 테스트용이다. 배포 파일은 [`giwa-sepolia-4bank-integration.json`](../deployments/giwa-sepolia-4bank-integration.json)이다.

역할 주소는 증거용 배포와 같은 23개다.

| 계약 | 역할 | 주소 |
| --- | --- | --- |
| `DemoClock` | 시연 시계 | [`0x2e4298d234d897e215d0b905a7d3b8cb7473a304`](https://sepolia-explorer.giwa.io/address/0x2e4298d234d897e215d0b905a7d3b8cb7473a304) |
| `MockWholesaleCBDC` | 기관용 디지털화폐 | [`0xce5b62f46d19e38f17a6846c17eadeb1c7c037d1`](https://sepolia-explorer.giwa.io/address/0xce5b62f46d19e38f17a6846c17eadeb1c7c037d1) |
| `MockDepositToken (은행 H)` | 은행 H 일반 예금토큰 | [`0xd255e845864f704c41e11a13b058273e08784958`](https://sepolia-explorer.giwa.io/address/0xd255e845864f704c41e11a13b058273e08784958) |
| `MockDepositToken (은행 A)` | 은행 A 일반 예금토큰 | [`0x3e8786754ebe7e44686bfb7551644a63091a8a00`](https://sepolia-explorer.giwa.io/address/0x3e8786754ebe7e44686bfb7551644a63091a8a00) |
| `MockDepositToken (은행 C)` | 은행 C 일반 예금토큰 | [`0xf6f12856161891e0fa77515bc4d348e06856957a`](https://sepolia-explorer.giwa.io/address/0xf6f12856161891e0fa77515bc4d348e06856957a) |
| `MockDepositToken (은행 D)` | 은행 D 일반 예금토큰 | [`0x326514f6fa33beffa61ae8604d856ea7217205b0`](https://sepolia-explorer.giwa.io/address/0x326514f6fa33beffa61ae8604d856ea7217205b0) |
| `InterbankSettlement` | 은행 간 결제 | [`0x781f4a5f1b75e8f8de620ec779de39589e8e5f9c`](https://sepolia-explorer.giwa.io/address/0x781f4a5f1b75e8f8de620ec779de39589e8e5f9c) |
| `BuildingGovernance` | 주민 합의와 정책 관리 | [`0x7047e81b0210ffff6a1eefc6b23af8cf5a68fc5c`](https://sepolia-explorer.giwa.io/address/0x7047e81b0210ffff6a1eefc6b23af8cf5a68fc5c) |
| `SettlementVault` | 건물 공용 지갑(건물 1, 은행 H 고객) | [`0xbfb426caa5bedd6c64eca17f670eeedfef61396e`](https://sepolia-explorer.giwa.io/address/0xbfb426caa5bedd6c64eca17f670eeedfef61396e) |
| `VoucherIssuer` | 지원금 배정과 보관(은행 A 고객) | [`0xaab8141ef5d7b63352edbb74c8af7b20a5bd6729`](https://sepolia-explorer.giwa.io/address/0xaab8141ef5d7b63352edbb74c8af7b20a5bd6729) |
