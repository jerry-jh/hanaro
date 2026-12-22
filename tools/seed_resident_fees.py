#!/usr/bin/env python3
"""Validate and optionally import evidenced household fees into the backend DB."""
import argparse
import os
from pathlib import Path
import sys
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, field_validator
from sqlalchemy.exc import SQLAlchemyError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.database import make_engine, make_session_factory  # noqa: E402
from app.models import ResidentMaintenanceFee  # noqa: E402


class FeeRow(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    building_id: str = Field(min_length=1, max_length=128)
    resident: Literal["102", "103", "104"]
    period: int = Field(ge=100001, le=999912)
    amount: int = Field(ge=0, le=2**63 - 1)
    evidence_reference: str = Field(min_length=1, max_length=256)

    @field_validator("period")
    @classmethod
    def calendar_month(cls, period: int) -> int:
        if not 1 <= period % 100 <= 12:
            raise ValueError("Expected YYYYMM with a valid calendar month")
        return period

    @field_validator("building_id", "evidence_reference")
    @classmethod
    def nonblank_text(cls, value: str) -> str:
        if not value.strip() or "\x00" in value:
            raise ValueError("Expected nonblank text without NUL")
        return value


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="JSON file containing a list of household fee records")
    parser.add_argument("--apply", action="store_true", help="Insert into DATABASE_URL after validation")
    args = parser.parse_args()

    try:
        rows = TypeAdapter(list[FeeRow]).validate_json(args.input.read_bytes())
    except OSError:
        parser.error("Unable to read the input file")
    except ValidationError as error:
        location = error.errors(include_input=False)[0]["loc"]
        if location:
            row, *fields = location
            field = fields[0] if fields and fields[0] in FeeRow.model_fields else "record"
            parser.error(f"Row {row + 1}: invalid {field}")
        parser.error("Expected a JSON array of household fee records")

    if not rows:
        parser.error("Expected at least one household fee record")
    keys = [(row.building_id, row.resident, row.period) for row in rows]
    if len(set(keys)) != len(keys):
        parser.error("Input contains duplicate building, resident and period keys")
    if not args.apply:
        print(f"Validated {len(rows)} household fee record(s)")
        return

    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        parser.error("--apply requires DATABASE_URL in the environment")

    engine = None
    inserted = 0
    try:
        engine = make_engine(database_url)
        with make_session_factory(engine).begin() as session:
            for index, (key, row) in enumerate(zip(keys, rows), 1):
                existing = session.get(ResidentMaintenanceFee, key)
                if existing is None:
                    session.add(ResidentMaintenanceFee(**row.model_dump()))
                    inserted += 1
                elif (existing.amount, existing.evidence_reference) != (row.amount, row.evidence_reference):
                    parser.error(f"Row {index}: conflict with an existing household fee")
    except (SQLAlchemyError, ValueError):
        parser.error("Database import failed. Check DATABASE_URL and that the backend migrations are applied.")
    finally:
        if engine is not None:
            engine.dispose()
    print(f"Inserted {inserted} household fee record(s); {len(rows) - inserted} already matched")


if __name__ == "__main__":
    main()
