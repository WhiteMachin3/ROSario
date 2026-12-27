FROM python:3.11-slim

ENV WEB_CONCURRENCY=2 PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# curl: Compose healthcheck. tini: signal reaper. gosu: drop to non-root.
# libpango/cairo/gdk-pixbuf + fonts: WeasyPrint PDF rendering backend.
RUN --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    --mount=type=cache,target=/var/cache/apt,sharing=locked \
    apt-get update \
    && apt-get install -y --no-install-recommends \
       curl tini gosu \
       libpango-1.0-0 libpangocairo-1.0-0 libcairo2 libgdk-pixbuf-2.0-0 \
       libffi8 shared-mime-info fonts-dejavu-core

# Non-root user for the long-running process (5.a). The backend is a FastAPI
# API and needs no privileges, unlike the workers that require NET_RAW.
RUN useradd --create-home --uid 10001 app

WORKDIR /app

COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip pip install --no-compile -r requirements.txt && pip check

# Create data directories owned by app BEFORE mounting: Docker initializes
# new named volumes with this ownership. For existing volumes, entrypoint
# resets ownership at startup. Make /app owned by app for code reload.
RUN mkdir -p /data/pcaps /data/bags \
    && chown -R app:app /data && chown app:app /app

COPY --chown=app:app --chmod=0755 entrypoint.sh ./
COPY --chown=app:app app/ ./app/

ENTRYPOINT ["/usr/bin/tini", "--", "/app/entrypoint.sh"]
# --forwarded-allow-ips is added in entrypoint.sh from the environment variable
# FORWARDED_ALLOW_IPS (set in docker-compose.yml to the static IP of the
# frontend) — NEVER "*" here: that trusted X-Forwarded-For from
# anyone who could reach the backend, not just the legitimate Nginx proxy.
CMD ["uvicorn", "app.main:app", \
     "--host", "0.0.0.0", "--port", "8000", \
     "--proxy-headers"]
