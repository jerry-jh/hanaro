"use client";

import { useEffect, useState } from "react";
import type { DemoState } from "@/domain/model";
import { roleTasks } from "@/domain/role-tasks";
import { DEMO_STATE_CHANGED, MockDemoService } from "@/services/demo-service";

export function useRoleTasks(enabled: boolean) {
  const [state, setState] = useState<DemoState | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    const service = new MockDemoService();
    const sync = async () => {
      try {
        const next = await service.load();
        if (!disposed) setState(next);
      } catch {
        if (!disposed) setState(null);
      }
    };
    void sync();
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    window.addEventListener(DEMO_STATE_CHANGED, sync);
    return () => {
      disposed = true;
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener(DEMO_STATE_CHANGED, sync);
    };
  }, [enabled]);
  return state ? roleTasks(state) : {};
}
