# 건물 공용 지갑 계약 시연

## 지금 기준

| 찾는 내용 | 기준 자료 |
| --- | --- |
| GIWA Sepolia 최신 배포 | 2026-11-22, 체인 ID 91342, 배포 코드 `32d1a77`. 은행 H·A·B·C·D를 쓰는 증거용 배포이며 시나리오와 증거 수집을 마쳤다. [giwa-sepolia-grant.json](deployments/giwa-sepolia-grant.json) |
| 거래 증거 | 정상 지급, 거부, 수취 발행 실패·복구 거래와 끝 상태 18검사. [결과 표](docs/EVIDENCE.md#giwa-sepolia-결과-2026-11-22-코드-32d1a77) · [증거 요약 JSON](deployments/giwa-sepolia-grant-evidence.json) · [사례별 파일](deployments/giwa-sepolia-grant-evidence/) |
| 계약 인터페이스 | 함수·이벤트·오류, 사전 점검 순서, 기준 시나리오. [인터페이스](docs/INTERFACE.md) · [ABI](abi/) |
| 팀 가이드 | 은행별 역할, 재원별 사용처, 시연 설정값, Grant 이름 전환. [팀 가이드](docs/TEAM-GUIDE.md) |
| 백엔드 연결 | `integrated` 브랜치의 공개 장부 연결과 쓰기 실험용 빈 배포 [giwa-sepolia-grant-integration.json](deployments/giwa-sepolia-grant-integration.json). [백엔드 대응표](docs/BACKEND-MAPPING.md) |
| 옛 기록 · 11-20 오후 | 은행 H·A·B·C·D의 이름 전환 이전 배치. 청소 H→B, 도색 A→C, 조명 A→D의 증거·통합 주소와 당시 거래를 보존했다. [다섯 은행 기록](docs/DEPLOYMENT-5BANK.md) |
| 옛 기록 · 11-20 오전 | 은행 H·A·C·D의 네 은행 배치. 청소 H→C와 도색 A→D 경로의 거래와 통합 주소를 보존했다. [네 은행 기록](docs/DEPLOYMENT-4BANK.md) |
| 옛 기록 · 11-17 | 은행 A·B 통합 배치. 주민별 체인 투표를 쓰던 백엔드 통합 버전의 주소를 보존했다. [통합 배포 JSON](deployments/giwa-sepolia-integration-1117.json) |
| 옛 기록 · 11-15 | 은행 A·B 초기 증거 배치. 배포 거래 34건과 기준 시나리오 거래 56건을 보존했다. [두 은행 기록](docs/DEPLOYMENT.md) |

가상의 건물·은행·업체가 정수 원 단위의 예금토큰으로 청소·도색·조명 비용을 지급하는 모의 시연이다. 주민은 체인 밖에서 합의하고 건물 대표가 결과를 등록한다. 타행 지급은 지급은행 토큰 소각, 기관용 디지털화폐 이전, 수취은행 토큰 발행을 한 거래에 묶는다. 운영보전금과 과태료 인센티브는 목적과 기한이 있는 조건부 지원금이다.

## 실행

Solidity 0.8.30과 저장소에 포함된 의존성을 사용한다. 빌드·테스트·포맷 검사는 저장소 루트에서 실행한다.

```sh
forge build && forge test
forge fmt --check
python3 tools/local_kit.py check
```

로컬 리허설에서는 anvil을 띄우고 `local_kit.py`의 `keys`, `fund`, `deploy`, `scenario --prepare-evidence`, `evidence`를 모두 `--local`로 실행한다. [로컬 리허설 명령](docs/EVIDENCE.md#로컬-리허설)

GIWA에서 증거를 다시 수집할 때는 새 배포 이름으로 `deploy` → `scenario --prepare-evidence` → `evidence`를 실행한다. 같은 수집이 중단됐으면 `evidence --resume`으로 이어간다. [GIWA 실행 명령](docs/EVIDENCE.md#giwa-실행)
