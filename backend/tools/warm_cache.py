#!/usr/bin/env python3
"""Warm the deployment log cache through a read-only backend request."""

import os
import re
import sys

import httpx


def main() -> int:
    try:
        base = httpx.URL(os.getenv("HANARO_API_BASE_URL", ""))
    except httpx.InvalidURL:
        base = httpx.URL("")
    if (base.scheme != "https" or not base.host or base.userinfo or base.path != "/"
            or base.query or base.fragment):
        print("HANARO_API_BASE_URL must be the backend HTTPS origin", file=sys.stderr)
        return 1

    token = os.getenv("HANARO_WARM_OPERATOR_TOKEN", "")
    if not re.fullmatch(r"[A-Za-z0-9._~+/\-]{1,4096}={0,2}", token):
        print("HANARO_WARM_OPERATOR_TOKEN must contain an operator Bearer token", file=sys.stderr)
        return 1

    path = "/v1/interbank"
    try:
        response = httpx.get(
            base.copy_with(path=path, query=b"limit=1"),
            headers={"Authorization": f"Bearer {token}"}, timeout=300,
            follow_redirects=False, trust_env=False,
        )
    except httpx.RequestError:
        print(f"{path} request failed", file=sys.stderr)
        return 1
    if response.status_code != 200:
        print(f"{path} {response.status_code}", file=sys.stderr)
        return 1

    print(f"{path} 200")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
