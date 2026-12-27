# Data integrity

[FAQ](index.md) · [Español](data-integrity.md)

## Campaigns and restarts

Closing or archiving the active campaign selects another open campaign. If none remains, the application creates a new default campaign. Deleting a campaign or scan removes its associated history. If another campaign refers to a target that deletion would remove, the API returns HTTP 409. Annotations are deleted in the same transaction. File and Redis cleanup starts after SQLite commits; maintenance retries pending cleanup.

The schema revision is stored in `PRAGMA user_version`. Before upgrading, stop all instances that share the database and make a backup. The startup lock requires those processes to share the SQLite directory and a filesystem that supports `flock`. The first API process recovers interrupted states. This lock detects API processes only; it does not check external executors.

## Backup and recovery

With the project stopped and Python 3 available, `make backup` archives the database, captures and recordings. Keep the original in a private location. The SHA-256 manifest detects accidental corruption. Restore only backups of known provenance.

`make restore f=backups/archive.tar.gz` requires empty or new volumes. It checks all three components, the manifest and SQLite integrity before writing to volumes. Older archives without a manifest require all three components and produce a warning. If extraction fails for lack of space, volumes may be left partially written. Keep the archive and retry into an empty destination.

To inspect broken history references in a stopped local copy, keep the SQLite file and its auxiliary files together. Run `python3 scripts/repair_history.py copy/rosario.db review` with a new destination directory. Inspect `review/orphan-history.jsonl` and the resulting `review/rosario.db`. The utility only sets aside history rows with broken campaign or target references. It does not replace the deployed database. It stops if other broken references exist.
