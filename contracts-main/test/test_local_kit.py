"""Offline regression checks for the deployment helper; no RPC or stored test keys."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import secrets
import stat
import sys
import tempfile
import unittest
import unicodedata
import urllib.error
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("local_kit", Path(__file__).parents[1] / "tools/local_kit.py")
kit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(kit)

EXPECTED_ROLES = (
    'deployer centralBank bankH bankA bankB bankC bankD platform representative operator vendor district '
    'paintingVendor lightingVendor rentalVendor building2 building3 owner1 owner2 owner3 owner4 owner5 owner6 owner7 owner8'
).split()
EXPECTED_CONTRACTS = [
    'DemoClock', 'MockWholesaleCBDC', 'MockDepositToken (은행 H)', 'MockDepositToken (은행 A)',
    'MockDepositToken (은행 B)', 'MockDepositToken (은행 C)', 'MockDepositToken (은행 D)', 'InterbankSettlement',
    'BuildingGovernance', 'SettlementVault', 'VoucherIssuer',
]
OLD_ROLES = set(EXPECTED_ROLES) - {'bankB', 'lightingVendor'}
OLD_CONTRACTS = set(EXPECTED_CONTRACTS) - {'MockDepositToken (은행 B)'}


class LocalKitTest(unittest.TestCase):
    def wallets(self, roles=EXPECTED_ROLES):
        return {role: {"address": "0x" + format(i + 1, "040x"),
                       "private_key": "0x" + secrets.token_hex(32)}
                for i, role in enumerate(roles)}

    def contracts(self, names=EXPECTED_CONTRACTS):
        return {name: "0x" + format(100 + i, "040x") for i, name in enumerate(names)}

    def test_all_script_inputs_have_exactly_one_source(self):
        config = kit.settings()
        wallets, contracts = self.wallets(), self.contracts()
        env = kit.environment(wallets, 31337, contracts)
        self.assertEqual(set(env), kit.required_inputs())
        self.assertEqual(len(env), 84)
        self.assertEqual(env["BANK_B"], wallets["bankB"]["address"])
        self.assertEqual(env["LIGHTING_VENDOR"], wallets["lightingVendor"]["address"])
        self.assertEqual(env["TOKEN_B_ADDRESS"], contracts["MockDepositToken (은행 B)"])
        self.assertEqual(env["RETURN_WALLET"], env["DISTRICT"])
        self.assertEqual(len(config), 58)
        source = (kit.ROOT / "test/Scripts.t.sol").read_text()
        self.assertIn('vm.readFile("config/local-kit.json")', source)
        self.assertIn('vm.parseJsonString', source)
        self.assertEqual(env["OWNERS"].count(","), 7)

    def test_each_support_program_has_one_distinct_scope(self):
        config = kit.settings()
        for name, scope in (("OPERATING_SCOPES", "parking-maintenance"), ("INCENTIVE_SCOPES", "parking-lighting")):
            self.assertEqual(config[name], "0x" + scope.encode().ljust(32, b"\0").hex())
        self.assertEqual(config["OPERATING_SCOPES"], config["PAINTING_SCOPE"])
        self.assertEqual(config["INCENTIVE_SCOPES"], config["LIGHTING_SCOPE"])

    def test_keys_are_private_reused_and_never_printed(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "roles.json"
            wallets = self.wallets()
            with patch.object(kit, "command", return_value=json.dumps(list(wallets.values()))):
                stream = io.StringIO()
                with contextlib.redirect_stdout(stream):
                    created = kit.keys(path)
                self.assertEqual(created, wallets)
            with patch.object(kit, "command", side_effect=lambda *a, **kw: next(
                    w["address"] for w in wallets.values() if w["private_key"] == a[0][-1])):
                self.assertEqual(kit.keys(path), wallets)
            if os.name == "posix":
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            for wallet in wallets.values():
                self.assertNotIn(wallet["private_key"], stream.getvalue())

    def test_real_cast_keys_and_forge_signer_arguments(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "roles.json"
            stdout = kit.command([sys.executable, str(kit.ROOT / "tools/local_kit.py"),
                                  "keys", "--keys", str(path)])
            wallets = json.loads(path.read_text())
            self.assertEqual(json.loads(stdout), {r: w["address"] for r, w in wallets.items()})
            for wallet in wallets.values():
                self.assertNotIn(wallet["private_key"], stdout)
            before = path.read_bytes()
            self.assertEqual(kit.keys(path), wallets)
            self.assertEqual(path.read_bytes(), before)
            offline_env = {k: v for k, v in os.environ.items()
                           if k not in {"ETH_RPC_URL", "FOUNDRY_ETH_RPC_URL", "FOUNDRY_FORK_URL"}}
            output = kit.command(["forge", "script", "script/Deploy.s.sol:Deploy", "--offline",
                                  *kit.signers(wallets)],
                                 env={**offline_env, **kit.environment(wallets, 31337)})
            self.assertIn("Script ran successfully", output)
            self.assertNotIn("private_key", output)
            for wallet in wallets.values():
                self.assertNotIn(wallet["private_key"], output)

    def test_tracked_or_unignored_key_path_is_refused_before_write(self):
        for path in (kit.ROOT / "README.md", kit.ROOT / "unignored-roles.json"):
            with self.subTest(path=path), self.assertRaises(RuntimeError):
                kit.keys(path)
        self.assertFalse((kit.ROOT / "unignored-roles.json").exists())

    def test_key_address_mismatch_is_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "roles.json"
            path.write_text(json.dumps(self.wallets()))
            with patch.object(kit, "command", return_value="0x" + "f" * 40):
                with self.assertRaises(RuntimeError):
                    kit.keys(path)

    def test_old_key_file_is_refused_before_deriving_addresses(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "roles.json"
            path.write_text(json.dumps(self.wallets(sorted(OLD_ROLES))))
            with patch.object(kit, "command") as command:
                with self.assertRaisesRegex(RuntimeError, "invalid role key file"):
                    kit.keys(path)
            command.assert_not_called()

    def test_result_schema_rejects_missing_duplicate_and_bad_addresses(self):
        wallets = self.wallets()
        contracts = self.contracts()
        result = kit.deployment("local", 31337, contracts, wallets)
        self.assertEqual(set(result), {"network", "chainId", "contracts", "roles"})
        self.assertEqual(result["roles"], {role: wallets[role]["address"] for role in EXPECTED_ROLES})
        self.assertEqual(result["contracts"], contracts)
        for broken in ({}, dict.fromkeys(contracts, "0x" + "1" * 40),
                       {**contracts, "DemoClock": "invalid"}):
            with self.assertRaises(RuntimeError):
                kit.deployment("local", 31337, broken, wallets)

    def test_scenario_rejects_old_deployment_keys_before_checking_clock(self):
        wallets = self.wallets()
        current = {"network": "local", "chainId": 31337, "contracts": self.contracts(),
                   "roles": {role: w["address"] for role, w in wallets.items()}}
        old_roles = {role: w["address"] for role, w in self.wallets(sorted(OLD_ROLES)).items()}
        old_contracts = self.contracts(sorted(OLD_CONTRACTS))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "old.json"
            argv = ["local_kit.py", "scenario", "--deployment", str(path), "--rpc-url", "http://unused"]
            with patch.object(sys, "argv", argv), patch.object(kit, "keys", return_value=wallets), \
                    patch.object(kit, "rpc_client", return_value=lambda *_: hex(31337)), \
                    patch.object(kit, "command") as command:
                for changes, reason in (
                    ({"contracts": old_contracts, "roles": old_roles}, "invalid deployment result"),
                    ({"contracts": old_contracts}, "invalid deployment result"),
                    ({"roles": old_roles}, "deployment chain or roles do not match RPC/key file"),
                ):
                    with self.subTest(keys=list(changes)):
                        path.write_text(json.dumps({**current, **changes}))
                        with self.assertRaisesRegex(RuntimeError, reason):
                            kit.main()
            command.assert_not_called()

    def test_broadcast_uses_creations_not_contract_call_addresses(self):
        contracts = self.contracts()
        txs = [{"transactionType": "CREATE", "contractName": name.split(" (")[0],
                "contractAddress": address} for name, address in contracts.items()]
        txs.append({"transactionType": "CALL", "contractName": "DemoClock",
                    "contractAddress": "0x" + "f" * 40})
        self.assertEqual(kit.created_contracts({"transactions": txs}), contracts)
        txs.append({"transactionType": "CREATE", "contractName": "MockDepositToken",
                    "contractAddress": "0x" + "e" * 40})
        with self.assertRaises(RuntimeError):
            kit.created_contracts({"transactions": txs})

    def test_funding_skips_sufficient_balance_and_delays_transfers(self):
        wallets = self.wallets()
        args = type("Args", (), {"balance_wei": 100, "local": False, "interval": 2.0})()
        rpc = lambda method, params: "0x64" if method == "eth_getBalance" else None
        with patch.object(kit, "transfer") as transfer, patch.object(kit.time, "sleep") as sleep:
            kit.fund(args, wallets, rpc)
            transfer.assert_not_called()
            sleep.assert_not_called()
        with patch.object(kit, "transfer") as transfer, patch.object(kit.time, "sleep") as sleep:
            kit.fund(args, wallets, lambda method, params:
                     "0x64" if params[0] == wallets["deployer"]["address"] else "0x0")
            self.assertEqual(transfer.call_count, len(wallets) - 1)
            self.assertEqual(sleep.call_count, len(wallets) - 1)

    def test_local_funding_uses_balance_rpc(self):
        args = type("Args", (), {"balance_wei": 100, "local": True})()
        calls = []
        def rpc(method, params):
            calls.append((method, params))
            return "0x0"
        wallets = self.wallets()
        with patch.object(kit, "transfer") as transfer:
            kit.fund(args, wallets, rpc)
            transfer.assert_not_called()
        self.assertEqual(sum(m == "anvil_setBalance" for m, _ in calls), len(wallets))

    def test_rpc_retries_and_receipt_failures(self):
        with patch.object(kit.urllib.request, "urlopen", side_effect=OSError), \
                patch.object(kit.time, "sleep") as sleep:
            with self.assertRaises(RuntimeError):
                kit.rpc_client("http://unused", 2, 0)("eth_chainId", [])
            self.assertEqual(sleep.call_count, 2)
        with self.assertRaises(RuntimeError):
            kit.wait_receipt(lambda *a: {"status": "0x0"}, "hash")

    def test_rpc_failure_cases_report_each_attempt(self):
        url = "https://rpc.invalid/fake-credential"
        cases = [
            ("403", urllib.error.HTTPError(url, 403, "Forbidden", {}, None), "HTTP 403 Forbidden"),
            ("429", urllib.error.HTTPError(url, 429, "Too Many Requests", {}, None),
             "HTTP 429 Too Many Requests"),
            ("500", urllib.error.HTTPError(url, 500, "Internal Server Error", {}, None),
             "HTTP 500 Internal Server Error"),
            ("connection", urllib.error.URLError(ConnectionRefusedError(url)),
             "URLError (ConnectionRefusedError)"),
            ("timeout", TimeoutError(url), "TimeoutError"),
            ("invalid JSON", "not JSON " + url, "JSONDecodeError"),
            ("missing result", json.dumps({"extra": url}), "KeyError"),
            ("JSON-RPC", json.dumps({"error": {"code": -32000, "message": "unavailable"},
                                     "extra": url}),
             "JSON-RPC error code=-32000 message=unavailable"),
            ("URL reason text", urllib.error.URLError(url), "URLError"),
            ("OS error", OSError(url), "OSError"),
            ("value error", ValueError(url), "ValueError"),
            ("error in list", '["error"]', "JSON-RPC error"),
            ("error in string", '"error"', "JSON-RPC error"),
        ]
        for name, response, reason in cases:
            with self.subTest(case=name):
                stream = io.StringIO()
                with patch.object(kit.urllib.request, "urlopen", side_effect=lambda *a, **kw:
                                  self.rpc_response(response)) as urlopen, \
                        patch.object(kit.time, "sleep") as sleep, contextlib.redirect_stderr(stream):
                    with self.assertRaises(RuntimeError) as failure:
                        kit.rpc_client(url, 2, 2.5)("eth_chainId", ["request-only-marker"])
                lines = stream.getvalue().splitlines()
                self.assertEqual(len(lines), 3)
                for attempt, line in enumerate(lines, 1):
                    self.assertEqual(line, f"RPC eth_chainId attempt {attempt}/3 failed: {reason}")
                self.assertEqual(str(failure.exception), f"RPC eth_chainId failed after retries: {reason}")
                self.assertNotIn(url, stream.getvalue() + str(failure.exception))
                self.assertNotIn("request-only-marker", stream.getvalue() + str(failure.exception))
                self.assertEqual(urlopen.call_count, 3)
                self.assertEqual([call.args for call in sleep.call_args_list], [(2.5,), (5.0,)])
                for call in urlopen.call_args_list:
                    request = call.args[0]
                    self.assertEqual(request.get_header("User-agent"), "local-kit/1.0")
                    self.assertEqual(request.get_header("Content-type"), "application/json")
                    self.assertEqual(call.kwargs, {"timeout": 30})

    @staticmethod
    def rpc_response(response):
        if isinstance(response, BaseException):
            raise response
        return io.StringIO(response)

    def test_rpc_success_and_null_result_are_silent(self):
        for result in ("0x1", None):
            for failures in (0, 1):
                with self.subTest(result=result, failures=failures):
                    stream = io.StringIO()
                    responses = [OSError("connection lost")] * failures + [json.dumps({"result": result})]
                    with patch.object(kit.urllib.request, "urlopen", side_effect=lambda *a, **kw:
                                      self.rpc_response(responses.pop(0))) as urlopen, \
                            patch.object(kit.time, "sleep") as sleep, contextlib.redirect_stderr(stream):
                        self.assertEqual(kit.rpc_client("https://rpc.invalid", 2, 2.5)("eth_chainId", []),
                                         result)
                    self.assertEqual(len(stream.getvalue().splitlines()), failures)
                    if failures:
                        self.assertEqual(stream.getvalue(), "RPC eth_chainId attempt 1/3 failed: OSError\n")
                    self.assertEqual(urlopen.call_count, failures + 1)
                    self.assertEqual([call.args for call in sleep.call_args_list], [(2.5,)] * failures)
                    for call in urlopen.call_args_list:
                        self.assertEqual(call.args[0].get_header("User-agent"), "local-kit/1.0")

    def test_rpc_external_error_fragments_are_sanitized(self):
        url = "https://rpc.invalid/fake-credential"
        noisy = url + "\r\n\t\x00\x1b\x7f\x85\u2028\u2029" + "x" * 200 + "tail-marker"
        clean = ("[redacted]" + "x" * 200)[:120]
        cases = [
            (urllib.error.HTTPError(url, 403, noisy, {}, None), f"HTTP 403 {clean}"),
            ({"code": -32000, "message": noisy}, f"JSON-RPC error code=-32000 message={clean}"),
            ({"code": noisy, "message": noisy}, f"JSON-RPC error code={clean} message={clean}"),
            ({"code": {"value": url, "padding": "y" * 200}, "message": "busy"},
             "JSON-RPC error code=" + str({"value": "[redacted]", "padding": "y" * 200})[:120]
             + " message=busy"),
            ({"code": [url, "z" * 200], "message": {"value": url}},
             "JSON-RPC error code=" + str(["[redacted]", "z" * 200])[:120]
             + " message={'value': '[redacted]'}"),
            ({"message": "busy"}, "JSON-RPC error message=busy"),
            ({"code": -32000}, "JSON-RPC error code=-32000"),
            ({}, "JSON-RPC error"),
            (noisy, "JSON-RPC error"),
            (None, "JSON-RPC error"),
        ]
        for error, reason in cases:
            with self.subTest(error_type=type(error).__name__, reason=reason):
                response = error if isinstance(error, BaseException) else json.dumps(
                    {"error": error, "result": "ignored", "extra": "response-only-marker"})
                stream = io.StringIO()
                with patch.object(kit.urllib.request, "urlopen", side_effect=lambda *a, **kw:
                                  self.rpc_response(response)) as urlopen, \
                        patch.object(kit.time, "sleep") as sleep, contextlib.redirect_stderr(stream):
                    with self.assertRaises(RuntimeError) as failure:
                        kit.rpc_client(url, 1, 0)("eth_chainId", ["request-only-marker"])
                self.assertEqual(stream.getvalue().splitlines(), [
                    f"RPC eth_chainId attempt {attempt}/2 failed: {reason}" for attempt in (1, 2)])
                self.assertEqual(str(failure.exception), f"RPC eth_chainId failed after retries: {reason}")
                output = stream.getvalue() + str(failure.exception)
                for forbidden in (url, "tail-marker", "request-only-marker", "response-only-marker"):
                    self.assertNotIn(forbidden, output)
                self.assertFalse(any(unicodedata.category(ch).startswith("C") or ch in "\u2028\u2029"
                                     for ch in output.replace("\n", "")))
                self.assertEqual(urlopen.call_count, 2)
                sleep.assert_called_once_with(0)

    def test_rpc_non_object_body_type_errors_propagate(self):
        for body in ("null", "42", '"text"', "[]"):
            with self.subTest(body=body):
                stream = io.StringIO()
                with patch.object(kit.urllib.request, "urlopen", side_effect=lambda *a, **kw:
                                  io.StringIO(body)) as urlopen, \
                        patch.object(kit.time, "sleep") as sleep, contextlib.redirect_stderr(stream):
                    with self.assertRaises(TypeError):
                        kit.rpc_client("https://rpc.invalid", 2, 2.5)("eth_chainId", [])
                urlopen.assert_called_once()
                sleep.assert_not_called()
                self.assertEqual(stream.getvalue(), "")

    def test_rpc_zero_retries_has_one_attempt_and_no_sleep(self):
        stream = io.StringIO()
        with patch.object(kit.urllib.request, "urlopen", side_effect=OSError) as urlopen, \
                patch.object(kit.time, "sleep") as sleep, contextlib.redirect_stderr(stream):
            with self.assertRaises(RuntimeError):
                kit.rpc_client("https://rpc.invalid", 0, 2.5)("eth_chainId", [])
        urlopen.assert_called_once()
        sleep.assert_not_called()
        self.assertEqual(stream.getvalue(), "RPC eth_chainId attempt 1/1 failed: OSError\n")

    def test_transfer_retries_same_signed_transaction_then_checks_receipt(self):
        args = type("Args", (), {"rpc_url": "https://rpc.invalid/fake-credential"})()
        raw, tx = secrets.token_hex(50), secrets.token_hex(32)
        requests = []
        def urlopen(request, timeout):
            requests.append(json.loads(request.data))
            self.assertEqual(timeout, 30)
            self.assertEqual(request.get_header("User-agent"), "local-kit/1.0")
            if requests[-1]["method"] == "eth_sendRawTransaction":
                raise urllib.error.URLError(TimeoutError("response lost"))
            return io.StringIO(json.dumps({"result": {"status": "0x1"}}))
        stream = io.StringIO()
        with patch.object(kit, "command", side_effect=[raw, tx]), \
                patch.object(kit.urllib.request, "urlopen", side_effect=urlopen), \
                patch.object(kit.time, "sleep") as sleep, contextlib.redirect_stderr(stream):
            kit.transfer(args, self.wallets()["deployer"], "address", 100,
                         kit.rpc_client(args.rpc_url, 2, 2.5))
        self.assertEqual(requests[:3], [dict(jsonrpc="2.0", id=1, method="eth_sendRawTransaction",
                                           params=[raw])] * 3)
        self.assertEqual(requests[3:], [dict(jsonrpc="2.0", id=1, method="eth_getTransactionReceipt",
                                           params=[tx])])
        self.assertEqual([call.args for call in sleep.call_args_list], [(2.5,), (5.0,)])
        self.assertEqual(stream.getvalue().splitlines(), [
            f"RPC eth_sendRawTransaction attempt {attempt}/3 failed: URLError (TimeoutError)"
            for attempt in (1, 2, 3)] + ["funding response unavailable; checking receipt"])
        for forbidden in (args.rpc_url, raw, tx):
            self.assertNotIn(forbidden, stream.getvalue())

    def test_abi_export_recreates_all_seven_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            names = {name.split(" (")[0] for name in kit.CONTRACTS}
            for name in names:
                artifact = root / "out" / (name + ".sol") / (name + ".json")
                artifact.parent.mkdir(parents=True)
                artifact.write_text(json.dumps({"abi": [{"type": "constructor", "inputs": []}]}))
            with patch.object(kit, "ROOT", root), patch.object(kit, "command"):
                kit.export_abi()
            self.assertEqual(len(list((root / "abi").glob("*.json"))), 7)
            for name in names:
                self.assertEqual(json.loads((root / "abi" / (name + ".json")).read_text()),
                                 [{"type": "constructor", "inputs": []}])

    def test_funding_receipt_check_after_lost_send_response(self):
        args = type("Args", (), {"rpc_url": "http://unused"})()
        wallet = self.wallets()["deployer"]
        raw, tx = secrets.token_hex(50), secrets.token_hex(32)
        calls = []
        def rpc(method, params):
            calls.append((method, params))
            if method == "eth_sendRawTransaction":
                raise RuntimeError("response lost")
            return {"status": "0x1"}
        with patch.object(kit, "command", side_effect=[raw, tx]):
            kit.transfer(args, wallet, "address", 100, rpc)
        self.assertEqual(calls, [("eth_sendRawTransaction", [raw]),
                                 ("eth_getTransactionReceipt", [tx])])

    def test_final_state_mismatch_fails(self):
        c = self.contracts()
        result = kit.deployment("local", 31337, c, self.wallets())
        r, vault = result["roles"], c["SettlementVault"]
        balance = "balanceOf(address)(uint256)"
        voucher = "voucherBalance(address,uint8)(uint256)"
        issuer, wholesale = c["VoucherIssuer"], c["MockWholesaleCBDC"]
        expected = {
            (c["MockDepositToken (은행 H)"], balance, vault): 13120,
            (c["MockDepositToken (은행 A)"], balance, r["district"]): 520000,
            (c["MockDepositToken (은행 A)"], balance, issuer): 360000,
            (c["MockDepositToken (은행 B)"], balance, r["vendor"]): 0,
            (c["MockDepositToken (은행 B)"], "depositBalance(address)(uint256)", r["vendor"]): 80000,
            (c["MockDepositToken (은행 C)"], balance, r["paintingVendor"]): 100000,
            (c["MockDepositToken (은행 D)"], balance, r["lightingVendor"]): 20000,
            (wholesale, balance, r["bankH"]): 420000,
            (wholesale, balance, r["bankA"]): 380000,
            (wholesale, balance, r["bankB"]): 80000,
            (wholesale, balance, r["bankC"]): 100000,
            (wholesale, balance, r["bankD"]): 20000,
            (issuer, voucher, vault, "0"): 0,
            (issuer, voucher, vault, "1"): 0,
            (issuer, "cumulativeSpent(uint8)(uint256)", "0"): 100000,
            (issuer, "cumulativeSpent(uint8)(uint256)", "1"): 20000,
            (issuer, "cumulativeReturned(uint8)(uint256)", "1"): 20000,
            (c["DemoClock"], "timestamp()(uint256)"): 1798761600,
        }
        def cast_call(args):
            self.assertEqual(args[:2], ["cast", "call"])
            self.assertEqual(args[-2:], ["--rpc-url", "http://unused"])
            return str(expected[tuple(args[2:-2])])

        stream = io.StringIO()
        with patch.object(kit, "command", side_effect=cast_call) as command, \
                contextlib.redirect_stdout(stream):
            kit.verify(result, "http://unused")
        queries = [tuple(call.args[0][2:-2]) for call in command.call_args_list]
        self.assertCountEqual(queries, expected.keys())
        self.assertEqual(stream.getvalue(), f"final state: {len(expected)} checks passed\n")
        with patch.object(kit, "command", return_value="1"):
            with self.assertRaises(RuntimeError):
                kit.verify(result, "http://unused")

    def test_command_failure_does_not_echo_secrets(self):
        import subprocess
        secret = secrets.token_hex(32)
        with patch.object(kit.subprocess, "run", side_effect=subprocess.CalledProcessError(
                1, ["cast", secret], output=secret, stderr=secret)):
            with self.assertRaises(RuntimeError) as failure:
                kit.command(["cast", secret])
        self.assertNotIn(secret, str(failure.exception))
