"""Precomputed CVSS 3.1 vectors and base scores by module.

The base score is calculated once with the `cvss` library on the host and hard-coded here, so workers do not need that dependency and the value is deterministic. If a vector changes, recalculate it with:

    python3 -c "from cvss import CVSS3; print(CVSS3('<vector>').base_score)"

The vector describes the *vulnerability class* demonstrated by the module (all modules assume an unauthenticated attacker on the LAN → AV:N/AC:L/PR:N/UI:N). It is added only to findings of medium severity or higher (see `AttackModule.execute`); an informational "nothing found" result should not carry a misleading CVSS score."""
from __future__ import annotations

from typing import Dict, Optional, Tuple

# Canonical vectors reused (CVSS:3.1, unauthenticated network attacker).
_FULL_SCOPE  = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H"  # 10.0 — full takeover with changed scope
_CTRL_SCOPE  = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:N/I:H/A:H"  # 10.0 — manipulates the control plane of the entire system
_SROS_BYPASS = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"  #  9.8 — full unauthenticated access
_INJECT      = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:H"  #  9.1 — injected command/data (integrity + availability)
_MITM        = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N"  #  9.1 — spoofing (confidentiality + integrity)
_INTEGRITY_H = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N"  #  7.5 — state write/modification
_AVAIL_H     = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H"  #  7.5 — denial of service
_CONF_H      = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N"  #  7.5 — exfiltration / sniffing
_RECON_LOW   = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N"  #  5.3 — attack surface disclosure

# Base score precomputed per vector (CVSS3.base_score).
_SCORES: Dict[str, float] = {
    _FULL_SCOPE:  10.0,
    _CTRL_SCOPE:  10.0,
    _SROS_BYPASS:  9.8,
    _INJECT:       9.1,
    _MITM:         9.1,
    _INTEGRITY_H:  7.5,
    _AVAIL_H:      7.5,
    _CONF_H:       7.5,
    _RECON_LOW:    5.3,
}

# module_name → vector CVSS 3.1. Derived from the single source MODULE_META (see
# module_metadata.py); vectors continue to be scored using _SCORES above.
from .module_metadata import MODULE_META  # noqa: E402

MODULE_CVSS: Dict[str, str] = {
    name: m["cvss"] for name, m in MODULE_META.items() if m.get("cvss")
}


def cvss_for(module_name: str) -> Optional[Tuple[str, float]]:
    """Return (vector, score) for a module, or None if unmapped."""
    vec = MODULE_CVSS.get(module_name)
    if vec is None:
        return None
    return vec, _SCORES[vec]
