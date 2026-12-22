from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool
from sqlalchemy.engine import make_url


class Base(DeclarativeBase):
    pass


def normalize_database_url(database_url: str) -> str:
    """Railway's PostgreSQL URL selects the installed psycopg3 driver."""
    if database_url.startswith("postgres://"):
        database_url = "postgresql://" + database_url[len("postgres://"):]
    url = make_url(database_url)
    if url.drivername == "postgresql":
        return url.set(drivername="postgresql+psycopg").render_as_string(hide_password=False)
    return database_url


def database_connect_args(database_url: str) -> dict[str, object]:
    url = make_url(database_url)
    if url.drivername != "postgresql+psycopg" or url.port != 6543:
        return {}
    host = (url.host or "").lower().removesuffix(".")
    if host.endswith(".pooler.supabase.com") or (host.startswith("db.") and host.endswith(".supabase.co")):
        return {"prepare_threshold": None}
    return {}


def make_engine(database_url: str) -> Engine:
    database_url = normalize_database_url(database_url)
    if database_url.startswith("sqlite"):
        options: dict[str, object] = {"connect_args": {"check_same_thread": False}}
        if database_url in {"sqlite://", "sqlite:///:memory:"}:
            options["poolclass"] = StaticPool
        return create_engine(database_url, **options)
    return create_engine(database_url, pool_pre_ping=True, connect_args=database_connect_args(database_url))


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_session(factory: sessionmaker[Session]) -> Generator[Session, None, None]:
    with factory() as session:
        yield session
