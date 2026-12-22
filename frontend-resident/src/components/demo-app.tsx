"use client";
import { DemoLink as Link, DemoNavigation } from "./demo-link";
import { AppShell } from "./app-shell";
import { ResetSessionDialog } from "./reset-session-dialog";
import { SceneJourney } from "./scene-journey";
import { activeScene } from "@/domain/journey";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Conditions, Amount, Status, TransactionList } from "./ui";
import {
  type Command,
  type DemoState,
  type Role,
} from "@/domain/model";
import { routeInfo } from "@/domain/routes";
import { parkingSettlement } from "@/domain/settlement";
import { openingRecords, scenes } from "@/domain/scenarios";
import { MockDemoService } from "@/services/demo-service";
import { RepresentativeScreen } from "./resident-building/representative-screen";
import { ResidentScreen } from "./resident-building/resident-screen";
import { VaultScreen } from "./resident-building/vault-screen";
import {
  BankAVoucherPanel,
  DistrictReviewPanel,
  PlatformRecordsPanel,
  PlatformUsagePanel,
  BankADisbursementPanel,
  InterbankTracePanel,
  DistrictReclaimPanel,
  VendorReceiptsPanel,
  OperationsMetricsPanel,
  DistrictProgramPanel,
  ConsoleWalletsPanel,
} from "./institution-panels";

const service = new MockDemoService();
type Notice = { ok: boolean; message: string; code?: string };
export function DemoApp({
  route,
  embedded = false,
}: {
  route: string;
  embedded?: boolean;
}) {
  const router = useRouter();
  const info = routeInfo[route];
  const [state, setState] = useState<DemoState | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [filter, setFilter] = useState("all");
  const [chosenScene, setScene] = useState<number | null>(null);
  const scene = chosenScene ?? (state ? activeScene(state) : 0);
  const [date, setDate] = useState("2027-01-01");
  const [sessionConfirm, setSessionConfirm] = useState(false);
  const [resetError, setResetError] = useState("");
  const openSessionConfirm = () => {
    setResetError("");
    setSessionConfirm(true);
  };
  const load = useCallback(async () => {
    setError("");
    try {
      setState(await service.load());
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "시연 데이터를 불러오지 못했어요. 다시 시도하세요.",
      );
    }
  }, []);
  useEffect(() => {
    void load();
    const sync = () => void load();
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, [load]);
  const act = async (command: Command, role?: Role) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await service.execute(role ?? info.role, command);
      setState(result.state);
      setNotice({ ok: result.ok, message: result.message, code: result.code });
    } catch {
      setNotice({
        ok: false,
        message:
          "데이터를 저장하지 못했어요. 브라우저 저장 공간을 확인하고 같은 작업을 다시 시도하세요.",
        code: "STORAGE_ERROR",
      });
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  const newSession = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setResetError("");
    try {
      setState(await service.newSession());
      setError("");
      setNotice({
        ok: true,
        message: "새 시연을 시작했어요.",
      });
      setFilter("all");
      setScene(null);
      setDate("2027-01-01");
      setSessionConfirm(false);
      router.push("/console", { scroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    } catch {
      setResetError(
        "초기화하지 못했어요. 브라우저 저장 공간을 확인한 뒤 다시 시도하세요.",
      );
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  const mobile = ["representative", "resident", "vault"].includes(route);
  const button = (
    text: string,
    command: Command,
    disabled = false,
    secondary = false,
  ) => (
    <button
      className={secondary ? "button secondary" : "button"}
      disabled={busy || disabled}
      onClick={() => void act(command)}
    >
      {busy ? "처리 중…" : text}
    </button>
  );
  const placeholder = (text: string) => (
    <p className="pending">
      <Status>미구현</Status> {text}
    </p>
  );
  const ledger = state && (
    <TransactionList
      entries={state.entries.filter(
        (e) =>
          filter === "all" ||
          (filter === "funds"
            ? e.status === "posted" && !!e.legs?.length
            : e.status === "rejected"),
      )}
    />
  );
  const logs = state && (
    <section className="panel">
      <div className="section-title">
        <div>
          <p className="eyebrow">SHARED RECORD</p>
          <h2>같은 거래를 확인하세요</h2>
        </div>
        <label className="sr-only" htmlFor="log-filter">
          기록 필터
        </label>
        <select
          id="log-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">모든 기록</option>
          <option value="funds">성공 자금 이동</option>
          <option value="rejected">거부 기록</option>
        </select>
      </div>
      {ledger}
    </section>
  );
  return (
    <DemoNavigation embedded={embedded}>
      <AppShell route={route} embedded={embedded}>
        <main id="main" className={mobile ? "main mobile-main" : "main"}>
          {/* Resident and vault phone screens draw their own ledger header. */}
          {!(embedded && ["resident", "vault"].includes(route)) && <div className="page-heading">
            <div>
              <p className="eyebrow">
                {mobile
                  ? "가상 빌라 1동 · 8세대"
                  : "INHA HANARO 2026 / DEMONSTRATION"}
              </p>
              <h1>
                {route === "console" ? (
                  <>
                    주민의 승인에서,
                    <br className="mobile-break" /> 자금의 이동까지.
                  </>
                ) : info.label === "공동금고" ? (
                  "우리 건물의 공동금고"
                ) : (
                  `${info.label} ${mobile ? "홈" : "업무 화면"}`
                )}
              </h1>
              {!embedded && <p>
                {route === "console"
                  ? "가상 빌라 1동의 10월 주차 수익이 청소비가 되는 과정을 따라가세요."
                  : "2026년 10월 · 가상 빌라 1동 · 장면 0~6 실행 데이터"}
              </p>}
            </div>
            <div className="page-tools">
              <span className="period">
              2026.10<span>시연 기준월</span>
              </span>
              {route === "console" && (
                <button type="button" className="button secondary" disabled={busy} onClick={openSessionConfirm}>
                  새 시연 시작
                </button>
              )}
            </div>
          </div>}
          {!embedded && <div className="simulation-note">
            <span aria-hidden="true">ⓘ</span>
            <p>
              역할 전환과 조건 검사는 목업이에요. 기관 승인·실제 금융 거래의
              증거가 아니에요.
            </p>
          </div>}
          {error ? (
            <section className="panel" role="alert">
              <h2>데이터를 불러오지 못했어요</h2>
              <p>{error}</p>
              <button className="button" onClick={() => void load()}>
                다시 불러오기
              </button>
              {route === "console/operations" ? (
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={openSessionConfirm}
                >
                  새 시연 시작
                </button>
              ) : (
                <Link className="text-link" href="/console/operations">
                  시연 운영에서 새 시연 시작
                </Link>
              )}
            </section>
          ) : !state ? (
            <div className="panel loading" role="status">
              시연 데이터를 불러오는 중…
            </div>
          ) : (
            <>
              {notice && (
                <div
                  className={`notice ${notice.ok ? "" : "error"}`}
                  role={notice.ok ? "status" : "alert"}
                >
                  <b>{notice.ok ? "처리 결과" : "요청을 처리하지 못했어요"}</b>
                  <p>{notice.message}</p>
                  {notice.code && (
                    <small>
                      {notice.code}
                      {!notice.ok && " · 잔액 불변"}
                    </small>
                  )}
                </div>
              )}
              {route === "console" && (
                <>
                  <SceneJourney state={state} scene={scene} onSelect={setScene} />
                  <section className="overview">
                    <div className="overview-primary">
                      <p className="eyebrow">BUILDING 01 / GENERAL TOKEN</p>
                      <span>건물 일반 예금토큰 잔액</span>
                      <Amount value={state.balances.buildingGeneral} large />
                      <div className="overview-rule">
                        <span>일반 토큰 지급</span>
                        <b>
                          {state.request?.status === "paid"
                            ? "청소비 지급 완료"
                            : "청소비 80,000원"}
                        </b>
                        <Status tone="green">
                          {state.request?.status === "paid"
                            ? "완료"
                            : `주민 승인 ${state.request?.approvals.length ?? 0}/2`}
                        </Status>
                      </div>
                      <Link href="/vault" className="overview-link">
                        공동금고에서 근거 보기 <span>↗</span>
                      </Link>
                    </div>
                    <div className="overview-side">
                      <p className="eyebrow">CURRENT SCENE</p>
                      <div className="scene-number">
                        {String(scene).padStart(2, "0")} <span>/ 06</span>
                      </div>
                      <h2>{scenes[scene].title}</h2>
                      <p>{scenes[scene].description}</p>
                      <Status tone="green">지금 조작할 수 있어요</Status>
                    </div>
                  </section>
                  <div className="two-column">
                    <section className="panel">
                      <div className="section-title">
                        <div>
                          <p className="eyebrow">MONEY LAYERS</p>
                          <h2>서로 다른 세 종류의 돈</h2>
                        </div>
                      </div>
                      <div className="layers">
                        <div>
                          <span>01</span>
                          <div>
                            <b>서비스와 공동금고</b>
                            <p>정산 근거 · 주민 승인 · 재원별 사용 규칙</p>
                          </div>
                        </div>
                        <div>
                          <span>02</span>
                          <div>
                            <b>은행별 예금토큰</b>
                            <p>은행 A의 건물 지갑 → 은행 B의 업체 지갑</p>
                          </div>
                        </div>
                        <div>
                          <span>03</span>
                          <div>
                            <b>기관용 디지털화폐</b>
                            <p>은행 사이에서 결제 · 주민 지갑과 구분</p>
                          </div>
                        </div>
                      </div>
                      <p className="muted small">
                        지갑·발행·상환·원자적 처리는 모두 모사 설계예요.
                      </p>
                    </section>
                    <section className="panel">
                      <p className="eyebrow">PAYMENT CONDITIONS</p>
                      <h2>청소비 지급 조건</h2>
                      <Conditions state={state} />
                      <p className="muted small">
                        주민 2인 승인은 시연 설정값이에요. 실제 제도의 구현
                        범위는 확인 전이에요.
                      </p>
                    </section>
                  </div>
                  <ConsoleWalletsPanel state={state} />
                  <section className="panel">
                    <div className="section-title">
                      <div>
                        <p className="eyebrow">SCENARIO 00—06</p>
                        <h2>전체 장면 살펴보기</h2>
                      </div>
                      <Status tone="green">장면 0~6 실행 가능 · 체인 미연결</Status>
                    </div>
                    <div
                      className="scene-tabs"
                      role="tablist"
                      aria-label="시연 장면"
                    >
                      {scenes.map((s) => (
                        <button
                          key={s.id}
                          role="tab"
                          aria-label={`${s.id} ${s.title}`}
                          tabIndex={scene === s.id ? 0 : -1}
                          onKeyDown={(e) => {
                            const keys = [
                              "ArrowRight",
                              "ArrowLeft",
                              "Home",
                              "End",
                            ];
                            if (!keys.includes(e.key)) return;
                            e.preventDefault();
                            const next =
                              e.key === "Home"
                                ? 0
                                : e.key === "End"
                                  ? 6
                                  : (scene +
                                      (e.key === "ArrowRight" ? 1 : -1) +
                                      7) %
                                    7;
                            setScene(next);
                            document.getElementById(`tab-${next}`)?.focus();
                          }}
                          aria-selected={scene === s.id}
                          id={`tab-${s.id}`}
                          aria-controls="scene-panel"
                          onClick={() => setScene(s.id)}
                        >
                          {String(s.id).padStart(2, "0")}
                          <span>{s.title}</span>
                        </button>
                      ))}
                    </div>
                    <div
                      id="scene-panel"
                      role="tabpanel"
                      aria-labelledby={`tab-${scene}`}
                      className="scene-detail"
                    >
                      <Status tone={scenes[scene].status === "interactive" ? "green" : "neutral"}>
                        {scenes[scene].status === "interactive"
                          ? "실행 가능 · 체인 미연결"
                          : "조회 · 체인 미연결"}
                      </Status>
                      <h3>{scenes[scene].title}</h3>
                      <p>{scenes[scene].description}</p>
                      <ul>
                        {scenes[scene].facts.map((f) => (
                          <li key={f}>{f}</li>
                        ))}
                      </ul>
                      <p className="assumption">
                        시연 가정: {scenes[scene].assumption}
                      </p>
                      <p className="muted small">
                        연결지점: {scenes[scene].connection}
                      </p>
                    </div>
                  </section>
                  {logs}
                </>
              )}
              {route === "representative" && (
                <RepresentativeScreen
                  state={state}
                  busy={busy}
                  act={act}
                  logs={logs}
                />
              )}
              {route === "resident" && (
                <ResidentScreen
                  state={state}
                  busy={busy}
                  act={act}
                  logs={logs}
                />
              )}
              {route === "vault" && <VaultScreen state={state} logs={logs} />}
              {route === "platform" && (
                <>
                  <section className="panel" id="parking-settlement">
                    <div className="section-title">
                      <div>
                        <p className="eyebrow">EXTERNAL SETTLEMENT</p>
                        <h2>10월 확정 정산을 제출하세요</h2>
                      </div>
                      <Status tone={state.settlement ? "green" : "neutral"}>
                        {state.settlement ? "제출 완료" : "제출 대기"}
                      </Status>
                    </div>
                    <p>
                      외부 플랫폼 역할이에요. 수수료와 배분은 기존
                      정산시스템에서 계산한 확정 결과를 제출해요.
                    </p>
                    <div className="settlement-grid">
                      {[
                        ["이용자 결제", parkingSettlement.grossAmount],
                        ["PG 수수료 · 3%", parkingSettlement.pgFee],
                        ["수수료 차감 후", parkingSettlement.netAmount],
                        ["플랫폼 몫 · 40%", parkingSettlement.platformShare],
                        ["건물 몫 · 60%", parkingSettlement.buildingShare],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <span>{label}</span>
                          <Amount value={Number(value)} />
                        </div>
                      ))}
                    </div>
                    <div className="evidence">
                      <span>정산 ID</span>
                      <b>ST-2026-10-001</b>
                      <span>안건 번호</span>
                      <b>AG-2026-10-001</b>
                    </div>
                    {button(
                      state.settlement
                        ? "같은 정산 다시 제출 · 중복 거부 확인"
                        : "확정 정산 93,120원 제출",
                      {
                        type: "submit-settlement",
                        settlementId: parkingSettlement.id,
                      },
                    )}
                    <Link className="text-link" href="/console/bank-a">
                      은행 A에서 입금 후 전환하기 →
                    </Link>
                  </section>
                  <PlatformRecordsPanel state={state} busy={busy} act={act} />
                  <PlatformUsagePanel state={state} busy={busy} act={act} />
                  <section className="panel">
                    <h2>개방·사용 실적</h2>
                    <ReferenceTable />
                    <p className="muted small">
                      개방 기록·사용 실적 제출은 위 패널에서 해요. 미유올 등
                      외부 플랫폼의 역할만 모사해요.
                    </p>
                  </section>
                  {logs}
                </>
              )}
              {route === "console/bank-a" && (
                <>
                  <section className="panel" id="token-conversion">
                    <p className="eyebrow">BANK A / BUILDING & DISTRICT</p>
                    <h2>건물 계좌 입금 후 토큰 전환</h2>
                    <p>정산 ID: {state.settlement?.id ?? "제출 대기"}</p>
                    <div className="request-total">
                      <span>확정 건물 몫</span>
                      <Amount value={parkingSettlement.buildingShare} large />
                    </div>
                    <p className="mock-approval">기관 역할 모의 승인</p>
                    {button(
                      "계좌 입금 확인·93,120원 전환",
                      { type: "convert" },
                      !!state.settlement?.converted,
                    )}
                    <p className="muted small">
                      실제 계좌 입금 조회 없이, 제출된 정산을 기준으로 입금 후
                      전환을 모사해요.
                    </p>
                  </section>
                  <div className="two-column">
                    <section className="panel" id="cleaning-settlement">
                      <h2>청소비 은행 간 결제</h2>
                      <Conditions state={state} />
                      <p className="mock-approval">기관 역할 모의 승인</p>
                      <div className="action-stack">
                        {button(
                          "조건 확인·은행 간 결제 실행",
                          { type: "settle" },
                          state.request?.status === "paid",
                        )}
                        {button(
                          "결제 장애로 시도 · 잔액 불변 확인",
                          { type: "settle", simulateFailure: true },
                          state.request?.status === "paid",
                          true,
                        )}
                      </div>
                      <p className="muted small">
                        승인 부족 상태에서도 시도해 거부 사유를 확인할 수
                        있어요. 장애 시도는 조건 충족 후 결제 실패만 모사해요.
                      </p>
                    </section>
                    <section className="panel">
                      <h2>은행 A 지갑</h2>
                      <div className="summary-line">
                        <span>건물 일반 예금토큰</span>
                        <Amount value={state.balances.buildingGeneral} />
                      </div>
                      <div className="summary-line">
                        <span>기관용 디지털화폐</span>
                        <Amount value={state.balances.bankAWholesale} />
                      </div>
                      <p className="muted small">
                        기관용 화폐 초기 500,000원은 결제 유동성 시연
                        설정이에요.
                      </p>
                      <p className="muted small">
                        구청 운영보전금 발행과 운영보전금 결제는 아래 패널에서 처리해요.
                      </p>
                    </section>
                  </div>
                  <BankAVoucherPanel state={state} busy={busy} act={act} />
                  <BankADisbursementPanel state={state} busy={busy} act={act} />
                  <InterbankTracePanel state={state} route={route} />
                  {logs}
                </>
              )}
              {[
                "console/bank-b",
                "console/central-bank",
                "console/vendor",
              ].includes(route) && (
                <>
                  <section className="panel">
                    <p className="eyebrow">
                      {route === "console/central-bank"
                        ? "WHOLESALE SETTLEMENT"
                        : "SAME TRANSACTION / LINKED VIEW"}
                    </p>
                    <h2>
                      {route === "console/bank-b"
                        ? "은행 B 결제 수신과 업체 발행"
                        : route === "console/central-bank"
                          ? "은행별 기관용 디지털화폐"
                          : "청소·도색 업체가 받은 일반 예금토큰"}
                    </h2>
                    {route === "console/central-bank" ? (
                      <>
                        <div className="summary-line">
                          <span>기관용 디지털화폐 발행액</span>
                          <Amount value={state.balances.wholesaleIssued} />
                        </div>
                        <div className="summary-line">
                          <span>은행 A 잔액</span>
                          <Amount value={state.balances.bankAWholesale} />
                        </div>
                        <div className="summary-line">
                          <span>은행 B 잔액</span>
                          <Amount value={state.balances.bankBWholesale} />
                        </div>
                        <p className="muted small">
                          초기 발행액 1,000,000원·은행별 500,000원은 시연 유동성
                          설정값이에요. 발행 기능은 미구현이에요.
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="request-total">
                          <span>업체 일반 예금토큰 잔액</span>
                          <Amount value={state.balances.vendorGeneral} large />
                        </div>
                        {route === "console/bank-b" && (
                          <div className="summary-line">
                            <span>은행 B 기관용 디지털화폐</span>
                            <Amount value={state.balances.bankBWholesale} />
                          </div>
                        )}
                        <p>
                          은행 A의 상환·은행 사이 결제·은행 B 발행을 같은
                          거래에서 함께 모사해요.
                        </p>
                        {route === "console/vendor" &&
                          placeholder(
                            "예금 전환 진입점 · 실제 상환 API 연결 전이에요.",
                          )}
                      </>
                    )}
                    <p className="mock-approval">
                      기관 역할 모의 승인 · 장면 2·5 결제 결과 조회 전용
                    </p>
                  </section>
                  {route === "console/vendor" && <VendorReceiptsPanel state={state} />}
                  <InterbankTracePanel state={state} route={route} />
                  {logs}
                </>
              )}
              {route === "console/district" && (
                <>
                  <section className="panel">
                    <p className="eyebrow">DISTRICT / REFERENCE ONLY</p>
                    <h2>개방 기록과 사용 실적</h2>
                    <p>
                      아래 표는 시나리오 참고 예시예요. 실제 승인·보류·반려와
                      잔액은 아래 검토 패널에서 확인해요.
                    </p>
                    <ReferenceTable />
                    <p className="mock-approval">
                      기관 역할 모의 승인 · 승인·보류·반려는 아래 검토 패널에서 처리해요
                    </p>
                  </section>
                  <DistrictReviewPanel state={state} busy={busy} act={act} />
                  <DistrictReclaimPanel state={state} busy={busy} act={act} />
                  <DistrictProgramPanel state={state} />
                  <section className="panel">
                    <h2>운영보전금 조건·지급·사용·반납</h2>
                    <ul>
                      <li>운영보전금: 5면 × 20,000원 = 100,000원</li>
                      <li>인센티브: 판매 4면 × 10,000원 = 40,000원</li>
                      <li>재원: 불법 주정차 과태료 일부(제안)</li>
                      <li>주차장 유지·관리 / 기한 2026-12-31 · 시연 설정값</li>
                      <li>
                        도색 120,000원 사용 후 인센티브 20,000원 반납 목표
                      </li>
                    </ul>
                    <p className="muted small">
                      구청 예산·승인 번호·운영보전금 발행·사용·반납 내역은 검토
                      패널과 공유 기록에서 확인해요. 승인 번호는 시연 데이터예요.
                    </p>
                    <p className="muted small">
                      정책·재원·지급주기·용도 제한·반납 규정은 관계 기관 확인
                      전이에요.
                    </p>
                  </section>
                  {logs}
                </>
              )}
              {route === "console/operations" && (
                <>
                  <section className="panel" id="demo-time">
                    <p className="eyebrow">
                      DEMO OPERATIONS / NO PAYMENT AUTHORITY
                    </p>
                    <h2>시연 시간 변경</h2>
                    <p>현재 시각: {state.now}</p>
                    <label className="field" htmlFor="date">
                      시연 날짜
                      <select
                        id="date"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                      >
                        <option value="2026-10-31">2026-10-31 · 정산일</option>
                        <option value="2027-01-01">
                          2027-01-01 · 기한 다음 날
                        </option>
                      </select>
                    </label>
                    {button("시연 시간만 변경", { type: "set-time", date })}
                    <p className="muted small">
                      시간 변경으로 자금을 지급하거나 반납하지 않아요. 기한이
                      지난 운영보전금은 구청 화면에서 반납 처리해요. 실제 반납 규정은
                      미확인이에요.
                    </p>
                  </section>
                  <OperationsMetricsPanel state={state} />
                  <section className="panel">
                    <h2>새 목업 시연</h2>
                    <p>
                      이 브라우저에 저장한 진행·잔액·기록을 초기 데이터로
                      바꿔요. 실제 자금 거래 기능이 아니에요.
                    </p>
                    <button
                      className="button secondary"
                      disabled={busy}
                      onClick={openSessionConfirm}
                    >
                      새 시연 시작
                    </button>
                  </section>
                  {logs}
                </>
              )}
            </>
          )}
          {sessionConfirm && (
            <ResetSessionDialog
              busy={busy}
              error={resetError}
              onCancel={() => setSessionConfirm(false)}
              onConfirm={newSession}
            />
          )}
          {/* GIWA notice is required on every screen, including the phone frame. */}
          <footer>
            <p>
              GIWA Sepolia · 모의 예금토큰(실제 예금 아님) · 프로젝트 한강 구조
              모사 · 실제 연동 없음
            </p>
            {!embedded && <p>목업 데이터·체인 미연결 · 내부 시연 거래 ID만 사용해요.</p>}
          </footer>
        </main>
      </AppShell>
    </DemoNavigation>
  );
}
function ReferenceTable() {
  return (
    <div className="table-scroll">
      <table>
        <caption className="sr-only">
          시나리오 참고용 개방·사용 실적. 실제 제출 데이터가 아닙니다.
        </caption>
        <thead>
          <tr>
            <th scope="col">건물</th>
            <th scope="col">개방 / 판매</th>
            <th scope="col">사용 실적</th>
            <th scope="col">운영보전금</th>
            <th scope="col">인센티브</th>
          </tr>
        </thead>
        <tbody>
          {openingRecords.map((r) => (
            <tr key={r.building}>
              <th scope="row">{r.building}</th>
              <td>
                {r.open} / {r.sold ?? "—"}면
              </td>
              <td>{r.utilization}</td>
              <td>{r.operating}</td>
              <td>{r.incentive}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
