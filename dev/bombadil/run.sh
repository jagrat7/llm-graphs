#!/usr/bin/env bash
# Builds the app, serves the build on a spare port, and lets Bombadil explore it.
# Extra arguments go to `bombadil browser test`, e.g. `--width 390 --height 844`.
set -euo pipefail
cd "$(dirname "$0")/../.."

port=${BOMBADIL_PORT:-3100}
time_limit=${BOMBADIL_TIME_LIMIT:-5m}

bun run build

(
  set -a
  [ -f .env ] && . ./.env
  set +a
  PORT=$port exec node .output/server/index.mjs
) &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT

for _ in $(seq 60); do
  curl -sf -o /dev/null "http://localhost:$port/api/health" && break
  sleep 1
done

bunx bombadil browser test \
  --headless \
  --instrument-javascript files \
  --exit-on-violation \
  --time-limit "$time_limit" \
  "$@" \
  "http://localhost:$port/" dev/bombadil/specification.ts
