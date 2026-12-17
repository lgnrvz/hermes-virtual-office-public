#!/usr/bin/env bash
# Install Hermes Pixel Office as two systemd *user* units:
#   hermes-pixel-office.service   -> Node server (UI + API + WebSocket)
#   hermes-office-bridge.service  -> Python bridge (Hermes state -> office)
#
# Usage:
#   ./scripts/install-systemd.sh [--port 8802] [--host 127.0.0.1] [--hermes-home ~/.hermes]
#
# The units are written to ~/.config/systemd/user/ with repository paths
# rewritten from the template's %h/repos/hermes-virtual-office-public.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8802}"
HOST="${HOST:-127.0.0.1}"
HERMES_HOME="${HERMES_HOME:-$HOME/.hermes}"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="${2:?}"; shift 2 ;;
    --host) HOST="${2:?}"; shift 2 ;;
    --hermes-home) HERMES_HOME="${2:?}"; shift 2 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ ! -f "$REPO_DIR/server.js" ]]; then
  echo "server.js not found in $REPO_DIR - run 'npm install && npm run build' first." >&2
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required for the bridge." >&2
  exit 1
fi

mkdir -p "$UNIT_DIR"

# Rewrite the template's placeholder repo/home values for this machine.
render() {
  local src="$1" dest="$2"
  sed \
    -e "s|%h/repos/hermes-virtual-office-public|$REPO_DIR|g" \
    -e "s|^Environment=PORT=.*|Environment=PORT=$PORT|" \
    -e "s|^Environment=HOST=.*|Environment=HOST=$HOST|" \
    -e "s|^Environment=HERMES_HOME=.*|Environment=HERMES_HOME=$HERMES_HOME|" \
    -e "s|^Environment=OFFICE_URL=.*|Environment=OFFICE_URL=http://${HOST/0.0.0.0/127.0.0.1}:$PORT|" \
    -e "s|%h/|$HOME/|g" \
    "$src" > "$dest"
}

render "$REPO_DIR/deploy/hermes-pixel-office.service" "$UNIT_DIR/hermes-pixel-office.service"
render "$REPO_DIR/deploy/hermes-office-bridge.service" "$UNIT_DIR/hermes-office-bridge.service"

echo "Installed:"
echo "  $UNIT_DIR/hermes-pixel-office.service"
echo "  $UNIT_DIR/hermes-office-bridge.service"
echo
echo "Enable and start them with:"
echo "  systemctl --user daemon-reload"
echo "  systemctl --user enable --now hermes-pixel-office.service hermes-office-bridge.service"
echo
echo "Logs:"
echo "  journalctl --user -u hermes-pixel-office -f"
echo "  journalctl --user -u hermes-office-bridge -f"
