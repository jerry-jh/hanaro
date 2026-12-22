import { useEffect, useRef } from "react";

export function useDragScroll() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let drag: { id: number; y: number; top: number } | null = null;
    const stop = () => {
      if (drag && element.hasPointerCapture(drag.id)) element.releasePointerCapture(drag.id);
      drag = null;
      element.classList.remove("is-dragging");
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0 || !(event.target instanceof Element) ||
        event.target.closest("a,button,input,select,textarea,label,summary")) return;
      drag = { id: event.pointerId, y: event.clientY, top: element.scrollTop };
      element.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId || Math.abs(event.clientY - drag.y) < 6) return;
      event.preventDefault();
      element.classList.add("is-dragging");
      element.scrollTop = drag.top + drag.y - event.clientY;
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", stop);
    element.addEventListener("pointercancel", stop);
    element.addEventListener("lostpointercapture", stop);
    return () => {
      stop();
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", stop);
      element.removeEventListener("pointercancel", stop);
      element.removeEventListener("lostpointercapture", stop);
    };
  }, []);
  return ref;
}
