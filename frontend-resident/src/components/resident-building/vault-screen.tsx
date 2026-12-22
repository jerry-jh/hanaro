import type { ReactNode } from "react";
import type { DemoState } from "@/domain/model";
import { subsidyBuildings, walletBuilding } from "@/domain/subsidy";
import { LedgerView } from "./ledger-view";
import { LedgerHeader } from "./screen-kit";

/** 공동금고: the same public ledger as the resident tab. `logs` is accepted but not shown. */
export function VaultScreen({
  state,
}: {
  state: DemoState;
  logs?: ReactNode;
}) {
  return (
    <LedgerView
      state={state}
      header={<LedgerHeader building={subsidyBuildings[walletBuilding].label} />}
    />
  );
}
