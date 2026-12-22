import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
from sqlalchemy import select

from app.database import make_engine, make_session_factory
from app.models import ResidentMaintenanceFee


TOOL = Path(__file__).resolve().parents[2] / "tools" / "seed_resident_fees.py"
FEE = {
    "building_id": "building-1",
    "resident": "102",
    "period": 202611,
    "amount": 18000,
    "evidence_reference": "fixture-fee-statement-102",
}


@pytest.fixture
def fee_database(tmp_path):
    url = f"sqlite:///{tmp_path / 'fees.db'}"
    engine = make_engine(url)
    ResidentMaintenanceFee.__table__.create(engine)
    factory = make_session_factory(engine)

    def rows():
        with factory() as session:
            return [(fee.resident, fee.period, fee.amount, fee.evidence_reference)
                    for fee in session.scalars(select(ResidentMaintenanceFee).order_by(ResidentMaintenanceFee.resident))]

    try:
        yield url, rows
    finally:
        engine.dispose()


def run_import(tmp_path, data, database_url=None, *, apply=False):
    source = tmp_path / "fees.json"
    source.write_text(json.dumps(data), encoding="utf-8")
    env = os.environ.copy()
    env.pop("DATABASE_URL", None)
    if database_url:
        env["DATABASE_URL"] = database_url
    command = [sys.executable, str(TOOL), str(source)]
    if apply:
        command.append("--apply")
    return subprocess.run(command, env=env, capture_output=True, text=True, check=False)


def test_validation_does_not_connect_to_database(tmp_path):
    result = run_import(tmp_path, [FEE], "sqlite:///no-directory/fees.db")
    assert result.returncode == 0, result.stderr
    assert "1" in result.stdout


def test_apply_requires_explicit_database_url(tmp_path):
    result = run_import(tmp_path, [FEE], apply=True)
    assert result.returncode != 0
    assert "DATABASE_URL" in result.stderr


def test_apply_persists_source_amount_and_evidence_and_is_idempotent(tmp_path, fee_database):
    url, rows = fee_database
    input_rows = [FEE, FEE | {"resident": "104", "amount": 0, "evidence_reference": "fixture-fee-statement-104"}]
    for _ in range(2):
        result = run_import(tmp_path, input_rows, url, apply=True)
        assert result.returncode == 0, result.stderr
    assert rows() == [
        ("102", 202611, 18000, "fixture-fee-statement-102"),
        ("104", 202611, 0, "fixture-fee-statement-104"),
    ]


@pytest.mark.parametrize("invalid", [
    {"resident": "105"}, {"period": 202613}, {"amount": -1}, {"amount": False},
    {"amount": "18000"}, {"evidence_reference": "  "}, {"evidence_reference": "x" * 257},
])
def test_invalid_input_rejects_entire_batch(tmp_path, fee_database, invalid):
    url, rows = fee_database
    result = run_import(tmp_path, [FEE, FEE | {"resident": "103"} | invalid], url, apply=True)
    assert result.returncode != 0
    assert f"Row 2: invalid {next(iter(invalid))}" in result.stderr
    assert rows() == []


def test_duplicate_input_keys_fail_validation(tmp_path, fee_database):
    url, rows = fee_database
    result = run_import(tmp_path, [FEE, FEE | {"amount": 5000}], url, apply=True)
    assert result.returncode != 0
    assert "duplicate" in result.stderr
    assert rows() == []


def test_conflicting_existing_fee_rolls_back_other_rows(tmp_path, fee_database):
    url, rows = fee_database
    assert run_import(tmp_path, [FEE], url, apply=True).returncode == 0
    result = run_import(tmp_path, [FEE | {"resident": "103"}, FEE | {"amount": 5000}], url, apply=True)
    assert result.returncode != 0
    assert "conflict" in result.stderr
    assert rows() == [("102", 202611, 18000, "fixture-fee-statement-102")]
