import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./icons";

export function DetailSheet({ title, onClose, children, fixture = false }: {
  title: string; onClose: () => void; children: ReactNode; fixture?: boolean;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key !== "Tab") return;
      const items = sheetRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], [tabindex='0']");
      if (!items?.length) return;
      const first = items[0]; const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); previous?.focus(); };
  }, [onClose]);
  return <div className="detail-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="detail-sheet" role="dialog" aria-modal="true" aria-labelledby="detail-title" ref={sheetRef}>
      <div className="sheet-handle" aria-hidden="true" />
      <header className="sheet-header">
        <h2 id="detail-title">{title}</h2>
        {fixture && <span className="status-pill">예시 데이터</span>}
        <button ref={closeRef} className="icon-button" type="button" aria-label="상세 닫기" onClick={onClose}><Icon name="close" size={20} /></button>
      </header>
      <div className="sheet-content">{children}</div>
    </div>
  </div>;
}
