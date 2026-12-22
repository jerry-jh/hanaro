"""Bounded transport recovery for reads; submission recovery stays in Transactions."""
from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from contextvars import ContextVar, copy_context
from threading import Lock

from requests.exceptions import ConnectionError, HTTPError, RequestException, Timeout
from web3 import HTTPProvider


LEDGER_TX_LOOKUPS = frozenset({"eth_getTransactionByHash", "eth_getTransactionReceipt"})
READ_RETRY_METHODS = LEDGER_TX_LOOKUPS | frozenset({
    "web3_clientVersion", "eth_chainId", "eth_blockNumber", "eth_getBlockByNumber",
    "eth_getBlockByHash", "eth_getCode", "eth_call", "eth_getBalance", "eth_getLogs",
})
GIWA_RATE_LIMIT = -32016
GIWA_QUOTA_COOLDOWN_SECONDS = 5
GIWA_QUOTA_RECHECK_SECONDS = 2.5
_rpc_deadline: ContextVar[float | None] = ContextVar("rpc_deadline", default=None)
_rpc_workers = ThreadPoolExecutor(max_workers=8, thread_name_prefix="job-rpc")


class RpcDeadlineExceeded(Exception):
    pass


@contextmanager
def rpc_budget(seconds: float):
    deadline = time.monotonic() + seconds
    parent = _rpc_deadline.get()
    token = _rpc_deadline.set(min(deadline, parent) if parent is not None else deadline)
    try:
        yield
    finally:
        _rpc_deadline.reset(token)


def check_rpc_budget() -> float | None:
    deadline = _rpc_deadline.get()
    if deadline is None:
        return None
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise RpcDeadlineExceeded
    return remaining


def rpc_sleep(seconds: float) -> None:
    remaining = check_rpc_budget()
    time.sleep(min(seconds, remaining) if remaining is not None else seconds)
    check_rpc_budget()


@contextmanager
def rpc_lock(lock):
    remaining = check_rpc_budget()
    if remaining is None:
        lock.acquire()
    elif not lock.acquire(timeout=remaining):
        raise RpcDeadlineExceeded
    try:
        check_rpc_budget()
        yield
    finally:
        lock.release()


def _bounded_http(send):
    remaining = check_rpc_budget()
    if remaining is None:
        return send()
    # Only the transport runs off-thread. A slow response cannot keep the
    # caller's database transaction open, even if the socket keeps receiving data.
    future = _rpc_workers.submit(copy_context().run, send)
    try:
        return future.result(timeout=remaining)
    except TimeoutError:
        future.cancel()
        raise RpcDeadlineExceeded from None
    finally:
        check_rpc_budget()


def batch_reads(web3, calls):
    results = []
    for start in range(0, len(calls), 32):
        with web3.batch_requests() as batch:
            for call in calls[start:start + 32]:
                batch.add(call())
            results.extend(batch.execute())
    return results


def _error_code(response):
    error = response.get("error")
    return error.get("code") if isinstance(error, dict) else None


def _retry_reason(response):
    if _error_code(response) in (GIWA_RATE_LIMIT, -32005, 429):
        return "rate_limited"
    error = response.get("error")
    if _error_code(response) in (-32000, -32001) and str(error.get("message", "")).lower() in {
        "block not found", "header not found",
    }:
        # A lagging node may not have the block another node just returned.
        return "block_unavailable"
    return None


def _ledger_item(method, response):
    error = response.get("error")
    # Web3 recognizes this error as TransactionNotFound on an individual lookup.
    if (method in LEDGER_TX_LOOKUPS and "result" not in response and isinstance(error, dict)
            and type(error.get("code")) is int and error.get("message") == "transaction not found"):
        return {key: value for key, value in response.items() if key != "error"} | {"result": None}
    return response


class RpcReadError(RequestException):
    def __init__(self, reason: str) -> None:
        # Never carry a requests exception's URL, headers or body into logs/API.
        super().__init__(f"RPC read unavailable ({reason})")
        self.reason = reason


class ReadRetryHTTPProvider(HTTPProvider):
    def __init__(self, endpoint_uri: str, *, timeout: float = 8, retries: int = 2,
                 backoff: float = 0.5, max_backoff: float = 2,
                 min_interval: float = 0.2, expected_chain_id: int | None = None) -> None:
        # web3's implicit allowlist also retries methods used by the TX lifecycle.
        super().__init__(endpoint_uri, request_kwargs={"timeout": timeout},
                         exception_retry_configuration=None)
        self.read_retries = retries
        self.backoff = backoff
        self.max_backoff = max_backoff
        self.min_interval = min_interval
        self._read_lock = Lock()
        self._last_read: float | None = None
        self._expected_chain_id = expected_chain_id
        self._chain_id_lock = Lock()
        self._chain_id_response = None

    def get_request_kwargs(self):
        kwargs = super().get_request_kwargs()
        remaining = check_rpc_budget()
        if remaining is not None:
            kwargs["timeout"] = min(kwargs["timeout"], remaining)
        return kwargs

    def _make_request(self, method, request_data):
        send = super()._make_request
        return _bounded_http(lambda: send(method, request_data))

    def make_request(self, method, params):
        if method not in READ_RETRY_METHODS:
            # Nonce, gas estimation and submission use one call.
            return super().make_request(method, params)
        single = super().make_request
        if method == "eth_chainId" and self._expected_chain_id is not None:
            # Web3 queries chainId implicitly for eth_call and signing preparation.
            # Share the successful identity check across all request threads.
            with rpc_lock(self._chain_id_lock):
                if self._chain_id_response is not None:
                    return self._chain_id_response.copy()
                response = self._retry_read(lambda: single(method, params))
                if response.get("result") == hex(self._expected_chain_id):
                    self._chain_id_response = response.copy()
                return response
        return self._retry_read(lambda: _ledger_item(method, single(method, params)))

    def make_batch_request(self, batch_requests):
        if any(method not in READ_RETRY_METHODS for method, _ in batch_requests):
            raise ValueError("only ledger reads can use the retrying RPC batch transport")
        requests = json.loads(self.encode_batch_rpc_request(batch_requests))
        requests_by_id = {request["id"]: request for request in requests}
        pending = requests_by_id.copy()
        completed = {}

        def send():
            data = json.dumps(list(pending.values())).encode()
            raw = _bounded_http(lambda: self._request_session_manager.make_post_request(
                self.endpoint_uri, data, **self.get_request_kwargs(),
            ))
            try:
                response = self.decode_rpc_response(raw)
            except (ValueError, TypeError):
                raise RpcReadError("invalid_batch_response") from None
            if isinstance(response, dict):
                if _retry_reason(response):
                    return response
                if _error_code(response) in (-32600, -32601):
                    return response
            if not isinstance(response, list) or len(response) != len(pending):
                raise RpcReadError("invalid_batch_response")
            by_id = {}
            for item in response:
                if not isinstance(item, dict) or type(item.get("id")) is not int:
                    raise RpcReadError("invalid_batch_response")
                by_id[item["id"]] = item
            if by_id.keys() != pending.keys():
                raise RpcReadError("invalid_batch_response")
            for request_id, item in by_id.items():
                if not _retry_reason(item):
                    completed[request_id] = item
                    del pending[request_id]
            if pending:
                return [by_id[request_id] for request_id in pending]
            return list(completed.values())

        response = self._retry_read(send, batch_read=True)
        if isinstance(response, dict):
            # An endpoint can reject the array while still accepting individual reads.
            single = super().make_request
            for request_id, (method, params) in zip(requests_by_id, batch_requests, strict=True):
                if request_id in pending:
                    completed[request_id] = self._retry_read(lambda: single(method, params), batch_read=True)
        return [_ledger_item(request["method"], completed[request_id])
                for request_id, request in requests_by_id.items()]

    def _retry_read(self, send, *, batch_read=False):
        with rpc_lock(self._read_lock):
            waited_for_giwa_quota = False
            for attempt in range(self.read_retries + 1):
                if self._last_read is not None:
                    rpc_sleep(max(0, self.min_interval - (time.monotonic() - self._last_read)))
                self._last_read = time.monotonic()
                retry_after = 0.0
                quota_cooldown = 0.0
                try:
                    response = send()
                    items = response if isinstance(response, list) else [response]
                    reason = next((reason for item in items if (reason := _retry_reason(item))), None)
                    if reason is None:
                        # EVM reverts and ordinary JSON-RPC errors are not transport retries.
                        return response
                    if any(_error_code(item) == GIWA_RATE_LIMIT for item in items):
                        # A refill can lag the first cooldown. Recheck the remaining
                        # items sooner instead of waiting for another full interval.
                        quota_cooldown = (GIWA_QUOTA_RECHECK_SECONDS if waited_for_giwa_quota
                                          else GIWA_QUOTA_COOLDOWN_SECONDS)
                        waited_for_giwa_quota = True
                except Timeout:
                    reason = "timeout"
                except ConnectionError:
                    reason = "network"
                except HTTPError as exc:
                    status = exc.response.status_code if exc.response is not None else None
                    if status == 429 or (status == 403 and batch_read):
                        reason = "rate_limited"
                        try:
                            retry_after = float(exc.response.headers.get("Retry-After", "0"))
                        except (ValueError, TypeError):
                            retry_after = 0
                    elif status is not None and 500 <= status <= 599:
                        reason = "http_unavailable"
                    else:
                        raise RpcReadError("http_rejected") from None
                if attempt == self.read_retries or retry_after > self.max_backoff:
                    raise RpcReadError(reason) from None
                backoff = min(self.max_backoff, max(retry_after, self.backoff * 2**attempt))
                rpc_sleep(max(quota_cooldown, backoff))
