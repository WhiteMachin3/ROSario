"""Per-module remediation recommendations, tailored to each vulnerability.

Static `module_name -> {title, steps[], references[]}` lookup injected into
findings (see `AttackModule.execute`) so reports and PDFs explain how to address
each weakness. Each module has concrete, actionable steps; modules without an
entry do not add a remediation section.

The data now lives in the single source `module_metadata.MODULE_META`; this
module derives the table for backward compatibility and exposes the accessor.
"""
from __future__ import annotations

from typing import Dict, Optional

from .module_metadata import MODULE_META

# module_name -> {title, steps[], references[]}. Derived from MODULE_META.
REMEDIATIONS: Dict[str, dict] = {
    name: m["remediation"] for name, m in MODULE_META.items() if m.get("remediation")
}


def remediation_for(module_name: str) -> Optional[dict]:
    """Return the detailed remediation for a module, or None if it is unmapped."""
    return REMEDIATIONS.get(module_name)
