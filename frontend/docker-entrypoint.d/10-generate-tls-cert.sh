#!/bin/sh
# Generate a self-signed TLS certificate on the container's first start.
# It is stored in the `nginx_certs` volume (see docker-compose.yml) so it is
# not regenerated on every `docker compose up -d --build`, which would invalidate
# the trust exception the browser may already have accepted.
#
# The SAN covers localhost/127.0.0.1 plus LAN_IP if set in .env. Without it,
# a client connecting through the LAN IP (e.g. a mobile device) also gets a
# "name mismatch" warning in addition to the self-signed warning. Some mobile
# browsers are stricter than desktop browsers, especially for the live activity/log
# WebSocket (wss://) handshake. Setting this is useful even though the "untrusted"
# warning itself cannot be avoided without a real CA.
#
# Store the SAN used alongside the certificate (`rosario.san`) so we can detect
# when it changes (e.g. LAN_IP is set/changed in `.env`); otherwise, a certificate
# with the old SAN would remain in the volume indefinitely.
set -eu

CERT_DIR=/etc/nginx/certs
CERT="$CERT_DIR/rosario.crt"
KEY="$CERT_DIR/rosario.key"
SAN_FILE="$CERT_DIR/rosario.san"

mkdir -p "$CERT_DIR"

SAN="DNS:localhost,DNS:rosario.local,IP:127.0.0.1"
if [ -n "${LAN_IP:-}" ]; then
    SAN="$SAN,IP:$LAN_IP"
fi

if [ ! -f "$CERT" ] || [ ! -f "$KEY" ] || [ "$(cat "$SAN_FILE" 2>/dev/null || true)" != "$SAN" ]; then
    echo "[tls] generating self-signed certificate in $CERT_DIR (SAN: $SAN)"
    openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
        -keyout "$KEY" -out "$CERT" \
        -subj "/CN=rosario.local/O=ROSario" \
        -addext "subjectAltName=$SAN"
    chmod 600 "$KEY"
    echo "$SAN" > "$SAN_FILE"
else
    echo "[tls] existing certificate in $CERT_DIR (SAN: $SAN); leaving it unchanged"
fi
