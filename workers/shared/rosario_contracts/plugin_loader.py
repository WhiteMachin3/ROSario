"""Discover custom AttackModule plugins without modifying the core (`MODULE_REGISTRY` in `celery_worker.py`).

Convention: any non-hidden, non-package `.py` file under `modules/custom/` that defines one or more `AttackModule` subclasses with `MODULE_NAME` is registered automatically. See `custom_module_template.py` in each worker (`workers/ros{1,2}/modules/custom/`) for a working example.

Do not use `importlib.import_module` on the `modules.custom` package, which requires `__init__.py` and every plugin to be valid for the package to import. Instead, use `importlib.util.spec_from_file_location` file by file: a broken plugin will be skipped with a warning and will not prevent other plugins from loading."""
from __future__ import annotations

import importlib.util
import logging
from pathlib import Path
from types import ModuleType
from typing import Dict, Iterator, Tuple, Type

from .base import AttackModule

logger = logging.getLogger(__name__)


def _plugin_classes(mod: ModuleType, filename: str) -> Iterator[Tuple[str, Type[AttackModule]]]:
    """Inspect one imported plugin without letting a broken attribute stop discovery."""
    try:
        attr_names = dir(mod)
    except Exception as exc:
        logger.warning("plugin_loader: %s failed to list attributes: %s", filename, exc)
        return

    for attr_name in attr_names:
        try:
            attr = getattr(mod, attr_name)
            if not isinstance(attr, type) or attr is AttackModule or not issubclass(attr, AttackModule):
                continue
            name = getattr(attr, "MODULE_NAME", "")
        except Exception as exc:
            logger.warning("plugin_loader: %s attribute %s failed: %s", filename, attr_name, exc)
            continue
        if not isinstance(name, str):
            logger.warning("plugin_loader: %s has a non-string MODULE_NAME; ignored", filename)
            continue
        if name:
            yield name, attr


def load_custom_modules(custom_dir: "str | Path", existing: Dict[str, Type[AttackModule]]) -> Dict[str, Type[AttackModule]]:
    """Import each `.py` in `custom_dir` and return {MODULE_NAME: class} for the
    valid plugins. A `MODULE_NAME` that collides with `existing` (the core)
    or with another already discovered plugin is ignored — a plugin never overrides
    a core module or a previously loaded plugin (alphabetical order).
    """
    discovered: Dict[str, Type[AttackModule]] = {}
    base = Path(custom_dir)
    if not base.is_dir():
        return discovered

    for py_file in sorted(base.glob("*.py")):
        if py_file.name.startswith("_"):
            continue
        module_qualname = f"modules.custom.{py_file.stem}"
        try:
            spec = importlib.util.spec_from_file_location(module_qualname, py_file)
            if spec is None or spec.loader is None:
                logger.warning("plugin_loader: could not create spec for %s", py_file.name)
                continue
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
        except Exception as exc:
            logger.warning("plugin_loader: %s failed to import: %s", py_file.name, exc)
            continue

        for name, attr in _plugin_classes(mod, py_file.name):
            if name in existing:
                logger.warning(
                    "plugin_loader: %s (%s) collides with a core module; ignored",
                    name, py_file.name,
                )
                continue
            if name in discovered:
                logger.warning(
                    "plugin_loader: %s (%s) collides with another loaded plugin; ignored",
                    name, py_file.name,
                )
                continue
            discovered[name] = attr
            logger.info("plugin_loader: custom module loaded: %s (%s)", name, py_file.name)

    return discovered
