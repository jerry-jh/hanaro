"""Stateful, synthetic ABI/RPC fixture. This does not execute Solidity/EVM."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from cryptography.fernet import Fernet
from eth_abi import decode, encode
from sqlalchemy import select
from web3 import Web3
from web3.exceptions import ContractLogicError

from app.auth import get_principal
from app.chain import ChainUnavailable, SignedTransaction, SignerMisconfigured, Web3ChainGateway
from app.config import Settings
from app.main import create_app
from app.models import SignerNonceState
from app.schemas import Principal, Role
from app.transactions import TransactionService
from tests.test_read_api import MANIFEST, PURPOSE, SCOPE, ReadRPC, abi_type


class WorkflowRPC(ReadRPC):
    def __init__(self):
        super().__init__()
        self.logs.clear()
        self.receipts.clear()
        self.abis["MockDepositTokenB"] = self.abis["MockDepositToken"]
        self.addresses["MockDepositToken"] = next(a for n, a in self.addresses.items() if n.endswith("A)"))
        b_address = next(a for n, a in self.addresses.items() if n.endswith("B)"))
        self.addresses["MockDepositTokenB"] = b_address
        self.state = dict(timestamp=self.timestamp, active=0, proposals={}, requests={}, paid={}, parking=93120,
                          payee=0, wholesale=1000000, settlements={}, weights={self.roles[f"owner{i}"].lower(): 1 for i in range(1, 9)})
        self.past = {self.head: deepcopy(self.state)}
        self.at = None

    @property
    def current(self):
        return self.past[self.at] if self.at is not None else self.state

    def period_of(self, state):
        return int(datetime.fromtimestamp(state["timestamp"], timezone(timedelta(hours=9))).strftime("%Y%m"))

    def advance(self, timestamp):
        assert timestamp > self.state["timestamp"]
        self.state["timestamp"] = timestamp
        self.mine()

    def mine(self):
        self.head += 1
        self.past[self.head] = deepcopy(self.state)

    def fail_with(self, name):
        raise ContractLogicError("execution reverted", data=Web3.to_hex(Web3.keccak(text=f"{name}()")[:4]))

    def rule_for(self, purpose):
        return self.current["proposals"].get(self.current["active"], {}).get("rules", {}).get(bytes(purpose))

    def value(self, contract, name, args):
        s = self.current
        if contract == "DemoClock":
            return s["timestamp"] if name == "timestamp" else self.period_of(s) if name == "period" else self.roles["operator"]
        if contract == "BuildingGovernance":
            if name == "activePolicy": return s["active"]
            if name == "nextProposalId": return len(s["proposals"]) + 1
            if name == "ownerCount": return 8
            if name == "totalWeight": return sum(s["weights"].values())
            if name == "owners": return args[0].lower() in s["weights"]
            if name == "weightOf": return s["weights"].get(args[0].lower(), 0)
            if name == "voted": return args[1].lower() in s["proposals"].get(args[0], {}).get("votes", {})
            if name == "proposals":
                p = s["proposals"].get(args[0])
                return (p["deadline"], len(p["votes"]), sum(p["votes"].values()), sum(s["weights"][a] for a, yes in p["votes"].items() if yes), p["mode"], p["terms"], p["closed"], p["passed"]) if p else (0, 0, 0, 0, 0, bytes(32), False, False)
            if name == "rule":
                r = self.rule_for(args[0])
                return (r[3], r[4], r[1]) if r else (0, 0, bytes(32))
            if name == "isRecipient":
                r = self.rule_for(args[0])
                return bool(r and args[1].lower() in {a.lower() for a in r[2]})
        if contract == "SettlementVault":
            if name == "getSettlement":
                entry = s["settlements"].get(bytes(args[0]))
                return (entry["amount"], entry["converted"], True) if entry else (0, False, False)
            if name == "getRequest":
                r = s["requests"].get(args[0])
                return (r["amount"], r["recipient"], r["purpose"], r["source"], r["period"], len(r["approvals"]), r["service"], r["paid"]) if r else (0, "0x" + "0" * 40, bytes(32), 0, 0, 0, False, False)
            if name == "requestStatus":
                r = s["requests"][args[0]]
                rule = self.rule_for(r["purpose"])
                return 2 if r["paid"] else 1 if r["service"] and rule and len(r["approvals"]) >= rule[4] and r["recipient"].lower() in {a.lower() for a in rule[2]} else 0
            if name == "approved": return args[1].lower() in s["requests"].get(args[0], {}).get("approvals", set())
            if name == "paidByPeriod": return s["paid"].get((bytes(args[0]), args[1]), 0)
            if name in {"precheckRequest", "precheckExecution"}:
                try: self.perform("request_payment" if name == "precheckRequest" else "execute_payment", args[1:], args[0], commit=False)
                except ContractLogicError as exc: return bytes.fromhex(exc.data[2:])
                return bytes(4)
        if contract == "MockDepositToken" and name == "balanceOf": return s["parking"]
        if contract == "MockDepositTokenB" and name == "balanceOf": return s["payee"]
        return super().value(contract, name, args)

    def perform(self, action, args, signer, *, commit=False, label="simulation"):
        s = self.current
        signer = signer.lower()
        emit = lambda contract, name, values: self.event(contract, name, values, self.head + 1, label, len(self.logs)) if commit else None
        if action == "submit_settlement":
            if signer != self.roles["platform"].lower(): self.fail_with("ForbiddenRole")
            if args[0] in s["settlements"]: self.fail_with("DuplicateSettlement")
            if commit:
                s["settlements"][args[0]] = dict(amount=args[1], converted=False)
                emit("SettlementVault", "SettlementSubmitted", dict(settlementId=args[0], buildingShare=args[1]))
            return None
        if action == "convert_settlement":
            vault, encoded, amount = args
            if signer != self.roles["bankA"].lower(): self.fail_with("ForbiddenRole")
            entry = s["settlements"].get(encoded)
            if entry is None: self.fail_with("SettlementMissing")
            if entry["converted"]: self.fail_with("AlreadyConverted")
            if entry["amount"] != amount: self.fail_with("SettlementAmountMismatch")
            if commit:
                entry["converted"] = True
                s["parking"] += amount
                emit("SettlementVault", "SettlementConverted", dict(settlementId=encoded, bank=self.roles["bankA"], vault=vault, amount=amount))
                emit("MockDepositToken", "DepositRecorded", dict(customer=vault, referenceId=encoded, amount=amount))
                emit("MockDepositToken", "DepositIssued", dict(bank=self.roles["bankA"], customer=vault, amount=amount))
                emit("MockDepositToken", "Transfer", {"from": "0x"+"0"*40, "to": vault, "value": amount})
            return None
        if action in {"propose_policy", "request_payment"} and signer != self.roles["representative"].lower(): self.fail_with("ForbiddenRole")
        if action in {"vote", "confirm_service", "approve_payment"} and signer not in s["weights"]: self.fail_with("ForbiddenRole")
        if action == "propose_policy":
            rules, mode, terms = args
            pid = len(s["proposals"]) + 1
            if commit:
                s["proposals"][pid] = dict(deadline=s["timestamp"] + 7*86400, votes={}, mode=mode, terms=terms, closed=False, passed=False, rules={r[0]: r for r in rules})
                emit("BuildingGovernance", "ProposalRegistered", dict(proposalId=pid, deadline=s["timestamp"] + 7*86400, supportMode=mode, openingTerms=terms))
                for purpose, scope, recipients, limit, required in rules:
                    emit("BuildingGovernance", "RuleRegistered", dict(proposalId=pid, purpose=purpose, scope=scope, limit=limit, approvalsRequired=required))
                    for recipient in recipients: emit("BuildingGovernance", "RecipientRegistered", dict(proposalId=pid, purpose=purpose, recipient=recipient))
            return pid
        if action in {"vote", "close_proposal"}:
            p = s["proposals"].get(args[0])
            if p is None: self.fail_with("ProposalMissing")
            if p["closed"]: self.fail_with("ProposalClosed")
            if action == "vote":
                if s["timestamp"] >= p["deadline"]: self.fail_with("VotingClosed")
                if signer in p["votes"]: self.fail_with("DuplicateVote")
                if commit:
                    p["votes"][signer] = args[1]
                    emit("BuildingGovernance", "VoteCast", dict(proposalId=args[0], owner=signer, support=args[1], weight=s["weights"][signer]))
            else:
                if s["timestamp"] < p["deadline"] and len(p["votes"]) != 8: self.fail_with("VotingOpen")
                if commit:
                    p["closed"] = True
                    yes = sum(p["votes"].values())
                    weight = sum(s["weights"][a] for a, voted in p["votes"].items() if voted)
                    p["passed"] = yes > 4 and weight > sum(s["weights"].values()) // 2
                    emit("BuildingGovernance", "ProposalClosedEvent", dict(proposalId=args[0], passed=p["passed"], yesCount=yes, yesWeight=weight))
                    if p["passed"] and args[0] > s["active"]:
                        previous = s["active"]
                        s["active"] = args[0]
                        emit("BuildingGovernance", "PolicyActivated", dict(proposalId=args[0], previousPolicy=previous))
            return None
        if action == "request_payment":
            amount, recipient, purpose, source = args
            rule = self.rule_for(purpose)
            if not s["active"]: self.fail_with("PolicyMissing")
            if not rule or recipient.lower() not in {a.lower() for a in rule[2]}: self.fail_with("UnregisteredRecipient")
            if amount > rule[3] - s["paid"].get((purpose, self.period_of(s)), 0): self.fail_with("MonthlyLimit")
            if amount > s["parking"]: self.fail_with("InsufficientBalance")
            rid = len(s["requests"]) + 1
            if commit:
                s["requests"][rid] = dict(amount=amount, recipient=Web3.to_checksum_address(recipient), purpose=purpose, source=source, period=self.period_of(s), service=False, approvals=set(), paid=False)
                emit("SettlementVault", "PaymentRequested", dict(requestId=rid, representative=signer, recipient=recipient, amount=amount, purpose=purpose, source=source, period=self.period_of(s)))
            return rid
        r = s["requests"].get(args[0])
        if action == "execute_payment" and signer != self.roles["bankA"].lower(): self.fail_with("ForbiddenRole")
        if r is None: self.fail_with("RequestMissing")
        if r["paid"]: self.fail_with("AlreadyPaid")
        if action == "confirm_service":
            if r["service"]: self.fail_with("DuplicateServiceConfirmation")
            if commit:
                r["service"] = True
                emit("SettlementVault", "ServiceConfirmed", dict(requestId=args[0], resident=signer))
        elif action == "approve_payment":
            if not r["service"]: self.fail_with("ServiceIncomplete")
            if signer in r["approvals"]: self.fail_with("DuplicateApproval")
            if commit:
                r["approvals"].add(signer)
                emit("SettlementVault", "PaymentApproved", dict(requestId=args[0], resident=signer, approvalCount=len(r["approvals"])))
        elif action == "execute_payment":
            if not r["service"]: self.fail_with("ServiceIncomplete")
            rule = self.rule_for(r["purpose"])
            required = rule[4] if rule else 0
            if len(r["approvals"]) < required: self.fail_with("ApprovalsMissing")
            if not rule or r["recipient"].lower() not in {a.lower() for a in rule[2]}: self.fail_with("UnregisteredRecipient")
            period = self.period_of(s)
            if r["amount"] > rule[3] - s["paid"].get((r["purpose"], period), 0): self.fail_with("MonthlyLimit")
            if r["amount"] > s["parking"]: self.fail_with("InsufficientBalance")
            if r["amount"] > s["wholesale"]: self.fail_with("InsufficientWholesale")
            if commit:
                r["paid"] = True
                s["paid"][r["purpose"], period] = s["paid"].get((r["purpose"], period), 0) + r["amount"]
                s["parking"] -= r["amount"]
                s["payee"] += r["amount"]
                s["wholesale"] -= r["amount"]
                emit("MockDepositToken", "Transfer", {"from": self.addresses["SettlementVault"], "to": "0x" + "0"*40, "value": r["amount"]})
                emit("MockWholesaleCBDC", "Transfer", {"from": self.roles["bankA"], "to": self.roles["bankB"], "value": r["amount"]})
                emit("MockDepositTokenB", "Transfer", {"from": "0x" + "0"*40, "to": r["recipient"], "value": r["amount"]})
                emit("InterbankSettlement", "InterbankSettled", dict(payerBank=self.roles["bankA"], payeeBank=self.roles["bankB"], payer=self.addresses["SettlementVault"], payee=r["recipient"], amount=r["amount"]))
                emit("SettlementVault", "PaymentExecuted", dict(requestId=args[0], recipient=r["recipient"], amount=r["amount"], payerBank=self.roles["bankA"], payeeBank=self.roles["bankB"], purpose=r["purpose"], period=period, policyId=s["active"]))
        return None

    def make_request(self, method, params):
        if method == "eth_getBlockByNumber":
            response = super().make_request(method, params)
            block = response["result"]
            block["timestamp"] = hex(self.block_timestamp(int(block["number"], 16)))
            return response
        if method != "eth_call": return super().make_request(method, params)
        tx, block = params
        contract = next(n.split(" (")[0] for n, a in self.addresses.items() if a.lower() == tx["to"].lower())
        if tx["to"].lower() == self.addresses["MockDepositTokenB"].lower(): contract = "MockDepositTokenB"
        data = tx.get("data", tx.get("input"))
        item = self.selectors["MockDepositToken" if contract == "MockDepositTokenB" else contract, data[:10]]
        args = decode([abi_type(i) for i in item["inputs"]], bytes.fromhex(data[10:]))
        self.at = None if block == "latest" else int(block, 16)
        try:
            actions = {"submitSettlement": "submit_settlement", "convertSettlement": "convert_settlement", "propose": "propose_policy", "vote": "vote", "close": "close_proposal", "requestPayment": "request_payment", "confirmService": "confirm_service", "approvePayment": "approve_payment", "executePayment": "execute_payment"}
            value = self.perform(actions[item["name"]], args, tx["from"]) if item["name"] in actions else self.value(contract, item["name"], args)
            self.calls.append((contract, item["name"], args, block))
            result = Web3.to_hex(encode([abi_type(i) for i in item["outputs"]], [] if not item["outputs"] else [value] if len(item["outputs"]) == 1 else list(value)))
            return {"jsonrpc": "2.0", "id": 1, "result": result}
        finally: self.at = None

    def block_timestamp(self, number):
        return self.timestamp + number


class WorkflowGateway(Web3ChainGateway):
    def __init__(self):
        self.rpc = WorkflowRPC()
        super().__init__(Settings(chain_rpc_url="http://synthetic", chain_deployment_file=MANIFEST,
                                 transaction_encryption_key=Fernet.generate_key().decode(), chain_confirmations=1), Web3(self.rpc))
        self.sign_count = 0
        self.signed = {}
        self.timeout_once = False
        self.revert_once = None
        self.hidden_receipt = False

    def assert_ready(self): pass
    def assert_writes_enabled(self): pass
    def resolve_signer(self, role):
        address = self.registry.roles[role]
        if role.startswith("owner") and not self.contracts["BuildingGovernance"].functions.owners(address).call():
            raise SignerMisconfigured("owner is not registered")
        return address, "synthetic-key-never-used"
    def pending_nonce(self, signer): return 0
    def latest_nonce(self, signer): return 0
    def sign_action(self, job, **kwargs):
        function = self.action_function(job, kwargs.get("settlement"))
        self.sign_count += 1
        raw = b"phase4-test-only:" + job.id.bytes + int(kwargs["nonce"]).to_bytes(8, "big")
        tx_hash = bytes(Web3.keccak(raw))
        self.signed[tx_hash] = (job.action, function.args, kwargs["signer_address"])
        return SignedTransaction(raw, tx_hash, kwargs["nonce"])
    def send_raw_transaction(self, raw, expected_hash):
        assert raw.startswith(b"phase4-test-only:")
        if self.timeout_once:
            self.timeout_once = False
            raise ChainUnavailable("synthetic timeout before acceptance")
        label = Web3.to_hex(expected_hash)
        if label in self.rpc.receipts: return
        action, args, signer = self.signed[expected_hash]
        start = len(self.rpc.logs)
        failure = self.revert_once
        self.revert_once = None
        if failure is None:
            self.rpc.perform(action, args, signer, commit=True, label=label)
        self.rpc.mine()
        logs = self.rpc.logs[start:]
        # ReadRPC.event hashes its label; attach the actual synthetic signed hash.
        for log in logs: log["transactionHash"] = label
        self.rpc.receipts[label] = dict(status=hex(0 if failure else 1), blockNumber=hex(self.rpc.head), blockHash=self.rpc.block_hash(self.rpc.head), transactionHash=label, transactionIndex="0x0", gasUsed="0x5208", cumulativeGasUsed="0x5208", logs=logs, failure=failure)
    def get_transaction(self, tx_hash):
        return {"hash": Web3.to_hex(tx_hash)} if Web3.to_hex(tx_hash) in self.rpc.receipts else None
    def get_receipt(self, tx_hash):
        return None if self.hidden_receipt else super().get_receipt(tx_hash)
    def _decode_receipt_revert(self, tx_hash, number):
        name = self.rpc.receipts[Web3.to_hex(tx_hash)]["failure"]
        return bytes(Web3.keccak(text=f"{name}()")[:4]), name


class LocalSession:
    """Test-only facade. SQLite does not verify PostgreSQL locks."""
    def __init__(self, session): self.session = session
    def __getattr__(self, name): return getattr(self.session, name)
    def get_bind(self): return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))
    def __enter__(self): self.session.__enter__(); return self
    def __exit__(self, *args): return self.session.__exit__(*args)


class LocalService(TransactionService):
    def _lock_nonce_state(self, session, job, signer):
        state = session.get(SignerNonceState, (job.chain_id, signer))
        if state is None:
            state = SignerNonceState(chain_id=job.chain_id, signer_address=signer, next_nonce=0)
            session.add(state)
            session.flush()
        return state


def application(factory, monkeypatch, *, postgres=False):
    gateway = WorkflowGateway()
    if not postgres: monkeypatch.setattr("app.main.TransactionService", LocalService)
    app = create_app(Settings(), ledger_reader=gateway, session_factory=factory if postgres else lambda: LocalSession(factory()))
    return app, gateway


def login(app, role):
    app.dependency_overrides[get_principal] = lambda: Principal(user_id=f"user-{role}", roles={Role(role)}, building_ids={"building-1"})


def action(client, app, role, name, payload, key=None):
    from uuid import uuid4
    login(app, role)
    created = client.post(f"/v1/actions/{name}", headers={"Idempotency-Key": key or str(uuid4())}, json={"building_id": "building-1", "payload": payload})
    assert created.status_code == 202, created.text
    sent = client.post(f"/v1/jobs/{created.json()['id']}/dispatch")
    assert sent.status_code == 200, sent.text
    return sent.json()


def propose(client, app, gateway, *, limit=80000, required=2, recipient=None):
    return action(client, app, "representative", "propose_policy", dict(rules=[dict(purpose=Web3.to_hex(PURPOSE), scope=Web3.to_hex(SCOPE), recipients=[recipient or gateway.registry.roles["vendor"]], limit=limit, approvalsRequired=required)], mode=1, opening_terms=Web3.to_hex(bytes(32))))


def activate(client, app, gateway, **kwargs):
    created = propose(client, app, gateway, **kwargs)
    pid = int(created["proposal_id"])
    for owner in range(1, 8): action(client, app, f"owner{owner}", "vote", {"proposal_id": pid, "support": owner <= 6})
    gateway.rpc.advance(gateway.rpc.state["proposals"][pid]["deadline"])
    action(client, app, "operator", "close_proposal", {"proposal_id": pid})
    return created


def request_payment(client, app, gateway, amount=80000, **kwargs):
    return action(client, app, "representative", "request_payment", dict(amount=amount, recipient=gateway.registry.roles["vendor"], purpose=Web3.to_hex(PURPOSE), source=0), **kwargs)


def ready(client, app, rid):
    action(client, app, "owner1", "confirm_service", {"request_id": rid})
    action(client, app, "owner1", "approve_payment", {"request_id": rid})
    action(client, app, "owner2", "approve_payment", {"request_id": rid})
