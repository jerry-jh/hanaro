"""Vercel entrypoint for the existing FastAPI application."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "backend"))

from app.main import app as app  # noqa: E402
