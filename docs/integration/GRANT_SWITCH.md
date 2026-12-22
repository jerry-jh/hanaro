# GIWA Sepolia 지원금 계약 전환

백엔드는 [정본 배포](../../contracts/deployments/giwa-sepolia-grant.json)의 다섯 은행 배포에서 `GrantIssuer`와 `grantBalance`를 읽는다. 공개 장부는 `GrantIssued`, `GrantSpent`, `GrantReturned` 거래를 해당 ABI로 해석한다. 오류 셀렉터는 `abi/Errors.json`과 계약 ABI에서 찾으므로 `GrantExpired`와 `IssuanceHeld`도 해석할 수 있다.

API 경로, 필드, 응답 구조와 `operating_voucher`, `incentive_voucher` 같은 기존 식별자는 유지한다. 응답의 계약명과 이벤트명에는 실제 체인 이름이 표시된다.

백엔드 준비 브랜치 `sol/grant-switch-1122`의 `bcbf33c`와 당시 실측 자료를 가져왔다. 아래 경로는 all-in-one 기준이다.

## Railway 전환 순서

1. 이전 서비스 리비전과 환경변수 값을 되돌리기 위해 기록한다. 이 브랜치를 빌드할 때 저장소 루트를 빌드 컨텍스트로 두고, Python 의존성은 `backend/requirements.txt`에서 설치하며, 실행 디렉터리는 `backend/`으로 잡는다. 예를 들어 저장소 루트에서 `cd backend && exec python -m uvicorn app.main:app --host 0.0.0.0 --port "$PORT"`로 시작한다.
2. 빌드 결과에 `contracts/abi/`와 두 Grant 배포 JSON을 포함한다. Railway Root Directory는 `backend/`와 `contracts/`를 포함하는 저장소 루트로 잡는다. [Dockerfile](../../backend/Dockerfile)은 `docker build -f backend/Dockerfile .`로 빌드한다.
3. 다음 값을 설정하고 새 리비전을 시작한다. 상대 경로 설정은 위의 `backend/` 실행 배치를 기준으로 한다.

| 환경변수 | 값 |
| --- | --- |
| `CHAIN_ID` | `91342` |
| `CHAIN_DEPLOYMENT_FILE` | `../contracts/deployments/giwa-sepolia-grant.json` |
| `CHAIN_ABI_ROOT` | `../contracts/abi` |
| `CHAIN_WRITES_ENABLED` | `false` |
| `CHAIN_PUBLIC_LEDGER_TO_BLOCK` | `41986275` |

`CHAIN_DEPLOYMENT_FILE`의 상대 경로는 프로세스의 실행 디렉터리 기준이고, `CHAIN_ABI_ROOT`의 상대 경로는 백엔드 코드 루트 기준이다. 컨테이너가 자산을 `/service/contracts/`에 두는 경우에는 각각 `/service/contracts/deployments/giwa-sepolia-grant.json`, `/service/contracts/abi`를 사용한다.

4. `GET /health`는 `ready: true`, `chain: "ok"`, `chain_id: 91342`를 확인한다. `GET /v1/ledger/building-1?view=public`에서는 아래의 끝 상태와 증거 거래를 확인한다. 설정한 블록을 보존하는 조회 RPC가 필요하다.
5. 되돌릴 때는 이전 서비스 리비전과 함께 그 리비전의 배포 JSON, ABI 경로와 환경변수를 복원한다. 옛 배포의 Job을 이어서 처리하려면 그 배포에 대응하는 이전 리비전을 사용한다.

## 블록 범위와 증거 대조

`CHAIN_PUBLIC_LEDGER_TO_BLOCK`을 설정하면 별도 블록 경계가 없는 공개 요청은 해당 블록의 잔액과 그 블록에서 끝나는 최대 2,000개 블록의 이벤트를 보여 준다. `from_block` 또는 `to_block`을 명시한 요청은 해당 쿼리 기준을 적용한다. 환경변수를 비우면 기본 요청은 최신 확정 블록을 기준으로 한다. 증거 종료 블록 `41986275`를 쓰면 시연 및 증거 거래가 새 블록이 쌓여도 기본 공개 요청의 범위에 남는다.

[GIWA 증거 문서](../../contracts/docs/EVIDENCE.md)의 `returnExpired` 뒤 끝 상태는 [정본 검증 함수](../../contracts/tools/local_kit.py)와 대조했다.

| 공개 장부 재원 | 증거 종료 블록 잔액 | 근거 |
| --- | ---: | --- |
| `parking_revenue` | 13,120원 | 주차 수익 93,120원에서 H→B 청소비 80,000원 지급 |
| `operating_voucher` | 0원 | 운영보전금 100,000원 도색비 지급 |
| `incentive_voucher` | 0원 | 인센티브 40,000원 중 조명비 20,000원 지급, 남은 20,000원 반납 |

빈 배포 조회와 쓰기 실험에는 [integration 배포](../../contracts/deployments/giwa-sepolia-grant-integration.json)를 사용한다. 빈 상태를 확인할 때는 `CHAIN_DEPLOYMENT_FILE`을 해당 파일로 바꾸고 `CHAIN_PUBLIC_LEDGER_TO_BLOCK`을 비운다. 이후 승인된 쓰기 실험이 필요하면 integration manifest의 별도 사본과 기존 백엔드 쓰기 설정을 사용한다. [쓰기 게이트](../../backend/docs/RAILWAY_DEPLOYMENT_CHECKLIST.md)

## 공개 API 실측

| 조회 | 주차 수익 / 운영보전금 / 인센티브 | 확인한 거래 |
| --- | ---: | --- |
| [증거 배포 끝 상태](verification/grant-switch-public-ledger.json) | 13,120 / 0 / 0 | 기본 페이지 20건. 조명 정상 지급과 재실행, 시계 이동, 만료 인센티브 반납 해시 확인 |
| [청소비 지급](verification/grant-switch-public-ledger-cleaning.json) | 13,120 / 0 / 0 | 블록 41986111–41986112에서 H→B 청소비 지급 해시 확인 |
| [운영보전금 발행](verification/grant-switch-public-ledger-operating-issue.json) | 13,120 / 100,000 / 0 | 블록 41986143의 `GrantIssued` |
| [인센티브 발행](verification/grant-switch-public-ledger-incentive-issue.json) | 13,120 / 0 / 40,000 | 블록 41986162의 `GrantIssued` |
| [빈 integration 배포](verification/grant-switch-integration-public-ledger.json) | 0 / 0 / 0 | 0건 |

두 배포의 `/health`는 모두 chain ID 91342와 준비 상태를 반환했다. [증거 배포 health](verification/grant-switch-health.json) · [integration health](verification/grant-switch-integration-health.json)

기본 페이지에서 앞선 거래를 찾으려면 `offset`을 사용하거나 `from_block=41986111&to_block=41986112`처럼 블록 범위를 좁힌다. 공개 장부는 등록된 이벤트와 영수증을 바탕으로 하며, 로그 없이 실패한 외부 거래는 이 목록에 표시되지 않는다.

## 로컬 확인

저장소 루트에서 Python 환경에 `backend/requirements.txt`를 설치한 뒤 실행한다.

```sh
cd backend
export PYTHON_DOTENV_DISABLED=1
grant_check_dir=$(mktemp -d)
export DATABASE_URL="sqlite:///$grant_check_dir/giwa.sqlite"
export CHAIN_ID=91342
export CHAIN_RPC_URL=https://sepolia-rpc.giwa.io
export CHAIN_RPC_MIN_INTERVAL=0.3
export CHAIN_WRITES_ENABLED=false
export CHAIN_DEPLOYMENT_FILE=../contracts/deployments/giwa-sepolia-grant.json
export CHAIN_ABI_ROOT=../contracts/abi
export CHAIN_PUBLIC_LEDGER_TO_BLOCK=41986275
python -m alembic upgrade head
python -m uvicorn app.main:app --host 127.0.0.1 --port 8122
```

별도 터미널에서 공개 장부와 서비스 상태를 확인한다.

```sh
curl -fsS --max-time 20 -w '\n총 응답 시간 %{time_total}초\n' 'http://127.0.0.1:8122/v1/ledger/building-1?view=public'
curl -fsS --max-time 180 'http://127.0.0.1:8122/health'
```

공개장부의 기본 경로는 최신 확정 블록을 GIWA RPC로 직접 조회한다. `CHAIN_PUBLIC_LEDGER_TO_BLOCK=41986275`를 설정하면 증거 종료 블록에서 같은 경로로 읽는다. 두 모드 모두 캐시가 비어 있을 때 체인 응답을 사용한다. 독립 읽기는 JSON-RPC 묶음으로 보내며 `CHAIN_RPC_MIN_INTERVAL`은 HTTP 요청 단위로 적용된다. 묶음 안에서 GIWA가 `-32016`으로 제한한 항목은 5초를 두고 다시 요청한다. HTTP 403과 429에는 설정된 백오프를 적용한다.

고정 블록 모드에서는 프로세스별 보조 캐시를 미리 채우고, 만료 후에도 직전 응답을 즉시 제공한다. `/health`는 캐시가 채워지는 중에도 준비 상태를 반환할 수 있다. `PUBLIC_LEDGER_CACHE_TTL_SECONDS`의 기본값은 300초이며 양의 정수가 아니면 기동 시 오류가 발생한다. 같은 블록 범위·페이지에 대한 갱신은 백그라운드에서 한 번만 진행한다(stale-while-revalidate). 갱신에 실패하면 기존 값을 유지하고 경고를 기록한다.

저장소 루트에서 다음 스크립트로 저장된 실측 응답을 확인한다.

```python
import json
from pathlib import Path

captures = Path("docs/integration/verification")
proof = json.loads(Path("contracts/deployments/giwa-sepolia-grant-evidence.json").read_text())
prefix = "grant-switch-"
for name in ("health", "integration-health"):
    health = json.loads((captures / f"{prefix}{name}.json").read_text())
    assert health["ready"] and health["chain"] == "ok" and health["chain_id"] == 91342

funds = ("parking_revenue", "operating_voucher", "incentive_voucher")
def ledger(name, amounts):
    data = json.loads((captures / f"{prefix}{name}.json").read_text())
    assert data["chain_id"] == 91342 and data["activity"]["audience"] == "public"
    assert {row["fund"]: row["amount"] for row in data["balances"]} == dict(zip(funds, amounts))
    return data

final = ledger("public-ledger", (13120, 0, 0))
window = final["activity"]["event_window"]
assert window["from_block"] <= 41986111 <= 41986275 == window["to_block"] == final["block_number"]
entries = {row["tx_hash"]: row for row in final["activity"]["entries"]}
for case in (proof["payments"]["lighting"], proof["payments"]["lightingRetry"],
             proof["controls"]["advance"], proof["controls"]["returnExpired"]):
    assert entries[case["hash"]]["receipt"]["status"] == 1
cleaning = ledger("public-ledger-cleaning", (13120, 0, 0))
assert proof["payments"]["cleaning"]["hash"] in {row["tx_hash"] for row in cleaning["activity"]["entries"]}
for name, amounts, block in (("operating", (13120, 100000, 0), 41986143), ("incentive", (13120, 0, 40000), 41986162)):
    issue = ledger(f"public-ledger-{name}-issue", amounts)
    assert issue["block_number"] == block
    assert any(event["event"] == "GrantIssued" for row in issue["activity"]["entries"] for event in row["events"])
assert ledger("integration-public-ledger", (0, 0, 0))["activity"]["entries"] == []
print("GIWA health, balances and evidence transactions verified")
```

## 후속 작업

[프런트·백엔드 통합 보고서](FRONTEND_BACKEND_INTEGRATION_REPORT.md) · [배포·인수 체크리스트](FRONTEND_DEPLOYMENT_CHECKLIST.md)
