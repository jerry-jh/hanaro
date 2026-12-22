#!/usr/bin/env python3
"""Measure the integration deployment through a loopback backend, using GET only."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep

import httpx
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
os.environ["PYTHON_DOTENV_DISABLED"] = "1"

from app.config import Settings  # noqa: E402
from app.database import Base, make_engine, make_session_factory  # noqa: E402
from app.main import create_app  # noqa: E402

BUILDING = "/v1/buildings/building-1"
LIMIT = 20
SCREENS = {
    "/district": ("district", ("/v1/buildings", f"{BUILDING}/support", f"{BUILDING}/claims", f"{BUILDING}/grant-activity")),
    "/miyuol": ("platform", (f"{BUILDING}/settlements",)),
    "/bank-h": ("bankH", (f"{BUILDING}/requests", "/v1/banks/accounts", "/v1/banks/bankH/transactions",
                            "/v1/banks/bankH/customers", "/v1/banks/bankH/activity",
                            "/v1/ledger/building-1?include_activity=true&limit=100", f"{BUILDING}/audit")),
    "/bank-a": ("bankA", ("/v1/banks/bankA/transactions", "/v1/banks/bankA/customers", "/v1/banks/bankA/activity")),
    "/bok": ("centralBank", ("/v1/interbank",)),
    "/bank-b": ("bankB", ("/v1/banks/bankB/transactions",)),
    "/vendor": ("vendor", ("/v1/vendors",)),
    "/operator": ("operator", ("/v1/actions", "/v1/demo/live-writes", "/v1/demo/clock", f"{BUILDING}/policy")),
    "/?resident=102": ("owner1", (f"{BUILDING}/residents/102", "/v1/ledger/building-1?view=public")),
    "/?resident=103": ("owner2", (f"{BUILDING}/residents/103",)),
    "/?resident=104": ("owner3", (f"{BUILDING}/residents/104",)),
}


def summarize(data):
    values = {key: data[key] for key in (
        "source", "block_number", "period", "demo_period", "timestamp", "owner_count", "active_policy_id",
        "chain_writes_enabled", "building_parking_balance", "vendor_balance", "balances", "resident",
        "maintenance_fee", "payable_amount", "unallocated_budget", "unsupported",
    ) if key in data}
    for key in ("items", "entries", "actions", "proposals"):
        if key in data:
            values[key + "_count"] = len(data[key])
    if items := data.get("items"):
        values["first_item"] = {key: value for key, value in items[0].items() if key != "record"}
        if "customer_role" in items[0]:
            values["customers"] = [
                {key: item[key] for key in ("address", "bank_role", "token_address", "building_id", "customer_role", "balance")}
                for item in items
            ]
            values["total_customer_balance"] = sum(item["balance"] for item in items)
    if "event_window" in data and "entries" in data:
        values["entries"] = [
            {key: entry[key] for key in ("action", "proof_status", "job_status", "source", "tx_hash", "block_number", "reason_code")}
            for entry in data["entries"]
        ]
    if "benefits" in data:
        values["household_benefit"] = data["benefits"]["total_share"]
    if "activity" in data:
        values["activity"] = {key: value for key, value in data["activity"].items() if key != "entries"}
    return values


def sample(client, path, token, deadline):
    started = monotonic()
    try:
        response = client.get(path, headers={"Authorization": f"Bearer {token}"} if token else {})
    except httpx.RequestError:
        return {"seconds": round(monotonic() - started, 3), "status": "request_failed", "within_limit": False}
    elapsed = round(monotonic() - started, 3)
    result = {"seconds": elapsed, "status": response.status_code, "within_limit": response.is_success and elapsed < deadline}
    try:
        payload = response.json()
    except ValueError:
        result.update(within_limit=False, error={"code": "NON_JSON_RESPONSE"})
        return result
    result["values" if response.is_success else "error"] = summarize(payload) if response.is_success else payload.get("error")
    return result


def measure(output):
    tokens = {role: secrets.token_urlsafe(32) for role, _ in SCREENS.values()}
    principals = {
        hashlib.sha256(token.encode()).hexdigest(): {
            "user_id": f"read-verifier-{role}", "roles": [role], "building_ids": ["building-1"],
        } for role, token in tokens.items()
    }
    deployment = ROOT / "contracts/deployments/giwa-sepolia-grant-integration.json"
    with TemporaryDirectory(prefix="hanaro-giwa-read-") as work, socket.socket() as listener:
        db_url = f"sqlite:///{work}/read.sqlite"
        engine = make_engine(db_url)
        Base.metadata.create_all(engine)
        app = create_app(Settings(database_url=db_url, chain_rpc_url="https://sepolia-rpc.giwa.io",
                                  chain_deployment_file=deployment, chain_writes_enabled=False,
                                  auth_token_hashes_json=json.dumps(principals)), session_factory=make_session_factory(engine))
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        server = uvicorn.Server(uvicorn.Config(app, log_level="critical", access_log=False))
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        port = listener.getsockname()[1]
        for _ in range(100):
            if server.started:
                break
            if not thread.is_alive():
                raise RuntimeError("loopback backend stopped before startup")
            sleep(0.05)
        else:
            raise RuntimeError("loopback backend did not start")
        rows = []

        def record(route, path, token, deadline):
            cold = sample(client, path, token, deadline)
            warm = sample(client, path, token, deadline)
            rows.append(dict(screen=route, path=path, limit_seconds=deadline, cold=cold, warm=warm))
            output.write_text(json.dumps({"deployment": deployment.name, "chain_writes_enabled": False,
                                          "database": "temporary SQLite with no production records",
                                          "cold_definition": "first request to this path on a shared fresh local process",
                                          "samples": rows}, ensure_ascii=False, indent=2) + "\n")
            print(route, path, cold["status"], cold["seconds"], warm["status"], warm["seconds"], flush=True)

        try:
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=65, trust_env=False) as client:
                for route, (role, paths) in SCREENS.items():
                    for path in paths:
                        public = "view=public" in path
                        deadline = 60 if public or "live-writes" in path else LIMIT
                        record(route, path, None if public else tokens[role], deadline)
                first = {row["path"]: row["cold"].get("values", {}).get("first_item", {}) for row in rows}
                if payment := first.get(f"{BUILDING}/requests"):
                    block = payment["creation_event"]["block_number"]
                    record("/bank-h", f"{BUILDING}/requests/{payment['request_id']}?from_block={block}&to_block={block}",
                           tokens["bankH"], LIMIT)
                if claim := first.get(f"{BUILDING}/claims"):
                    record("/district", f"{BUILDING}/claims/{claim['program']}/{claim['period']}", tokens["district"], LIMIT)
        finally:
            server.should_exit = True
            thread.join(timeout=5)
            engine.dispose()
    return all(row["cold"]["within_limit"] and row["warm"]["within_limit"] for row in rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    raise SystemExit(0 if measure(args.output) else 1)
