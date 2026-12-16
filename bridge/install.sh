#!/usr/bin/env bash
# Installs the Earshot ⇄ Claude Code bridge for Chromium browsers (macOS and Linux).
# Run it from a terminal where `claude` and `node` work:  ./bridge/install.sh
#
# Option: --id <extension id>   only if your copy of Earshot has a different ID
#
# The bridge is copied out of the repository on purpose: macOS keeps programs that
# Chrome starts from reading Downloads, Desktop and Documents, so the repository
# can live anywhere but the bridge cannot.
set -euo pipefail

HOST_NAME="com.earshot.claude_bridge"
EXTENSION_ID="ppinplgbilkmdcleedkndddgfealihai"

die() {
  echo "✗ $*" >&2
  exit 1
}

main() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --id)
        [ $# -ge 2 ] || die "--id needs a value."
        EXTENSION_ID="$2"
        shift 2
        ;;
      -h | --help)
        sed -n '2,5p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
        exit 0
        ;;
      -*) die "Unknown option: $1 (see --help)." ;;
      *) # the older form: ./install.sh <extension id>
        EXTENSION_ID="$1"
        shift
        ;;
    esac
  done

  [[ "$EXTENSION_ID" =~ ^[a-p]{32}$ ]] || die "\"$EXTENSION_ID\" doesn't look like a Chrome extension ID (32 letters a–p)."

  local node_bin claude_bin
  node_bin="$(find_bin node || true)"
  claude_bin="$(find_bin claude || true)"
  [ -n "$node_bin" ] || die "Node.js not found. Install Node.js 18 or newer (for example: brew install node) and run this again."
  "$node_bin" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' ||
    die "Node.js 18 or newer is needed (found $("$node_bin" --version))."
  [ -n "$claude_bin" ] || die "Claude Code (the 'claude' command) not found. Install it and run this again."

  local src
  src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

  local install_dir log_dir base_dir browsers
  case "$(uname -s)" in
    Darwin)
      install_dir="$HOME/Library/Application Support/Earshot/bridge"
      log_dir="$HOME/Library/Logs/Earshot"
      base_dir="$HOME/Library/Application Support"
      browsers=("Google/Chrome" "Google/Chrome Beta" "Google/Chrome Dev" "Google/Chrome Canary" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge" "Arc/User Data" "Vivaldi")
      ;;
    Linux)
      install_dir="${XDG_DATA_HOME:-$HOME/.local/share}/earshot/bridge"
      log_dir="${XDG_STATE_HOME:-$HOME/.local/state}/earshot"
      base_dir="$HOME/.config"
      browsers=("google-chrome" "google-chrome-beta" "google-chrome-unstable" "chromium" "BraveSoftware/Brave-Browser" "microsoft-edge" "vivaldi")
      ;;
    *) die "This script supports macOS and Linux." ;;
  esac

  mkdir -p "$install_dir" "$log_dir"
  cp "$src/host.mjs" "$src/uninstall.sh" "$install_dir/"
  # Files from a downloaded zip carry macOS's quarantine flag.
  xattr -d com.apple.quarantine "$install_dir/host.mjs" "$install_dir/uninstall.sh" 2>/dev/null || true
  chmod 644 "$install_dir/host.mjs"
  chmod 755 "$install_dir/uninstall.sh"
  local log="$log_dir/bridge.log"

  # Chrome starts the host with a minimal environment: pin absolute paths now.
  # Anything the bridge writes to stderr ends up in the log.
  cat >"$install_dir/run-host.sh" <<RUN
#!/bin/bash
export PATH="$PATH"
export EARSHOT_CLAUDE_BIN="$claude_bin"
# Claude Code finds your login in the keychain by user name.
export USER="\${USER:-\$(id -un)}"
export LOGNAME="\${LOGNAME:-\$USER}"
LOG="$log"
if [ -f "\$LOG" ] && [ "\$(wc -c < "\$LOG")" -gt 1000000 ]; then : > "\$LOG"; fi
echo "\$(date '+%F %T') bridge starting (\$*)" >> "\$LOG"
exec "$node_bin" "$install_dir/host.mjs" "\$@" 2>> "\$LOG"
RUN
  chmod 755 "$install_dir/run-host.sh"

  local manifest
  manifest=$(
    cat <<JSON
{
  "name": "$HOST_NAME",
  "description": "Earshot: bridge to Claude Code",
  "path": "$install_dir/run-host.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXTENSION_ID/"]
}
JSON
  )

  local installed=0 browser
  for browser in "${browsers[@]}"; do
    if [ -d "$base_dir/$browser" ]; then
      mkdir -p "$base_dir/$browser/NativeMessagingHosts"
      printf '%s\n' "$manifest" >"$base_dir/$browser/NativeMessagingHosts/$HOST_NAME.json"
      echo "✓ $browser"
      installed=1
    fi
  done
  if [ "$installed" -eq 0 ]; then
    mkdir -p "$base_dir/${browsers[0]}/NativeMessagingHosts"
    printf '%s\n' "$manifest" >"$base_dir/${browsers[0]}/NativeMessagingHosts/$HOST_NAME.json"
    echo "✓ ${browsers[0]}"
  fi

  echo
  echo "Bridge installed in: $install_dir"
  echo "  node:   $node_bin ($("$node_bin" --version))"
  echo "  claude: $claude_bin ($("$claude_bin" --version 2>/dev/null || echo 'unknown version'))"
  echo "  log:    $log"
  echo "  remove: \"$install_dir/uninstall.sh\""
  echo
  echo "Back in Earshot: Settings → Claude shows the bridge and lets you sign in to Claude Code if needed."
}

find_bin() {
  command -v "$1" 2>/dev/null && return 0
  local candidate
  for candidate in "$HOME/.local/bin/$1" "$HOME/.claude/local/$1" "/opt/homebrew/bin/$1" "/usr/local/bin/$1"; do
    if [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

main "$@"
