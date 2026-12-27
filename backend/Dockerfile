# Build the pinned Pillow source without shipping a compiler in the API image.
FROM python:3.11-slim-trixie AS dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential zlib1g-dev libjpeg-dev libtiff-dev libwebp-dev libopenjp2-7-dev \
    libfreetype-dev liblcms2-dev libavif-dev libharfbuzz-dev libfribidi-dev
COPY requirements.txt /tmp/requirements.txt
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --no-compile --prefix=/install --ignore-installed -r /tmp/requirements.txt

FROM python:3.11-slim-trixie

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
       libffi8 shared-mime-info fonts-dejavu-core \
       libjpeg62-turbo libtiff6 libwebpmux3 libwebpdemux2 libopenjp2-7 \
       libfreetype6 liblcms2-2 libavif16 libharfbuzz0b libfribidi0

# Non-root user for the long-running process (5.a). The backend is a FastAPI
# API and needs no privileges, unlike the workers that require NET_RAW.
RUN useradd --create-home --uid 10001 app

WORKDIR /app

COPY requirements.txt .
COPY --from=dependencies /install/ /usr/local/
RUN pip check && python -c "from PIL import Image, _imagingmath; from weasyprint import HTML"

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
