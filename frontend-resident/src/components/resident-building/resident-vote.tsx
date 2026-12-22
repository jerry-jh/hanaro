import { useState, type ReactNode } from "react";
import type { DemoState, Role, VoteChoice } from "@/domain/model";
import {
  ActionButton,
  BackButton,
  BottomBar,
  InfoNote,
  TextAction,
  type Act,
} from "./screen-kit";
import { ProposalBadge, TermsList, VoteSummary } from "./proposal-parts";

const choiceLabel: Record<VoteChoice, string> = { for: "찬성", against: "반대" };

/** Why the selected household cannot vote now, or null when it can. */
export function voteBlocked(state: DemoState, resident: Role) {
  const proposal = state.proposal;
  if (!proposal) return "등록된 안건 없음";
  if (
    proposal.status !== "voting" ||
    Date.parse(state.now) > Date.parse(proposal.closesAt)
  )
    return "투표 마감";
  const household = resident.replace("resident-", "");
  const vote = proposal.votes[household];
  if (vote) return `${household}호 투표 완료 · ${choiceLabel[vote]}`;
  return null;
}

/** Vote tab: the household is chosen in the header. Notes sit behind ⓘ. */
export function ResidentVote({
  state,
  busy,
  act,
  resident,
  header,
}: {
  state: DemoState;
  busy: boolean;
  act: Act;
  resident: Role;
  header: ReactNode;
}) {
  const [showTerms, setShowTerms] = useState(false);
  const proposal = state.proposal;
  const blocked = voteBlocked(state, resident);

  if (proposal && showTerms)
    return (
      <section className="panel">
        {header}
        <div className="mt-5" />
        <BackButton onClick={() => setShowTerms(false)}>‹ 투표</BackButton>
        <h2>안건 내용</h2>
        <div className="mt-2">
          <TermsList terms={proposal.terms} />
        </div>
      </section>
    );

  return (
    <>
      <section className="panel">
        {header}
        <div className="mt-5" />
        {proposal ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <h2>{proposal.title}</h2>
              <ProposalBadge proposal={proposal} />
            </div>
            <VoteSummary proposal={proposal} />
            <div className="flex flex-wrap items-baseline gap-x-6">
              <TextAction onClick={() => setShowTerms(true)}>안건 내용 ›</TextAction>
              <InfoNote title="시연용 선택">
                본인 인증 없는 시연용 호수 선택. 한 세대 1표. 나머지 6세대는
                시연 데이터.
              </InfoNote>
            </div>
          </>
        ) : (
          <>
            <h2>투표할 안건 없음</h2>
            <div className="mt-2 text-[var(--muted)]">
              건물 대표 안건 등록 후 투표 가능
            </div>
          </>
        )}
      </section>
      <BottomBar>
        {blocked ? (
          <button type="button" className="button" disabled>
            {blocked}
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <ActionButton
              text="반대"
              command={{
                type: "cast-vote",
                proposalId: proposal!.id,
                choice: "against",
              }}
              secondary
              busy={busy}
              act={act}
              role={resident}
            />
            <ActionButton
              text="찬성"
              command={{
                type: "cast-vote",
                proposalId: proposal!.id,
                choice: "for",
              }}
              busy={busy}
              act={act}
              role={resident}
            />
          </div>
        )}
      </BottomBar>
    </>
  );
}
