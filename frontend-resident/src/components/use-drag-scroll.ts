"use client";

import { useEffect, useRef } from "react";

/** Mouse dragging on blank content imitates touch scrolling; controls keep native input. */
export function useDragScroll(enabled: boolean) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current;
    if (!enabled || !element) return;
    let drag: { pointer: number; y: number; scroll: number } | null = null;
    const stop = () => {
      if (drag && element.hasPointerCapture(drag.pointer))
        element.releasePointerCapture(drag.pointer);
      drag = null;
      document.body.classList.remove("drag-scrolling");
    };
    const down = (event: PointerEvent) => {
      if (
        event.pointerType !== "mouse" ||
        event.button !== 0 ||
        !(event.target instanceof Element)
      )
        return;
      if (
        event.target.closest(
          "a,button,input,select,textarea,summary,label,[role=tab]",
        )
      )
        return;
      drag = {
        pointer: event.pointerId,
        y: event.clientY,
        scroll: window.scrollY,
      };
      element.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (
        !drag ||
        drag.pointer !== event.pointerId ||
        Math.abs(event.clientY - drag.y) < 5
      )
        return;
      event.preventDefault();
      document.body.classList.add("drag-scrolling");
      window.scrollTo({
        top: drag.scroll + drag.y - event.clientY,
        behavior: "instant",
      });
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
  }, [enabled]);
  return root;
}
