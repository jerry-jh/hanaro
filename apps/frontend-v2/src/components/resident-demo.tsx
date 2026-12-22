"use client";

import { useState } from "react";
import { ResidentApp } from "./resident-app";
import { Resident103 } from "./resident-103";
import { ResidentLive } from "./resident-live";
import type { ResidentId } from "./role-picker";

export function ResidentDemo({ framed = true, initialResident = "102", apiEnabled = false, buildingId = "building-1" }: {
  framed?: boolean; initialResident?: ResidentId; apiEnabled?: boolean; buildingId?: string;
}) {
  const [resident, setResident] = useState<ResidentId>(initialResident);
  const changeResident = (next: ResidentId) => {
    setResident(next);
    const url = new URL(window.location.href);
    if (next === "102" && !apiEnabled) url.searchParams.delete("resident");
    else url.searchParams.set("resident", next);
    window.history.replaceState(null, "", url);
  };
  return resident !== "102"
    ? apiEnabled ? <ResidentLive key={resident} resident={resident} framed={framed} buildingId={buildingId} onRoleChange={changeResident} /> : <Resident103 key={resident} resident={resident} framed={framed} onRoleChange={changeResident} />
    : <ResidentApp framed={framed} onRoleChange={changeResident} />;
}
