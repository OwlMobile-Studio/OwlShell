#!/usr/bin/env bash
# Let Chromium sandbox OwlShell's renderer process on Ubuntu.
#
# Ubuntu denies unprivileged user namespaces, so Chromium falls back to a setuid
# helper that an npm install cannot configure. Granting `userns` to the Electron
# binary is the sanctioned fix, and unlike chowning chrome-sandbox it survives
# `npm install`.
#
# This has nothing to do with Docker-sandboxed tabs. See docs/sandbox.md.
#
#   sudo ./scripts/setup-apparmor.sh
#
set -euo pipefail

PROFILE=/etc/apparmor.d/owlshell-dev
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="$REPO/node_modules/electron/dist/electron"

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo: sudo $0" >&2; exit 1; }
[ -x "$BIN" ] || { echo "Electron not installed at $BIN -- run 'npm install' first." >&2; exit 1; }
command -v apparmor_parser >/dev/null || { echo "apparmor_parser not found; is AppArmor installed?" >&2; exit 1; }

echo "Granting userns to: $BIN"
cat > "$PROFILE" <<PROF
abi <abi/4.0>,
include <tunables/global>

# Chromium needs a user namespace for its renderer sandbox. This grants that
# one capability to this binary only, the same way /etc/apparmor.d/chrome does.
profile owlshell-dev "$BIN" flags=(unconfined) {
  userns,
  include if exists <local/owlshell-dev>
}
PROF

apparmor_parser -r "$PROFILE"
echo "Loaded $PROFILE"

echo
echo -n "Verifying Electron starts WITHOUT --no-sandbox ... "
if sudo -u "${SUDO_USER:-$USER}" timeout 60 "$BIN" --version >/dev/null 2>&1; then
  echo "OK"
  echo "Chromium's renderer sandbox is now active. 'npm start' needs no extra flags."
else
  echo "STILL FAILING"
  echo "Fall back to the per-install fix:" >&2
  echo "  sudo chown root:root '$REPO/node_modules/electron/dist/chrome-sandbox'" >&2
  echo "  sudo chmod 4755 '$REPO/node_modules/electron/dist/chrome-sandbox'" >&2
  exit 1
fi
