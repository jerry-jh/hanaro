# 테스트넷 배포 기록

> 기록용. 최신은 [README ‘지금 기준’](../README.md#지금-기준). 이 기록의 계약 이름은 11-22 이름 변경 전의 `Voucher*`이며, 새 이름과의 대응표는 [팀 가이드](TEAM-GUIDE.md)에 있다.

이 문서는 11-15 증거 배포 기록이다. 통합 테스트용 배포는 [TEAM-GUIDE.md](TEAM-GUIDE.md)에 있다.

모의 시연이다. 돈·상품·참여자는 모두 가상이고 실제 예금이나 실제 결제망과 연결되어 있지 않다. 기관 역할(은행 A, 은행 B, 중앙은행 역할, 구청, 플랫폼)의 서명 키를 한 곳에서 보관해 실행했으므로, 여러 기관이 독립적으로 승인했다는 증거가 아니다. 화면과 발표에서는 '기관 역할 모의 승인'으로 표기한다.

- 네트워크: GIWA Sepolia (체인 ID 91342)
- 배포일: 2026-11-15
- 코드: 이 저장소의 `main`
- 배포 34건, 기준 시나리오 56건이 모두 성공했다. 실패한 거래는 없다.
- 탐색기: https://sepolia-explorer.giwa.io

## 계약 주소

| 계약 | 역할 | 주소 |
| --- | --- | --- |
| `DemoClock` | 시연 시계 | [`0x1a6ae738ac7512d4e76fae2af6f876f6b2161498`](https://sepolia-explorer.giwa.io/address/0x1a6ae738ac7512d4e76fae2af6f876f6b2161498) |
| `MockWholesaleCBDC` | 기관용 디지털화폐 | [`0x5c161b5e0bfecb8ec6d52a0c050a087fbff8f3cf`](https://sepolia-explorer.giwa.io/address/0x5c161b5e0bfecb8ec6d52a0c050a087fbff8f3cf) |
| `MockDepositToken (은행 A)` | 은행 A 일반 예금토큰 | [`0x1b4d28d75c5b373d72df048d37edfb4df76ef055`](https://sepolia-explorer.giwa.io/address/0x1b4d28d75c5b373d72df048d37edfb4df76ef055) |
| `MockDepositToken (은행 B)` | 은행 B 일반 예금토큰 | [`0xc21136f43862f0fc9fe2e8b30f7fae8ada261ce7`](https://sepolia-explorer.giwa.io/address/0xc21136f43862f0fc9fe2e8b30f7fae8ada261ce7) |
| `InterbankSettlement` | 은행 간 결제 | [`0xd4de080c612192101d9fe41fe0f5555a4a06addb`](https://sepolia-explorer.giwa.io/address/0xd4de080c612192101d9fe41fe0f5555a4a06addb) |
| `BuildingGovernance` | 주민 투표 | [`0xe696b217c8b7e3ca13c8e77753dd58ec092ad86c`](https://sepolia-explorer.giwa.io/address/0xe696b217c8b7e3ca13c8e77753dd58ec092ad86c) |
| `SettlementVault` | 건물 공용 지갑(건물 1) | [`0x917a0a3be8a1332bda526ccd22593d8f4c97f310`](https://sepolia-explorer.giwa.io/address/0x917a0a3be8a1332bda526ccd22593d8f4c97f310) |
| `VoucherIssuer` | 지원금 배정 | [`0x4c5c06d60ec4bc73b46b348d5b802e6d312503d1`](https://sepolia-explorer.giwa.io/address/0x4c5c06d60ec4bc73b46b348d5b802e6d312503d1) |

## 역할 주소

| 역할 | 주소 |
| --- | --- |
| 배포자 | `0x0BBFc48763536CdF5013260Bb4Ed5c618c2E7810` |
| 중앙은행 역할 | `0x81D5605BF32F5827F6575a54B9A16E19A2d8ED55` |
| 은행 A | `0xb4972CEDAA99d59C1B1cDe6Abe16836b82a63716` |
| 은행 B | `0x6ecF9e653112c06db57555BB146C0D83D17ff245` |
| 플랫폼 | `0x730CC5192aeDF1884387A95A1CdC03208D03d9a8` |
| 건물 대표 | `0x7d0AaFa318746Bf29F5D7344B98CFEda3B2cFD0c` |
| 시연 운영 | `0x4CaAE23Dd595544f85b0d12d6848b34cb2D01363` |
| 청소 업체 | `0x9CE7C328cDF7F8e0076a5013CF9585EECf4484e3` |
| 구청 | `0x8c3d12A08B4C9128cd730d01a13E097eF6018b84` |
| 구청 반납 지갑 | `0x8c3d12A08B4C9128cd730d01a13E097eF6018b84` |
| 도색 업체 | `0xfF043ffd586B79BF93dC1cd54641b022e4654747` |
| 렌탈 업체 | `0x2DC8173f97906F63ea2F41f78967C485C86263C9` |
| 보조 건물 지갑 2 | `0x38666f81515ab94407DbE9609613FB2775ba0a37` |
| 보조 건물 지갑 3 | `0x04516A19489CD96343A17370f40AE6F6C2024361` |
| 주민 1 | `0x27Fe8448518D17A2a264564f90CE9D86AFF770b8` |
| 주민 2 | `0x6f4C374f5b7B8633C237Ed019AcC84230a32B211` |
| 주민 3 | `0xccA5699e00246370a369326e4090f0c6aebF8a16` |
| 주민 4 | `0xa2684ac9200D4b6418603B87995e603171A193f6` |
| 주민 5 | `0x8C66c07670fabaFEC69D94b2B7Aa090c757dab91` |
| 주민 6 | `0x434eFc180c0c7ee94c7372BeDd0e3Ee6fa8aD443` |
| 주민 7 | `0xFe94cFAc022B63055a435Af3919c30f974D72E81` |
| 주민 8 | `0xCa110F95b0E6e9815f58b421Eee349d279E80bB6` |

기준 시나리오의 반납 지갑은 구청과 같은 주소다. [인터페이스의 기준 시나리오](INTERFACE.md#기준-시나리오-여섯-장면)에 설명되어 있으며, 주소는 `deployments/giwa-sepolia.json`의 `roles.district`에 있다.

## 기준 시나리오 거래

가상 빌라 1동의 10월 한 달이다. 순서는 실행 순서다.

| 번호 | 장면 | 서명 | 계약 | 처리 | 거래 |
| ---: | --- | --- | --- | --- | --- |
| 1 | 1 주민 투표 | 건물 대표 | `BuildingGovernance` | 안건 등록 | [`0xfa190a24…`](https://sepolia-explorer.giwa.io/tx/0xfa190a24be2fa7582fc50583f7ab7eea69acf7f86dddc7dedc0674e0d7cf705e) |
| 2 | 1 주민 투표 | 주민 1 | `BuildingGovernance` | 투표 | [`0xe2c1f045…`](https://sepolia-explorer.giwa.io/tx/0xe2c1f045255a1d598c864d4e3979c80e3c5748a47c4d88fba6ccbb9bfaf6390d) |
| 3 | 1 주민 투표 | 주민 2 | `BuildingGovernance` | 투표 | [`0x45d98aa9…`](https://sepolia-explorer.giwa.io/tx/0x45d98aa957b866b80803eed0dd0758f75f021047bbe702ea61f3cb61088629e2) |
| 4 | 1 주민 투표 | 주민 3 | `BuildingGovernance` | 투표 | [`0x8fb2960c…`](https://sepolia-explorer.giwa.io/tx/0x8fb2960cc79036de36ccd215905fc42032a61fd35746ec0c1f297bdd89416b59) |
| 5 | 1 주민 투표 | 주민 4 | `BuildingGovernance` | 투표 | [`0xe2036067…`](https://sepolia-explorer.giwa.io/tx/0xe2036067fcc1c7baf889fe3ab19cc49b33e000c9f053681e8266db56fac7dd7c) |
| 6 | 1 주민 투표 | 주민 5 | `BuildingGovernance` | 투표 | [`0xdc7be5fa…`](https://sepolia-explorer.giwa.io/tx/0xdc7be5fa8b21299d415a881a71b7633b5af80b5db862ff690b634c64fd04c9ae) |
| 7 | 1 주민 투표 | 주민 6 | `BuildingGovernance` | 투표 | [`0x151a81c0…`](https://sepolia-explorer.giwa.io/tx/0x151a81c044e2e0cbc8833e428c3c1b19e72f1ae939420cae31f853110040ef2a) |
| 8 | 1 주민 투표 | 주민 7 | `BuildingGovernance` | 투표 | [`0x5b73925d…`](https://sepolia-explorer.giwa.io/tx/0x5b73925d7d9cd242febee1254b6aeee8a3069c00910d69f22d5d039c42351f1d) |
| 9 | 1 주민 투표 | 시연 운영 | `DemoClock` | 시연 시간 이동 | [`0xdeff4cbd…`](https://sepolia-explorer.giwa.io/tx/0xdeff4cbd21668f4df38175b38351ca8aac0f8372ffa9cdb73ef6e943b95972fd) |
| 10 | 1 주민 투표 | 건물 대표 | `BuildingGovernance` | 투표 마감 | [`0x5e6a30f0…`](https://sepolia-explorer.giwa.io/tx/0x5e6a30f0145553adda7ee81dff9ba881c4fd651cf3083d4fab8e5b11e1a5b7b1) |
| 11 | 1 주민 투표 | 시연 운영 | `DemoClock` | 시연 시간 이동 | [`0xabf38c39…`](https://sepolia-explorer.giwa.io/tx/0xabf38c3971019b304dc4ad6b55bbbab65d2046746501df0491ea2f319e7aaae1) |
| 12 | 2 주차 수익 | 플랫폼 | `SettlementVault` | 정산 제출(정산 ID와 건물 몫) | [`0x2045731c…`](https://sepolia-explorer.giwa.io/tx/0x2045731ce8a514c15f95546c54da98ab9080b463a03a6e8ed76459cec422d430) |
| 13 | 2 주차 수익 | 은행 A | `MockDepositToken` | 입금 확인 후 일반 예금토큰 전환 | [`0xe3d7031f…`](https://sepolia-explorer.giwa.io/tx/0xe3d7031f17980e32e9801981e436240a1acaa344c7f84e1dfe45a4c9ddf0f32f) |
| 14 | 2 주차 수익 | 건물 대표 | `SettlementVault` | 지급 요청 | [`0xe49ab5ae…`](https://sepolia-explorer.giwa.io/tx/0xe49ab5ae1492ea9bba0e8dfc8a875548007f723bd6813918e32dcf3a226b8829) |
| 15 | 2 주차 수익 | 주민 1 | `SettlementVault` | 용역 완료 확인 | [`0x058eb19d…`](https://sepolia-explorer.giwa.io/tx/0x058eb19d4b291afbc4781534c4922d8ad48f4777f8a753c78a0f29ae05a69f74) |
| 16 | 2 주차 수익 | 주민 1 | `SettlementVault` | 지급 승인 | [`0xbe961325…`](https://sepolia-explorer.giwa.io/tx/0xbe96132536e1e0854f0ebad9b99753ffad9cc44b67f4c74a886e0236aa9326b8) |
| 17 | 2 주차 수익 | 주민 2 | `SettlementVault` | 지급 승인 | [`0x72cff229…`](https://sepolia-explorer.giwa.io/tx/0x72cff229d4aac639739ad232a8860e758df9843497d7e43b93f1d8b242f73ac6) |
| 18 | 2 주차 수익 | 은행 A | `SettlementVault` | 지급 실행(은행 간 결제) | [`0x2d7cf8f1…`](https://sepolia-explorer.giwa.io/tx/0x2d7cf8f17717843ca5c050fb9f7918fd459c932f510ce9fe255fce9e8694f3f6) |
| 19 | 2 주차 수익 | 청소 업체 | `MockDepositToken` | 상환(예금으로 전환) | [`0x6636f9a2…`](https://sepolia-explorer.giwa.io/tx/0x6636f9a299359095699fac1f463bd2e4b79a2bc9b15ec2391bd7dd6993889849) |
| 20 | 준비: 구청 예산과 가입 | 은행 A | `MockDepositToken` | 구청 입금 기록 | [`0x404a285d…`](https://sepolia-explorer.giwa.io/tx/0x404a285d52714b5aec9b1cd954228cfeeffed0c4a23c6d4ec994f4931c8de205) |
| 21 | 준비: 구청 예산과 가입 | 은행 A | `MockDepositToken` | 구청 일반 예금토큰 전환 | [`0x8f7328b5…`](https://sepolia-explorer.giwa.io/tx/0x8f7328b52a6f77eea673df6045af022b67b8b411a471cdd067e4c1e3367dc9e3) |
| 22 | 준비: 구청 예산과 가입 | 구청 | `MockDepositToken` | 예산 충전 금액 승인 | [`0x8f6907c2…`](https://sepolia-explorer.giwa.io/tx/0x8f6907c2bc5ac79f057b227a11f653437cdbed4257dbce30a8b5bab3f8bede71) |
| 23 | 준비: 구청 예산과 가입 | 구청 | `VoucherIssuer` | 예산 충전 | [`0xdb986596…`](https://sepolia-explorer.giwa.io/tx/0xdb9865965eb2428211274802629b629c32a6ed2113d5513a5b68dc5b1f99f2b5) |
| 24 | 준비: 구청 예산과 가입 | 구청 | `MockDepositToken` | 예산 충전 금액 승인 | [`0x48b7f5b7…`](https://sepolia-explorer.giwa.io/tx/0x48b7f5b7e9c74092567fc375e60c0b210f48c6f6c41dbfbb5208b6ab1e60b973) |
| 25 | 준비: 구청 예산과 가입 | 구청 | `VoucherIssuer` | 예산 충전 | [`0x10c92b82…`](https://sepolia-explorer.giwa.io/tx/0x10c92b82311c625f097b3601358c91c2dff998df36e7dd0919a5d38b182ed10d) |
| 26 | 준비: 구청 예산과 가입 | 건물 대표 | `SettlementVault` | 지원 신청(건물 1, 투표 결과 전달) | [`0x98863912…`](https://sepolia-explorer.giwa.io/tx/0x9886391275cbd72ea90468180c3ee006b6f60aafdf4b7fb926550f526eb87952) |
| 27 | 준비: 구청 예산과 가입 | 보조 건물 지갑 2 | `VoucherIssuer` | 지원 신청(보조 건물) | [`0xac27cd64…`](https://sepolia-explorer.giwa.io/tx/0xac27cd64589ba45121c26c23dd71a985f6aec8b1f6c14a341def82e315821f6e) |
| 28 | 준비: 구청 예산과 가입 | 보조 건물 지갑 3 | `VoucherIssuer` | 지원 신청(보조 건물) | [`0x8a9d177a…`](https://sepolia-explorer.giwa.io/tx/0x8a9d177a8e7955590c3d44df6e20423e0400c3e53a31bff071e415799017e97b) |
| 29 | 준비: 구청 예산과 가입 | 구청 | `VoucherIssuer` | 가입 승인 | [`0xa28547c5…`](https://sepolia-explorer.giwa.io/tx/0xa28547c5e0f94cc5614c6025e1d89b2a558d0be3a7f7bbb6232643ba966a1dbe) |
| 30 | 준비: 구청 예산과 가입 | 구청 | `VoucherIssuer` | 가입 승인 | [`0x83add285…`](https://sepolia-explorer.giwa.io/tx/0x83add285aabdade1494c495235fc5a872852cbb9f51dbd29a76df9e95c264adc) |
| 31 | 준비: 구청 예산과 가입 | 구청 | `VoucherIssuer` | 가입 승인 | [`0x8604af01…`](https://sepolia-explorer.giwa.io/tx/0x8604af017c0bde07de6ea7bca7f5f6cad21cef0a4b9187588c20b5c41bd94d61) |
| 32 | 3 운영보전금 | 플랫폼 | `VoucherIssuer` | 월 기록 제출 | [`0xe295a93e…`](https://sepolia-explorer.giwa.io/tx/0xe295a93ea0346f47a31e8c6a4f7d8f4f43121d146d6a7ab9e38e0bfc24af4c19) |
| 33 | 3 운영보전금 | 플랫폼 | `VoucherIssuer` | 월 기록 제출 | [`0xccd6c8f6…`](https://sepolia-explorer.giwa.io/tx/0xccd6c8f6aa20de2713a0845f8f0c961022ddb2885ebeca3d06ca8cca538aba2b) |
| 34 | 3 운영보전금 | 구청 | `VoucherIssuer` | 청구 승인 | [`0x0b816c2b…`](https://sepolia-explorer.giwa.io/tx/0x0b816c2b45c97f14c0c33ef716463cbd6a5db98634c4a8efd9d3df1cddb29c9b) |
| 35 | 3 운영보전금 | 구청 | `VoucherIssuer` | 보류 기록 | [`0x7940910f…`](https://sepolia-explorer.giwa.io/tx/0x7940910f5c8bbef7dd33449466a8ee43b64d1f5ab9bd67246208bd9678f6e579) |
| 36 | 3 운영보전금 | 은행 A | `VoucherIssuer` | 지원금 배정 | [`0xabf139f5…`](https://sepolia-explorer.giwa.io/tx/0xabf139f55ef1f9099155e53f0b7c35758c0535b5db9060b742884a756b264528) |
| 37 | 4 과태료 인센티브 | 플랫폼 | `VoucherIssuer` | 월 기록 제출 | [`0x63c40d53…`](https://sepolia-explorer.giwa.io/tx/0x63c40d53b1fafc0d42952f054d35ebd603cea97d37d9f14c1bfea04197c3eaa1) |
| 38 | 4 과태료 인센티브 | 플랫폼 | `VoucherIssuer` | 월 기록 제출 | [`0x965cb140…`](https://sepolia-explorer.giwa.io/tx/0x965cb140ae8baf3033ef17767368408a74dad99e1bd3fcf7e54587f9f78b17b1) |
| 39 | 4 과태료 인센티브 | 구청 | `VoucherIssuer` | 청구 승인 | [`0x5a7b5c04…`](https://sepolia-explorer.giwa.io/tx/0x5a7b5c0469281dc265d63a6995cf0490c811481c6047b272340e6c7a4211acae) |
| 40 | 4 과태료 인센티브 | 구청 | `VoucherIssuer` | 반려 기록 | [`0xa62baeff…`](https://sepolia-explorer.giwa.io/tx/0xa62baeff11bfc4e4dd258f6431442b1a7e45f6c905adbf1234024d9116f01cd0) |
| 41 | 4 과태료 인센티브 | 은행 A | `VoucherIssuer` | 지원금 배정 | [`0xcb47cdcb…`](https://sepolia-explorer.giwa.io/tx/0xcb47cdcb99b59dcd269cb9cc428ce025f529260e673740c8de8f65f9a1b332fb) |
| 42 | 5 지원금 사용과 반납 | 건물 대표 | `SettlementVault` | 지급 요청 | [`0x0f08a6db…`](https://sepolia-explorer.giwa.io/tx/0x0f08a6db4e2c3df0b6e690bd542319efd83a6a4d59b6bfa789e9e68b580e5c68) |
| 43 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 용역 완료 확인 | [`0xcd74cd1b…`](https://sepolia-explorer.giwa.io/tx/0xcd74cd1bed5f8ff21289a17e18757fbb59678a990e1b1c45d7e6567602d1c572) |
| 44 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 지급 승인 | [`0xdf99c8c3…`](https://sepolia-explorer.giwa.io/tx/0xdf99c8c3e80e2a6697fa70ddb3fc6d9d6f8d0196a475871640b790e4bfcc00e4) |
| 45 | 5 지원금 사용과 반납 | 주민 2 | `SettlementVault` | 지급 승인 | [`0x7863c63d…`](https://sepolia-explorer.giwa.io/tx/0x7863c63d83dbdae7a2a81b09fe9311a7497410a2e07baa5ab3582d40cc84523b) |
| 46 | 5 지원금 사용과 반납 | 은행 A | `SettlementVault` | 지급 실행(은행 간 결제) | [`0xd2425d02…`](https://sepolia-explorer.giwa.io/tx/0xd2425d02b997bc1fbf73179e0808ad9ed513b52ef1c2cb142715dd4b720d2984) |
| 47 | 5 지원금 사용과 반납 | 건물 대표 | `SettlementVault` | 지급 요청 | [`0xd014e3a5…`](https://sepolia-explorer.giwa.io/tx/0xd014e3a59f9a50630609db59ea124985e49c0b527cd1d01572ee4906c12c3a6b) |
| 48 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 용역 완료 확인 | [`0x41df8bf5…`](https://sepolia-explorer.giwa.io/tx/0x41df8bf51ce52704049774b2d5d3c64589a6601b1b33b47bfe2549d80614f8b5) |
| 49 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 지급 승인 | [`0xf9fb72c4…`](https://sepolia-explorer.giwa.io/tx/0xf9fb72c4f8f3b20d2fd349d8e11274923f322a6f580ad7f060715c114a270273) |
| 50 | 5 지원금 사용과 반납 | 주민 2 | `SettlementVault` | 지급 승인 | [`0x04cb6ac7…`](https://sepolia-explorer.giwa.io/tx/0x04cb6ac745cfff0915c6978eb2f8f0d6ead1541c1b053f7ce0e93715eaf43fec) |
| 51 | 5 지원금 사용과 반납 | 건물 대표 | `SettlementVault` | 지급 요청 | [`0xc3a4b5f3…`](https://sepolia-explorer.giwa.io/tx/0xc3a4b5f3194d498be6000d0e38d899a4da987ef948f59aa0d1131a6fe8c20a2f) |
| 52 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 용역 완료 확인 | [`0x70f51a29…`](https://sepolia-explorer.giwa.io/tx/0x70f51a29950cd3cabcb213af7cf2838bf3f2a0c6dac68bda7b9a42c6583ef5d4) |
| 53 | 5 지원금 사용과 반납 | 주민 1 | `SettlementVault` | 지급 승인 | [`0x9f856a04…`](https://sepolia-explorer.giwa.io/tx/0x9f856a0461d9a8be627686578b83d9d101791ba02656f948e78ecd7017b80042) |
| 54 | 5 지원금 사용과 반납 | 주민 2 | `SettlementVault` | 지급 승인 | [`0x24bc8713…`](https://sepolia-explorer.giwa.io/tx/0x24bc87130794420cd32fc0e52fe83fbe63018294a075e4a1647a9a64486f3f68) |
| 55 | 5 지원금 사용과 반납 | 시연 운영 | `DemoClock` | 시연 시간 이동 | [`0x4ce72a57…`](https://sepolia-explorer.giwa.io/tx/0x4ce72a57e9569ac58b56e666fd4178a1bfc6db646e1956231e49dae2e679d282) |
| 56 | 5 지원금 사용과 반납 | 구청 | `VoucherIssuer` | 사용 기한 경과분 반납 | [`0x11a0f477…`](https://sepolia-explorer.giwa.io/tx/0x11a0f477363c6bd39522859efe14420fc4391976c3b04c3fb4a79e0e0394002c) |

18번과 46번이 은행 간 결제다. 한 거래 안에서 은행 A 일반 예금토큰 소각, 기관용 디지털화폐의 은행 A → 은행 B 이동, 은행 B 일반 예금토큰 발행이 함께 일어난다.

47~50번은 허용 범위 밖 사용처(렌탈)에 대한 요청·확인·승인이고, 51~54번은 사용 기한이 지난 뒤 거부될 요청의 준비다. 두 경우의 지급 실행은 조회용 사전 점검 함수로 거부 사유를 확인했고 거래로 보내지 않았다. 되돌려진 거래는 상태와 이벤트를 남기지 않기 때문이다.

## 시나리오 끝 상태

| 항목 | 값 |
| --- | ---: |
| 건물 공용 지갑의 일반 예금토큰(은행 A) | 13,120 |
| 건물 1의 지원금(운영보전금 / 과태료 인센티브) | 0 / 0 |
| `VoucherIssuer`의 미배정 예산(운영보전금 / 과태료 인센티브) | 200,000 / 160,000 |
| `Ready`로 남은 지급 요청 | ID 3(렌탈), ID 4(기한이 지난 도색) |
| 구청 지갑의 일반 예금토큰(은행 A) | 520,000 |
| 도색 업체의 일반 예금토큰(은행 B) | 120,000 |
| 청소 업체의 일반 예금토큰(은행 B, 80,000 상환 후) | 0 |
| 기관용 디지털화폐 은행 A / 은행 B | 300,000 / 700,000 |
| 시연 시계 | 2027-01-01 09:00 (UTC+9) |

미배정 예산과 `Ready` 요청은 `deployments/giwa-sepolia.json`의 `scenario` 기록과 `script/VoucherScenario.s.sol`을 대조한 값이다. 미배정 예산은 충전액(23·25번)에서 배정액(36·41번)을 뺀 값이다. 각 금액은 [인터페이스의 기준 시나리오](INTERFACE.md#기준-시나리오-여섯-장면)와 같다. 56번은 건물에 배정된 지원금을 반납한다. 표의 나머지 항목은 체인에서 확인한 값이다.

요청 3과 4는 47~54번에서 용역 확인과 주민 승인 두 건씩을 마쳤고 이후 실행 거래 없이 남았다. `src/SettlementVault.sol`의 `requestStatus`로는 두 요청 모두 `Ready`다. 사전 점검은 각각 `ScopeNotAllowed`, `VoucherExpired`를 반환한다.

## 이 배포의 한계

- 시나리오를 끝까지 실행한 증거용 배포다. 시연 시계가 사용 기한 뒤로 넘어가 있고 가입·월 기록·정산 ID가 이미 쓰였으므로, 화면에서 처음부터 다시 시연하려면 새로 배포해야 한다.
- 역할 키는 저장소에 없다. 앱에서 버튼으로 실행하려면 서버가 보관하는 역할 주소로 새로 배포한다.
- 계약 소스는 탐색기에 검증 등록하지 않았다.
- 기계가 읽는 사본은 `deployments/giwa-sepolia.json`, ABI는 `abi/`에 있다.
