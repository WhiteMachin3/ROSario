"""Static mapping from modules to MITRE ATT&CK techniques.

Each attack module declares the techniques it uses. Two ATT&CK matrices are used because ROS spans IT and OT:

  - **Enterprise** (`Txxxx`) — general network/host surface.
  - **ICS** (`T0xxx`) — cyber-physical control plane (control/view manipulation, unauthorized commands, OT denial of service).

A technique describes *what is attempted*, regardless of outcome, so it is added to every finding from the module (see `AttackModule.execute`). A module may override the list on an individual finding before returning it.

Canonical technique URLs (constructed by the frontend):
    T1040      → https://attack.mitre.org/techniques/T1040/
    T1499.004  → https://attack.mitre.org/techniques/T1499/004/
    T0832      → https://attack.mitre.org/techniques/T0832/"""
from __future__ import annotations

from typing import Dict, List

from .module_metadata import MODULE_META

# module_name → [technique_id, ...]. Derived from the single source MODULE_META
# (see module_metadata.py); the name is retained for backward compatibility.
MODULE_TECHNIQUES: Dict[str, List[str]] = {
    name: list(m["mitre"]) for name, m in MODULE_META.items() if m.get("mitre")
}


def techniques_for(module_name: str) -> List[str]:
    """Return the list of MITRE techniques for a module (empty if unmapped)."""
    return list(MODULE_TECHNIQUES.get(module_name, []))
