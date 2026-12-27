FROM node:24-alpine AS builder

WORKDIR /app

# package.json first → the dependency installation layer is cached between builds
# when only source code changes. --no-audit --no-fund speeds up npm install
# skipping unnecessary lookups.
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

COPY index.html postcss.config.js precompress.mjs tailwind.config.ts tsconfig.json vite.config.ts ./
COPY src/ ./src/
RUN --mount=type=cache,id=rosario-frontend-tsc,target=/app/node_modules/.cache/tsc,sharing=locked \
    npm run build && node precompress.mjs

# Final stage: Nginx + dist + config only. No Node or node_modules.
FROM nginx:alpine

# wget for the Compose healthcheck (Alpine does not include curl by default).
# openssl to generate the self-signed TLS certificate at startup.
RUN apk add --no-cache wget openssl

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf.template
# --chmod: the certificate-generation script must be executable so
# the base image entrypoint (/docker-entrypoint.sh) picks it up from
# /docker-entrypoint.d/ at startup.
COPY --chmod=0755 docker-entrypoint.d/10-generate-tls-cert.sh /docker-entrypoint.d/10-generate-tls-cert.sh
COPY --chmod=0755 docker-entrypoint.d/20-render-nginx-conf.sh /docker-entrypoint.d/20-render-nginx-conf.sh

EXPOSE 80 443

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q --spider http://localhost/nginx-health || exit 1
