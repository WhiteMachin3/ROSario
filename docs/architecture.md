# ROSario · Architecture

[FAQ](index.md) · [Español](architecture.es.md)

## Services and storage

The browser talks to Nginx. Only the API accesses the campaign database. Redis databases 0 and 1 share a single memory budget.

```mermaid
flowchart LR
  UI[React] -->|HTTPS| N[Nginx]
  N -->|HTTP / WebSocket| A[FastAPI]
  A --> S[(SQLite)]
  A --> V["Files"]
  A <--> R[(Redis)]
  R <--> W1[Celery ROS 1]
  R <--> W2[Celery ROS 2]
```

## Operator session

The API checks a signed cookie on protected requests. The browser checks the session again after a reload. Signing out clears the cookie in that browser.

```mermaid
sequenceDiagram
  participant UI as React
  participant API as FastAPI
  UI->>API: GET /api/v1/auth/status
  API-->>UI: Anonymous
  UI->>API: POST /api/v1/auth/login
  API-->>UI: Signed cookie on success
  UI->>API: GET /api/v1/campaigns/active
  API-->>UI: Active campaign
  UI->>API: POST /api/v1/auth/logout
  API-->>UI: Clear cookie
```

## Data lifecycle

Deleting a campaign commits database changes before cleaning up files and Redis. Maintenance retries pending cleanup. Previously exported copies remain outside this process.

```mermaid
flowchart TD
  C[Campaign] --> H[History and evidence]
  H --> E[Exported copy]
  H --> D[Deletion committed in SQLite]
  D --> F[File and Redis cleanup]
  F -->|Pending| M[Maintenance]
  M --> F
```

[Backup and recovery](data-integrity.en.md)
