#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if command -v python3.11 >/dev/null 2>&1; then
  python_bin="${HANARO_PYTHON:-python3.11}"
else
  python_bin="${HANARO_PYTHON:-python3}"
fi

stage="contracts"
trap 'status=$?; printf "\nCheck failed in %s (exit %s).\n" "$stage" "$status" >&2' ERR

printf '\n== Contracts ==\n'
(
  cd "$ROOT/contracts"
  forge build
  forge test
  forge fmt --check
  "$python_bin" tools/local_kit.py check
  "$python_bin" -m unittest discover -s test -p test_deck8_funding.py
)

stage="backend"
printf '\n== Backend (SQLite) ==\n'
(
  cd "$ROOT/backend"
  if [[ ! -x .venv/bin/python ]]; then
    "$python_bin" -m venv .venv
  fi
  .venv/bin/python -m pip install --disable-pip-version-check -q -r requirements.txt
  env PYTHON_DOTENV_DISABLED=1 DATABASE_URL=sqlite:// CHAIN_RPC_URL= \
    CHAIN_DEPLOYMENT_FILE= CHAIN_WRITES_ENABLED=false CHAIN_SUBMISSION_TESTS=0 \
    POSTGRES_TESTS=0 GIWA_RPC_URL= .venv/bin/python -m pytest -q
)

for app in console frontend-v2; do
  stage="frontend/$app"
  printf '\n== %s ==\n' "$stage"
  (
    cd "$ROOT/frontend/apps/$app"
    export NEXT_TELEMETRY_DISABLED=1
    npm ci
    npm test
    npm run typecheck
    npm run lint --if-present
    npm run build --if-present
  )
done

printf '\nAll checks passed (contracts, backend SQLite, console, frontend-v2).\n'
