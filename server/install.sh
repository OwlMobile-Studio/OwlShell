#!/usr/bin/env bash
# Install or update the OwlShell relay. Run as root ON THE VPS.
#
#   scp -r server/ your-vps:/tmp/owlshell-server
#   ssh your-vps "sudo bash /tmp/owlshell-server/install.sh"
#
# Idempotent: safe to re-run to update relay.js. It never overwrites your
# certificate, your key or your allowlist.
set -euo pipefail

# Overridable so the installer can be exercised somewhere harmless before it is
# pointed at a real machine.
DIR="${OWL_RELAY_DIR:-/opt/owlshell-relay}"
UNIT="${OWL_UNIT_PATH:-/etc/systemd/system/owlshell-relay.service}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${OWL_RELAY_PORT:-8443}"

if [ "$(id -u)" -ne 0 ] && [ "$DIR" = /opt/owlshell-relay ]; then
  echo "Run this as root (sudo bash install.sh)." >&2; exit 1
fi
NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "node is not installed. Install Node 18+ first." >&2; exit 1; }

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || { echo "Node 18+ required, found $(node -v)." >&2; exit 1; }

install -d -m 0755 "$DIR"
install -m 0644 "$SRC/relay.js" "$DIR/relay.js"
echo "installed $DIR/relay.js"

# --- things we must not clobber ----------------------------------------------
if [ ! -f "$DIR/relay.crt" ] || [ ! -f "$DIR/relay.key" ]; then
  echo "No relay certificate yet. Creating one."
  CN="${OWL_RELAY_CN:-$(hostname -f 2>/dev/null || hostname)}"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
    -days 3650 -nodes -keyout "$DIR/relay.key" -out "$DIR/relay.crt" \
    -subj "/CN=$CN" 2>/dev/null
  echo "created a self-signed certificate for CN=$CN"
else
  echo "keeping the existing relay certificate"
fi
chmod 0600 "$DIR/relay.key"
chmod 0644 "$DIR/relay.crt"

if [ ! -f "$DIR/allowlist.txt" ]; then
  : > "$DIR/allowlist.txt"
  chmod 0644 "$DIR/allowlist.txt"
  echo "created an EMPTY $DIR/allowlist.txt -- no device can connect until you add pins"
else
  echo "keeping the existing allowlist ($(grep -cve '^\s*$' -e '^\s*#' "$DIR/allowlist.txt") device(s))"
fi

# --- service ------------------------------------------------------------------
# node is not always /usr/bin/node (nvm, nodesource, /usr/local)
sed -e "s|^Environment=OWL_RELAY_PORT=.*|Environment=OWL_RELAY_PORT=$PORT|" \
    -e "s|^ExecStart=.*|ExecStart=$NODE $DIR/relay.js|" \
    -e "s|^Environment=OWL_RELAY_DIR=.*|Environment=OWL_RELAY_DIR=$DIR|" \
    -e "s|^ReadOnlyPaths=.*|ReadOnlyPaths=$DIR|" \
  "$SRC/owlshell-relay.service" > "$UNIT"
chmod 0644 "$UNIT"
systemctl daemon-reload
systemctl enable owlshell-relay >/dev/null
systemctl restart owlshell-relay

sleep 1
if systemctl is-active --quiet owlshell-relay; then
  echo
  echo "relay running on port $PORT"
  echo "fingerprint devices should expect:"
  openssl x509 -in "$DIR/relay.crt" -noout -pubkey \
    | openssl pkey -pubin -outform der 2>/dev/null \
    | openssl dgst -sha256 -binary \
    | base64 | tr '+/' '-_' | tr -d '=' | cut -c1-26
  echo
  echo "next:"
  echo "  1. open port $PORT:   ufw allow $PORT/tcp"
  echo "  2. add device pins:   \$EDITOR $DIR/allowlist.txt"
  echo "  3. reload:            systemctl reload owlshell-relay"
else
  echo "relay FAILED to start:" >&2
  journalctl -u owlshell-relay -n 20 --no-pager >&2
  exit 1
fi
