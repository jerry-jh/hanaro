import type { LedgerResponse } from "./contract";
export const deployedPublicFixture = {
  "building_id": "building-1",
  "chain_id": 91342,
  "block_number": 41904799,
  "balances": [
    {
      "fund": "parking_revenue",
      "amount": 0,
      "unit": "KRW",
      "custody": "MockDepositTokenH / SettlementVault",
      "source": "chain"
    },
    {
      "fund": "operating_voucher",
      "amount": 0,
      "unit": "KRW",
      "custody": "VoucherIssuer / program 0",
      "source": "chain"
    },
    {
      "fund": "incentive_voucher",
      "amount": 0,
      "unit": "KRW",
      "custody": "VoucherIssuer / program 1",
      "source": "chain"
    }
  ],
  "settlements": [],
  "source": "chain+database",
  "activity": {
    "source": "chain+database",
    "chain_id": 91342,
    "building_id": "building-1",
    "block_number": 41904799,
    "block_hash": "0x0dbb60c7731dfb7cff6222a1380a9108bc400805daa534078bd14d87569dc206",
    "confirmations": 1,
    "demo_timestamp": 1790812800,
    "demo_period": 202610,
    "unit": "KRW",
    "unsupported": [
      "bounded_window_not_full_history",
      "external_failed_transactions_without_logs_or_jobs_not_discoverable"
    ],
    "audience": "public",
    "entries": [],
    "event_window": {
      "from_block": 41902800,
      "to_block": 41904799,
      "full_history": false
    },
    "limit": 20,
    "offset": 0,
    "has_more": false,
    "database_scan_limit": 201,
    "database_window": "latest_records_not_pinned_to_chain_block"
  }
} satisfies LedgerResponse;
