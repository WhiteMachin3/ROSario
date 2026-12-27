"""Retention of local recordings by age and disk usage."""
import logging
from pathlib import Path

from app.config import settings

logger = logging.getLogger(__name__)


def _artifact_units(directory: Path) -> list[tuple[float, int, Path]]:
    """List top-level artifact "units" in a directory: each standalone file or
    each subdirectory as an atomic unit. This avoids partially deleting a raw
    rosbag2, which is a directory containing multiple files (SQLite plus
    metadata.yaml). Returns (mtime, size_bytes, path).

    `bags_dir/input/` (user-uploaded rosbags for analysis or playback) is the
    only exception: each standalone file or rosbag2 subdirectory is treated as
    an independent unit. The `input` directory's mtime is refreshed on every
    upload and does not reflect the age of artifacts already inside it.
    """
    units = []
    if directory.is_symlink() or not directory.is_dir():
        return units
    for entry in directory.iterdir():
        try:
            if entry.name == "input" and not entry.is_symlink() and entry.is_dir():
                for upload in entry.iterdir():
                    _append_unit(units, upload)
            else:
                _append_unit(units, entry)
        except OSError as exc:
            logger.warning("Cannot inspect %s: %s", entry, exc)
    return units


def _append_unit(units: list[tuple[float, int, Path]], path: Path) -> None:
    if path.is_symlink():
        return
    stat = path.stat()
    if path.is_file():
        size = stat.st_size
    elif path.is_dir():
        size = sum(p.stat().st_size for p in path.rglob("*") if not p.is_symlink() and p.is_file())
    else:
        return
    units.append((stat.st_mtime, size, path))


def _remove_unit(path: Path) -> None:
    import shutil
    if path.is_dir():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


def sweep_old_artifacts() -> None:
    """Sweep PCAPs and rosbags using two independent mechanisms:

    1. **By age**: remove files older than `artifact_retention_days`.
    2. **By total size**: if combined PCAP and rosbag usage exceeds
       `artifact_total_cap_mb`, remove the oldest artifacts (by mtime) until
       usage is below the cap, without waiting for age expiry. This covers
       periods of heavy activity when no files are old but the volume is full.

    Includes standalone files, raw rosbag2 directories (kept intentionally
    alongside their .tar.gz archive; see `ros2_bag_steal.py`), and user-uploaded
    rosbags in `bags_dir/input/`. Uploaded files used to be missed because the
    non-recursive `iterdir()` plus `is_file()` filter skipped that directory,
    leaving uploads (up to 500 MB each) indefinitely. Best effort: filesystem
    errors are logged and never prevent startup.
    """
    import time

    all_units: list[tuple[float, int, Path]] = []
    for directory in (settings.pcaps_dir, settings.bags_dir):
        all_units.extend(_artifact_units(Path(directory)))

    removed = 0

    days = settings.artifact_retention_days
    if days > 0:
        cutoff = time.time() - days * 86400
        remaining: list[tuple[float, int, Path]] = []
        for mtime, size, path in all_units:
            if mtime < cutoff:
                try:
                    _remove_unit(path)
                    removed += 1
                except OSError as e:
                    logger.warning("retention: could not remove %s: %s", path, e)
                    remaining.append((mtime, size, path))
            else:
                remaining.append((mtime, size, path))
        all_units = remaining

    cap_mb = settings.artifact_total_cap_mb
    if cap_mb > 0:
        removed += _enforce_size_cap(all_units, cap_mb * 1024 * 1024)

    if removed:
        logger.info(
            "retention: removed %d artifact(s) (age>%dd and/or total cap %dMB)",
            removed, days, cap_mb,
        )


def _enforce_size_cap(units: list[tuple[float, int, Path]], cap_bytes: int) -> int:
    total = sum(size for _, size, _ in units)
    if total <= cap_bytes:
        return 0
    removed = 0
    for _, size, path in sorted(units, key=lambda unit: unit[0]):
        if total <= cap_bytes:
            break
        try:
            _remove_unit(path)
        except OSError as exc:
            logger.warning("retention (size cap): could not remove %s: %s", path, exc)
        else:
            total -= size
            removed += 1
    return removed
