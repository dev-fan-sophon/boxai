#!/usr/bin/env bash
# Upload remote driver + kick off a Windows desktop build on the Studio host.
#
# Usage:
#   bash scripts/client-release/run-windows-build.sh desktop [ref]
#
# Logs on the host:
#   %USERPROFILE%\build_desktop_remote.log
# Done markers:
#   %USERPROFILE%\build_desktop_remote.done  (exit=0)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PRODUCT="${1:-desktop}"
REF="${2:-main}"
HOST="${BOXAI_WIN_SSH_HOST:-win-cf}"
WIN_USER="${BOXAI_WIN_USER:-win}"

if [[ ! "$REF" =~ ^[A-Za-z0-9._/-]+$ ]]; then
  echo "invalid ref: $REF" >&2
  exit 2
fi

case "$PRODUCT" in
  desktop)
    LOCAL_PS1="$ROOT/scripts/client-release/desktop-windows.ps1"
    REMOTE_PS1="C:/Users/${WIN_USER}/win_remote_build_desktop.ps1"
    LOG="build_desktop_remote.log"
    DONE="build_desktop_remote.done"
    ;;
  *)
    echo "unknown product: $PRODUCT (Connect builds via connect/build/release/README.md)" >&2
    exit 2
    ;;
esac

[ -f "$LOCAL_PS1" ] || { echo "missing $LOCAL_PS1" >&2; exit 1; }

echo "==> upload driver -> $HOST:$REMOTE_PS1"
scp -o BatchMode=yes -o ConnectTimeout=60 -o ServerAliveInterval=15 \
  "$LOCAL_PS1" "${HOST}:${REMOTE_PS1}"

WIN_PS1="${REMOTE_PS1//\//\\}"
echo "==> start $PRODUCT build (ref=$REF) on $HOST"
# Detach with Start-Process so the SSH session can exit without killing the build.
ssh -o BatchMode=yes -o ConnectTimeout=60 -o ServerAliveInterval=15 "$HOST" \
  "powershell -NoProfile -Command \"if (Test-Path 'C:\\Users\\${WIN_USER}\\${DONE}') { Remove-Item -Force 'C:\\Users\\${WIN_USER}\\${DONE}' }; Start-Process powershell -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','${WIN_PS1}','-Ref','${REF}') -WindowStyle Hidden; Write-Output 'started'\""

echo "    build started. poll with:"
echo "    bash scripts/client-release/wait-windows-build.sh $PRODUCT"
