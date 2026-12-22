from __future__ import annotations

import os
import math
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONTRACT_ROOT = PROJECT_ROOT.parent / "contracts"
DEFAULT_PUBLIC_LEDGER_CACHE_TTL_SECONDS = 300
load_dotenv(PROJECT_ROOT / ".env")


@dataclass(frozen=True)
class Settings:
    app_env: str = "development"
    database_url: str = field(default="sqlite:///./hanaro.db", repr=False)
    chain_id: int = 91342
    chain_rpc_url: str | None = field(default=None, repr=False)
    chain_rpc_timeout: float = 8
    chain_rpc_read_retries: int = 3
    chain_rpc_backoff: float = 0.5
    chain_rpc_max_backoff: float = 2
    chain_rpc_min_interval: float = 0.2
    chain_deployment_file: Path | None = None
    contract_root: Path = DEFAULT_CONTRACT_ROOT
    chain_abi_root: Path | None = None
    ledger_building_id: str = "building-1"
    chain_public_ledger_to_block: int | None = None
    public_ledger_cache_ttl_seconds: int = DEFAULT_PUBLIC_LEDGER_CACHE_TTL_SECONDS
    chain_writes_enabled: bool = False
    chain_write_confirmation: str = field(default="", repr=False)
    role_signer_private_keys_json: str = field(default="{}", repr=False)
    transaction_encryption_key: str | None = field(default=None, repr=False)
    chain_confirmations: int = 1
    chain_log_cache_confirmations: int = 64
    auth_token_hashes_json: str = "{}"
    cors_origins: tuple[str, ...] = ("http://localhost:3000", "http://localhost:3001")

    def __post_init__(self) -> None:
        if self.chain_confirmations < 1:
            raise ValueError("CHAIN_CONFIRMATIONS must be at least 1")
        if self.chain_log_cache_confirmations < 1:
            raise ValueError("CHAIN_LOG_CACHE_CONFIRMATIONS must be at least 1")
        if self.chain_public_ledger_to_block is not None and self.chain_public_ledger_to_block < 0:
            raise ValueError("CHAIN_PUBLIC_LEDGER_TO_BLOCK must be non-negative")
        if type(self.public_ledger_cache_ttl_seconds) is not int or self.public_ledger_cache_ttl_seconds <= 0:
            raise ValueError("PUBLIC_LEDGER_CACHE_TTL_SECONDS must be a positive integer")
        if not 0 <= self.chain_rpc_read_retries <= 3:
            raise ValueError("CHAIN_RPC_READ_RETRIES must be between 0 and 3")
        for name, value, lower, upper in (
            ("CHAIN_RPC_TIMEOUT", self.chain_rpc_timeout, 1, 30),
            ("CHAIN_RPC_BACKOFF", self.chain_rpc_backoff, 0.05, 5),
            ("CHAIN_RPC_MAX_BACKOFF", self.chain_rpc_max_backoff, 0.05, 10),
            ("CHAIN_RPC_MIN_INTERVAL", self.chain_rpc_min_interval, 0, 2),
        ):
            if not math.isfinite(value) or not lower <= value <= upper:
                raise ValueError(f"{name} is outside its bounded range")

    @classmethod
    def from_env(cls) -> Settings:
        raw_origins = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:3001")
        deployment_file = os.getenv("CHAIN_DEPLOYMENT_FILE", "").strip()
        public_ledger_to_block = os.getenv("CHAIN_PUBLIC_LEDGER_TO_BLOCK", "").strip()
        contract_root = os.getenv("CONTRACT_ROOT")
        raw_writes_enabled = os.getenv("CHAIN_WRITES_ENABLED", "false").strip().lower()
        if raw_writes_enabled not in {"true", "false", "1", "0"}:
            raise ValueError("CHAIN_WRITES_ENABLED must be true or false")
        try:
            public_ledger_cache_ttl_seconds = int(os.getenv(
                "PUBLIC_LEDGER_CACHE_TTL_SECONDS", str(DEFAULT_PUBLIC_LEDGER_CACHE_TTL_SECONDS),
            ))
        except ValueError:
            raise ValueError("PUBLIC_LEDGER_CACHE_TTL_SECONDS must be a positive integer") from None
        return cls(
            app_env=os.getenv("APP_ENV", "development"),
            database_url=os.getenv("DATABASE_URL", "sqlite:///./hanaro.db"),
            chain_id=int(os.getenv("CHAIN_ID", "91342")),
            chain_rpc_url=os.getenv("CHAIN_RPC_URL", "").strip() or None,
            chain_rpc_timeout=float(os.getenv("CHAIN_RPC_TIMEOUT", "8")),
            chain_rpc_read_retries=int(os.getenv("CHAIN_RPC_READ_RETRIES", "3")),
            chain_rpc_backoff=float(os.getenv("CHAIN_RPC_BACKOFF", "0.5")),
            chain_rpc_max_backoff=float(os.getenv("CHAIN_RPC_MAX_BACKOFF", "2")),
            chain_rpc_min_interval=float(os.getenv("CHAIN_RPC_MIN_INTERVAL", "0.2")),
            chain_deployment_file=Path(deployment_file) if deployment_file else None,
            contract_root=PROJECT_ROOT / contract_root if contract_root else DEFAULT_CONTRACT_ROOT,
            chain_abi_root=(PROJECT_ROOT / os.environ["CHAIN_ABI_ROOT"]) if os.getenv("CHAIN_ABI_ROOT") else None,
            ledger_building_id=os.getenv("LEDGER_BUILDING_ID", "building-1"),
            chain_public_ledger_to_block=int(public_ledger_to_block) if public_ledger_to_block else None,
            public_ledger_cache_ttl_seconds=public_ledger_cache_ttl_seconds,
            chain_writes_enabled=raw_writes_enabled in {"true", "1"},
            chain_write_confirmation=os.getenv("CHAIN_WRITE_CONFIRMATION", ""),
            role_signer_private_keys_json=os.getenv("ROLE_SIGNER_PRIVATE_KEYS_JSON", "{}"),
            transaction_encryption_key=os.getenv("TRANSACTION_ENCRYPTION_KEY", "").strip() or None,
            chain_confirmations=int(os.getenv("CHAIN_CONFIRMATIONS", "1")),
            chain_log_cache_confirmations=int(os.getenv("CHAIN_LOG_CACHE_CONFIRMATIONS", "64")),
            auth_token_hashes_json=os.getenv("AUTH_TOKEN_HASHES_JSON", "{}"),
            cors_origins=tuple(origin.strip() for origin in raw_origins.split(",") if origin.strip()),
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings.from_env()
