"use client";
import { useSyncExternalStore } from "react";
import { configuredApiMode,getApiMode } from "./api-mode";
const subscribe=(notify:()=>void)=>{
  window.addEventListener("popstate",notify);
  return()=>window.removeEventListener("popstate",notify);
};
export function useApiMode() {
  return useSyncExternalStore(subscribe,getApiMode,()=>configuredApiMode);
}
