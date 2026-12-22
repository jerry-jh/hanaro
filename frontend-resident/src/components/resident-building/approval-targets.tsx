import { fundLabels, policy, type DemoState, type Reason, type Role } from "@/domain/model";
import { voucherPolicy } from "@/domain/disbursement";

/** Spending stage, requirements 6.2: 요청 → 확인 → 지급 완료 / 거부. */
export type Stage = "requested" | "verified" | "paid" | "rejected";

/** A payment residents can confirm and approve: the cleaning fee or a voucher payment. */
export interface ApprovalTarget {
  key: string;
  /** Undefined for the cleaning request, so scene 2 commands stay unchanged. */
  requestId?: string;
  kind: "cleaning" | "voucher";
  label: string;
  recipientLabel: string;
  fundLabel: string;
  amount: number;
  stage: Stage;
  serviceComplete: boolean;
  approvals: Role[];
  rejectedCode?: Reason;
}

export function approvalTargets(state: DemoState): ApprovalTarget[] {
  const targets: ApprovalTarget[] = [];
  const r = state.request;
  if (r)
    targets.push({
      key: "cleaning",
      kind: "cleaning",
      label: "청소비",
      recipientLabel: "청소 업체 · 은행 B",
      fundLabel: fundLabels.general,
      amount: r.amount,
      stage:
        r.status === "paid"
          ? "paid"
          : r.status === "ready"
            ? "verified"
            : "requested",
      serviceComplete: r.serviceComplete,
      approvals: r.approvals,
    });
  for (const d of state.disbursements ?? [])
    targets.push({
      key: d.id,
      requestId: d.id,
      kind: "voucher",
      label: d.purposeLabel,
      recipientLabel: d.recipientLabel,
      fundLabel: "운영보전금",
      amount: d.amount,
      stage: d.status,
      serviceComplete: d.serviceComplete,
      approvals: d.approvals,
      rejectedCode: d.rejectedCode,
    });
  return targets;
}

export function stageStatus(t?: ApprovalTarget): {
  label: string;
  tone: "green" | "red" | "neutral";
} {
  if (!t) return { label: "요청 없음", tone: "neutral" };
  if (t.stage === "paid") return { label: "지급 완료", tone: "green" };
  if (t.stage === "rejected")
    return { label: `거부 · ${t.rejectedCode ?? ""}`.trim(), tone: "red" };
  if (t.stage === "verified")
    return { label: "확인 · 결제 대기", tone: "green" };
  return { label: "요청 · 승인 대기", tone: "neutral" };
}

/** Conditions for a voucher payment. Scope and expiry are checked at execution. */
export function VoucherConditions({ target }: { target: ApprovalTarget }) {
  const approvals = target.approvals.length;
  const rows: [string, string, boolean][] = [
    ["등록 수취인", target.recipientLabel, true],
    [
      "구청 허용 범위",
      `${voucherPolicy.allowedScope} · 실행 단계에서 검사`,
      false,
    ],
    ["사용 기한", `${voucherPolicy.expiresLabel}까지`, false],
    ["사용 순서", "운영보전금 먼저, 그다음 인센티브", true],
    [
      "용역 완료",
      target.serviceComplete ? "완료 확인됨" : "주민 확인 필요",
      target.serviceComplete,
    ],
    [
      "주민 승인",
      `${approvals} / ${policy.requiredApprovals}명 · 시연 설정`,
      approvals >= policy.requiredApprovals,
    ],
  ];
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
