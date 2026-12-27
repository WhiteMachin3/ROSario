# ROSario · Technical reference

[Back to ROSario](../README.md)

## Architecture at a glance

```
LAN                     Auditor host (workers use network_mode: host)
  another host ──HTTPS──▶ frontend (nginx :8443 TLS, :8080→301) ──▶ backend (FastAPI :8000) ──▶ redis (:6379)
                                                                          │
                                                            ┌─────────────┴─────────────┐
                                                       worker-ros1 (rospy)         worker-ros2 (rclpy)
```

- **backend** — FastAPI, SQLAlchemy/SQLite and a Celery client. The REST API and WebSocket (logs/topics) require a session, except for health checks.
- **workers** — `worker-ros1` and `worker-ros2` run with `network_mode: host` and `NET_RAW`/`NET_ADMIN`. Each registers modules in `MODULE_REGISTRY`; modules marked `any` register in both.
- **frontend** — React 18, Vite, Tailwind, Zustand and TanStack Query. nginx proxies `/api` and `/ws` and terminates TLS with a self-signed certificate generated at startup.
- **redis** — Celery broker and real-time log pub/sub. Redis runs in memory without RDB/AOF persistence.

`backend` and `redis` bind only to `127.0.0.1`, so other LAN hosts cannot reach them directly. **The frontend is the only service exposed outside localhost** (HTTPS on `0.0.0.0:8443` by default) and is the authenticated entry point. Workers use host networking to reach the robot. There is no hot reload: **changes require rebuilding the affected service image**.

The bundled worker images use **ROS 1 Noetic** and **ROS 2 Humble**. Support for other message types depends on packages installed in each worker; robot-specific types must be added to its image and rebuilt. In ROS 2, discovery and some checks apply to the DDS domain, not necessarily to one host.

---

## Quick start

```bash
# Start the core auditor stack
docker compose up -d --build
```

Open `https://localhost:8443` or `https://<host-IP>:8443` from another machine on the LAN.

> [!NOTE]
> **Self-signed certificate.** The browser will warn that the connection is not private on first visit. This is expected: choose “Advanced” and continue.

> [!TIP]
> **Sign in.** The default operator password is **`rosario`** (from `ADMIN_PASSWORD` in `.env`; this is also the fallback when `.env` is absent). A persistent warning remains until you change it in **Admin → Security**. Change it before exposing the stack to a real LAN. See *Authentication* below.

> [!TIP]
> **Host requirements.** The core stack (5 services) needs about 3 GB of RAM.

Typical workflow: **Scan** (discover targets by subnet; choose *Full* or *Safe for physical systems*) → **Recon** (inspect the robot graph) → **Audit** (run modules) → **Reports** (review findings by severity and export reports, PCAPs, bags or logs). The **dashboard** summarizes campaign posture, open operations and resource health.

---

## Modules

The core catalog has **52 modules** (18 ROS 1, 25 ROS 2 and 9 `any`) classified by phase (`recon`, `exploit`, `post`), ROS version (`1`, `2`, `any`) and severity (`info` to `critical`). Coverage includes graph and network discovery, RTPS/TCPROS sniffing, topic/TF injection and spoofing, service/parameter/clock manipulation, rosbag and `/rosout` collection, denial of service and node impersonation.

Each module also has a **physical risk level**, from N0 (passive) to N3 (may move or damage a robot). The selector displays the level and requires confirmation for N2 and N3.

The live catalog also includes **one example plugin** (`custom_example_recon`, `any`), loaded automatically from `modules/custom/` by each worker through the F11 plugin system without changing `MODULE_REGISTRY`. It is a reference template, not a real attack. The API therefore returns **53 modules** (10 marked `any`).

See the [full module catalog](modules.md) for all 52 identifiers, their function, phase and physical risk. Required and optional parameters and default duration come from each active worker manifest; the interface shows them when preparing an audit. With an active session, they are also available at `GET /api/v1/audits/modules` through the HTTPS proxy or `localhost:8000`.

---

## Authentication

ROSario uses a single operator password, with no user accounts or roles. A signed session cookie protects the API and WebSockets except `/health*`.

- **Default password:** `ADMIN_PASSWORD` in `.env` (`rosario` when unset). It applies at each start until changed in the app. After changing it in **Admin → Security**, the database value takes precedence and `.env` has no effect until the database row (`auth_config`, `password_source`) is reset manually.
- **Change the password:** Use **Admin → Security** and choose at least 8 characters. Changing it invalidates other sessions; the session that made the change stays signed in.
- **TLS:** nginx terminates HTTPS with a self-signed certificate generated on the container's first start and persisted in `nginx_certs`. Rebuilds do not replace it, so a browser's accepted trust exception remains valid. Port 80 only redirects to 443.
- **Direct backend scripts:** Requests to `localhost:8000` bypass nginx/TLS and stay on loopback. The session cookie omits the `Secure` flag for these HTTP requests based on `request.url.scheme`, so `curl` and Python clients work without additional settings.

---

## Configuration

See `.env.example` for the main settings: `REDIS_PASSWORD`, `STALE_SESSION_SECONDS`, `LOG_HISTORY_MAX`, `LOG_HISTORY_TTL_HOURS`, `ADMIN_PASSWORD`, `FRONTEND_HTTPS_PORT`, `FRONTEND_HTTP_PORT` and `FRONTEND_BIND`. `DATABASE_URL`, `PCAPS_DIR` and `BAGS_DIR` are fixed in `docker-compose.yml`; changing them in the root `.env` does not change the containers. The frontend reaches the backend through nginx on the same origin; cross-origin CORS is not used.

**`REDIS_PASSWORD`** is empty by default. Workers use `network_mode: host`, so Redis at `127.0.0.1:6379` is reachable from any host process, not only from stack containers. Set a password in `.env` to restrict that access. The backend and workers build `REDIS_URL` with the configured credentials.

**Resources and concurrency:** `WORKER_ROS1_CONCURRENCY` (default 8) and `WORKER_ROS2_CONCURRENCY` (default 4) limit parallel modules per worker; lower them when RAM is limited. Workers have a 1 GB memory cap.

---

## Development

```bash
docker compose up -d --build <service>          # Rebuild one service
# Quick fix for a worker module without rebuilding:
docker cp workers/ros2/modules/<m>.py rosario-worker-ros2-1:/app/modules/<m>.py && docker compose restart worker-ros2
```

The main directories are `backend/` (API), `workers/ros{1,2}/modules/` and `workers/shared/rosario_contracts/`, `frontend/src/`.

---

## Complete removal

`docker compose down` (without flags) **does not delete data**. Named volumes (`redis_data`, `app_data`, `pcaps_data`, `bags_data` and `nginx_certs`) survive, so a later `docker compose up` restores the database, PCAPs, bags and TLS certificate. This is expected: the stack can restart without losing history. `docker system prune` without `--volumes` also leaves named volumes intact.

To irreversibly remove all containers, volumes (audit database, PCAPs, bags and Redis cache), locally built images:

```bash
docker compose down -v --rmi local --remove-orphans
```

- `-v` / `--volumes` removes `redis_data`, `app_data` (SQLite campaigns, sessions, reports and the operator password if changed in the UI), `pcaps_data`, `bags_data` and `nginx_certs`. The next start creates a new self-signed certificate and browsers show the trust warning again. **This cannot be undone**: without a backup, audit history is lost.
- `--rmi local` removes images built with `build:` (`rosario-backend`, `rosario-frontend`, `rosario-worker-ros{1,2}`). Pulled images such as `redis:7-alpine`, `ros:noetic-ros-base` and `ros:humble-ros-base` remain. To remove those too, use `--rmi all` or `docker rmi redis:7-alpine ros:noetic-ros-base ros:humble-ros-base`.
- `--remove-orphans` removes containers for services removed from the Compose project.

Back up data before removal if you need to keep an audit campaign's history:

```bash
docker run --rm -v rosario_app_data:/data -v "$PWD":/backup alpine \
  tar czf /backup/rosario_app_data_backup.tar.gz -C /data .
```

To also delete the checkout (code, `.env` and unversioned local settings), run `cd .. && rm -rf rosario/` after the `down -v` command above. Deleting the directory alone leaves Docker containers, volumes and images behind.
