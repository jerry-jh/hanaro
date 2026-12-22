import { useState, type ReactNode } from "react";
import { Status } from "../ui";
import type {
  Command,
  DemoState,
  PaymentRequest,
  Role,
} from "@/domain/model";

export type Act = (command: Command, role?: Role) => Promise<void>;

export interface ScreenProps {
  state: DemoState;
  busy: boolean;
  act: Act;
  logs: ReactNode;
}

export function ActionButton({
  text,
  command,
  busy,
  act,
  role,
  disabled = false,
  secondary = false,
}: {
  text: string;
  command: Command;
  busy: boolean;
  act: Act;
  role?: Role;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <button
      className={secondary ? "button secondary" : "button"}
      disabled={busy || disabled}
      onClick={() => void act(command, role)}
    >
      {busy ? "처리 중…" : text}
    </button>
  );
}

/** Secondary action. Tailwind preflight clears the button chrome, so .text-link alone sets the look. */
export function TextAction({
  children,
  onClick,
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="text-link"
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * List row: name and detail on the left, value or badge on the right.
 * Same look as .summary-line, but .summary-line styles every nested span and
 * would enlarge Status badges, so this row uses utilities instead.
 */
export function Row({
  title,
  detail,
  right,
}: {
  title: ReactNode;
  detail?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-[var(--line)] py-5">
      <div className="min-w-0">
        <b>{title}</b>
        {detail && (
          <div className="mt-1 text-sm text-[var(--muted)]">{detail}</div>
        )}
      </div>
      {right && <div className="shrink-0 text-right">{right}</div>}
    </div>
  );
}

/** Primary action bar pinned above the phone bottom nav (66px) while scrolling. */
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-[66px] z-10 -mx-5 mt-6 border-t border-[var(--line)] bg-white/95 px-5 py-3 backdrop-blur [&>button]:w-full">
      {children}
    </div>
  );
}

/** Resident tabs (투표 / 승인 / 공개장부): horizontal, right under the unit choice. */
export function TopTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: [T, string][];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="거주민 메뉴"
      className="-mx-6 mt-5 grid border-b border-[var(--line)] px-6"
      style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}
    >
      {tabs.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          onClick={() => onChange(key)}
          className={`-mb-px border-b-2 py-3 font-semibold ${
            value === key
              ? "border-[var(--text)] text-[var(--text)]"
              : "border-transparent text-[var(--muted)]"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Top of the resident / vault screen: building name, unit choice, data source badge. */
export function LedgerHeader({
  building,
  household,
  onHousehold,
}: {
  building: string;
  household?: Role;
  onHousehold?: (next: Role) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2>{building}</h2>
        <span className="mt-2 inline-block">
          <Status>모의 예금토큰 · 시연 데이터</Status>
        </span>
      </div>
      {household && onHousehold && (
        <select
          aria-label="호수"
          value={household}
          onChange={(e) => onHousehold(e.target.value as Role)}
          className="shrink-0 font-semibold"
          // Inline: the global `select` rule in globals.css would override utilities.
          style={{
            border: 0,
            borderRadius: 999,
            background: "var(--line)",
            padding: "8px 16px",
          }}
        >
          <option value="resident-101">101호</option>
          <option value="resident-102">102호</option>
        </select>
      )}
    </div>
  );
}

/** Gray-band divider between sections, as in the old public ledger screen. */
export function Divider() {
  return <div aria-hidden="true" className="-mx-6 my-6 h-2 bg-[var(--line)]/60" />;
}

/** Back button for sub-screens (no .text-link top margin). */
export function BackButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mb-3 text-sm font-semibold text-[var(--green)]"
    >
      {children}
    </button>
  );
}

/** Compact label / value line. */
export function Line({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex justify-between gap-4 border-b border-[var(--line)] py-2.5">
      <span className="shrink-0 text-[var(--muted)]">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

/** Explanation hidden behind an ⓘ button. */
export function InfoNote({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--muted)]"
      >
        <span aria-hidden="true">ⓘ</span>
        {title}
      </button>
      {open && (
        <div className="mt-2 text-sm text-[var(--muted)]">{children}</div>
      )}
    </div>
  );
}

/** Spending status labels follow requirements 6.2 (REQUESTED → VERIFIED → PAID). */
export function requestStatus(request: PaymentRequest | null): {
  label: string;
  tone: "green" | "neutral";
} {
  if (!request) return { label: "요청 없음", tone: "neutral" };
  if (request.status === "paid") return { label: "지급 완료", tone: "green" };
  if (request.status === "ready")
    return { label: "확인 · 결제 대기", tone: "green" };
  return { label: "요청 · 승인 대기", tone: "neutral" };
}

export function Placeholder({ text }: { text: string }) {
  return (
    <p className="pending">
      <Status>미구현</Status> {text}
    </p>
  );
}
