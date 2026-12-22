"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { demoFetch } from "../../../../shared/live-demo-request";
import { useApiMode } from "./use-api-mode";

const LocalChain = createContext(false);

export function ChainEnvironment({ children }: { children: ReactNode }) {
  const mode = useApiMode();
  const [localChain, setLocalChain] = useState(false);
  useEffect(() => {
    if (mode !== "http") return;
    const controller = new AbortController();
    demoFetch<{ local_chain?: boolean }>("/demo", "", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setLocalChain(data.local_chain === true); })
      .catch(() => {});
    return () => controller.abort();
  }, [mode]);
  return <LocalChain.Provider value={localChain}>{children}</LocalChain.Provider>;
}

export function useLocalChain() {
  return useContext(LocalChain);
}
