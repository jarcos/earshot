#!/usr/bin/env bash
# Installs the Earshot ⇄ Claude Code bridge for Chromium browsers (macOS and Linux).
# Run it from a terminal where `claude` and `node` work:  ./install.sh
#
# The bridge is copied out of this folder on purpose: macOS keeps programs that
# Chrome starts from reading Downloads, Desktop and Documents, so the repository
# can live anywhere but the bridge cannot.
set -euo pipefail

HOST_NAME="com.earshot.claude_bridge"
EXTENSION_ID="${1:-ppinplgbilkmdcleedkndddgfealihai}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! [[ "$EXTENSION_ID" =~ ^[a-p]{32}$ ]]; then
  echo "✗ \"$EXTENSION_ID\" doesn't look like a Chrome extension ID (32 letters a–p)." >&2
  exit 1
fi

find_bin() {
  command -v "$1" 2>/dev/null && return 0
  for candidate in "$HOME/.local/bin/$1" "$HOME/.claude/local/$1" "/opt/homebrew/bin/$1" "/usr/local/bin/$1"; do
    if [ -x "$candidate" ]; then echo "$candidate"; return 0; fi
  done
  return 1
}

NODE_BIN="$(find_bin node || true)"
CLAUDE_BIN="$(find_bin claude || true)"

if [ -z "$NODE_BIN" ]; then
  echo "✗ Node.js not found. Install Node.js 18 or newer (for example: brew install node) and run this again." >&2
  exit 1
fi
if ! "$NODE_BIN" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
  echo "✗ Node.js 18 or newer is needed (found $("$NODE_BIN" --version))." >&2
  exit 1
fi
if [ -z "$CLAUDE_BIN" ]; then
  echo "✗ Claude Code (the `claude` command) not found. Install it, sign in, and run this again." >&2
  exit 1
fi

case "$(uname -s)" in
  Darwin)
    INSTALL_DIR="$HOME/Library/Application Support/Earshot/bridge"
    LOG_DIR="$HOME/Library/Logs/Earshot"
    BASE="$HOME/Library/Application Support"
    BROWSERS=("Google/Chrome" "Google/Chrome Beta" "Google/Chrome Dev" "Google/Chrome Canary" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge" "Arc/User Data" "Vivaldi")
    ;;
  Linux)
    INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/earshot/bridge"
    LOG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/earshot"
    BASE="$HOME/.config"
    BROWSERS=("google-chrome" "google-chrome-beta" "google-chrome-unstable" "chromium" "BraveSoftware/Brave-Browser" "microsoft-edge" "vivaldi")
    ;;
  *)
    echo "✗ This script supports macOS and Linux." >&2
    exit 1
    ;;
esac

mkdir -p "$INSTALL_DIR" "$LOG_DIR"
cp "$SRC/host.mjs" "$INSTALL_DIR/host.mjs"
# Files from a downloaded zip carry macOS's quarantine flag.
xattr -d com.apple.quarantine "$INSTALL_DIR/host.mjs" 2>/dev/null || true
LOG="$LOG_DIR/bridge.log"

# Chrome starts the host with a minimal environment: pin absolute paths now.
# Anything the bridge writes to stderr ends up in the log.
cat > "$INSTALL_DIR/run-host.sh" <<RUN
#!/bin/bash
export PATH="$PATH"
export EARSHOT_CLAUDE_BIN="$CLAUDE_BIN"
# Claude Code finds your login in the keychain by user name.
export USER="\${USER:-\$(id -un)}"
export LOGNAME="\${LOGNAME:-\$USER}"
LOG="$LOG"
if [ -f "\$LOG" ] && [ "\$(wc -c < "\$LOG")" -gt 1000000 ]; then : > "\$LOG"; fi
echo "\$(date '+%F %T') bridge starting (\$*)" >> "\$LOG"
exec "$NODE_BIN" "$INSTALL_DIR/host.mjs" "\$@" 2>> "\$LOG"
RUN
chmod 755 "$INSTALL_DIR/run-host.sh"
chmod 644 "$INSTALL_DIR/host.mjs"

MANIFEST=$(cat <<JSON
{
  "name": "$HOST_NAME",
  "description": "Earshot: bridge to Claude Code",
  "path": "$INSTALL_DIR/run-host.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXTENSION_ID/"]
}
JSON
)

installed=0
for browser in "${BROWSERS[@]}"; do
  if [ -d "$BASE/$browser" ]; then
    mkdir -p "$BASE/$browser/NativeMessagingHosts"
    printf '%s\n' "$MANIFEST" > "$BASE/$browser/NativeMessagingHosts/$HOST_NAME.json"
    echo "✓ $browser"
    installed=1
  fi
done
if [ "$installed" -eq 0 ]; then
  mkdir -p "$BASE/${BROWSERS[0]}/NativeMessagingHosts"
  printf '%s\n' "$MANIFEST" > "$BASE/${BROWSERS[0]}/NativeMessagingHosts/$HOST_NAME.json"
  echo "✓ ${BROWSERS[0]}"
fi

echo
echo "Bridge installed in: $INSTALL_DIR"
echo "  node:   $NODE_BIN ($("$NODE_BIN" --version))"
echo "  claude: $CLAUDE_BIN ($("$CLAUDE_BIN" --version 2>/dev/null || echo 'unknown version'))"
echo "  log:    $LOG"
echo
echo "Make sure Claude Code is signed in (run 'claude' and, if asked, /login)."
echo "Then open Earshot → Settings → \"Test connection\"."
