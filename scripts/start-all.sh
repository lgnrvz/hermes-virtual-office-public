#!/usr/bin/env bash
# Start the office server and the Hermes bridge together in one terminal.
# Requires server.js (run "npm run build" first) and python3 for the bridge.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_DIR"

if [[ ! -f server.js ]]; then
  echo "server.js not found - run 'npm run build' first." >&2
  exit 1
fi

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

PORT="${PORT:-8802}"
HOST="${HOST:-127.0.0.1}"
export PORT HOST
export NODE_ENV=production
export OFFICE_URL="${OFFICE_URL:-http://127.0.0.1:${PORT}}"

node server.js &
SERVER_PID=$!
python3 bridge/hermes_office_bridge.py &
BRIDGE_PID=$!

cleanup() {
  kill "$SERVER_PID" "$BRIDGE_PID" 2>/dev/null || true
  wait "$SERVER_PID" "$BRIDGE_PID" 2>/dev/null || true
}
trap cleanup INT TERM

echo "Hermes Pixel Office: http://localhost:${PORT}"
echo "Press Ctrl+C to stop both processes."
wait -n "$SERVER_PID" "$BRIDGE_PID"
cleanup
