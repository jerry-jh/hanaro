"""Checked-in evidence for the public Deck8 deployment."""

import json
from functools import lru_cache

from app.config import DEFAULT_CONTRACT_ROOT
from app.contract_registry import ContractRegistry


@lru_cache(maxsize=1)
def _recorded_evidence() -> dict | None:
    path = DEFAULT_CONTRACT_ROOT / "deployments" / "giwa-sepolia-deck8-evidence.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def load_deck8_evidence(registry: ContractRegistry) -> dict | None:
    if registry.network != "giwa-sepolia-deck8":
        return None
    evidence = _recorded_evidence()
    if (not evidence or evidence["complete"] is not True or evidence["local"] is not False
            or evidence["network"] != registry.network or evidence["chainId"] != registry.chain_id
            or evidence["deploymentBlock"] != registry.deployment_block
            or evidence["scenarioPeriod"] != registry.scenario_period
            or {address.lower() for address in evidence["contracts"].values()}
            != {address.lower() for address in registry.addresses.values()}):
        return None
    return evidence
