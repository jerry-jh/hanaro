import { useState } from "react";
import { Amount, BalanceStrip, Conditions, Status } from "../ui";
import { fundLabels, money, policy, voteTally } from "@/domain/model";
import { proposalDraft } from "@/domain/governance";
import {
  disbursementPurposes,
  isPurpose,
  voucherExpired,
  voucherRecipients,
  voucherTotal,
  type DisbursementPurpose,
} from "@/domain/disbursement";
import {
  ActionButton,
  BottomBar,
  Row,
  TextAction,
  requestStatus,
  type ScreenProps,
} from "./screen-kit";
import { ProposalBadge, shortDate } from "./proposal-parts";
import { RepresentativeProposal } from "./representative-proposal";
import {
  VoucherConditions,
  approvalTargets,
  stageStatus,
} from "./approval-targets";

type View = "home" | "request" | "proposal";
type RequestFund = "general" | "voucher";

export function RepresentativeScreen({ state, busy, act, logs }: ScreenProps) {
  const [view, setView] = useState<View>("home");
  const [fund, setFund] = useState<RequestFund>("general");
  const [amount, setAmount] = useState(String(policy.monthlyLimit));
  const [recipient, setRecipient] = useState("vendor-cleaning");
  const [purpose, setPurpose] = useState<DisbursementPurpose>("parking-painting");
  const [voucherAmount, setVoucherAmount] = useState(
    String(disbursementPurposes["parking-painting"].demoAmount),
  );
  const go = (next: View) => {
    setView(next);
    window.scrollTo({ top: 0 });
  };
  const request = state.request;
  const status = requestStatus(request);
  const proposal = state.proposal;
  const tally = proposal && voteTally(proposal);
  const vouchers = voucherTotal(state.balances);
  const voucher = approvalTargets(state)
    .filter((t) => t.kind === "voucher")
    .at(-1);
  // Nothing to request yet: disable the primary button and show why.
  const generalBlocked = !state.settlement?.converted
    ? "입금 전 · 요청 불가"
    : request && request.status !== "paid"
      ? "진행 중인 요청 있음"
      : state.balances.buildingGeneral <= 0
        ? "잔액 없음"
        : null;
  const voucherBlocked = voucherExpired(state.now)
    ? "사용 기한 경과 · 요청 불가"
    : vouchers <= 0
      ? "운영보전금 잔액 없음 · 장면 3·4 후 요청 가능"
      : voucher && (voucher.stage === "requested" || voucher.stage === "verified")
        ? "진행 중인 운영보전금 요청 있음"
        : null;
  // The home button opens the request screen while either fund can be used.
  const homeBlocked = generalBlocked && voucherBlocked ? generalBlocked : null;
  const blocked = fund === "voucher" ? voucherBlocked : generalBlocked;

  if (view === "proposal")
    return (
      <RepresentativeProposal
        state={state}
        busy={busy}
        act={act}
        onBack={() => go("home")}
      />
    );

  if (view === "request")
    return (
      <>
        <div className="action-stack">
          <TextAction onClick={() => go("home")}>← 홈</TextAction>
        </div>
        <section className="panel">
          <p className="eyebrow">PAYMENT REQUEST</p>
          <h2>{fund === "voucher" ? "운영보전금 지급 요청" : "청소비 지급 요청"}</h2>
          <label className="field" htmlFor="request-fund">
            재원
            <select
              id="request-fund"
              value={fund}
              onChange={(e) => setFund(e.target.value as RequestFund)}
            >
              <option value="general">{fundLabels.general} · 청소비</option>
              <option value="voucher">운영보전금 · 주차장 유지·관리</option>
            </select>
          </label>
          <div className="request-total">
            <span>
              지급 가능 잔액 ·{" "}
              {fund === "voucher" ? "운영보전금" : fundLabels.general}
            </span>
            <Amount
              value={fund === "voucher" ? vouchers : state.balances.buildingGeneral}
              large
            />
          </div>
          {fund === "general" ? (
            <>
              <label className="field" htmlFor="recipient">
                수취인
                <select
                  id="recipient"
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                >
                  <option value="vendor-cleaning">등록 청소 업체 · 은행 B</option>
                  <option value="unregistered">미등록 업체 · 거부 확인용</option>
                </select>
              </label>
              <label className="field" htmlFor="payment-amount">
                요청 금액(원)
                <input
                  id="payment-amount"
                  inputMode="numeric"
                  type="number"
                  min="1"
                  step="1"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <Conditions state={state} />
              <p className="muted small">
                요청 후 용역 완료 확인과 주민 {policy.requiredApprovals}인 승인.
                지급은 은행 A에서 실행.
              </p>
              <details className="test-tools">
                <summary>거부 확인용 입력</summary>
                <p>
                  미등록 업체 + 50,000원: 수취인 거부
                  <br />
                  등록 업체 + {money(policy.monthlyLimit + 1)}: 한도 초과 거부
                </p>
              </details>
            </>
          ) : (
            <>
              <label className="field" htmlFor="voucher-purpose">
                사용처
                <select
                  id="voucher-purpose"
                  value={purpose}
                  onChange={(e) => {
                    if (!isPurpose(e.target.value)) return;
                    setPurpose(e.target.value);
                    setVoucherAmount(
                      String(disbursementPurposes[e.target.value].demoAmount),
                    );
                  }}
                >
                  <option value="parking-painting">주차장 도색 · 도색 업체</option>
                  <option value="water-purifier-rental">
                    정수기 렌탈 · 거부 확인용
                  </option>
                </select>
              </label>
              <label className="field" htmlFor="voucher-amount">
                요청 금액(원)
                <input
                  id="voucher-amount"
                  inputMode="numeric"
                  type="number"
                  min="1"
                  step="1"
                  value={voucherAmount}
                  onChange={(e) => setVoucherAmount(e.target.value)}
                />
              </label>
              <VoucherConditions
                target={{
                  key: "draft",
                  kind: "voucher",
                  label: disbursementPurposes[purpose].label,
                  recipientLabel:
                    voucherRecipients[disbursementPurposes[purpose].recipient],
                  fundLabel: "운영보전금",
                  amount: Number(voucherAmount),
                  stage: "requested",
                  serviceComplete: false,
                  approvals: [],
                }}
              />
              <p className="muted small">
                요청 후 용역 완료 확인과 주민 {policy.requiredApprovals}인 승인.
                은행 A 실행 단계에서 구청 조건 검사. 허용 범위 밖이면 승인이
                있어도 거부.
              </p>
            </>
          )}
        </section>
        <BottomBar>
          {fund === "voucher" ? (
            <ActionButton
              text={blocked ?? "지급 요청"}
              command={{
                type: "request-disbursement",
                fund: "voucher",
                purpose,
                recipient: disbursementPurposes[purpose].recipient,
                amount: Number(voucherAmount),
              }}
              disabled={!!blocked}
              busy={busy}
              act={act}
            />
          ) : (
            <ActionButton
              text={blocked ?? "지급 요청"}
              command={{
                type: "request",
                recipient,
                amount: Number(amount),
              }}
              disabled={!!blocked}
              busy={busy}
              act={act}
            />
          )}
        </BottomBar>
      </>
    );

  const voucherStatus = stageStatus(voucher);
  return (
    <>
      <BalanceStrip state={state} />
      <section className="panel">
        <p className="eyebrow">TO DO</p>
        <h2>할 일</h2>
        <Row
          title={`안건 ${proposal?.id ?? proposalDraft.id}`}
          detail={
            !proposal
              ? "등록 전. 개방 조건·사용처 안건 등록 필요"
              : proposal.status === "voting"
                ? `찬성 ${tally!.for}/${tally!.households} · 기준 ${proposal.passThreshold}세대 · ~${shortDate(proposal.closesAt)}`
                : proposal.status === "passed"
                  ? `규칙 ${proposal.rules.length}건 등록`
                  : "규칙 미등록"
          }
          right={<ProposalBadge proposal={proposal} />}
        />
        {!state.settlement?.converted && (
          <Row
            title="주차 수익 입금"
            detail="은행 A 전환 전. 전환 후 지급 요청 가능"
            right={<Status>입금 전</Status>}
          />
        )}
        <Row
          title="청소비 지급"
          detail={
            request
              ? `${money(request.amount)} · 용역 확인 ${request.serviceComplete ? "완료" : "대기"} · 주민 승인 ${request.approvals.length}/${policy.requiredApprovals}`
              : `등록 업체 · 월 한도 ${money(policy.monthlyLimit)}`
          }
          right={<Status tone={status.tone}>{status.label}</Status>}
        />
        <Row
          title={voucher ? `${voucher.label} 지급` : "운영보전금 지급"}
          detail={
            voucher
              ? `${money(voucher.amount)} · 운영보전금 · 주민 승인 ${voucher.approvals.length}/${policy.requiredApprovals}`
              : vouchers > 0
                ? `운영보전금 잔액 ${money(vouchers)}`
                : "운영보전금 잔액 없음 · 장면 3·4 후 요청 가능"
          }
          right={<Status tone={voucherStatus.tone}>{voucherStatus.label}</Status>}
        />
        <TextAction onClick={() => go("proposal")}>
          {proposal ? "안건 보기 →" : "안건 등록 →"}
        </TextAction>
      </section>
      {logs}
      <BottomBar>
        <button
          type="button"
          className="button"
          disabled={!!homeBlocked}
          onClick={() => go("request")}
        >
          {homeBlocked ?? "지급 요청"}
        </button>
      </BottomBar>
    </>
  );
}
