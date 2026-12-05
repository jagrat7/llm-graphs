#!/usr/bin/env bash
# Builds the app, serves the build on a spare port, and lets Bombadil explore it.
# BOMBADIL_MODE=fuzz runs many short runs from a fresh page load in parallel, each with a random
# subset of actions, instead of one long run. Extra arguments go to Bombadil, e.g.
# `--width 390 --height 844`.
set -euo pipefail
cd "$(dirname "$0")/../.."

port=${BOMBADIL_PORT:-3100}
time_limit=${BOMBADIL_TIME_LIMIT:-3m}
mode=${BOMBADIL_MODE:-test}

case $mode in
  test) mode_flags=(--time-limit "$time_limit") ;;
  fuzz)
    mode_flags=(
      --time-limit-fuzz "$time_limit"
      --time-limit-run "${BOMBADIL_RUN_LIMIT:-30s}"
      --parallelism "${BOMBADIL_PARALLELISM:-2}"
      --swarm
    )
    ;;
  *)
    echo "BOMBADIL_MODE must be test or fuzz, not $mode" >&2
    exit 2
    ;;
esac

bun run build

(
  set -a
  [ -f .env ] && . ./.env
  set +a
  X_POSTS_FIXTURE=${X_POSTS_FIXTURE-dev/bombadil/x-posts.json} PORT=$port exec node .output/server/index.mjs
) &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT

for _ in $(seq 60); do
  curl -sf -o /dev/null "http://localhost:$port/api/health" && break
  sleep 1
done

bunx bombadil browser "$mode" \
  --headless \
  --instrument-javascript files \
  --exit-on-violation \
  "${mode_flags[@]}" \
  "$@" \
  "http://localhost:$port/" dev/bombadil/specification.ts
