"""Publish an offline backup only after all three volumes have been staged."""
from contextlib import ExitStack
from pathlib import Path
import signal
import tarfile
import tempfile


VOLUMES = ("pcaps_data", "bags_data", "app_data")


def restore(source: Path, destination: Path) -> None:
    roots = [destination / name for name in VOLUMES]
    for root in roots:
        if any(root.iterdir()):
            raise RuntimeError(f"Destination {root.name} is not empty. Use a fresh Compose project.")

    # Stage beside the final paths so each rename stays on one filesystem.
    # Only temporary directories created here may be removed on failure.
    with ExitStack() as stack:
        stages = {}
        for root in roots:
            stage = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix=".restore-", dir=root)))
            stages[root] = stage
            with tarfile.open(source / f"{root.name}.tar", "r:") as archive:
                archive.extractall(stage, filter="data")

        published = []
        try:
            for root, stage in stages.items():
                if any(entry != stage for entry in root.iterdir()):
                    raise RuntimeError(f"Destination {root.name} changed during restore")
                for entry in stage.iterdir():
                    target = root / entry.name
                    if target.exists() or target.is_symlink():
                        raise FileExistsError(target)
                    # Register before rename so interruption cannot lose a move.
                    published.append((entry, target, entry.stat().st_ino))
                    entry.rename(target)
        except BaseException:
            for entry, target, inode in reversed(published):
                if not entry.exists() and target.exists() and target.lstat().st_ino == inode:
                    target.rename(entry)
            raise


def interrupted(signum, _frame):
    raise SystemExit(128 + signum)


if __name__ == "__main__":
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, interrupted)
    restore(Path("/src"), Path("/restore"))
