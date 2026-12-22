"use client";

import { useEffect, useState } from "react";
import { mockDeployment, type Deployment } from "../../../../shared/deployment";
import { getDeployment } from "./api";
import { useApiMode } from "./use-api-mode";

export function useDeployment() {
  const mode = useApiMode();
  const [deployment, setDeployment] = useState<Deployment>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (mode === "mock") return;
    let active = true;
    getDeployment().then(data => {
      if (active) setDeployment(data);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [mode]);
  return { deployment: mode === "mock" ? mockDeployment : deployment, failed: mode === "http" && failed };
}
