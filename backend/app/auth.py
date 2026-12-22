from __future__ import annotations

import hashlib
import hmac
import json
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.schemas import Principal

bearer_scheme = HTTPBearer(auto_error=False)


def load_token_principals(raw_json: str) -> dict[str, Principal]:
    try:
        raw = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        raise ValueError("AUTH_TOKEN_HASHES_JSON must be valid JSON") from exc
    if not isinstance(raw, dict):
        raise ValueError("AUTH_TOKEN_HASHES_JSON must be a JSON object")

    result: dict[str, Principal] = {}
    for digest, principal_data in raw.items():
        if not isinstance(digest, str) or len(digest) != 64:
            raise ValueError("authentication token keys must be SHA-256 hex digests")
        try:
            bytes.fromhex(digest)
        except ValueError as exc:
            raise ValueError("authentication token keys must be SHA-256 hex digests") from exc
        if not isinstance(principal_data, dict):
            raise ValueError("authentication principals must be JSON objects")
        result[digest.lower()] = Principal.model_validate(principal_data)
    return result


def get_principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> Principal:
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "UNAUTHENTICATED", "message": "Bearer token is required"},
            headers={"WWW-Authenticate": "Bearer"},
        )

    candidate = hashlib.sha256(credentials.credentials.encode("utf-8")).hexdigest()
    for configured_digest, principal in request.app.state.token_principals.items():
        if hmac.compare_digest(candidate, configured_digest):
            return principal

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"code": "UNAUTHENTICATED", "message": "Bearer token is invalid"},
        headers={"WWW-Authenticate": "Bearer"},
    )


AuthenticatedPrincipal = Annotated[Principal, Depends(get_principal)]


def get_ledger_principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> Principal | None:
    """Only the explicitly requested public ledger projection permits anonymity."""
    if request.query_params.get("view") == "public" and credentials is None:
        return None
    # Invalid supplied credentials must never silently downgrade to anonymous.
    return get_principal(request, credentials)
