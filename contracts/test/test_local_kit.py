"""Offline regression checks for the deployment helper; no RPC or stored test keys."""
import contextlib
from collections import Counter
from http.client import HTTPConnection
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
from urllib.parse import urlsplit
from types import SimpleNamespace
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
    'BuildingGovernance', 'SettlementVault', 'GrantIssuer',
]
OLD_ROLES = set(EXPECTED_ROLES) - {'bankB', 'lightingVendor'}
OLD_CONTRACTS = set(EXPECTED_CONTRACTS) - {'MockDepositToken (은행 B)'}
ANVIL_KEYS = (
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
)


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
            addresses = ", ".join(w["address"] for w in wallets.values())
            with patch.object(kit, "signer_helper", return_value={"accounts": f"[{addresses}]"}):
                self.assertEqual(kit.keys(path), wallets)
            if os.name == "posix":
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            for wallet in wallets.values():
                self.assertNotIn(wallet["private_key"], stream.getvalue())

    def test_real_cast_keys_and_forge_environment_signers(self):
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
            offline_env["LOCAL_KIT_SIGNERS"] = kit.signer_env(wallets.values())["LOCAL_KIT_SIGNERS"]
            output = kit.command(["forge", "script", "script/Deploy.s.sol:Deploy", "--offline"],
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
            with patch.object(kit, "signer_helper", return_value={"accounts": "[0x" + "f" * 40 + "]"}):
                with self.assertRaises(RuntimeError):
                    kit.keys(path)

    def test_invalid_scalars_in_role_key_file_are_rejected_before_signing(self):
        cases = {"zero": 0, "curve order": kit.SECP256K1_ORDER, "above order": kit.SECP256K1_ORDER + 1}
        with tempfile.TemporaryDirectory() as directory, patch.object(kit, "signer_helper") as sign:
            path = Path(directory) / "roles.json"
            for name, key in [(name, f"0x{value:064x}") for name, value in cases.items()] + [
                ("short key", ANVIL_KEYS[0][:-1]),
            ]:
                with self.subTest(name=name):
                    wallet = {"address": "0x" + "1" * 40, "private_key": key}
                    path.write_text(json.dumps({"deployer": wallet}))
                    with self.assertRaisesRegex(RuntimeError, r"\Ainvalid role key file\Z"):
                        kit.keys(path, ["deployer"])
            sign.assert_not_called()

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
        with patch.object(kit, "signed_transaction", return_value=raw), \
                patch.object(kit, "command", return_value=tx), \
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
            for attempt in (1, 2, 3)] + ["send response unavailable; checking receipt"])
        for forbidden in (args.rpc_url, raw, tx):
            self.assertNotIn(forbidden, stream.getvalue())

    def test_abi_export_recreates_contracts_and_error_catalog(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            names = {name.split(" (")[0] for name in kit.CONTRACTS}
            (root / "src").mkdir()
            (root / "src/Errors.sol").write_text("error OtherError();\nerror FirstError();\n")
            for name in names:
                artifact = root / "out" / (name + ".sol") / (name + ".json")
                artifact.parent.mkdir(parents=True)
                artifact.write_text(json.dumps({"abi": [{"type": "constructor", "inputs": []}]}))
            with patch.object(kit, "ROOT", root), patch.object(kit, "command"):
                kit.export_abi()
            self.assertEqual(len(list((root / "abi").glob("*.json"))), 8)
            self.assertEqual(json.loads((root / "abi/Errors.json").read_text()), [
                {"name": name, "type": "error", "inputs": []} for name in ("FirstError", "OtherError")])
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
        with patch.object(kit, "signed_transaction", return_value=raw), \
                patch.object(kit, "command", return_value=tx):
            kit.transfer(args, wallet, "address", 100, rpc)
        self.assertEqual(calls, [("eth_sendRawTransaction", [raw]),
                                 ("eth_getTransactionReceipt", [tx])])

    def test_evidence_cli_uses_local_deployment_and_report_paths(self):
        wallets = self.wallets()
        result = kit.deployment("trial", 31337, self.contracts(), wallets)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "deployments" / "trial.local.json"
            path.parent.mkdir()
            path.write_text(json.dumps(result))
            argv = ["local_kit.py", "evidence", "--local", "--name", "trial",
                    "--rpc-url", "https://rpc.invalid"]
            rpc = lambda method, params: hex(31337)
            with patch.object(sys, "argv", argv), patch.object(kit, "ROOT", root), \
                    patch.object(kit, "keys", return_value=wallets), \
                    patch.object(kit, "rpc_client", return_value=rpc), patch.object(kit, "evidence") as evidence:
                kit.main()
            _, actual_wallets, actual_rpc, actual_result, report = evidence.call_args.args
            self.assertEqual((actual_wallets, actual_rpc, actual_result), (wallets, rpc, result))
            self.assertEqual(report, root / "deployments/trial-evidence.local.json")

    def test_evidence_transaction_signs_in_environment_with_explicit_gas(self):
        args = type("Args", (), {"rpc_url": "https://rpc.invalid"})()
        wallet = self.wallets()["bankA"]
        address = self.contracts()["SettlementVault"]
        data = "0x1234"
        fields = ["0x", "0x01", "0x07a120", address, "0x", data, "0x7a69", "0x", "0x"]
        signed = {"v": "28", "r": "0x000f", "s": "0x0010"}
        forge_result = {"returns": {key: {"value": value} for key, value in signed.items()}}
        with patch.object(kit, "command", side_effect=[
            "unsigned", json.dumps(fields), "digest", json.dumps(forge_result), "signed",
        ]) as command:
            self.assertEqual(kit.signed_transaction(args, wallet, address, data, nonce=0), "signed")
        build, _, _, sign, encode = command.call_args_list
        self.assertIn("--raw-unsigned", build.args[0])
        self.assertEqual(build.args[0][-6:], ["--gas-limit", "500000", "--value", "0", "--nonce", "0"])
        self.assertEqual(sign.args[0][-2:], ["sign(bytes32)", "digest"])
        self.assertEqual(sign.kwargs["env"]["LOCAL_KIT_SIGNERS"], wallet["private_key"])
        self.assertEqual(json.loads(encode.args[0][-1]), fields[:6] + ["0xf4f6", "0x0f", "0x10"])
        for call in command.call_args_list:
            self.assertNotIn(wallet["private_key"], " ".join(call.args[0]))

    def test_payment_failure_compares_previous_and_inclusion_blocks(self):
        result = kit.deployment("trial", 31337, self.contracts(), self.wallets())
        receipt = dict(transactionHash="0x123", status="0x0", blockNumber="0x21", logs=[],
                       to=result["contracts"]["SettlementVault"], **{"from": result["roles"]["bankA"]})
        route = ("A", "D", "lightingVendor")
        before = {"block": 32, "requestStatus": 1, "buildingGrants": [0, 40000]}
        after = {**before, "block": 33}
        with patch.object(kit, "precheck", return_value=kit.ZERO_SELECTOR) as check, \
                patch.object(kit, "payment_snapshot", side_effect=[before, after]) as snapshot:
            record = kit.payment_record(None, result, route, 3, receipt, 20000, "IssuanceHeld", True)
        self.assertEqual(record["precheckExecution"], {"block": 32, "selector": kit.ZERO_SELECTOR})
        self.assertEqual(check.call_args.args[-1], "0x20")
        self.assertEqual([call.args[-1] for call in snapshot.call_args_list], ["0x20", "0x21"])
        self.assertEqual(record["status"], 0)
        with patch.object(kit, "precheck", return_value=kit.ZERO_SELECTOR), \
                patch.object(kit, "payment_snapshot", side_effect=[before, {**after, "requestStatus": 2}]):
            with self.assertRaisesRegex(RuntimeError, "state changed on revert"):
                kit.payment_record(None, result, route, 3, receipt, 20000, "IssuanceHeld", True)

    def test_unregistered_request_uses_historical_request_precheck_and_checks_request_count(self):
        result = kit.deployment("trial", 31337, self.contracts(), self.wallets())
        vault = result["contracts"]["SettlementVault"]
        roles = result["roles"]
        receipt = {"transactionHash": "0x123", "status": "0x0", "blockNumber": "0x21", "logs": [],
                   "to": vault, "from": roles["representative"], "gasUsed": "0x5555"}
        purpose = kit.settings()["PURPOSE"]
        route = ("H", None, "operator")
        before = {"block": 32, "nextRequestId": 6}
        after = {**before, "block": 33}
        with patch.object(kit, "read_at", return_value="0x12345678" + "0" * 56) as read, \
                patch.object(kit, "command", return_value="0x12345678"), \
                patch.object(kit, "payment_snapshot", side_effect=[before, after]) as snapshot:
            record = kit.unregistered_record(None, result, route, receipt, 80000, purpose)
        self.assertIsNone(record["requestId"])
        self.assertEqual(record["precheckRequest"], {"block": 32, "selector": "0x12345678"})
        self.assertEqual(read.call_args.args[3:], ((roles["representative"], 80000, roles["operator"], purpose, 0),
                                                   "0x20"))
        self.assertEqual([call.args[-1] for call in snapshot.call_args_list], ["0x20", "0x21"])
        with patch.object(kit, "read_at", return_value="0x12345678" + "0" * 56), \
                patch.object(kit, "command", return_value="0x12345678"), \
                patch.object(kit, "payment_snapshot", side_effect=[before, {**after, "nextRequestId": 7}]):
            with self.assertRaisesRegex(RuntimeError, "state changed on revert"):
                kit.unregistered_record(None, result, route, receipt, 80000, purpose)

    def test_trace_requires_mint_after_wholesale_settlement_and_before_issuance_revert(self):
        args = type("Args", (), {"local": True, "rpc_url": "http://unused"})()
        trace = "\n".join(("TokenA::settlementBurn()", "Wholesale::settle()",
                           "TokenD::settlementMint()", "[Revert] IssuanceHeld()"))
        with patch.object(kit, "command", return_value=trace):
            record, raw = kit.trace_hold(args, None, "0x123")
        self.assertEqual(record["calls"], ["settlementBurn", "settle", "settlementMint", "IssuanceHeld"])
        self.assertEqual(raw, trace)
        with patch.object(kit, "command", return_value=trace.replace("TokenD::settlementMint()", "")):
            with self.assertRaises(RuntimeError):
                kit.trace_hold(args, None, "0x123")

    def test_remote_trace_falls_back_to_identified_local_trace(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "rehearsal.local.json"
            trace = {"available": True, "calls": ["settlementBurn", "settle", "settlementMint", "IssuanceHeld"]}
            path.write_text(json.dumps({"local": True, "payments": {
                "issuanceHeld": {"hash": "0xlocal", "status": 0, "trace": trace},
            }}))
            args = type("Args", (), {"local": False, "rpc_url": "https://rpc.invalid",
                                     "local_evidence": path})()
            def unavailable(method, params):
                raise RuntimeError("unavailable")

            with patch.object(kit, "command", side_effect=RuntimeError("unavailable")):
                fallback, raw = kit.trace_hold(args, unavailable, "0xremote")
        self.assertIsNone(raw)
        self.assertFalse(fallback["available"])
        self.assertEqual(fallback["localRehearsal"], {"hash": "0xlocal", "trace": trace})

    def test_remote_trace_uses_call_tracer_after_cast_failure(self):
        args = SimpleNamespace(local=False, rpc_url="https://rpc.invalid", local_evidence=None)
        raw = json.loads((kit.ROOT / "deployments/giwa-sepolia-grant-evidence/g6-issuance-held/"
                          "evidence_06_trace.json").read_text())

        def rpc(method, params):
            self.assertEqual((method, params), ("debug_traceTransaction", ["0xheld", {"tracer": "callTracer"}]))
            return raw

        cast = kit.command
        def cast_without_replay(argv):
            if argv[1] == "run":
                raise RuntimeError("cast cannot deserialize GIWA block")
            return cast(argv)

        with patch.object(kit, "command", side_effect=cast_without_replay):
            record, captured = kit.trace_hold(args, rpc, "0xheld")
            self.assertEqual(record["source"], "debug_traceTransaction (callTracer)")
            self.assertEqual(record["calls"], kit.ISSUANCE_TRACE)
            self.assertIs(captured, raw)

            def reverse_calls(frame):
                for child in frame.get("calls", []):
                    reverse_calls(child)
                if "calls" in frame:
                    frame["calls"].reverse()

            reverse_calls(raw)
            with self.assertRaisesRegex(RuntimeError, "did not show burn"):
                kit.trace_hold(args, rpc, "0xheld")

    def evidence_fixture(self, root):
        wallets = self.wallets()
        result = kit.deployment("trial", 31337, self.contracts(), wallets)
        args = SimpleNamespace(local=True, rpc_url="http://unused", resume=False)
        stage = kit.scenario_broadcast(result["chainId"], result["contracts"])
        stage /= "Scenario.s.sol/31337/runForEvidence-latest.json"
        stage.parent.mkdir(parents=True)
        stage.write_text(json.dumps({"receipts": [{"status": "0x1", "blockNumber": "0x20"}]}))
        return args, wallets, result, root / "trial-evidence.local.json"

    def test_evidence_retries_lagging_rpc_at_staged_receipt_block(self):
        config = kit.settings()
        seen = []
        class ReachedPayment(RuntimeError):
            pass

        def urlopen(request, timeout):
            query = json.loads(request.data)
            if query["method"] == "eth_blockNumber":
                return io.StringIO(json.dumps({"result": "0x1f"}))
            self.assertEqual(query["method"], "eth_call")
            call, block = query["params"]
            seen.append((call["data"], block))
            if block == "latest":
                body = {"result": hex(int(config["CLOCK_START"]))}
            elif len(seen) == 1:
                body = {"error": {"code": -32001, "message": "block not found"}}
            else:
                outputs = {"timestamp()": hex(int(config["PAYMENT_TIME"])), "issuanceHeld()": "0x0",
                           "precheckExecution(address,uint256)": kit.ZERO_SELECTOR}
                body = {"result": outputs[call["data"]]}
            return io.StringIO(json.dumps(body))

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(kit, "ROOT", root), patch.object(kit, "settings", return_value=config), \
                    patch.object(kit, "evidence_scenario", return_value=((3, "0xclean"), (4, 5, 6, 7), {})), \
                    patch.object(kit, "calldata", side_effect=lambda sig, *params: sig), \
                    patch.object(kit.urllib.request, "urlopen", side_effect=urlopen), \
                    patch.object(kit, "wait_receipt", side_effect=ReachedPayment), contextlib.redirect_stderr(io.StringIO()):
                args, wallets, result, report = self.evidence_fixture(root)
                with self.assertRaises(ReachedPayment):
                    kit.evidence(args, wallets, kit.rpc_client(args.rpc_url, 1, 0), result, report)
        self.assertEqual(seen, [("timestamp()", "0x20"), ("timestamp()", "0x20"), ("issuanceHeld()", "0x20"),
                                ("precheckExecution(address,uint256)", "0x20"),
                                ("precheckExecution(address,uint256)", "0x20")])

    def test_evidence_resume_skips_recorded_cases_and_mined_pending_transaction(self):
        config = kit.settings()
        calls = []
        expired_selector = "0x12345678"
        payments = dict(zip(("cleaning", "unregisteredRecipient", "scopeNotAllowed", "lighting",
                             "issuanceHeld", "lightingRetry"),
                            ({"hash": "0xold", "block": 33 + i} for i in range(6))))
        controls = {key: {"hash": "0xold", "block": block}
                    for key, block in (("hold", 37), ("release", 39), ("advance", 41))}

        def rpc(method, params):
            calls.append((method, params))
            if method == "eth_getTransactionReceipt":
                return receipts[params[0]]
            if method == "eth_sendRawTransaction":
                return tx_for_raw[params[0]]
            if method == "eth_getTransactionCount":
                return {"0x29": "0x7", "0x2a": "0x4"}[params[1]]
            if method == "eth_call":
                self.assertEqual(params[1], "0x29")
                return (expired_selector if params[0]["data"] == "precheckExecution(address,uint256)"
                        else "0x1")
            self.fail(f"unexpected RPC method {method}")

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(kit, "ROOT", root), patch.object(kit, "settings", return_value=config):
                args, wallets, result, path = self.evidence_fixture(root)
                args.resume = True
                vault = result["contracts"]["SettlementVault"]
                tx_for_raw = {"0xsigned-expired": "0xexpired", "0xsigned-return": "0xreturn"}
                receipts = {
                    "0xexpired": {"status": "0x0", "blockNumber": "0x2a", "transactionHash": "0xexpired"},
                    "0xreturn": {"status": "0x1", "blockNumber": "0x2b", "transactionHash": "0xreturn",
                                 "to": result["contracts"]["GrantIssuer"], "from": result["roles"]["district"]},
                }
                case_root = path.with_suffix("")
                for name in ("g5-h-to-b", "g4-unregistered-recipient", "g4-out-of-scope",
                             "g5-a-to-d", "g6-issuance-held", "g6-retry"):
                    case = case_root / name
                    case.mkdir(parents=True)
                    for filename in ("evidence_01_input.json", "evidence_02_receipt.json",
                                     "evidence_03_balances.csv", "evidence_05_offchain.csv"):
                        (case / filename).touch()
                (case_root / "g6-issuance-held/evidence_06_trace.json").write_text("{}")
                payments["issuanceHeld"]["trace"] = {"available": True}
                path.write_text(json.dumps(dict(network="trial", chainId=31337, local=True, deployment=vault,
                                                complete=False, payments=payments, controls=controls)))
                record = {"requestId": 6, "before": {"block": 41}, "precheckExecution": {},
                          "expectedReason": "GrantExpired", "block": 42}
                def command(argv):
                    return expired_selector if argv[1] == "sig" else tx_for_raw[argv[2]]

                with patch.object(kit, "evidence_scenario", return_value=((3, "0xclean"), (4, 5, 6, 7),
                                                                        {6: {"amount": 20000, "payment_source": 2}})), \
                        patch.object(kit, "calldata", side_effect=lambda sig, *params: sig), \
                        patch.object(kit, "payment_record", side_effect=[RuntimeError("read interrupted"), record]), \
                        patch.object(kit, "signed_transaction", side_effect=list(tx_for_raw)) as sign, \
                        patch.object(kit, "command", side_effect=command), \
                        patch.object(kit, "write_case"), patch.object(kit, "verify") as verify, \
                        contextlib.redirect_stdout(io.StringIO()):
                    with self.assertRaisesRegex(RuntimeError, "read interrupted"):
                        kit.evidence(args, wallets, rpc, result, path)
                    interrupted = json.loads(path.read_text())
                    self.assertEqual(interrupted["payments"], payments)
                    self.assertEqual(interrupted["pending"]["grantExpired"]["hash"], "0xexpired")
                    self.assertEqual([params for method, params in calls if method == "eth_sendRawTransaction"],
                                     [["0xsigned-expired"]])
                    self.assertIn(("eth_getTransactionCount", [wallets["bankA"]["address"], "0x29"]), calls)
                    calls.clear()
                    kit.evidence(args, wallets, rpc, result, path)
                    finished = path.read_bytes()
                    kit.evidence(args, wallets, rpc, result, path)
                    self.assertEqual(path.read_bytes(), finished)
                    args.resume = False
                    with self.assertRaisesRegex(RuntimeError, "already exists"):
                        kit.evidence(args, wallets, rpc, result, path)
                    self.assertEqual(path.read_bytes(), finished)
                self.assertEqual([call.kwargs["nonce"] for call in sign.call_args_list], [7, 4])
                verify.assert_called_once_with(result, rpc, "0x2b")
        report = json.loads(finished)
        self.assertTrue(report["complete"])
        self.assertEqual(report["payments"], {**payments, "grantExpired": record})
        self.assertEqual([params for method, params in calls if method == "eth_sendRawTransaction"],
                         [["0xsigned-return"]])

    def test_final_state_mismatch_fails(self):
        c = self.contracts()
        result = kit.deployment("local", 31337, c, self.wallets())
        r, vault = result["roles"], c["SettlementVault"]
        balance = "balanceOf(address)"
        grant = "grantBalance(address,uint8)"
        issuer, wholesale = c["GrantIssuer"], c["MockWholesaleCBDC"]
        expected = {
            (c["MockDepositToken (은행 H)"], balance, vault): 13120,
            (c["MockDepositToken (은행 A)"], balance, r["district"]): 520000,
            (c["MockDepositToken (은행 A)"], balance, issuer): 360000,
            (c["MockDepositToken (은행 B)"], balance, r["vendor"]): 0,
            (c["MockDepositToken (은행 B)"], "depositBalance(address)", r["vendor"]): 80000,
            (c["MockDepositToken (은행 C)"], balance, r["paintingVendor"]): 100000,
            (c["MockDepositToken (은행 D)"], balance, r["lightingVendor"]): 20000,
            (wholesale, balance, r["bankH"]): 420000,
            (wholesale, balance, r["bankA"]): 380000,
            (wholesale, balance, r["bankB"]): 80000,
            (wholesale, balance, r["bankC"]): 100000,
            (wholesale, balance, r["bankD"]): 20000,
            (issuer, grant, vault, "0"): 0,
            (issuer, grant, vault, "1"): 0,
            (issuer, "cumulativeSpent(uint8)", "0"): 100000,
            (issuer, "cumulativeSpent(uint8)", "1"): 20000,
            (issuer, "cumulativeReturned(uint8)", "1"): 20000,
            (c["DemoClock"], "timestamp()"): 1798761600,
        }
        queries = []

        def rpc(method, params):
            self.assertEqual(method, "eth_call")
            self.assertEqual(params[1], "0x30")
            data = params[0]
            query = (data["to"], *data["data"])
            queries.append(query)
            return hex(expected[query])

        stream = io.StringIO()
        with patch.object(kit, "calldata", side_effect=lambda sig, *params: (sig, *params)), \
                contextlib.redirect_stdout(stream):
            kit.verify(result, rpc, "0x30")
        self.assertCountEqual(queries, expected.keys())
        self.assertEqual(stream.getvalue(), f"final state: {len(expected)} checks passed\n")
        with patch.object(kit, "calldata", return_value="0xff"):
            with self.assertRaisesRegex(RuntimeError, "final state mismatch"):
                kit.verify(result, lambda method, params: "0x1", "0x30")

    def test_command_failure_does_not_echo_secrets(self):
        import subprocess
        secret = "a" * 64
        with patch.object(kit.subprocess, "run", side_effect=subprocess.CalledProcessError(
                1, ["cast", secret], output=secret, stderr=secret)), contextlib.redirect_stderr(io.StringIO()) as stream:
            with self.assertRaises(RuntimeError) as failure:
                kit.command(["cast", secret])
        self.assertNotIn(secret, stream.getvalue() + str(failure.exception))

    def test_failed_signer_helper_keeps_keys_out_of_diagnostics_and_log(self):
        keys = (*ANVIL_KEYS, "0x" + "0" * 64)
        wallets = [{"private_key": key} for key in keys]
        stderr = io.StringIO()
        with tempfile.TemporaryDirectory() as directory:
            log = Path(directory) / "signer.log"
            with contextlib.redirect_stderr(stderr), self.assertRaises(RuntimeError) as failure:
                kit.signer_helper(wallets, "addresses()")
            log.write_text(stderr.getvalue() + str(failure.exception) + "\n")
            for source, output in (("stderr", stderr.getvalue()), ("exception", str(failure.exception)),
                                   ("retained log", log.read_text())):
                for index, key in enumerate(keys):
                    body = key[2:]
                    forms = (key, body, key.upper(), body.upper(), str(int(body, 16)))
                    if index == 2:
                        # The decimal zero is also part of the nonsecret line count.
                        forms = forms[:-1]
                    self.assertTrue(all(form not in output for form in forms),
                                    f"signer key {index} in {source}")
        self.assertRegex(stderr.getvalue(), r"\Aforge script failed \(exit [1-9]\d*, \d+ output lines\)\n\Z")

    def test_foundry_failure_reports_last_40_redacted_lines(self):
        import subprocess
        key, other_key = ANVIL_KEYS
        unknown_key = "B2" * 32  # A standalone word outside the known signer map.
        url = "https://rpc.invalid/path?key=example-secret"
        env = {kit.DECK8_SIGNER_ENV: json.dumps({"deployer": key, "operator": other_key})}
        forms = (key, key[2:], key.upper(), key[2:].upper(), str(int(key, 16)),
                 other_key, other_key[2:], other_key.upper(), other_key[2:].upper(), str(int(other_key, 16)))
        for binary, subcommand in (("forge", "script"), ("cast", "mktx")):
            with self.subTest(binary=binary):
                argv = [binary, subcommand, "--rpc-url", url]
                stdout = "\n".join(f"line {index}" for index in range(45)) + "\n"
                # Simulate ABI words with adjacent hex digits and decimal traces.
                stderr = "blob: " + "ab".join(forms) + "ff\n"
                stderr += f"error -32016 at {url} with {unknown_key} " + "x" * 450 + "tail-marker"
                with patch.object(kit.subprocess, "run", side_effect=subprocess.CalledProcessError(
                        1, argv, output=stdout, stderr=stderr)) as run, \
                        contextlib.redirect_stderr(io.StringIO()) as stream:
                    with self.assertRaises(RuntimeError) as failure:
                        kit.command(argv, env=env)
                self.assertNotIn(kit.DECK8_SIGNER_ENV, run.call_args.kwargs["env"])
                lines = stream.getvalue().splitlines()
                self.assertIn(f"{binary} {subcommand}", lines[0])
                self.assertEqual(len(lines[1:]), 40)
                self.assertEqual(lines[1], "line 7")
                self.assertEqual(lines[-2].count("[redacted]"), len(forms))
                self.assertTrue(lines[-1].startswith("error -32016 at [redacted] with [redacted]"))
                self.assertEqual(len(lines[-1]), 400)
                output = stream.getvalue() + str(failure.exception)
                self.assertTrue(all(secret not in output for secret in (*forms, unknown_key, url, "tail-marker")))

    def test_foundry_signing_arguments_and_key_files_suppress_failure_output(self):
        import subprocess
        key = ANVIL_KEYS[0]
        cases = [
            ("cast mktx", ["cast", "mktx", "--private-key", key]),
            ("forge script", ["forge", "script", f"--private-keys={key}"]),
            ("cast wallet", ["cast", "wallet", "address", key]),
            ("cast w", ["cast", "--color", "never", "w", "a", key]),
            ("forge script", ["forge", "script", "--interactives", "2"]),
            ("forge script", ["forge", "script", "--keystore", "keys.json"]),
            ("forge script", ["forge", "script", "--password-file=signer-password.txt"]),
        ]
        for name, argv in cases:
            with self.subTest(command=name), patch.object(
                    kit.subprocess, "run", side_effect=subprocess.CalledProcessError(
                        17, argv, output="stdout marker\n", stderr=f"{int(key, 16)}\n")), \
                    contextlib.redirect_stderr(io.StringIO()) as stderr:
                with self.assertRaises(RuntimeError) as failure:
                    kit.command(argv, env={})
                expected = f"{name} failed (exit 17, 2 output lines)"
                self.assertEqual(stderr.getvalue(), expected + "\n")
                self.assertEqual(str(failure.exception), expected)

    def test_foundry_rpc_retries_transient_batch_members(self):
        args = SimpleNamespace(rpc_url="http://rpc.invalid", retries=1, interval=0)
        calls = Counter()
        revert = {"code": 3, "message": "execution reverted", "data": "0x1234"}

        def urlopen(request, timeout):
            query = json.loads(request.data)
            request_id = query["id"]
            calls[request_id] += 1
            response = {"jsonrpc": "2.0", "id": request_id, "result": "0x1"}
            if request_id == 4:
                response = {"jsonrpc": "2.0", "id": request_id, "error": revert}
            elif calls[request_id] == 1:
                if request_id == 1:
                    raise urllib.error.HTTPError(args.rpc_url, 429, "Too Many Requests", {}, None)
                if request_id == 2:
                    response = {"jsonrpc": "2.0", "id": request_id,
                                "error": {"code": -32005, "message": "limit exceeded"}}
                if request_id == 3:
                    response["result"] = None
            return self.rpc_response(json.dumps(response))

        def command(argv):
            relay = urlsplit(argv[-1])
            with contextlib.closing(HTTPConnection(relay.hostname, relay.port, timeout=5)) as connection:
                batch = [dict(jsonrpc="2.0", id=i, method=method, params=params)
                         for i, method, params in ((1, "eth_chainId", []), (2, "eth_gasPrice", []),
                                                   (3, "eth_getBlockByNumber", ["0x10", False]),
                                                   (4, "eth_call", [{}, "latest"]))]
                connection.request("POST", relay.path, json.dumps(batch), {"Content-Type": "application/json"})
                return json.load(connection.getresponse())

        with patch.object(kit, "command", side_effect=command), \
                patch.object(kit.urllib.request, "urlopen", side_effect=urlopen):
            batch = kit.rpc_command(["cast", "run", "--rpc-url", args.rpc_url], args)
        self.assertEqual(calls, {1: 2, 2: 2, 3: 2, 4: 1})
        self.assertEqual([item["id"] for item in batch], [1, 2, 3, 4])
        self.assertEqual([item["result"] for item in batch[:3]], ["0x1"] * 3)
        self.assertEqual(batch[3]["error"], revert)
