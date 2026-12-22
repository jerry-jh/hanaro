import { useState } from "react";
import { DemoLink as Link } from "../demo-link";
import { Conditions, Status } from "../ui";
import { money, policy, type Command, type Role } from "@/domain/model";
import { subsidyBuildings, walletBuilding } from "@/domain/subsidy";
import {
  ActionButton,
  BackButton,
  BottomBar,
  InfoNote,
  LedgerHeader,
  TextAction,
  TopTabs,
  type ScreenProps,
} from "./screen-kit";
import { LedgerView } from "./ledger-view";
import { ResidentVote, voteBlocked } from "./resident-vote";
import {
  VoucherConditions,
  approvalTargets,
  stageStatus,
  type ApprovalTarget,
} from "./approval-targets";

type Tab = "vote" | "approve" | "ledger";

/** Cleaning commands keep their scene 2 shape (no requestId). */
function targetCommand(
  type: "confirm-service" | "approve",
  t: ApprovalTarget,
): Command {
  return t.requestId ? { type, requestId: t.requestId } : { type };
}

/**
 * Resident: three tabs (투표 / 승인 / 공개장부) under the unit choice. The unit chosen in the
 * header is the resident who votes and approves. The shared record panel
 * (`logs`) is not shown; the public ledger tab lists the records instead.
 */
export function ResidentScreen({ state, busy, act }: ScreenProps) {
  const [resident, setResident] = useState<Role>("resident-101");
  const [targetKey, setTargetKey] = useState<string | null>(null);
  const [showConditions, setShowConditions] = useState(false);
  // Pressing a tab returns to that tab's first screen.
  const [tabVisit, setTabVisit] = useState(0);
  const targets = approvalTargets(state);
  const waiting = targets.find((t) => t.stage === "requested");
  const target =
    targets.find((t) => t.key === targetKey) ?? waiting ?? targets.at(-1);
  const votePending =
    voteBlocked(state, "resident-101") === null ||
    voteBlocked(state, "resident-102") === null;
  // Open on the next task once, then stay on the chosen tab.
  const [tab, setTab] = useState<Tab>(() =>
    votePending ? "vote" : waiting ? "approve" : "ledger",
  );
  const switchTab = (next: Tab) => {
    setTab(next);
    setShowConditions(false);
    setTabVisit((n) => n + 1);
    window.scrollTo({ top: 0 });
  };
  // Before service confirmation the approve button stays enabled so the
  // SERVICE_INCOMPLETE rejection can still be demonstrated.
  const approveBlocked = !target
    ? "승인할 요청 없음"
    : target.stage === "paid"
      ? "지급 완료"
      : target.stage === "rejected"
        ? "거부된 요청"
        : target.approvals.includes(resident)
          ? `${resident.replace("resident-", "")}호 승인 완료`
          : null;

  // Header for every resident view: building, unit choice, then the tabs.
  const header = (
    <>
      <LedgerHeader
        building={subsidyBuildings[walletBuilding].label}
        household={resident}
        onHousehold={setResident}
      />
      <TopTabs
        tabs={[
          ["vote", votePending ? "투표 •" : "투표"],
          ["approve", waiting ? "승인 •" : "승인"],
          ["ledger", "공개장부"],
        ]}
        value={tab}
        onChange={switchTab}
      />
    </>
  );

  if (tab === "ledger")
    return (
      <>
        <LedgerView key={tabVisit} state={state} header={header} />
      </>
    );

  if (tab === "vote")
    return (
      <>
        <ResidentVote
          key={tabVisit}
          state={state}
          busy={busy}
          act={act}
          resident={resident}
          header={header}
        />
      </>
    );

  if (target && showConditions)
    return (
      <>
        <section className="panel">
          {header}
          <div className="mt-5" />
          <BackButton onClick={() => setShowConditions(false)}>‹ 승인</BackButton>
          <h2>{target.label} 지급 조건</h2>
          {target.kind === "voucher" ? (
            <VoucherConditions target={target} />
          ) : (
            <Conditions state={state} />
          )}
        </section>
      </>
    );

  const status = stageStatus(target);
  return (
    <>
      <section className="panel">
        {header}
        <div className="mt-5" />
        <div className="flex items-start justify-between gap-3">
          <h2>
            {(target?.label ?? "청소비") +
              (target?.stage === "paid"
                ? " 지급 완료"
                : target?.stage === "rejected"
                  ? " 지급 거부"
                  : " 지급 승인")}
          </h2>
          <span className="shrink-0">
            <Status tone={status.tone}>
              {target?.stage === "rejected" ? "거부" : status.label}
            </Status>
          </span>
        </div>
        {targets.length > 1 && (
          <div
            role="radiogroup"
            aria-label="승인할 요청"
            className="mt-3 flex flex-wrap gap-2"
          >
            {targets.map((t) => (
              <button
                key={t.key}
                type="button"
                role="radio"
                aria-checked={t.key === target?.key}
                onClick={() => setTargetKey(t.key)}
                className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${
                  t.key === target?.key
                    ? "border-primary bg-mint text-[var(--green)]"
                    : "border-[var(--line)] text-[var(--muted)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        <strong className="mt-4 block text-[32px] font-[750] tracking-[-1px] tabular-nums">
          {money(target?.amount ?? 0)}
        </strong>
        <div className="text-[var(--muted)]">
          {target
            ? `${target.recipientLabel} · ${target.fundLabel}`
            : "승인할 요청 없음"}
        </div>
        {target && (
          <div className="mt-3">
            {target.stage === "rejected"
              ? `거부 사유 ${target.rejectedCode ?? ""} · 잔액 불변`
              : `용역 ${target.serviceComplete ? "완료" : "확인 전"} · 주민 승인 ${target.approvals.length}/${policy.requiredApprovals}`}
          </div>
        )}
        <div className="flex flex-wrap items-baseline gap-x-6">
          {target && !target.serviceComplete && target.stage === "requested" && (
            <TextAction
              disabled={busy}
              onClick={() =>
                void act(targetCommand("confirm-service", target), resident)
              }
            >
              {busy
                ? "처리 중…"
                : `${target.kind === "cleaning" ? "청소" : "작업"} 완료 확인 →`}
            </TextAction>
          )}
          {target?.kind === "cleaning" && target.stage === "verified" && (
            <Link className="text-link" href="/console/bank-a">
              은행 A에서 결제 →
            </Link>
          )}
          {target && (
            <TextAction onClick={() => setShowConditions(true)}>조건 ›</TextAction>
          )}
          <InfoNote title="시연용 선택">
            본인 인증 없는 시연용 호수 선택. 같은 주민은 1회만 승인.
          </InfoNote>
        </div>
      </section>
      <BottomBar>
        <ActionButton
          text={approveBlocked ?? "지급 승인"}
          command={target ? targetCommand("approve", target) : { type: "approve" }}
          disabled={!!approveBlocked}
          busy={busy}
          act={act}
          role={resident}
        />
      </BottomBar>
    </>
  );
}
