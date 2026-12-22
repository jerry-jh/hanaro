"""Stateful support fixture using real ABI codecs, NOT an EVM or live RPC."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone

from eth_abi import decode, encode
from web3 import Web3
from web3.exceptions import ContractLogicError

from tests.test_read_api import SCOPE, abi_type
from tests.workflow_kit import WorkflowGateway, WorkflowRPC, application

FUNCTIONS = {"approve": "fund_budget_approve", "fundBudget": "fund_budget", "applyForSupport": "apply_for_support",
    "enroll": "enroll", "submitRecord": "submit_record", "approveClaim": "approve_claim", "holdClaim": "hold_claim",
    "rejectClaim": "reject_claim", "issueClaim": "issue_claim", "returnExpired": "return_expired",
    "returnBudgetExpired": "return_budget_expired", "advance": "advance_clock"}


class SupportRPC(WorkflowRPC):
    def __init__(self):
        super().__init__()
        self.state.update(application=0, enrollment=(0, 0, 0, 0, False), claims={}, budgets=[0, 0], vouchers=[0, 0],
            allowance=0, reserve=0, district_balance=1000000, returned=0, issued=[0, 0], spent=[0, 0],
            voucher_returned=[0, 0], budget_returned=[0, 0], scopes=[{SCOPE}, {SCOPE}], expiry=[1798729199, 1798729199])
        self.past[self.head] = deepcopy(self.state)

    def active_mode(self):
        return self.current["proposals"].get(self.current["active"], {}).get("mode", 0)

    def value(self, contract, name, args):
        s = self.current
        if contract == "SettlementVault" and name == "activeSupportMode": return self.active_mode()
        if contract == "MockDepositToken":
            if name == "allowance": return s["allowance"]
            if name == "balanceOf":
                if args[0].lower() == self.addresses["VoucherIssuer"].lower(): return s["reserve"]
                if args[0].lower() == self.roles["district"].lower(): return s["district_balance"]
        if contract == "VoucherIssuer":
            if name == "returnWallet": return self.roles["district"]
            if name == "application": return s["application"]
            if name == "enrollment": return s["enrollment"]
            if name == "registeredVault": return args[0].lower() == self.addresses["SettlementVault"].lower()
            if name == "budget": return s["budgets"][args[0]]
            if name == "voucherBalance": return s["vouchers"][args[1]]
            if name == "expiry": return s["expiry"][args[0]]
            if name == "programs":
                return (5, 20000, 0, 0, s["expiry"][0]) if args[0] == 0 else (0, 10000, 8000, 100000, s["expiry"][1])
            if name == "allowedScope": return bytes(args[1]) in s["scopes"][args[0]]
            if name == "getClaim": return s["claims"].get((args[1], args[2]), (0, 0, 0, 0, bytes(32)))
            if name == "precheckApproval":
                try: self.perform("approve_claim", args[1:], args[0])
                except ContractLogicError as exc: return bytes.fromhex(exc.data[2:])
                return bytes(4)
        return super().value(contract, name, args)

    def perform(self, action, args, signer, *, commit=False, label="simulation"):
        s = self.current
        vault, issuer = self.addresses["SettlementVault"], self.addresses["VoucherIssuer"]
        emit = lambda contract, event, values: self.event(contract, event, values, self.head + 1, label, len(self.logs)) if commit else None
        if action not in FUNCTIONS.values():
            # Reuse the existing governance and payment checks, replacing only
            # voucher custody. Scope is checked at execution, not at request.
            source = args[3] if action == "request_payment" else s["requests"].get(args[0], {}).get("source", 0) if action == "execute_payment" else 0
            if source != 1 or action not in {"request_payment", "execute_payment"}:
                return super().perform(action, args, signer, commit=commit, label=label)
            request = s["requests"].get(args[0]) if action == "execute_payment" else None
            amount = request["amount"] if request else args[0]
            purpose = request["purpose"] if request else args[2]
            rule = self.rule_for(purpose)
            eligible = [i for i in (0, 1) if s["timestamp"] <= s["expiry"][i] and (action != "execute_payment" or rule and rule[1] in s["scopes"][i])]
            if action == "execute_payment" and not any(rule and rule[1] in scopes for scopes in s["scopes"]): self.fail_with("ScopeNotAllowed")
            if not eligible: self.fail_with("VoucherExpired")
            available = sum(s["vouchers"][i] for i in eligible)
            if amount > available: self.fail_with("InsufficientVoucherBalance")
            if action == "execute_payment" and amount > s["reserve"]: self.fail_with("InsufficientBalance")
            parking, start = s["parking"], len(self.logs)
            s["parking"] = available
            try:
                result = super().perform(action, args, signer, commit=commit, label=label)
                if commit and action == "execute_payment":
                    left, draws = amount, [0, 0]
                    for i in eligible:
                        draws[i] = min(left, s["vouchers"][i]); left -= draws[i]
                        s["vouchers"][i] -= draws[i]; s["spent"][i] += draws[i]
                    s["reserve"] -= amount
                    # Replace the source-specific burn/settlement events emitted
                    # by the parking fixture with the issuer's actual custody.
                    self.logs[start:] = [log for log in self.logs[start:] if not (
                        log["address"].lower() == self.addresses["MockDepositToken"].lower() or
                        log["address"].lower() == self.addresses["InterbankSettlement"].lower())]
                    emit("MockDepositToken", "Transfer", {"from": issuer, "to": "0x"+"0"*40, "value": amount})
                    emit("InterbankSettlement", "InterbankSettled", dict(payerBank=self.roles["bankA"], payeeBank=self.roles["bankB"], payer=issuer, payee=request["recipient"], amount=amount))
                    emit("VoucherIssuer", "VoucherSpent", dict(building=vault, recipient=request["recipient"], purpose=purpose, scope=rule[1], operatingAmount=draws[0], incentiveAmount=draws[1]))
                return result
            finally: s["parking"] = parking
        role = "district" if action in {"fund_budget_approve", "fund_budget", "enroll", "approve_claim", "hold_claim", "reject_claim"} else "bankA" if action == "issue_claim" else "platform" if action == "submit_record" else "operator" if action == "advance_clock" else None
        if role and signer.lower() != self.roles[role].lower(): self.fail_with("ForbiddenRole")
        if action == "advance_clock":
            if args[0] <= s["timestamp"]: self.fail_with("InvalidAmount")
            if commit:
                previous = s["timestamp"]
                s["timestamp"] = args[0]
                emit("DemoClock", "ClockAdvanced", dict(previousTimestamp=previous, timestamp=args[0]))
            return
        if action == "fund_budget_approve":
            if commit:
                s["allowance"] = args[1]
                emit("MockDepositToken", "Approval", dict(owner=signer, spender=args[0], value=args[1]))
            return True
        if action == "fund_budget":
            program, amount = args
            if amount == 0: self.fail_with("InvalidAmount")
            if amount == 2**256-1 or s["allowance"] != amount: self.fail_with("ExactAllowanceRequired")
            if amount > s["district_balance"]: self.fail_with("ERC20InsufficientBalance")
            if commit:
                s["allowance"] = 0; s["budgets"][program] += amount; s["reserve"] += amount; s["district_balance"] -= amount
                emit("MockDepositToken", "Transfer", {"from": signer, "to": issuer, "value": amount})
                emit("VoucherIssuer", "BudgetFunded", dict(program=program, district=signer, amount=amount))
            return
        if action == "apply_for_support":
            mode = self.active_mode()
            if not s["active"]: self.fail_with("PolicyMissing")
            if mode == 0: self.fail_with("SupportModeMismatch")
            if s["enrollment"][4]: self.fail_with("AlreadyEnrolled")
            if commit:
                s["application"] = mode
                emit("VoucherIssuer", "SupportApplied", dict(building=vault, mode=mode))
                emit("SettlementVault", "SupportApplicationSent", dict(policy=s["active"], mode=mode))
            return
        if action == "enroll":
            building, spaces, start, end = args
            if s["enrollment"][4]: self.fail_with("AlreadyEnrolled")
            if not s["application"]: self.fail_with("ApplicationMissing")
            if self.active_mode() != s["application"]: self.fail_with("SupportModeMismatch")
            if commit:
                s["enrollment"] = (s["application"], spaces, start, end, True)
                emit("VoucherIssuer", "BuildingEnrolled", dict(building=building, mode=s["application"], spaces=spaces, start=start, end=end))
            return
        if action in {"return_expired", "return_budget_expired"}:
            program = args[1] if action == "return_expired" else args[0]
            if s["timestamp"] <= s["expiry"][program]: self.fail_with("NotExpired")
            balances = s["vouchers"] if action == "return_expired" else s["budgets"]
            amount = balances[program]
            if not amount: self.fail_with("EmptyVoucherBalance" if action == "return_expired" else "EmptyBudget")
            if commit:
                balances[program] = 0; s["reserve"] -= amount; s["returned"] += amount
                s["voucher_returned" if action == "return_expired" else "budget_returned"][program] += amount
                # Manifest role returnWallet may be a distinct registered account.
                wallet = self.value("VoucherIssuer", "returnWallet", ())
                terms = dict(program=program, returnWallet=wallet, amount=amount)
                if action == "return_expired": terms["building"] = args[0]
                emit("VoucherIssuer", "VoucherReturned" if action == "return_expired" else "BudgetReturned", terms)
                emit("MockDepositToken", "Transfer", {"from": issuer, "to": wallet, "value": amount})
            return
        building, program = args[:2]
        period = args[2]
        key = program, period
        first, second, amount, status, reason = s["claims"].get(key, (0, 0, 0, 0, bytes(32)))
        mode, spaces, start, end, enrolled = s["enrollment"]
        terms = dict(building=building, program=program, period=period)
        if action == "submit_record":
            if not enrolled: self.fail_with("EnrollmentMissing")
            if status: self.fail_with("DuplicateRecord")
            if period > self.period_of(s): self.fail_with("FuturePeriod")
            first, second = args[3:]
            if program == 0 and second > first: self.fail_with("InvalidAmount")
            if commit:
                s["claims"][key] = (first, second, 0, 1, bytes(32))
                emit("VoucherIssuer", "MonthRecorded", dict(**terms, first=first, second=second))
            return
        if action in {"approve_claim", "hold_claim", "reject_claim"}:
            if status == 0: self.fail_with("ClaimMissing")
            if status not in (1, 2): self.fail_with("ClaimFinalized")
            if action == "approve_claim":
                if not enrolled: self.fail_with("EnrollmentMissing")
                if self.active_mode() != mode or program == 0 and mode != 1: self.fail_with("SupportModeMismatch")
                local = timezone(timedelta(hours=9))
                y, m = divmod(period, 100)
                month_start = int(datetime(y, m, 1, tzinfo=local).timestamp())
                month_end = int(datetime(y+int(m==12), m%12+1, 1, tzinfo=local).timestamp())-1
                if start > month_start or end < month_end: self.fail_with("CommitmentMissing")
                if program == 0 and (first != spaces or first < 5 or second < first): self.fail_with("MinimumOpenSpacesNotMet")
                if program == 1 and (second == 0 or second != spaces or first > second or first*10000//second < 8000): self.fail_with("UsageBelowThreshold")
                if s["timestamp"] > s["expiry"][program]: self.fail_with("VoucherExpired")
                amount = first*20000 if program == 0 else min(first*10000, 100000)
                if commit:
                    s["claims"][key] = (first, second, amount, 4, reason)
                    emit("VoucherIssuer", "ClaimApproved", dict(**terms, amount=amount))
            elif commit:
                reason = args[3]; held = action == "hold_claim"
                s["claims"][key] = (first, second, amount, 2 if held else 3, reason)
                emit("VoucherIssuer", "ClaimHeld" if held else "ClaimRejected", dict(**terms, reason=reason))
        elif action == "issue_claim":
            if status == 5: self.fail_with("AlreadyIssued")
            if status != 4: self.fail_with("ClaimNotApproved")
            if program == 0 and (mode != 1 or self.active_mode() != 1): self.fail_with("SupportModeMismatch")
            if s["timestamp"] > s["expiry"][program]: self.fail_with("VoucherExpired")
            if amount > s["budgets"][program]: self.fail_with("BudgetExceeded")
            if commit:
                s["budgets"][program] -= amount; s["vouchers"][program] += amount; s["issued"][program] += amount
                s["claims"][key] = (first, second, amount, 5, reason)
                emit("VoucherIssuer", "VoucherIssued", dict(**terms, amount=amount))

    def make_request(self, method, params):
        if method != "eth_call": return super().make_request(method, params)
        tx, block = params
        contract = next(n.split(" (")[0] for n, a in self.addresses.items() if a.lower() == tx["to"].lower())
        data = tx.get("data", tx.get("input"))
        item = self.selectors[contract, data[:10]]
        if item["name"] not in FUNCTIONS: return super().make_request(method, params)
        args = decode([abi_type(i) for i in item["inputs"]], bytes.fromhex(data[10:]))
        self.at = None if block == "latest" else int(block, 16)
        try:
            value = self.perform(FUNCTIONS[item["name"]], args, tx["from"])
            self.calls.append((contract, item["name"], args, block))
            result = encode([abi_type(i) for i in item["outputs"]], [] if not item["outputs"] else [value])
            return {"jsonrpc": "2.0", "id": 1, "result": Web3.to_hex(result)}
        finally: self.at = None


class SupportGateway(WorkflowGateway):
    def __init__(self):
        super().__init__()
        self.rpc = SupportRPC()
        self.web3 = Web3(self.rpc)
        self.contracts = {name: self.web3.eth.contract(address=c.address, abi=c.abi) for name, c in self.contracts.items()}


def support_application(factory, monkeypatch, *, postgres=False):
    monkeypatch.setattr("tests.workflow_kit.WorkflowGateway", SupportGateway)
    return application(factory, monkeypatch, postgres=postgres)
