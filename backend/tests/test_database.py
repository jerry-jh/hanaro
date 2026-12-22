from pathlib import Path

import psycopg
import pytest
from alembic import command
from alembic.config import Config

from app.config import Settings
from app.database import make_engine


class ConnectionIntercepted(Exception):
    pass


@pytest.fixture
def connect_options(monkeypatch):
    calls = []

    def capture_connect(*args, **kwargs):
        calls.append(kwargs)
        raise ConnectionIntercepted

    monkeypatch.setattr(psycopg, "connect", capture_connect)
    return calls


@pytest.mark.parametrize(
    ("database_url", "disable_preparation"),
    [
        ("postgres://demo@aws-0-region.pooler.supabase.com:6543/postgres", True),
        ("postgresql+psycopg://demo@db.project.supabase.co:6543/postgres", True),
        ("postgresql://demo@aws-0-region.pooler.supabase.com:5432/postgres", False),
        ("postgresql://demo@db.project.supabase.co:5432/postgres", False),
        ("postgresql://demo@db.example.test:6543/postgres", False),
    ],
)
def test_database_engine_psycopg_preparation(database_url, disable_preparation, connect_options):
    engine = make_engine(database_url)
    try:
        with pytest.raises(ConnectionIntercepted):
            engine.connect()
    finally:
        engine.dispose()

    assert len(connect_options) == 1
    if disable_preparation:
        assert connect_options[0]["prepare_threshold"] is None
    else:
        assert "prepare_threshold" not in connect_options[0]


def test_alembic_transaction_pooler_disables_preparation(monkeypatch, connect_options):
    settings = Settings(database_url="postgresql://demo@aws-0-region.pooler.supabase.com:6543/postgres")
    monkeypatch.setattr("app.config.get_settings", lambda: settings)
    backend = Path(__file__).resolve().parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))

    with pytest.raises(ConnectionIntercepted):
        command.upgrade(config, "head")

    assert len(connect_options) == 1
    assert connect_options[0]["prepare_threshold"] is None
