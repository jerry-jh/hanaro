// Generated from saved evidence by tools/generate_contract_results.py.
export const contractResults = {
  "source": "saved_local_evm_verification",
  "verifiedAt": "2026-11-20",
  "environment": "FastAPI → nonfork Anvil → receipt → local PostgreSQL",
  "network": "local Anvil",
  "chainId": 91342,
  "blockNumber": 344,
  "eventWindow": {
    "from_block": 0,
    "to_block": 344,
    "full_history": false
  },
  "artifact": "backend/docs/verification/phase5_voucher_evm_evidence.json",
  "artifactSha256": "22f97aa1ca98439b51979b9af9917a9e5d40110ccfe1deb98d282b85bebb1fa4",
  "contractFilesMatched": 23,
  "suites": [
    {
      "name": "Foundry",
      "passed": 200,
      "failed": 0,
      "skipped": 0
    },
    {
      "name": "Contract Python kit",
      "passed": 23,
      "failed": 0,
      "skipped": 0
    },
    {
      "name": "Backend Python",
      "passed": 196,
      "failed": 0,
      "skipped": 2
    },
    {
      "name": "Local PostgreSQL",
      "passed": 26,
      "failed": 0,
      "skipped": 0
    }
  ],
  "balances": {
    "parking_revenue": 13120,
    "operating_voucher": 0,
    "incentive_voucher": 0
  },
  "movements": [
    {
      "action": "convert_settlement",
      "effect": "deposit",
      "purpose": null,
      "amount": 93120,
      "program": null,
      "block_number": 293,
      "funds": [
        {
          "fund": "parking_revenue",
          "amount": 93120
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database"
    },
    {
      "action": "execute_payment",
      "effect": "payment",
      "purpose": "cleaning",
      "amount": 80000,
      "program": null,
      "block_number": 298,
      "funds": [
        {
          "fund": "parking_revenue",
          "amount": 80000
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database",
      "fromBank": "bankH",
      "toBank": "bankB"
    },
    {
      "action": "issue_claim",
      "effect": "issue",
      "purpose": null,
      "amount": 100000,
      "program": 0,
      "block_number": 311,
      "funds": [
        {
          "fund": "operating_voucher",
          "amount": 100000
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database"
    },
    {
      "action": "issue_claim",
      "effect": "issue",
      "purpose": null,
      "amount": 40000,
      "program": 1,
      "block_number": 320,
      "funds": [
        {
          "fund": "incentive_voucher",
          "amount": 40000
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database"
    },
    {
      "action": "execute_payment",
      "effect": "payment",
      "purpose": "painting",
      "amount": 100000,
      "program": null,
      "block_number": 329,
      "funds": [
        {
          "fund": "operating_voucher",
          "amount": 100000
        },
        {
          "fund": "incentive_voucher",
          "amount": 0
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database",
      "fromBank": "bankA",
      "toBank": "bankC"
    },
    {
      "action": "execute_payment",
      "effect": "payment",
      "purpose": "lighting",
      "amount": 20000,
      "program": null,
      "block_number": 334,
      "funds": [
        {
          "fund": "operating_voucher",
          "amount": 0
        },
        {
          "fund": "incentive_voucher",
          "amount": 20000
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database",
      "fromBank": "bankA",
      "toBank": "bankD"
    },
    {
      "action": "return_expired",
      "effect": "return",
      "purpose": null,
      "amount": 20000,
      "program": 1,
      "block_number": 342,
      "funds": [
        {
          "fund": "incentive_voucher",
          "amount": 20000
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database"
    },
    {
      "action": "return_budget_expired",
      "effect": "budget_return",
      "purpose": null,
      "amount": 200000,
      "program": 0,
      "block_number": 343,
      "funds": [
        {
          "fund": "unallocated_budget_0",
          "amount": 200000
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database"
    },
    {
      "action": "return_budget_expired",
      "effect": "budget_return",
      "purpose": null,
      "amount": 160000,
      "program": 1,
      "block_number": 344,
      "funds": [
        {
          "fund": "unallocated_budget_1",
          "amount": 160000
        }
      ],
      "receiptStatus": 1,
      "proofStatus": "confirmed",
      "source": "chain+database"
    }
  ],
  "claims": [
    {
      "program": 0,
      "amount": 100000,
      "businessStatus": "Issued"
    },
    {
      "program": 1,
      "amount": 40000,
      "businessStatus": "Issued"
    }
  ],
  "jobCounts": {
    "PRECHECK_FAILED": 20,
    "CONFIRMED": 51,
    "REVERTED": 1
  },
  "agreement": {
    "method": "representative_reported_agreement",
    "yesCount": 6,
    "ownerCount": 8,
    "individualVotesRecorded": 0
  },
  "failures": [
    {
      "action": "enroll",
      "code": "SUPPORT_PREREQUISITE_NOT_CONFIRMED",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "submit_record",
      "code": "SUPPORT_PREREQUISITE_NOT_CONFIRMED",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "submit_record",
      "code": "DUPLICATE_RECORD",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "issue_claim",
      "code": "BUDGET_EXCEEDED",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "issue_claim",
      "code": "ALREADY_ISSUED",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "execute_payment",
      "code": "SCOPE_NOT_ALLOWED",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "request_payment",
      "code": "UNREGISTERED_RECIPIENT",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "execute_payment",
      "code": "INSUFFICIENT_VOUCHER_BALANCE",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "execute_payment",
      "code": "APPROVALS_MISSING",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "execute_payment",
      "code": "ALREADY_PAID",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "execute_payment",
      "code": "APPROVALS_MISSING",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "execute_payment",
      "code": "ALREADY_PAID",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "return_expired",
      "code": "NOT_EXPIRED",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "execute_payment",
      "code": "VOUCHER_EXPIRED",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "return_expired",
      "code": "EMPTY_VOUCHER_BALANCE",
      "jobStatus": "PRECHECK_FAILED",
      "assetsUnchanged": true
    },
    {
      "action": "execute_payment",
      "code": "VOUCHER_EXPIRED",
      "jobStatus": "REVERTED",
      "receiptStatus": 0,
      "assetsUnchanged": true,
      "businessStatus": "Ready"
    }
  ],
  "reviews": [
    {
      "fixture": "hold",
      "businessStatus": "Held"
    },
    {
      "fixture": "reject",
      "businessStatus": "Rejected"
    }
  ],
  "giwaWritesVerified": false
} as const;
