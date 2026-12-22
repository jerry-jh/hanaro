"""Bounded transport recovery for reads; submission recovery stays in Transactions."""
from __future__ import annotations

import time
from threading import Lock

from requests.exceptions import ConnectionError, HTTPError, RequestException, Timeout
from web3 import HTTPProvider


READ_RETRY_METHODS = frozenset({
    "web3_clientVersion", "eth_chainId", "eth_blockNumber", "eth_getBlockByNumber",
    "eth_getBlockByHash", "eth_getCode", "eth_call", "eth_getBalance", "eth_getLogs",
})


class RpcReadError(RequestException):
    def __init__(self, reason: str) -> None:
        # Never carry a requests exception's URL, headers or body into logs/API.
        super().__init__(f"RPC read unavailable ({reason})")
        self.reason = reason


class ReadRetryHTTPProvider(HTTPProvider):
    def __init__(self, endpoint_uri: str, *, timeout: float = 8, retries: int = 2,
                 backoff: float = 0.5, max_backoff: float = 2,
                 min_interval: float = 0.2) -> None:
        # web3's implicit allowlist also retries methods used by the TX lifecycle.
        super().__init__(endpoint_uri, request_kwargs={"timeout": timeout},
                         exception_retry_configuration=None)
        self.read_retries = retries
        self.backoff = backoff
        self.max_backoff = max_backoff
        self.min_interval = min_interval
        self._read_lock = Lock()
        self._last_read: float | None = None

    def make_request(self, method, params):
        if method not in READ_RETRY_METHODS:
            # Especially nonce, receipt, estimateGas, sendRawTransaction: one call.
            return super().make_request(method, params)
        with self._read_lock:
            for attempt in range(self.read_retries + 1):
                if self._last_read is not None:
                    time.sleep(max(0, self.min_interval - (time.monotonic() - self._last_read)))
                self._last_read = time.monotonic()
                retry_after = 0.0
                try:
                    response = super().make_request(method, params)
                    error = response.get("error", {})
                    if not isinstance(error, dict) or error.get("code") not in {-32005, 429}:
                        # EVM reverts and ordinary JSON-RPC errors are not transport retries.
                        return response
                    reason = "rate_limited"
                except Timeout:
                    reason = "timeout"
                except ConnectionError:
                    reason = "network"
                except HTTPError as exc:
                    status = exc.response.status_code if exc.response is not None else None
                    if status == 429:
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
                time.sleep(min(self.max_backoff, max(retry_after, self.backoff * 2**attempt)))
