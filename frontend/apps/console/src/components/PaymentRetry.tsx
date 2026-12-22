import { Tx } from "@/components/common";
import type { SupportOutcome } from "@/lib/api";
import { explorerTx, won } from "@/lib/labels";

export function PaymentExplorerLink({ hash, failed, solid = true }: { hash: string; failed: boolean; solid?: boolean }) {
  return (
    <a className={failed ? `btn r${solid ? " solid" : ""}` : "btn o"} href={explorerTx(hash)} target="_blank" rel="noreferrer" data-explorer-link={hash}>
      블록체인 탐색기에서 확인
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
      </svg>
    </a>
  );
}

export function PaymentAttempt({ attempt, hash, block, label }: { attempt: "failed" | "succeeded"; hash: string; block: number; label: string }) {
  const failed = attempt === "failed";
  return (
    <div data-attempt={attempt} className="grid justify-items-start gap-1">
      <span className={failed ? "st no" : "st ok"}>{label}</span>
      <div className="flex items-center gap-2 whitespace-nowrap text-[12px] text-[var(--ink3)]">
        <span>블록 #{won(block)}</span>
        <Tx hash={hash} />
      </div>
      <PaymentExplorerLink hash={hash} failed={failed} />
    </div>
  );
}

export function PaymentRetry({ retry }: { retry: NonNullable<SupportOutcome["retry_evidence"]> }) {
  return (
    <div className="grid justify-items-start gap-3">
      {(["failed", "succeeded"] as const).map((attempt) => {
        const { tx_hash: hash, block } = retry[attempt];
        const label = attempt === "failed" ? "1차 실행 실패 · 전액 되돌림" : "재시도 지급 완료";
        return <PaymentAttempt key={attempt} attempt={attempt} hash={hash} block={block} label={label} />;
      })}
    </div>
  );
}
