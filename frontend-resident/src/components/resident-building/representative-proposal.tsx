import { draftTerms, voteTally, type DemoState } from "@/domain/model";
import { governancePolicy, proposalDraft } from "@/domain/governance";
import { ActionButton, BottomBar, TextAction, type Act } from "./screen-kit";
import {
  ProposalBadge,
  RulesList,
  TermsList,
  VoteSummary,
} from "./proposal-parts";

/** Scene 1 for the representative: register → vote status → close → registered rules. */
export function RepresentativeProposal({
  state,
  busy,
  act,
  onBack,
}: {
  state: DemoState;
  busy: boolean;
  act: Act;
  onBack: () => void;
}) {
  const proposal = state.proposal;
  const tally = proposal && voteTally(proposal);
  const reaches = !!proposal && !!tally && tally.for >= proposal.passThreshold;

  return (
    <>
      <div className="action-stack">
        <TextAction onClick={onBack}>← 홈</TextAction>
      </div>
      <section className="panel">
        <div className="section-title">
          <div>
            <p className="eyebrow">PROPOSAL / {proposal?.id ?? proposalDraft.id}</p>
            <h2>{proposal?.title ?? proposalDraft.title}</h2>
          </div>
          <ProposalBadge proposal={proposal} />
        </div>
        {!proposal && (
          <>
            <TermsList terms={draftTerms()} />
            <div className="muted small mt-4">
              등록하면 투표 시작. 투표 기간 {governancePolicy.votingDays}일.
              가결되면 규칙 자동 등록.
              <br />
              가결 기준: {governancePolicy.passRuleLabel}
            </div>
          </>
        )}
        {proposal && <VoteSummary proposal={proposal} />}
        <div className="mt-2 text-sm font-semibold">
          앱 투표는 법정 결의 대체 불가
        </div>
        {proposal?.status === "voting" && (
          <div className="muted small mt-2">
            {reaches
              ? "지금 마감하면 가결."
              : `지금 마감하면 부결. 찬성 ${proposal.passThreshold - (tally?.for ?? 0)}세대 더 필요.`}
          </div>
        )}
      </section>
      {proposal?.status === "passed" && (
        <section className="panel">
          <p className="eyebrow">REGISTERED RULES</p>
          <h2>등록된 규칙</h2>
          <RulesList proposal={proposal} />
        </section>
      )}
      {proposal?.status === "rejected" && (
        <section className="panel">
          <h2>규칙 미등록</h2>
          <p className="muted small">부결된 안건. 등록된 규칙 없음.</p>
        </section>
      )}
      {proposal && (
        <section className="panel">
          <h2>안건 내용</h2>
          <TermsList terms={proposal.terms} />
        </section>
      )}
      <BottomBar>
        {!proposal ? (
          <ActionButton
            text="안건 등록"
            command={{ type: "register-proposal" }}
            busy={busy}
            act={act}
          />
        ) : (
          <ActionButton
            text={
              proposal.status === "voting"
                ? "투표 마감"
                : `${proposal.status === "passed" ? "가결" : "부결"} · 마감 완료`
            }
            command={{ type: "close-proposal", proposalId: proposal.id }}
            disabled={proposal.status !== "voting"}
            busy={busy}
            act={act}
          />
        )}
      </BottomBar>
    </>
  );
}
