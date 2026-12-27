#!/bin/sh
# Start as root only to ensure the non-root `app` user can write to mounted
# volumes (Docker creates them as root-owned by default), then immediately
# drop privileges with gosu before exec'ing the actual process (5.a).
# The long-running backend does NOT run as root: it does not need NET_RAW,
# unlike the workers, which retain it.
set -e

pcaps=${PCAPS_DIR:-/data/pcaps}
bags=${BAGS_DIR:-/data/bags}

# Traverse nested volume mounts once. Leave already-owned files untouched.
prepare_tree() {
    if ! find "$1" ! -type l \( ! -user app -o ! -group app \) -exec chown -h app:app {} +; then
        echo "Cannot prepare ownership under $1" >&2
        exit 1
    fi
}

for dir in /data "$pcaps" "$bags"; do
    if [ ! -d "$dir" ] || [ -L "$dir" ] || [ "$dir" -ef / ]; then
        echo "Missing or invalid storage directory: $dir" >&2
        exit 1
    fi
done
prepare_tree /data
for dir in "$pcaps" "$bags"; do
    case "$dir" in
        /data|/data/*) ;;
        *) prepare_tree "$dir" ;;
    esac
done

# Check effective permissions after dropping privileges, including read-only mounts.
gosu app sh -ec '
    for dir do
        if ! [ -r "$dir" ] || ! [ -w "$dir" ] || ! [ -x "$dir" ]; then
            echo "Application user cannot access storage directory: $dir" >&2
            exit 1
        fi
    done
' sh /data "$pcaps" "$bags"

# --forwarded-allow-ips lives here (not in the Dockerfile) so it can be read
# from an environment variable: docker-compose sets FORWARDED_ALLOW_IPS to the
# frontend's static IP (the only legitimate proxy). Fall back to 127.0.0.1
# (uvicorn's default) if unset — never use "*".
exec gosu app "$@" --forwarded-allow-ips "${FORWARDED_ALLOW_IPS:-127.0.0.1}"
