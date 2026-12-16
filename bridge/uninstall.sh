#!/usr/bin/env bash
# Removes the Earshot ⇄ Claude Code bridge from every Chromium browser.
set -euo pipefail
HOST_NAME="com.earshot.claude_bridge"
case "$(uname -s)" in
  Darwin)
    BASE="$HOME/Library/Application Support"
    rm -rf "$BASE/Earshot" "$HOME/Library/Logs/Earshot"
    ;;
  *)
    BASE="$HOME/.config"
    rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/earshot" "${XDG_STATE_HOME:-$HOME/.local/state}/earshot"
    ;;
esac
find "$BASE" -maxdepth 4 -path "*NativeMessagingHosts/$HOST_NAME.json" -print -delete 2>/dev/null || true
echo "Bridge uninstalled."
