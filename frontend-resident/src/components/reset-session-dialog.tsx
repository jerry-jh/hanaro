"use client";

import { useEffect, useRef } from "react";

export function ResetSessionDialog({
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    cancelRef.current?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="reset-dialog"
      aria-labelledby="reset-session-title"
      aria-describedby="reset-session-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id="reset-session-title">새 시연을 시작할까요?</h2>
      <p id="reset-session-description">진행 기록과 잔액을 초기화합니다.</p>
      {error && <p role="alert" className="reset-dialog-error">{error}</p>}
      <div className="reset-dialog-actions">
        <button ref={cancelRef} type="button" className="button secondary" disabled={busy} onClick={onCancel}>
          취소
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => void onConfirm()}>
          {busy ? "초기화 중…" : "기록 초기화·새 시연 시작"}
        </button>
      </div>
    </dialog>
  );
}
