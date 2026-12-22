import {
  fundLabels,
  labels,
  money,
  type DemoState,
  type Entry,
} from "@/domain/model";
export function Status({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "green" | "red" | "neutral";
}) {
  return <span className={`status ${tone}`}>{children}</span>;
}
export function Amount({
  value,
  large = false,
}: {
  value: number;
  large?: boolean;
}) {
  return (
    <strong className={large ? "amount large" : "amount"}>
      {money(value)}
    </strong>
  );
}
export function BalanceStrip({ state }: { state: DemoState }) {
  return (
    <div className="balance-strip">
      <div>
        <span>일반 예금토큰</span>
        <Amount value={state.balances.buildingGeneral} large />
      </div>
      <div>
        <span>{fundLabels["operating-voucher"]}</span>
        <Amount value={state.balances.operatingVoucher} />
      </div>
      <div>
        <span>{fundLabels["incentive-voucher"]}</span>
        <Amount value={state.balances.incentiveVoucher} />
      </div>
    </div>
  );
}
export function Conditions({ state }: { state: DemoState }) {
  const r = state.request;
  const rows = [
    ["등록 수취인", "가상 청소 업체 · 은행 B", true],
    ["청소비 월 한도", "80,000원 · 일반 토큰에만 적용", true],
    [
      "용역 완료",
      r?.serviceComplete ? "완료 확인됨" : "주민 확인 필요",
      !!r?.serviceComplete,
    ],
    [
      "주민 승인",
      `${r?.approvals.length ?? 0} / 2명 · 시연 설정`,
      (r?.approvals.length ?? 0) >= 2,
    ],
  ] as const;
  return (
    <ul className="conditions">
      {rows.map(([title, value, done]) => (
        <li key={title}>
          <span
            className={done ? "check done" : "check"}
            aria-label={done ? "충족" : "대기"}
          >
            {done ? "✓" : "·"}
          </span>
          <div>
            <b>{title}</b>
            <span>{value}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
export function TransactionList({ entries }: { entries: Entry[] }) {
  if (!entries.length)
    return (
      <div className="empty">
        <span aria-hidden="true">↗</span>
        <h3>아직 기록이 없어요</h3>
        <p>플랫폼에서 정산을 제출하면 같은 거래를 역할별로 확인할 수 있어요.</p>
      </div>
    );
  return (
    <div className="transactions">
      {entries.map((e) => (
        <details key={e.id} className="transaction">
          <summary>
            <span
              className={`tx-icon ${e.status === "rejected" ? "red" : ""}`}
              aria-hidden="true"
            >
              {e.status === "rejected" ? "!" : e.legs?.length ? "↗" : "✓"}
            </span>
            <span className="tx-main">
              <b>{e.title}</b>
              <span>
                {e.id} · {labels[e.actor]}
              </span>
            </span>
            <span className="tx-right">
              {e.amount > 0 && <Amount value={e.amount} />}
              <Status tone={e.status === "rejected" ? "red" : "green"}>
                {e.status === "rejected"
                  ? "거부 · 잔액 불변"
                  : e.legs?.length
                    ? "자금 이동 완료"
                    : "기록 완료"}
              </Status>
            </span>
          </summary>
          <div className="tx-detail">
            <p>{e.reason}</p>
            <dl>
              <div>
                <dt>사유 코드</dt>
                <dd>{e.code}</dd>
              </div>
              <div>
                <dt>시연 시각</dt>
                <dd>{e.at}</dd>
              </div>
              <div>
                <dt>근거</dt>
                <dd>{e.refs.join(" / ")}</dd>
              </div>
              <div>
                <dt>출처</dt>
                <dd>목업 데이터·체인 미연결 · {fundLabels[e.fund]}</dd>
              </div>
            </dl>
            {e.legs?.map((leg, i) => (
              <p className="leg" key={i}>
                {leg.from} → {leg.to}
                <b>{money(leg.amount)}</b>
                <small>{fundLabels[leg.fund]}</small>
              </p>
            ))}
            {e.balanceUnchanged && <p>자금 잔액 변동 없음</p>}
          </div>
        </details>
      ))}
    </div>
  );
}
