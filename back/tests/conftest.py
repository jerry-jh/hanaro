from __future__ import annotations

from collections.abc import Generator
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.chain import LedgerSnapshot
from app.config import Settings
from app.database import Base
from app.main import create_app
from app.models import AuditRecord, Settlement
from app.schemas import LedgerBalance, Principal, Role


class TestLedgerReader:
    def __init__(self, status: str = "ok") -> None:
        self.status = status

    def health_status(self) -> str:
        return self.status

    def read_balances(self, building_id: str) -> LedgerSnapshot:
        if self.status != "ok":
            from app.chain import ChainUnavailable

            raise ChainUnavailable("test chain unavailable")
        return LedgerSnapshot(
            block_number=123,
            balances=[
                LedgerBalance(
                    fund="parking_revenue",
                    amount=13120,
                    unit="KRW",
                    custody="MockDepositToken A / vault",
                    source="chain",
                ),
                LedgerBalance(
                    fund="operating_voucher",
                    amount=100000,
                    unit="KRW",
                    custody="VoucherIssuer / program 0",
                    source="chain",
                ),
                LedgerBalance(
                    fund="incentive_voucher",
                    amount=40000,
                    unit="KRW",
                    custody="VoucherIssuer / program 1",
                    source="chain",
                ),
            ],
        )


@pytest.fixture
def db_factory() -> Generator[sessionmaker, None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    try:
        yield factory
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture
def app(db_factory: sessionmaker):
    settings = Settings(
        database_url="sqlite://",
        cors_origins=("http://localhost:3000", "http://localhost:3001"),
    )
    return create_app(settings, ledger_reader=TestLedgerReader(), session_factory=db_factory)


@pytest.fixture
def client(app) -> Generator[TestClient, None, None]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def representative() -> Principal:
    return Principal(
        user_id="rep-user",
        roles=frozenset({Role.REPRESENTATIVE}),
        building_ids=frozenset({"building-1"}),
    )


@pytest.fixture
def owner() -> Principal:
    return Principal(
        user_id="owner-user",
        roles=frozenset({Role.OWNER1}),
        building_ids=frozenset({"building-1"}),
    )


@pytest.fixture
def platform_user() -> Principal:
    return Principal(
        user_id="platform-user",
        roles=frozenset({Role.PLATFORM}),
        building_ids=frozenset({"building-1"}),
    )


def seed_settlement(db_factory: sessionmaker) -> None:
    from decimal import Decimal
    from uuid import uuid4

    with db_factory() as session:
        session.add(
            Settlement(
                id=uuid4(),
                building_id="building-1",
                period=202610,
                settlement_id_text="existing",
                settlement_id_bytes32=b"existing".ljust(32, b"\0"),
                gross_amount=Decimal(160000),
                pg_fee_amount=Decimal(4800),
                net_amount=Decimal(155200),
                building_share=Decimal(93120),
                operator_share=Decimal(62080),
                state="DRAFT",
            )
        )
        session.commit()
