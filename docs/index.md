# ROSario · Frequently asked questions

[Español](es.md) · [Architecture](architecture.md) · [Data integrity](data-integrity.en.md)

[Repository](https://github.com/WhiteMachin3/ROSario)

![ROSario](media/banner.svg)

## What do I need to review an existing report?

An exported HTML or PDF report can be read without running ROSario. Before sharing it, check screenshots, notes and attachments for identifying details. Address masking cannot remove names from free text.

## Which systems and resources does the application expect?

The reference environment is Linux with Docker Compose. The core stack uses roughly 3 GB of RAM. This estimate excludes image builds, the simulator lab and recording storage. Compatibility with other host systems has not been verified here.

## What survives a restart?

The backend stores the campaign history in SQLite. Redis holds transient events and task state. A browser preference belongs to that browser. A report, a database backup and a browser profile each preserve different information.

## Why can I sign in when the backend reports degraded health?

Login checks the operator session. The deeper health check also requires the database, Redis and both workers to respond. [Service boundaries](architecture.md) explains what each check covers.

## How should I prepare for an update?

Record the current revision, stop processes that share the database and preserve a private backup. Verify restoration on an empty destination before relying on it. Reverting the application image alone does not undo a schema migration. Read the [recovery guide](data-integrity.en.md).

## What are the limits of the demo?

The README recordings use synthetic data and a simulated API. They demonstrate navigation and review decisions. They cannot establish compatibility with a specific robot or the safety of a physical environment.

[Safety and private reporting](https://github.com/WhiteMachin3/ROSario/blob/main/SECURITY.md) · [Privacy](https://github.com/WhiteMachin3/ROSario/blob/main/PRIVACY.md) · [License](https://github.com/WhiteMachin3/ROSario/blob/main/LICENSE.md)
