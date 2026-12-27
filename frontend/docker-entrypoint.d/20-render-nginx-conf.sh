#!/bin/sh
# Replace only our own marker and preserve Nginx runtime variables such as
# $host and $request_uri. The host port mapping replaces the public port, so
# the frontend receives FRONTEND_HTTPS_PORT from Compose.
set -eu

https_port=${FRONTEND_HTTPS_PORT:-8443}
case "$https_port" in
    ''|*[!0-9]*)
        echo "[nginx] FRONTEND_HTTPS_PORT must be a numeric TCP port" >&2
        exit 1
        ;;
esac
if [ "$https_port" -lt 1 ] || [ "$https_port" -gt 65535 ]; then
    echo "[nginx] FRONTEND_HTTPS_PORT is outside the 1-65535 range" >&2
    exit 1
fi

template=/etc/nginx/conf.d/default.conf.template
config=/etc/nginx/conf.d/default.conf
sed "s/__FRONTEND_HTTPS_PORT__/$https_port/g" "$template" > "$config"
if grep -q '__FRONTEND_HTTPS_PORT__' "$config"; then
    echo "[nginx] an unsubstituted placeholder remains in default.conf" >&2
    exit 1
fi
echo "[nginx] redirecting HTTP → HTTPS on port $https_port"
