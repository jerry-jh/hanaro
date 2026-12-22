import { DemoLink as Link } from "./demo-link";
import { Amount, Status } from "./ui";
import { fundLabels, money, type DemoState } from "@/domain/model";
import { voucherPolicy } from "@/domain/disbursement";
import {
  openRecordApplications,
  programLabel,
  usageRecordApplications,
  subsidyPolicy,
  subsidyStateOf,
  type SubsidyApplication,
  type SubsidyStatus,
} from "@/domain/subsidy";
import { ActionButton, Row, type Act } from "./resident-building/screen-kit";
import { programSummary, sceneMetrics, vendorReceipts } from "@/domain/ledger";

/**
 * Scenes 3·4 panels added to the institution screens (/platform, /console/*).
 * They reuse the existing classes and only add buttons and results.
 */
type PanelProps = { state: DemoState; busy: boolean; act: Act };

const statusText: Record<SubsidyStatus, [string, "green" | "red" | "neutral"]> = {
  submitted: ["제출", "neutral"],
  approved: ["승인", "green"],
  held: ["보류", "red"],
  rejected: ["반려", "red"],
};

function ApplicationRow({ app }: { app: SubsidyApplication }) {
  const [text, tone] = statusText[app.status];
  return (
    <Row
      title={`${programLabel[app.program]} · ${app.buildingLabel}`}
      detail={
        <>
          {app.basis} · {money(app.amount)}
          {app.approvalId && <> · 승인 번호 {app.approvalId}</>}
          {app.reasonCode && (
            <>
              <br />
              {app.reasonCode} · 예산 잔액 불변
            </>
          )}
          {app.issued && (
            <>
              <br />
              운영보전금 발행 완료
            </>
          )}
          {app.program === "incentive" && (
            <>
              <br />
              재원: {subsidyPolicy.incentiveSource}
            </>
          )}
        </>
      }
      right={<Status tone={tone}>{text}</Status>}
    />
  );
}

/** District budget: the starting amount is a demo setting, then the current balance. */
function BudgetLines({ budget }: { budget: number }) {
  return (
    <>
      <div className="summary-line">
        <span>구청 시작 예산 · 시연 설정값</span>
        <Amount value={subsidyPolicy.districtBudget} />
      </div>
      <div className="summary-line">
        <span>구청 예산 잔액</span>
        <Amount value={budget} />
      </div>
    </>
  );
}

/** /platform: scene 3 step 1, October open records. */
export function PlatformRecordsPanel({ state, busy, act }: PanelProps) {
  const sub = subsidyStateOf(state.subsidy);
  const submitted = sub.applications.filter((a) => a.program === "operating");
  const rows = submitted.length ? submitted : openRecordApplications();
  return (
    <section className="panel" id="opening-records">
      <div className="section-title">
        <div>
          <p className="eyebrow">OPEN RECORDS / SCENE 3</p>
          <h2>10월 개방 기록을 제출하세요</h2>
        </div>
        <Status tone={submitted.length ? "green" : "neutral"}>
          {submitted.length ? "제출 완료" : "제출 대기"}
        </Status>
      </div>
      <p>
        외부 플랫폼 역할이에요. 건물별 10월 개방 상태를 구청에 제출해요. 지급
        판단은 구청이 해요.
      </p>
      {rows.map((app) => (
        <div className="summary-line" key={app.id}>
          <span>{app.buildingLabel}</span>
          <b>{app.basis}</b>
        </div>
      ))}
      <div className="action-stack">
        <ActionButton
          text={
            submitted.length
              ? "같은 기록 다시 제출 · 중복 거부 확인"
              : "10월 개방 기록 제출"
          }
          command={{ type: "submit-open-records" }}
          busy={busy}
          act={act}
        />
      </div>
      <Link className="text-link" href="/console/district">
        구청에서 검토하기 →
      </Link>
    </section>
  );
}

/** /platform: scene 4 step 1, October usage records (sold ÷ open spaces). */
export function PlatformUsagePanel({ state, busy, act }: PanelProps) {
  const sub = subsidyStateOf(state.subsidy);
  const submitted = sub.applications.filter((a) => a.program === "incentive");
  const rows = submitted.length ? submitted : usageRecordApplications();
  return (
    <section className="panel" id="usage-records">
      <div className="section-title">
        <div>
          <p className="eyebrow">USAGE RECORDS / SCENE 4</p>
          <h2>10월 사용 실적을 제출하세요</h2>
        </div>
        <Status tone={submitted.length ? "green" : "neutral"}>
          {submitted.length ? "제출 완료" : "제출 대기"}
        </Status>
      </div>
      <p>
        사용 실적은 판매 면수를 개방 면수로 나눈 값이에요. 과태료 연계
        인센티브 판단에 쓰여요.
      </p>
      {rows.map((app) => (
        <div className="summary-line" key={app.id}>
          <span>{app.buildingLabel}</span>
          <b>{app.basis}</b>
        </div>
      ))}
      <p className="muted small">재원: {subsidyPolicy.incentiveSource}</p>
      <div className="action-stack">
        <ActionButton
          text={
            submitted.length
              ? "같은 실적 다시 제출 · 중복 거부 확인"
              : "10월 사용 실적 제출"
          }
          command={{ type: "submit-usage-records" }}
          busy={busy}
          act={act}
        />
      </div>
      <Link className="text-link" href="/console/district">
        구청에서 검토하기 →
      </Link>
    </section>
  );
}

/** /console/district: review applications. Approve, hold or reject by the rules. */
export function DistrictReviewPanel({ state, busy, act }: PanelProps) {
  const sub = subsidyStateOf(state.subsidy);
  const waiting = sub.applications.filter((a) => a.status === "submitted");
  return (
    <section className="panel" id="support-reviews">
      <div className="section-title">
        <div>
          <p className="eyebrow">DISTRICT / SUBSIDY REVIEW</p>
          <h2>지원금 신청을 검토하세요</h2>
        </div>
        <Status tone={waiting.length ? "neutral" : "green"}>
          {waiting.length ? `검토 대기 ${waiting.length}건` : "검토 대기 없음"}
        </Status>
      </div>
      <p>
        구청 담당자 역할이에요. 운영보전금은 {subsidyPolicy.minOpenSpaces}면 이상
        개방 유지 시 면당 {money(subsidyPolicy.operatingPerSpace)}을 지급해요.
        기준에 못 미치면 보류해요. 과태료 연계 인센티브는 사용 실적{" "}
        {subsidyPolicy.usageThresholdPercent}% 이상일 때 판매 면당{" "}
        {money(subsidyPolicy.incentivePerSoldSpace)}을 지급하고, 미달이면
        반려해요.
      </p>
      <BudgetLines budget={sub.districtBudget} />
      {sub.applications.length ? (
        sub.applications.map((app) => <ApplicationRow key={app.id} app={app} />)
      ) : (
        <p className="muted">외부 플랫폼의 기록 제출을 기다려요.</p>
      )}
      {waiting.length > 0 && (
        <>
          <p className="mock-approval">기관 역할 모의 승인</p>
          <div className="action-stack">
            {waiting.map((app) => (
              <ActionButton
                key={app.id}
                text={`${app.buildingLabel} ${programLabel[app.program]} 검토·승인`}
                command={{ type: "review-subsidy", applicationId: app.id }}
                busy={busy}
                act={act}
              />
            ))}
          </div>
        </>
      )}
      <Link className="text-link" href="/console/bank-a">
        은행 A에서 운영보전금 발행하기 →
      </Link>
    </section>
  );
}

/** /console/bank-a: issue an approved amount as a digital voucher to the building wallet. */
export function BankAVoucherPanel({ state, busy, act }: PanelProps) {
  const sub = subsidyStateOf(state.subsidy);
  const approved = sub.applications.filter((a) => a.status === "approved");
  const ready = approved.filter((a) => !a.issued);
  return (
    <section className="panel" id="voucher-issuance">
      <p className="eyebrow">BANK A / DIGITAL VOUCHER</p>
      <h2>구청 승인 금액을 운영보전금으로 발행</h2>
      <p>
        구청 예금토큰을 조건이 붙은 운영보전금으로 바꿔 건물 지갑에 발행해요.
      </p>
      <div className="evidence">
        <span>허용 범위</span>
        <b>{voucherPolicy.allowedScope}</b>
        <span>사용 기한</span>
        <b>{voucherPolicy.expiresLabel} · 시연 설정값</b>
        <span>반납 지갑</span>
        <b>{subsidyPolicy.returnWallet}</b>
      </div>
      {approved.length ? (
        approved.map((app) => <ApplicationRow key={app.id} app={app} />)
      ) : (
        <p className="muted">구청 승인을 기다려요.</p>
      )}
      <div className="summary-line">
        <span>건물 {fundLabels["operating-voucher"]}</span>
        <Amount value={state.balances.operatingVoucher} />
      </div>
      <div className="summary-line">
        <span>건물 {fundLabels["incentive-voucher"]}</span>
        <Amount value={state.balances.incentiveVoucher} />
      </div>
      <p className="muted small">
        인센티브 재원: {subsidyPolicy.incentiveSource}
      </p>
      {ready.length > 0 && (
        <>
          <p className="mock-approval">기관 역할 모의 승인</p>
          <div className="action-stack">
            {ready.map((app) => (
              <ActionButton
                key={app.id}
                text={`${programLabel[app.program]} ${money(app.amount)} 운영보전금 발행`}
                command={{ type: "issue-voucher", applicationId: app.id }}
                busy={busy}
                act={act}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

const disbursementStatus: Record<string, [string, "green" | "red" | "neutral"]> = {
  requested: ["요청 · 승인 대기", "neutral"],
  verified: ["확인 · 실행 대기", "green"],
  paid: ["지급 완료", "green"],
  rejected: ["거부", "red"],
};

/** /console/bank-a: scene 5, execute a voucher payment (same structure as settle). */
export function BankADisbursementPanel({ state, busy, act }: PanelProps) {
  const list = state.disbursements ?? [];
  const open = list.filter(
    (d) => d.status === "requested" || d.status === "verified",
  );
  return (
    <section className="panel" id="voucher-payment">
      <p className="eyebrow">BANK A / VOUCHER PAYMENT</p>
      <h2>운영보전금 지급 은행 간 결제</h2>
      <p>
        구청 조건(허용 범위·기한)과 주민 승인 규칙을 함께 확인한 뒤, 운영보전금을
        먼저 쓰고 인센티브를 써요. 상환·은행 사이 결제·은행 B 발행을 한 거래로
        모사해요.
      </p>
      {list.length ? (
        list.map((d) => {
          const [text, tone] = disbursementStatus[d.status];
          return (
            <Row
              key={d.id}
              title={`${d.purposeLabel} · ${d.recipientLabel}`}
              detail={
                <>
                  {d.id} · {money(d.amount)} · 주민 승인 {d.approvals.length}/2
                  {d.rejectedCode && (
                    <>
                      <br />
                      {d.rejectedCode} · 잔액 불변
                    </>
                  )}
                </>
              }
              right={<Status tone={tone}>{text}</Status>}
            />
          );
        })
      ) : (
        <p className="muted">건물 대표의 운영보전금 지급 요청을 기다려요.</p>
      )}
      {open.length > 0 && (
        <>
          <p className="mock-approval">기관 역할 모의 승인</p>
          <div className="action-stack">
            {open.map((d) => (
              <ActionButton
                key={d.id}
                text={
                  d.purpose === "parking-painting"
                    ? "도색비 결제 실행"
                    : `${d.purposeLabel} 결제 실행`
                }
                command={{ type: "execute-disbursement", requestId: d.id }}
                busy={busy}
                act={act}
              />
            ))}
          </div>
          <p className="muted small">
            승인 부족 상태에서도 시도해 거부 사유를 확인할 수 있어요.
          </p>
        </>
      )}
    </section>
  );
}

const traceOrder = [
  ["console/bank-a", "은행 A"],
  ["console/central-bank", "한국은행 역할"],
  ["console/bank-b", "은행 B"],
  ["console/vendor", "업체"],
] as const;

/** The leg each institution sees in one interbank transaction. */
function legFor(route: string, legs: NonNullable<DemoState["entries"][number]["legs"]>) {
  if (route === "console/bank-a")
    return legs.filter((l) => l.to === "은행 A 상환");
  if (route === "console/central-bank")
    return legs.filter((l) => l.fund === "wholesale");
  if (route === "console/bank-b")
    return legs.filter((l) => l.fund === "wholesale" || l.from === "은행 B 발행");
  return legs.filter((l) => l.from === "은행 B 발행");
}

/** Bank A → central bank role → bank B → vendor: the same transaction ID on each screen. */
export function InterbankTracePanel({
  state,
  route,
}: {
  state: DemoState;
  route: string;
}) {
  const payments = state.entries.filter(
    (e) => e.status === "posted" && e.legs?.some((l) => l.fund === "wholesale"),
  );
  const index = traceOrder.findIndex(([path]) => path === route);
  const next = traceOrder[index + 1];
  return (
    <section className="panel">
      <p className="eyebrow">SAME TRANSACTION ID</p>
      <h2>같은 거래 ID로 따라가기</h2>
      <p>
        {traceOrder.map(([, label]) => label).join(" → ")} 화면에서 같은 거래
        ID를 확인하세요. 이 화면은 {traceOrder[index]?.[1]} 단계예요.
      </p>
      {payments.length ? (
        payments.map((e) => (
          <Row
            key={e.id}
            title={`${e.txHash ?? e.id} · ${e.title}`}
            detail={legFor(route, e.legs ?? []).map((l, i) => (
              <span key={i} className="block">
                {l.from} → {l.to} · {money(l.amount)} · {fundLabels[l.fund]}
              </span>
            ))}
            right={<Status tone="green">자금 이동 완료</Status>}
          />
        ))
      ) : (
        <p className="muted">아직 은행 간 결제가 없어요.</p>
      )}
      {next && (
        <Link className="text-link" href={`/${next[0]}`}>
          {next[1]} 화면에서 같은 거래 보기 →
        </Link>
      )}
    </section>
  );
}

/** /console/district: reclaim vouchers left after the deadline into the district wallet. */
export function DistrictReclaimPanel({ state, busy, act }: PanelProps) {
  const sub = subsidyStateOf(state.subsidy);
  const remaining =
    state.balances.operatingVoucher + state.balances.incentiveVoucher;
  return (
    <section className="panel" id="voucher-return">
      <p className="eyebrow">DISTRICT / VOUCHER EXPIRY</p>
      <h2>기한 경과 운영보전금 반납 처리</h2>
      <p>
        사용 기한({voucherPolicy.expiresLabel})이 지나면 건물 지갑에 남은
        운영보전금을 {subsidyPolicy.returnWallet}으로 반납해요. 반납 규정이
        있다고 가정한 모사예요.
      </p>
      <div className="summary-line">
        <span>건물 운영보전금 잔액</span>
        <Amount value={remaining} />
      </div>
      <div className="summary-line">
        <span>그중 인센티브 · 재원: {subsidyPolicy.incentiveSource}</span>
        <Amount value={state.balances.incentiveVoucher} />
      </div>
      <div className="summary-line">
        <span>구청 반납 누계</span>
        <Amount value={sub.returned} />
      </div>
      <BudgetLines budget={sub.districtBudget} />
      <p className="mock-approval">기관 역할 모의 승인</p>
      <div className="action-stack">
        <ActionButton
          text="기한 경과 운영보전금 반납 처리"
          command={{ type: "return-expired-vouchers" }}
          busy={busy}
          act={act}
        />
      </div>
      <p className="muted small">
        기한 전에 누르면 VOUCHER_NOT_EXPIRED로 거부돼요. 시연 운영 화면에서
        날짜를 2027-01-01로 바꾼 뒤 반납 처리하세요.
      </p>
    </section>
  );
}

/** /console/vendor: deposits per vendor, split from the records (one balance total). */
export function VendorReceiptsPanel({ state }: { state: DemoState }) {
  const rows = vendorReceipts(state);
  return (
    <section className="panel">
      <p className="eyebrow">VENDOR DEPOSITS / BY RECIPIENT</p>
      <h2>업체별 입금</h2>
      <p>
        잔액은 업체 일반 예금토큰 하나로 모으고, 기록에서 수취인별로 나눠
        보여 줘요.
      </p>
      {rows.length ? (
        rows.map((r) => (
          <Row
            key={r.vendor}
            title={r.vendor}
            detail={`입금 ${r.txIds.length}건 · 거래 ID ${r.txIds.join(", ")}`}
            right={<Amount value={r.total} />}
          />
        ))
      ) : (
        <p className="muted">아직 업체 입금이 없어요.</p>
      )}
      <div className="summary-line">
        <span>합계 · 업체 일반 예금토큰 잔액</span>
        <Amount value={state.balances.vendorGeneral} />
      </div>
    </section>
  );
}

/** /console/operations: scene 6 metrics, counted from the shared records. */
export function OperationsMetricsPanel({ state }: { state: DemoState }) {
  const m = sceneMetrics(state);
  return (
    <section className="panel">
      <p className="eyebrow">SCENE 6 / METRICS</p>
      <h2>시연 지표</h2>
      <p className="muted small">
        지급 거부 {m.paymentRejected}건 · 미지급 처리(보류) {m.held}건 · 인센티브
        지급 {m.incentivePaid}건 · 반려 {m.subsidyRejected}건 · 빌라 1동 월 거래{" "}
        {m.monthly}건(입금 {m.deposits}, 지급 {m.payments}, 반납 {m.returns})
      </p>
      <p className="muted small">
        공유 기록에서 계산해요. 지급 거부는 수취인·한도·사용처·기한 조건으로
        거부된 건만 세요.
      </p>
    </section>
  );
}

/** /console/district: per-program approval, issue, use and return, from the records. */
export function DistrictProgramPanel({ state }: { state: DemoState }) {
  return (
    <section className="panel">
      <p className="eyebrow">DISTRICT / BY PROGRAM</p>
      <h2>사업별 지급 내역</h2>
      <p>공유 기록에서 계산해요. 보류·반려 건은 예산 잔액이 바뀌지 않아요.</p>
      {programSummary(state).map((p) => (
        <Row
          key={p.program}
          title={p.label}
          detail={
            <>
              승인 {money(p.approved)} · 지급 {money(p.issued)} · 사용{" "}
              {money(p.used)} · 반납 {money(p.returned)}
              {p.program === "incentive" && (
                <>
                  <br />
                  재원: {subsidyPolicy.incentiveSource}
                </>
              )}
              {p.exceptions.map((x) => (
                <span key={x.building + x.code} className="block">
                  {x.building} · {x.status} · {x.code} · {money(x.amount)} · 예산
                  잔액 불변
                </span>
              ))}
            </>
          }
          right={<Amount value={p.issued - p.used - p.returned} />}
        />
      ))}
      <p className="muted small">오른쪽 금액은 건물 지갑에 남은 운영보전금이에요.</p>
    </section>
  );
}

/** /console (scene 0): participating wallets and the money layer each one belongs to. */
export function ConsoleWalletsPanel({ state }: { state: DemoState }) {
  const sub = subsidyStateOf(state.subsidy);
  const vendor = (name: string) =>
    vendorReceipts(state).find((r) => r.vendor === name)?.total ?? 0;
  const b = state.balances;
  const wallets: [string, string, string, number, string][] = [
    [
      "건물 공용 지갑 · 가상 빌라 1동",
      "02 은행별 예금토큰 · 은행 A",
      `일반 예금토큰 ${money(b.buildingGeneral)} · 운영보전금 ${money(b.operatingVoucher + b.incentiveVoucher)}. 사용 규칙은 01 공동금고(주민 승인·재원별 조건)`,
      b.buildingGeneral + b.operatingVoucher + b.incentiveVoucher,
      "잔액",
    ],
    ["청소 업체 지갑", "02 은행별 예금토큰 · 은행 B", "청소비 입금", vendor("청소 업체"), "입금"],
    ["도색 업체 지갑", "02 은행별 예금토큰 · 은행 B", "도색비 입금", vendor("도색 업체"), "입금"],
    [
      "구청 지갑",
      "02 은행별 예금토큰 · 은행 A",
      `운영보전금 발행 재원, 기한 경과 반납 지갑 · 시작 예산 ${money(subsidyPolicy.districtBudget)}(시연 설정값)`,
      sub.districtBudget,
      "잔액",
    ],
    ["은행 A 결제 계정", "03 기관용 디지털화폐", "은행 사이 결제용", b.bankAWholesale, "잔액"],
    ["은행 B 결제 계정", "03 기관용 디지털화폐", "은행 사이 결제용", b.bankBWholesale, "잔액"],
    ["한국은행 역할", "03 기관용 디지털화폐 · 발행", "기관용 디지털화폐 발행·결제 확정", b.wholesaleIssued, "발행액"],
  ];
  return (
    <section className="panel">
      <div className="section-title">
        <div>
          <p className="eyebrow">SCENE 0 / WALLETS</p>
          <h2>참여 지갑</h2>
        </div>
        <Status>등록 지갑만 보유 · 체인 미연결</Status>
      </div>
      {wallets.map(([name, layer, detail, amount, unit]) => (
        <Row
          key={name}
          title={name}
          detail={
            <>
              <span className="block font-semibold">{layer}</span>
              {detail}
            </>
          }
          right={
            <>
              <Amount value={amount} />
              <span className="block text-sm text-[var(--muted)]">{unit}</span>
            </>
          }
        />
      ))}
    </section>
  );
}
