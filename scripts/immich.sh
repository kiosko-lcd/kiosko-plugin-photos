#!/bin/sh
# A throwaway Immich for scripts/capture-immich.ts and the live test:
#   scripts/immich.sh up     start it (first time: ~3.5 GB of images), on http://127.0.0.1:32283
#   scripts/immich.sh down   stop it and delete its data
# Its library and database go in tmp/immich (ignored by git).
set -e
here=$(cd "$(dirname "$0")" && pwd)
work="$here/../tmp/immich"
mkdir -p "$work"
cp "$here/immich/docker-compose.yml" "$work/docker-compose.yml"
cp "$here/immich/env" "$work/.env"
cd "$work"
case "$1" in
  up)
    docker compose -p kiosko-photos-immich up -d
    echo "waiting for Immich…"
    until curl -sf http://127.0.0.1:32283/api/server/ping >/dev/null; do sleep 2; done
    echo "Immich on http://127.0.0.1:32283 — now: node --conditions=source scripts/capture-immich.ts"
    ;;
  down)
    docker compose -p kiosko-photos-immich down -v
    # Its files are written by the containers' users: removed from inside one.
    docker run --rm -v "$work:/w" alpine:3 sh -c 'rm -rf /w/library /w/postgres'
    rm -rf "$work"
    ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
