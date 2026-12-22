"""Reclassify audit rows that applied to Real, preserving the original row number."""
import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path


BUILDING = "/v1/buildings/building-1"
LEDGER = "/v1/ledger/building-1"
SUPPORT = f"{BUILDING}/support"
CLAIMS = f"{BUILDING}/claims"
GRANTS = f"{BUILDING}/grant-activity"
SETTLEMENTS = f"{BUILDING}/settlements"
REQUESTS = f"{BUILDING}/requests"
RESIDENT = f"{BUILDING}/residents/{{세대}}"
BALLOT = f"{RESIDENT}/votes/{{안건}}"
DEPOSIT = f"{BUILDING}/settlement/deposit-confirmation"
ACCOUNTS = "/v1/banks/accounts"
INTERBANK = "/v1/interbank"
VENDORS = "/v1/vendors"
CONTEXT = "/v1/demo/live-writes"
JOBS = "/v1/actions/{action} → /v1/jobs/{id}/dispatch → /v1/jobs/{id}"

PATHS = {
    LEDGER: ("backend/app/main.py:get_ledger → app/ledger.py:read_activity", "MockDepositToken.balanceOf, GrantIssuer.grantBalance, 업무 이벤트·영수증"),
    SUPPORT: ("backend/app/read_api.py:support → app/chain.py:read_support", "GrantIssuer.programs, budget, enrollment, grantBalance; SettlementVault.activeSupportMode"),
    CLAIMS: ("backend/app/operations_api.py:claims", "GrantIssuer.getClaim + MonthRecorded, ClaimApproved, ClaimHeld, ClaimRejected, GrantIssued"),
    GRANTS: ("backend/app/operations_api.py:grant_activity", "GrantIssuer.GrantIssued, GrantSpent, GrantReturned, BudgetFunded, BudgetReturned"),
    SETTLEMENTS: ("backend/app/operations_api.py:settlements", "SettlementVault.SettlementSubmitted, SettlementConverted; DB settlements의 검증된 산식"),
    REQUESTS: ("backend/app/operations_api.py:payment_requests", "SettlementVault.getRequest, requestStatus, PaymentRequested, PaymentExecuted"),
    ACCOUNTS: ("backend/app/operations_api.py:accounts", "MockWholesaleCBDC.balanceOf, BankRegistered, WholesaleIssued, InterbankSettlement.InterbankSettled"),
    INTERBANK: ("backend/app/operations_api.py:interbank", "InterbankSettlement.InterbankSettled, SameBankSettled"),
    VENDORS: ("backend/app/operations_api.py:vendors", "MockWholesaleCBDC.CustomerRegistered → 은행별 MockDepositToken.balanceOf"),
    "/v1/buildings": ("backend/app/operations_api.py:buildings", "SettlementVault.VaultConfigured"),
    f"{BUILDING}/audit": ("backend/app/read_api.py:building_audit", "— DB audit 기록 및 Job 식별자"),
    "/v1/demo/clock": ("backend/app/read_api.py:clock → app/chain.py:read_clock", "DemoClock.timestamp, period"),
    CONTEXT: ("backend/app/read_api.py:live_writes → app/chain.py:read_live_writes", "DemoClock.period, SettlementVault.paidByPeriod, MockDepositToken.balanceOf"),
    RESIDENT: ("backend/app/resident_api.py:_resident_snapshot", "BuildingGovernance.proposals, ownerCount, ProposalRegistered, ProposalClosedEvent, AgreementRecorded; SettlementVault.PaymentExecuted, GrantIssuer.GrantSpent"),
    BALLOT: ("backend/app/resident_api.py:vote", "안건 등록 거래를 확인하고 찬반을 DB에 저장"),
    DEPOSIT: ("backend/app/settlement_api.py:confirm_deposit", "시연용 입금 근거를 DB에 저장"),
    JOBS: ("backend/app/main.py:create_action, dispatch_job → app/transactions.py:TransactionService", "backend/app/actions.py:ACTION_SPECS 및 트랜잭션 영수증"),
}


def result(kind, reason, path="", measured="", proof=""):
    backend, chain = PATHS.get(path, ("", ""))
    return [kind, path, backend, chain, measured, proof, reason]


def by_text(sentence, *words):
    return any(word in sentence for word in words)


def matching_screen(screens, app, route, resident=None, tab=None):
    return next((screen for screen in screens if screen["app"] == app and screen["route"] == route
                 and (resident is None or screen.get("resident") == resident)
                 and (tab is None or screen.get("tab") == tab)), {})


def screenshot_ref(screen):
    name = screen.get("screenshot")
    return f".frontend-verification/wire-all/{name}" if name else ""


def sample_api(data, path):
    rows = data.get("operations", {}).get(path)
    if not rows:
        return ""
    item = rows[0]
    fields = {
        CLAIMS: ("program", "period", "status", "amount"),
        SETTLEMENTS: ("settlement_id", "building_share", "state"),
        REQUESTS: ("request_id", "amount", "chain_status"),
        ACCOUNTS: ("bank_role", "balance"),
        INTERBANK: ("from_bank", "to_bank", "amount"),
        VENDORS: ("vendor_role", "balance"),
        GRANTS: ("event", "program", "amount"),
    }.get(path)
    return "API 표본 " + ", ".join(f"{field}={item.get(field)}" for field in fields) if fields else ""


def navigation(item, ref):
    return (
        by_text(item, "사이드바 탭", " 메뉴 / ", " (설정)", "URL ?", "시설·구청 접속", "스크롤", "새로고침",
                "팝업 닫기", "모달 닫기", "상세 닫기", "다시 조회", "상세 열기", "상세 보기", "모드 선택", "페이지 이동")
        or "/shell.tsx" in ref and not by_text(item, "담당자·소속", "체인 쓰기", " · 은행 C", " · 은행 D")
        or by_text(item, "자동 이동", "mock/real 쿼리", "실연동 시연 (링크)", "장부의 첫 페이지", "조회 로딩",
                   "관리비 전용 배지", "전화기 콘텐츠")
    )


def demo_row(item, data, app):
    demo = data.get("pcDemo" if app == "console" else "mobileDemo", {})
    if by_text(item, "은행 B", "은행 C", "은행 D") and "시연 역할" in item:
        return result("E", "은행 B·C·D는 시연 쓰기 역할이 아니다.")
    if by_text(item, "금액 80,000", "청소비 80,000", "총액 160,000"):
        return result("B", "서버의 사전 시연 입력값이다.", CONTEXT,
                      "청소비 80,000 · 정산 총액 160,000" if demo else "")
    if "정산 ID" in item and "다시" not in item:
        return result("UI", "사용자가 시작한 정산의 새 입력 식별자. 제출 전에는 기록이 아니다.",
                      measured=demo.get("settlementId", ""))
    if "링크" in item and "거래" in item:
        job = next((job for job in demo.get("jobs", []) if job.get("tx_hash")), {})
        return result("A", "확정 Job의 해시로 탐색기 링크를 구성한다.", JOBS,
                      job.get("tx_hash", ""), "wire-all/results.json#pcDemo·mobileDemo")
    if "시간 넘기기" in item:
        return result("A", "운영자 역할의 시연 월 이동에 해당한다.", JOBS,
                      "202611" if data.get("beforeReturn") else "")
    if "안건 마감" in item:
        return result("E", "Real 화면에서 별도 마감 경로의 버튼과 거래를 아직 검증하지 않았다.", JOBS)
    return result("UI", "시연 단계, 입력 또는 화면 상태.")


def resident_row(item, data, screens):
    unit_match = re.search(r"(10[234])호", item) or re.match(r"(10[234])\b", item)
    unit = unit_match[1] if unit_match else "104"
    values = data.get("beforeReturn", {})
    if by_text(item, "운영 역할", "주민 역할 101호", "알림 (버튼)"):
        return result("E", "세대 실연동 대상 밖의 역할 또는 운영 알림 원천 미연결.")
    if by_text(item, "주민 역할 102호", "주민 역할 103호", "주민 역할 104호", "공동금고 보기 (카드 버튼)", "투표 보기 (카드 버튼)", "기본 모드"):
        screen = matching_screen(screens, "mobile", "/", unit)
        return result("UI", "세대 또는 탭을 선택하는 조작.", measured=screen.get("resident", ""), proof=screen.get("screenshot", ""))
    if "HANARO_BUILDING_ID" in item:
        return result("B", "서버의 허용 건물 설정과 세대 조회 경로.", RESIDENT,
                      "building-1" if values else "", "wire-all/results.json#screens")
    if by_text(item, "상태 확인·복구", "세대별 혜택 계산 API 안내", "인증 준비 중", "공개 조회 ·",
               "정책·지원금 상세 인증 안내", "공개형 UI / 읽기 전용"):
        return result("E", "기존 익명 또는 Job 경로의 화면이다. 인증형 세대 UI에서는 대체되거나 제거됐다.")
    if by_text(item, "찬성 선택", "반대 선택", "찬성 (노출", "반대 (노출"):
        return result("B", "개별 세대 찬반은 DB에 기록하며 대표 집계와 분리한다.", BALLOT,
                      str(data.get("ballots", {}).get(unit, "")), "wire-all/results.json#ballots")
    if by_text(item, "기존 부담액", "기존 관리비"):
        amount = {"102": 67500, "103": 62000, "104": 64000}[unit] if values else ""
        return result("B", "기간별 세대 관리비 원장 DB. 없는 기간은 자료 미등록으로 표시한다.", RESIDENT, str(amount))
    if "감액 후 부담액" in item:
        screen = matching_screen(screens, "mobile", "/", unit)
        return result("B", "세대 DB 원금에서 해당 월 주차수익 몫을 차감한다.", RESIDENT,
                      str(screen.get("values", {}).get("payable_amount", "")), screenshot_ref(screen))
    if by_text(item, "혜택", "감액") and values and "상세" not in item:
        return result("A", "해당 월 재원별 지급액과 등록 세대 수의 나눗셈.", RESIDENT,
                      f"총 {values['totalShare']}, 주차수익 {values['shares']['parking_revenue']}")
    if by_text(item, "잔액", "일반 예금토큰", "운영보전금", "인센티브") and "상세" not in item:
        balances = values.get("balances", {})
        return result("A", "건물 공용 잔액을 세대 응답에 포함한다.", RESIDENT,
                      ", ".join(f"{fund}={value}" for fund, value in balances.items()))
    if by_text(item, "거래 일시", "거래 행 날짜", "보낸 곳/받는 곳", "컨트랙트 주소"):
        return result("E", "현재 모바일 상세는 지급 재원·금액·블록·거래 해시를 제공한다. 이 항목의 별도 표시 경로는 없다.")
    if by_text(item, "거래 상세", "거래 행", "거래 건수", "자금 내역 / 행"):
        screen = matching_screen(screens, "mobile", "/", unit, "이번 달 지급 상세")
        if screen and by_text(item, "부호·금액", "행 금액", "재원", "해시"):
            field = "funds" if "재원" in item else "tx_hash" if "해시" in item else "amount"
            return result("A", "현재 월 지급 상세를 확정 이벤트와 대조했다.", RESIDENT,
                          str(screen["values"][field]), screen["screenshot"])
    if by_text(item, "계산 근거", "등록 세대 수", "전체 세대 수"):
        screen = matching_screen(screens, "mobile", "/", unit, "혜택 계산 근거")
        return result("A", "재원별 지급액을 세대 수로 나눈 산식.", RESIDENT,
                      str(screen["values"]) if screen else "", screen.get("screenshot", ""))
    if by_text(item, "합계", "안건 제목", "거래 방향 아이콘", "찬반 막대", "실적",
               "개방 면수", "개방 시간", "월정액"):
        return result("E", "이전 Mock 전용 집계·표현·근거의 항목별 Real 대조를 증명할 수 없다.")
    if by_text(item, "안건", "가결", "찬성 수", "마감일", "반대 수", "미투표", "전체 세대 수", "월 한도"):
        screen = matching_screen(screens, "mobile", "/", unit, "투표")
        return result("A", "안건 상태·집계 결과는 거버넌스. 개별 찬반은 DB 출처.", RESIDENT,
                      str(screen.get("proposals", "")), screenshot_ref(screen))
    if by_text(item, "거래", "상세", "자금 내역"):
        return result("A", "거래의 표시·상세는 장부 증빙 필드. 항목별 화면 표본은 별도 대조가 필요하다.", LEDGER)
    return result("E", "기존 세대 화면 항목과 현 Real 화면 값의 일대일 대조가 없다.")


def console_row(row, data, screen):
    item, route = row["element"], row["route"]
    org, _, tab = route.partition("#")
    reason = ""
    if by_text(item, "담당자·소속", "담당자 이름"):
        return result("UI", "기관 UI 역할 표기. 실제 담당자 계정의 프로필은 제공되지 않는다.")
    if "체인 쓰기" in item:
        return ["B", "/v1/actions", "backend/app/main.py:get_actions", "— 서버/배포 쓰기 설정",
                "", "", "서버가 설정한 쓰기 가능 여부."]
    if "기관 선택" in item and by_text(item, "은행 C", "은행 D"):
        reason = "이 은행의 독립 PC 라우트가 없다. 한국은행 결제 계정·결제 목록에 나타날 수 있다."
    elif org == "/vendor" and by_text(item, "전환", "받는 곳") and ("#" in route or "전환" in item):
        reason = "업체 실예금 전환 서비스가 연결되지 않았다."
    elif by_text(item, "메모", "일별", "증빙 다운로드", "모의", "스파크라인", "개선", "법정동"):
        reason = "실제 일별 운영자료·독립 메모·법정동 등에 대응하는 원천의 증빙이 없다."
    if reason:
        return result("E", reason)
    if row["api"].startswith("POST "):
        if "deposit-confirmation" in row["api"]:
            demo = data.get("pcDemo", {})
            return result("B", "실연동 시연의 입금 근거 저장. 표준 은행 화면 버튼은 개별 실행하지 않았다.", DEPOSIT,
                          demo.get("settlementId", ""), "wire-all/results.json#pcDemo" if demo else "")
        match = re.search(r"/v1/actions/(\w+)", row["api"])
        action = match[1] if match else ""
        jobs = data.get("grantJobs", []) + data.get("pcDemo", {}).get("jobs", [])
        job = next((job for job in jobs if job["action"] == action and job["status"] == "CONFIRMED"), {})
        return result("A" if job else "E", "API Job 검증. 표준 PC 화면에서 이 버튼을 개별 실행하지 않았다.",
                      JOBS, job.get("tx_hash", ""), "wire-all/results.json" if job else "")

    if by_text(item, "결제 계정", "계정 행", "입출 행", "은행별 입출", "보유", "연결 고객"):
        path = ACCOUNTS
    elif by_text(item, "은행 간 결제", "결제 경로", "보낸 은행", "결제 수신") or tab == "interbank":
        path = INTERBANK
    elif org == "/vendor" or org == "/bank-b" and tab == "wallet":
        path = VENDORS
    elif org == "/bank-b":
        path = INTERBANK
    elif org == "/district":
        path = {"budget": SUPPORT, "voucher": GRANTS}.get(tab, CLAIMS)
    elif org == "/miyuol":
        path = CLAIMS if tab == "record" or by_text(item, "실적", "심사") else SETTLEMENTS
    elif org in {"/bank-a", "/bank-h"}:
        path = {"account": ACCOUNTS, "audit": f"{BUILDING}/audit", "ledger": LEDGER, "wallet": LEDGER,
                "settle": SETTLEMENTS, "issue": CLAIMS}.get(tab, REQUESTS)
    elif org == "/bok":
        path = ACCOUNTS if tab == "account" or by_text(item, "발행", "잔액") else INTERBANK
    else:
        return result("E", "이전 업무 항목을 연결할 현재 경로를 확인할 수 없다.")
    observed = any(api.split("?")[0] == path for api in screen.get("api", []))
    measured = sample_api(data, path)
    values = screen.get("institutionValues", {})
    if values and path in {ACCOUNTS, INTERBANK, VENDORS}:
        measured += " · 화면 " + json.dumps(values, ensure_ascii=False, separators=(",", ":"))
    kind = "B" if path.endswith("/audit") else "A"
    return result(
        kind if observed else "E", "라우트·탭 실측 API 표본. 개별 표시값 미검증." if observed
        else "연동 대상 조회 경로. 이 화면의 항목별 관측에서 해당 API 호출을 확인하지 못했다.",
        path, measured, screenshot_ref(screen),
    )


def classify(row, data):
    item, route, app = row["element"], row["route"], row["app"]
    screens = data.get("screens", [])
    screen = matching_screen(screens, app, route)
    if row["class"] != "E" and navigation(item, row["frontend_ref"]):
        return result("UI", "화면 전환·표기 또는 입력 제어.",
                      proof=screenshot_ref(screen))
    if route in {"/operator", "/live-demo"}:
        return demo_row(item, data, app)
    if app == "mobile":
        return resident_row(item, data, screens)
    return console_row(row, data, screen)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audit", type=Path)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    data = json.loads(args.evidence.read_text(encoding="utf-8"))
    fields = ("audit_line", "app", "route", "element", "audit_mode", "audit_class", "audit_frontend_ref",
              "real_class", "api", "backend", "chain", "observed", "verification_artifact", "reason")
    rows = []
    with args.audit.open(encoding="utf-8", newline="") as source:
        for line, row in enumerate(csv.DictReader(source, delimiter="\t"), 2):
            if row["class"] not in "CDE" or not ("real" in row["mode"] or re.search(r"\ball\b", row["mode"])):
                continue
            prefix = [line, row["app"], row["route"], row["element"], row["mode"], row["class"], row["frontend_ref"]]
            rows.append(prefix + classify(row, data))
    args.destination.mkdir(parents=True, exist_ok=True)
    for filename, marked in [
        ("wire-all-matrix.tsv", rows),
        ("wire-all-remaining.tsv", (row for row in rows if row[7] in {"C", "E"})),
    ]:
        with (args.destination / filename).open("w", encoding="utf-8", newline="") as output:
            writer = csv.writer(output, delimiter="\t", lineterminator="\n")
            writer.writerow(fields)
            writer.writerows(marked)
    print(f"Real audit rows {len(rows)}: {dict(sorted(Counter(row[7] for row in rows).items()))}")


if __name__ == "__main__":
    main()
