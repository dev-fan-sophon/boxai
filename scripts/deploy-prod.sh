#!/usr/bin/env bash
# Deploy BoxAI natively on production (app = host binary; PG/Redis = Docker).
#
# Prerequisites (local):
#   - .env.boxai-admin with BOXAI_SSH_* and BOXAI_BASE_URL
#   - git commit pushed (or pass --ref HEAD)
#
# Usage:
#   ./scripts/deploy-prod.sh              # deploy current HEAD
#   ./scripts/deploy-prod.sh --ref a45d048e
#   ./scripts/deploy-prod.sh --bootstrap  # first-time: toolchain + infra migrate
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

APP_ROOT="/opt/boxai"
LEGACY_APP_ROOT="/opt/boxai2"
SERVICE_NAME="boxai"
LEGACY_SERVICE_NAME="boxai2"

REF=""
BOOTSTRAP=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --ref) REF="$2"; shift 2 ;;
    --bootstrap) BOOTSTRAP=1; shift ;;
    -h|--help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

if [[ -f .env.boxai-admin ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.boxai-admin
  set +a
fi

# The reviewed destination takes precedence over stale runner/GitHub variables.
source "$ROOT/deploy/production.env"

: "${BOXAI_SSH_HOST:?BOXAI_SSH_HOST required}"
: "${BOXAI_SSH_USER:?BOXAI_SSH_USER required}"

if [[ -z "$REF" ]]; then
  REF="HEAD"
fi
if ! REF="$(git rev-parse --verify --short=12 "${REF}^{commit}" 2>/dev/null)"; then
  echo "invalid git ref: ${REF}" >&2
  exit 2
fi

# SSH materials: prefer explicit files, else materialize from env (GitHub Actions).
TMP_SSH_DIR=""
cleanup_ssh_tmp() {
  if [[ -n "${TMP_SSH_DIR:-}" && -d "${TMP_SSH_DIR}" ]]; then
    rm -rf "${TMP_SSH_DIR}"
  fi
}
trap cleanup_ssh_tmp EXIT

KEY_FILE="${BOXAI_SSH_KEY_FILE:-}"
KNOWN_HOSTS="${BOXAI_SSH_KNOWN_HOSTS_FILE:-}"
if [[ -z "$KEY_FILE" || -z "$KNOWN_HOSTS" ]]; then
  if [[ -n "${BOXAI_SSH_PRIVATE_KEY:-}" || -n "${BOXAI_SSH_HOST_KEY:-}" ]]; then
    TMP_SSH_DIR="$(mktemp -d)"
    chmod 700 "$TMP_SSH_DIR"
    if [[ -z "$KEY_FILE" ]]; then
      : "${BOXAI_SSH_PRIVATE_KEY:?BOXAI_SSH_PRIVATE_KEY or BOXAI_SSH_KEY_FILE required}"
      KEY_FILE="${TMP_SSH_DIR}/id"
      # Support raw PEM/OpenSSH key or base64-encoded key.
      if [[ "${BOXAI_SSH_PRIVATE_KEY}" == -----BEGIN* ]]; then
        printf '%s\n' "${BOXAI_SSH_PRIVATE_KEY}" >"$KEY_FILE"
      else
        printf '%s' "${BOXAI_SSH_PRIVATE_KEY}" | base64 -d >"$KEY_FILE" 2>/dev/null \
          || printf '%s\n' "${BOXAI_SSH_PRIVATE_KEY}" >"$KEY_FILE"
      fi
      # Normalize Windows newlines if a secret was pasted with CRLF.
      if command -v sed >/dev/null 2>&1; then
        sed -i.bak 's/\r$//' "$KEY_FILE" 2>/dev/null || sed -i '' 's/\r$//' "$KEY_FILE" 2>/dev/null || true
        rm -f "${KEY_FILE}.bak"
      fi
      chmod 600 "$KEY_FILE"
    fi
    if [[ -z "$KNOWN_HOSTS" ]]; then
      : "${BOXAI_SSH_HOST_KEY:?BOXAI_SSH_HOST_KEY or BOXAI_SSH_KNOWN_HOSTS_FILE required}"
      KNOWN_HOSTS="${TMP_SSH_DIR}/known_hosts"
      printf '%s\n' "${BOXAI_SSH_HOST_KEY}" >"$KNOWN_HOSTS"
      chmod 600 "$KNOWN_HOSTS"
    fi
  else
    KEY_FILE="${HOME}/.ssh/boxai_orb_ed25519"
    KNOWN_HOSTS="${HOME}/.ssh/boxai_known_hosts"
  fi
fi

if [[ ! -f "$KEY_FILE" ]]; then
  echo "SSH private key file missing: $KEY_FILE" >&2
  exit 1
fi
if [[ ! -f "$KNOWN_HOSTS" ]]; then
  echo "SSH known_hosts file missing: $KNOWN_HOSTS" >&2
  exit 1
fi

PORT="${BOXAI_SSH_PORT:-22}"
if [[ -z "$PORT" ]]; then
  PORT=22
fi
SSH=(ssh -i "$KEY_FILE" -p "$PORT" -o BatchMode=yes -o IdentitiesOnly=yes \
  -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KNOWN_HOSTS" \
  -- "${BOXAI_SSH_USER}@${BOXAI_SSH_HOST}")

echo "==> deploy ref=${REF} host=${BOXAI_SSH_HOST} app_root=${APP_ROOT}"

# Verify nginx already owns the public chat route. Readiness is checked after
# the new service starts; accepting a temporary 5xx here preserves fix-forward
# deploys when the currently installed chat service is unhealthy.
if [[ "$BOOTSTRAP" -eq 0 ]]; then
  : "${BOXAI_BASE_URL:?BOXAI_BASE_URL required}"
  echo "==> preflight public chat route"
  chat_route_status="$(curl -sS -o /dev/null -w '%{http_code}' \
    --retry 3 --retry-delay 2 --retry-all-errors \
    "${BOXAI_BASE_URL%/}/chat-api/readyz")"
  if [[ "$chat_route_status" == "404" || "$chat_route_status" == "000" ]]; then
    echo "public /chat-api route is unavailable (status ${chat_route_status})" >&2
    exit 1
  fi
fi

# 0) One-time rename: /opt/boxai2 + boxai2.service → /opt/boxai + boxai.service
echo "==> ensure app root layout"
"${SSH[@]}" bash -s -- "$APP_ROOT" "$LEGACY_APP_ROOT" "$SERVICE_NAME" "$LEGACY_SERVICE_NAME" <<'REMOTE'
set -euo pipefail
APP_ROOT="$1"
LEGACY_APP_ROOT="$2"
SERVICE_NAME="$3"
LEGACY_SERVICE_NAME="$4"

if [[ -d "$LEGACY_APP_ROOT" && ! -e "$APP_ROOT" ]]; then
  echo "migrating ${LEGACY_APP_ROOT} -> ${APP_ROOT}"
  systemctl stop "${LEGACY_SERVICE_NAME}.service" 2>/dev/null || true
  if [[ -f "${LEGACY_APP_ROOT}/docker-compose.infra.yml" ]]; then
    (
      cd "$LEGACY_APP_ROOT"
      docker compose -f docker-compose.infra.yml down || true
    )
  fi
  # Drop legacy app container names if still present
  for c in boxai2 boxai2-postgres boxai2-redis; do
    docker rm -f "$c" 2>/dev/null || true
  done
  mv "$LEGACY_APP_ROOT" "$APP_ROOT"
  # Fix release symlink after directory move (may still point at /opt/boxai2/...)
  if [[ -L "${APP_ROOT}/current" || -e "${APP_ROOT}/current" ]]; then
    cur_target="$(readlink "${APP_ROOT}/current" 2>/dev/null || true)"
    cur_name="$(basename "${cur_target:-}")"
    if [[ -n "$cur_name" && -d "${APP_ROOT}/releases/${cur_name}" ]]; then
      ln -sfn "${APP_ROOT}/releases/${cur_name}" "${APP_ROOT}/current"
    fi
  fi
  echo "MIGRATE_ROOT_OK"
elif [[ -d "$LEGACY_APP_ROOT" && -d "$APP_ROOT" ]]; then
  echo "both ${LEGACY_APP_ROOT} and ${APP_ROOT} exist; using ${APP_ROOT}" >&2
fi

mkdir -p "${APP_ROOT}/releases" "${APP_ROOT}/bin" "${APP_ROOT}/logs" "${APP_ROOT}/data"

# Remove legacy systemd unit after rename path is ready
if systemctl list-unit-files "${LEGACY_SERVICE_NAME}.service" 2>/dev/null | grep -q "${LEGACY_SERVICE_NAME}.service"; then
  systemctl disable --now "${LEGACY_SERVICE_NAME}.service" 2>/dev/null || true
  rm -f "/etc/systemd/system/${LEGACY_SERVICE_NAME}.service"
  systemctl daemon-reload || true
  echo "LEGACY_SERVICE_REMOVED"
fi
REMOTE

# 1) Upload source as release tarball
echo "==> upload release ${REF}"
git archive --format=tar --prefix="${REF}/" "${REF}" | "${SSH[@]}" \
  "rm -rf '${APP_ROOT}/releases/${REF}' && mkdir -p '${APP_ROOT}/releases' && tar -x -C '${APP_ROOT}/releases'"

# 2) Upload deploy assets + build scripts into release
"${SSH[@]}" "mkdir -p '${APP_ROOT}/releases/${REF}/deploy' '${APP_ROOT}/releases/${REF}/scripts/server'"
scp -i "$KEY_FILE" -P "$PORT" \
  -o BatchMode=yes -o IdentitiesOnly=yes \
  -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KNOWN_HOSTS" \
  deploy/docker-compose.infra.yml deploy/boxai@.service deploy/boxai-chat@.service \
  "${BOXAI_SSH_USER}@${BOXAI_SSH_HOST}:${APP_ROOT}/releases/${REF}/deploy/"
scp -i "$KEY_FILE" -P "$PORT" \
  -o BatchMode=yes -o IdentitiesOnly=yes \
  -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$KNOWN_HOSTS" \
  scripts/server/bootstrap-toolchain.sh scripts/server/build-native.sh scripts/server/start-infra.sh \
  scripts/server/health-backup.py \
  "${BOXAI_SSH_USER}@${BOXAI_SSH_HOST}:${APP_ROOT}/releases/${REF}/scripts/server/"
"${SSH[@]}" "chmod +x '${APP_ROOT}/releases/${REF}/scripts/server/'*.sh"

# 3) Optional bootstrap: toolchain + infra-only compose + env host rewrite
if [[ "$BOOTSTRAP" -eq 1 ]]; then
  echo "==> bootstrap toolchain + infra migration"
  "${SSH[@]}" bash -s -- "$REF" "$APP_ROOT" "$SERVICE_NAME" <<'REMOTE'
set -euo pipefail
REF="$1"
APP_ROOT="$2"
SERVICE_NAME="$3"
export PATH="/usr/local/go/bin:${HOME}/.bun/bin:/usr/local/bin:${PATH}"
bash "${APP_ROOT}/releases/${REF}/scripts/server/bootstrap-toolchain.sh"

# Install infra compose (app is no longer in compose)
cp -f "${APP_ROOT}/releases/${REF}/deploy/docker-compose.infra.yml" "${APP_ROOT}/docker-compose.infra.yml"

# Rewrite SQL_DSN / REDIS_CONN_STRING to localhost (keep credentials)
python3 - <<PY
from pathlib import Path
import re
p = Path("${APP_ROOT}/.env")
text = p.read_text()
orig = text
# Preserve the managed database address during host bootstrap.
if not re.search(r"^BOXAI_POSTGRES_MODE=['\"]?external['\"]?\s*$", text, re.M):
    text = re.sub(
        r"(SQL_DSN=postgres(?:ql)?://[^@]+@)[^:/?\s]+",
        r"\g<1>127.0.0.1",
        text,
    )
# redis host
text = re.sub(
    r"(REDIS_CONN_STRING=redis://(?:[^@]+@)?)[^:/?\s]+",
    r"\g<1>127.0.0.1",
    text,
)
if text != orig:
    p.write_text(text)
    print("ENV_HOSTS_UPDATED")
else:
    print("ENV_HOSTS_UNCHANGED")
PY

# Start / recreate infra with published localhost ports
cd "$APP_ROOT"
BOXAI_APP_ROOT="$APP_ROOT" bash "${APP_ROOT}/releases/${REF}/scripts/server/start-infra.sh"
docker compose -f docker-compose.infra.yml --env-file "${APP_ROOT}/.env" ps

# Stop dockerized app if present (free :3000)
for c in boxai boxai2; do
  if docker ps -aq -f "name=^${c}$" | grep -q .; then
    echo "stopping docker app container ${c}..."
    docker stop "$c" || true
    docker rm "$c" || true
  fi
done

# The release step below installs the boxai@ / boxai-chat@ slot units.
echo "BOOTSTRAP_OK"
REMOTE
fi

# 4) Build on server, start the idle slot, switch nginx, drain the old slot
echo "==> remote build"
"${SSH[@]}" bash -s -- "$REF" "$APP_ROOT" "$SERVICE_NAME" <<'REMOTE'
set -euo pipefail
REF="$1"
APP_ROOT="$2"
SERVICE_NAME="$3"
export PATH="/usr/local/go/bin:${HOME}/.bun/bin:/usr/local/bin:${PATH}"
export BOXAI_APP_ROOT="$APP_ROOT"
if [[ ! -s "${APP_ROOT}/chat.env" ]]; then
  echo "required ${APP_ROOT}/chat.env is missing or empty" >&2
  exit 1
fi
if ! grep -q '^TAVILY_API_KEY=.' "${APP_ROOT}/chat.env"; then
  echo "required TAVILY_API_KEY is missing from ${APP_ROOT}/chat.env" >&2
  exit 1
fi
# Ensure infra compose is present even without --bootstrap
cp -f "${APP_ROOT}/releases/${REF}/deploy/docker-compose.infra.yml" "${APP_ROOT}/docker-compose.infra.yml"
# Keep infra up; never use legacy app compose
cd "$APP_ROOT"
rm -f docker-compose.yml
# Remove old container names so recreate picks boxai-* names (bind mounts keep data)
for c in boxai2-postgres boxai2-redis; do
  docker rm -f "$c" 2>/dev/null || true
done
bash "${APP_ROOT}/releases/${REF}/scripts/server/start-infra.sh"
# Rolling release. Two slots alternate: gateway 3000 + chat 3100, or gateway
# 3001 + chat 3101. nginx's managed upstream file names the live slot. The new
# release starts on the idle slot and must pass its health checks before nginx
# is switched; until then the live slot keeps serving and a failure leaves it
# untouched. After the switch the old slot stops in the background and drains
# its in-flight streams (systemd allows 150s for the gateway, 600s for chat).
UNIT_DIR=/etc/systemd/system
UPSTREAM_CONF=/etc/nginx/conf.d/00-boxai-upstream.conf
SITE_CONF=/etc/nginx/conf.d/boxai.conf
NGINX_BACKUPS="${APP_ROOT}/nginx-backups"
cp -f "${APP_ROOT}/releases/${REF}/deploy/boxai@.service" "${APP_ROOT}/releases/${REF}/deploy/boxai-chat@.service" "$UNIT_DIR/"
# The host heartbeat checks whichever slot is live, so install it before the
# legacy single-instance units can go away.
mkdir -p "${APP_ROOT}/ops"
install -m 644 "${APP_ROOT}/releases/${REF}/scripts/server/health-backup.py" "${APP_ROOT}/ops/health-backup.py"
LEGACY=0
if [[ -f "$UPSTREAM_CONF" ]]; then
  LIVE_GATEWAY="$(sed -n 's/^upstream boxai_gateway { server 127\.0\.0\.1:\([0-9]*\);.*/\1/p' "$UPSTREAM_CONF")"
  LIVE_CHAT="$(sed -n 's/^upstream boxai_chat { server 127\.0\.0\.1:\([0-9]*\);.*/\1/p' "$UPSTREAM_CONF")"
  # Legacy units are gone once a slot has been live for a full deploy.
  for unit in "${SERVICE_NAME}.service" boxai-chat.service; do
    if [[ -f "$UNIT_DIR/$unit" ]] && ! systemctl is-active --quiet "$unit"; then
      systemctl disable "$unit" 2>/dev/null || true
      rm -f "$UNIT_DIR/$unit"
      echo "LEGACY_UNIT_REMOVED $unit"
    fi
  done
  [[ -f "$UNIT_DIR/${SERVICE_NAME}.service" ]] || rm -f "${APP_ROOT}/bin/new-api"
else
  # First rolling deploy: boxai.service and boxai-chat.service own 3000/3100.
  LEGACY=1
  LIVE_GATEWAY=3000
  LIVE_CHAT=3100
fi
if [[ -z "$LIVE_GATEWAY" || -z "$LIVE_CHAT" ]]; then
  echo "cannot read the live slot from ${UPSTREAM_CONF}" >&2
  exit 1
fi
if [[ "$LIVE_GATEWAY" == 3000 ]]; then NEW_GATEWAY=3001; NEW_CHAT=3101; else NEW_GATEWAY=3000; NEW_CHAT=3100; fi
# Sibling services on this host (boxai-chat's GATEWAY_BASE_URL and
# PLAYGROUND_MEMORY_BASE_URL) must not name a slot port: the slot they name is
# stopped one deploy later. nginx gives them a fixed loopback address that
# always proxies to the live gateway. 8008 is in SELinux's http_port_t, so
# nginx may bind it.
INTERNAL_GATEWAY_PORT=8008
write_upstream_conf() {
  cat >"${UPSTREAM_CONF}.next" <<CONF
# Managed by scripts/deploy-prod.sh: the live BoxAI slot. Do not edit by hand.
upstream boxai_gateway { server 127.0.0.1:$1; }
upstream boxai_chat { server 127.0.0.1:$2; }
# Fixed local address of the live gateway for services on this host.
server {
    listen 127.0.0.1:${INTERNAL_GATEWAY_PORT};
    client_max_body_size 0;
    location / {
        proxy_pass http://boxai_gateway;
        proxy_http_version 1.1;
        proxy_set_header Host \$http_host;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
CONF
  mv -f "${UPSTREAM_CONF}.next" "$UPSTREAM_CONF"
}
if ! grep -q "listen 127.0.0.1:${INTERNAL_GATEWAY_PORT};" "$UPSTREAM_CONF" 2>/dev/null; then
  mkdir -p "$NGINX_BACKUPS"
  internal_backup="${NGINX_BACKUPS}/00-boxai-upstream.conf.internal.$(date +%Y%m%d%H%M%S)"
  [[ -f "$UPSTREAM_CONF" ]] && cp -f "$UPSTREAM_CONF" "$internal_backup"
  write_upstream_conf "$LIVE_GATEWAY" "$LIVE_CHAT"
  restorecon "$UPSTREAM_CONF" 2>/dev/null || true
  if ! nginx -t 2>&1; then
    if [[ -f "$internal_backup" ]]; then cp -f "$internal_backup" "$UPSTREAM_CONF"; else rm -f "$UPSTREAM_CONF"; fi
    echo "INTERNAL_GATEWAY_FAIL nginx rejected the ${INTERNAL_GATEWAY_PORT} listener" >&2
    exit 1
  fi
  systemctl reload nginx
fi
internal_ready=0
for _ in $(seq 1 15); do
  internal_body="$(curl -fsS "http://127.0.0.1:${INTERNAL_GATEWAY_PORT}/api/status" 2>/dev/null || true)"
  if grep -q '"success":true' <<<"$internal_body"; then
    internal_ready=1
    break
  fi
  sleep 1
done
if [[ "$internal_ready" -ne 1 ]]; then
  echo "INTERNAL_GATEWAY_FAIL 127.0.0.1:${INTERNAL_GATEWAY_PORT} does not reach the live gateway" >&2
  exit 1
fi
echo "INTERNAL_GATEWAY_OK ${INTERNAL_GATEWAY_PORT}"
if grep -qE '127\.0\.0\.1:300[01]\b' "${APP_ROOT}/chat.env"; then
  cp -p "${APP_ROOT}/chat.env" "${APP_ROOT}/chat.env.bak.$(date +%Y%m%d%H%M%S)"
  sed -i -E "s#127\.0\.0\.1:300[01]\b#127.0.0.1:${INTERNAL_GATEWAY_PORT}#g" "${APP_ROOT}/chat.env"
  echo "CHAT_ENV_MIGRATED gateway → 127.0.0.1:${INTERNAL_GATEWAY_PORT}"
fi
systemctl daemon-reload
echo "==> live slot gateway=${LIVE_GATEWAY} chat=${LIVE_CHAT}; new slot gateway=${NEW_GATEWAY} chat=${NEW_CHAT}"
# Build and stage web + go binary without touching the live slot
BOXAI_BUILD_VERSION="$REF" bash "${APP_ROOT}/releases/${REF}/scripts/server/build-native.sh" --stage-web-only "${APP_ROOT}/releases/${REF}"
# Ensure docker app is not holding a port
for c in boxai boxai2; do
  if docker ps -aq -f "name=^${c}$" | grep -q .; then
    docker stop "$c" 2>/dev/null || true
    docker rm -f "$c" 2>/dev/null || true
  fi
done
# The idle slot may still be draining a release that was replaced minutes ago;
# this waits for it to exit before reusing its ports.
systemctl disable "boxai@${NEW_GATEWAY}.service" "boxai-chat@${NEW_CHAT}.service" 2>/dev/null || true
systemctl stop "boxai@${NEW_GATEWAY}.service" "boxai-chat@${NEW_CHAT}.service"
mv -f "${APP_ROOT}/bin/new-api.next" "${APP_ROOT}/bin/new-api-${NEW_GATEWAY}"
ln -sfn "${APP_ROOT}/releases/${REF}/chat-service" "${APP_ROOT}/chat-${NEW_CHAT}"
PREV_CURRENT="$(readlink -f "${APP_ROOT}/current" 2>/dev/null || true)"
ln -sfn "${APP_ROOT}/releases/${REF}" "${APP_ROOT}/current"

abandon_new_slot() {
  echo "$1" >&2
  journalctl -u "boxai@${NEW_GATEWAY}" -u "boxai-chat@${NEW_CHAT}" -n 60 --no-pager || true
  systemctl stop --no-block "boxai@${NEW_GATEWAY}.service" "boxai-chat@${NEW_CHAT}.service" || true
  if [[ -n "$PREV_CURRENT" && -d "$PREV_CURRENT" ]]; then
    ln -sfn "$PREV_CURRENT" "${APP_ROOT}/current"
  fi
  echo "live slot gateway=${LIVE_GATEWAY} chat=${LIVE_CHAT} left unchanged" >&2
  exit 1
}

systemctl start "boxai-chat@${NEW_CHAT}.service"
chat_ready=0
for _ in $(seq 1 30); do
  # Capture bodies before matching: grep -q exiting early makes curl fail
  # with exit 23 under pipefail.
  ready_body="$(curl -fsS "http://127.0.0.1:${NEW_CHAT}/readyz" 2>/dev/null || true)"
  if grep -q '"ok"' <<<"$ready_body"; then
    chat_ready=1
    break
  fi
  sleep 1
done
[[ "$chat_ready" -eq 1 ]] || abandon_new_slot "CHAT_READY_FAIL"
echo "CHAT_READY_OK ${NEW_CHAT}"

systemctl start "boxai@${NEW_GATEWAY}.service"
gateway_ready=0
for _ in $(seq 1 120); do
  status_body="$(curl -fsS "http://127.0.0.1:${NEW_GATEWAY}/api/status" 2>/dev/null || true)"
  if grep -q '"success":true' <<<"$status_body" && grep -q "\"version\":\"${REF}\"" <<<"$status_body"; then
    gateway_ready=1
    break
  fi
  sleep 1
done
[[ "$gateway_ready" -eq 1 ]] || abandon_new_slot "HEALTH_FAIL gateway ${NEW_GATEWAY} did not report version ${REF}"
echo "HEALTH_OK ${NEW_GATEWAY}"

# Switch nginx. The site config is migrated once from fixed ports to the named
# upstreams; both files are restored if the new configuration does not load.
mkdir -p "$NGINX_BACKUPS"
backup_stamp="$(date +%Y%m%d%H%M%S)"
[[ -f "$UPSTREAM_CONF" ]] && cp -f "$UPSTREAM_CONF" "${NGINX_BACKUPS}/00-boxai-upstream.conf.${backup_stamp}"
cp -f "$SITE_CONF" "${NGINX_BACKUPS}/boxai.conf.${backup_stamp}"
restore_nginx() {
  if [[ -f "${NGINX_BACKUPS}/00-boxai-upstream.conf.${backup_stamp}" ]]; then
    cp -f "${NGINX_BACKUPS}/00-boxai-upstream.conf.${backup_stamp}" "$UPSTREAM_CONF"
  else
    rm -f "$UPSTREAM_CONF"
  fi
  cp -f "${NGINX_BACKUPS}/boxai.conf.${backup_stamp}" "$SITE_CONF"
}
write_upstream_conf "$NEW_GATEWAY" "$NEW_CHAT"
sed -i \
  -e 's#proxy_pass http://127\.0\.0\.1:3000;#proxy_pass http://boxai_gateway;#' \
  -e 's#proxy_pass http://127\.0\.0\.1:3100/;#proxy_pass http://boxai_chat/;#' \
  "$SITE_CONF"
restorecon "$UPSTREAM_CONF" "$SITE_CONF" 2>/dev/null || true
if ! nginx -t 2>&1; then
  restore_nginx
  abandon_new_slot "NGINX_CONFIG_FAIL"
fi
# Keep the new SPA and the new gateway together: flip the shared SPA link at
# the moment traffic moves.
if [[ -f "${APP_ROOT}/web-releases/${REF}/index.html" ]]; then
  PREV_WEB="$(readlink -f "${APP_ROOT}/web" 2>/dev/null || true)"
  tmp_web="${APP_ROOT}/web.next.$$"
  rm -f "$tmp_web"
  ln -s "${APP_ROOT}/web-releases/${REF}" "$tmp_web"
  mv -Tf "$tmp_web" "${APP_ROOT}/web"
fi
# Reload keeps established connections on the old workers, so streams already
# on the old slot finish there while new requests reach the new slot.
systemctl reload nginx
# api-direct bypasses the Cloudflare origin check, so it proves the public
# route now reaches the new release.
switched=0
for _ in $(seq 1 15); do
  direct_body="$(curl -fsS --resolve "api-direct.you-box.com:443:127.0.0.1" https://api-direct.you-box.com/api/status 2>/dev/null || true)"
  if grep -q "\"version\":\"${REF}\"" <<<"$direct_body"; then
    switched=1
    break
  fi
  sleep 1
done
if [[ "$switched" -ne 1 ]]; then
  restore_nginx
  if [[ -n "${PREV_WEB:-}" && -d "$PREV_WEB" ]]; then
    ln -sfn "$PREV_WEB" "${APP_ROOT}/web.prev.$$" && mv -Tf "${APP_ROOT}/web.prev.$$" "${APP_ROOT}/web"
  fi
  nginx -t && systemctl reload nginx
  abandon_new_slot "SWITCH_FAIL nginx does not route to ${NEW_GATEWAY}"
fi
echo "==> SWITCHED nginx → gateway ${NEW_GATEWAY}, chat ${NEW_CHAT}"
systemctl enable "boxai@${NEW_GATEWAY}.service" "boxai-chat@${NEW_CHAT}.service"
# Give old nginx workers a moment to hand off keepalive connections, then
# drain the old slot in the background.
sleep 5
if [[ "$LEGACY" -eq 1 ]]; then
  OLD_UNITS=("${SERVICE_NAME}.service" boxai-chat.service)
else
  OLD_UNITS=("boxai@${LIVE_GATEWAY}.service" "boxai-chat@${LIVE_CHAT}.service")
fi
systemctl disable "${OLD_UNITS[@]}" 2>/dev/null || true
systemctl stop --no-block "${OLD_UNITS[@]}"
echo "==> draining ${OLD_UNITS[*]}"
# Prune old releases & web-releases (keep current + one previous)
python3 - <<PY
import shutil
from pathlib import Path
app_root = Path("${APP_ROOT}")
for dir_name, link_name in (("releases", "current"), ("web-releases", "web")):
    rel = app_root / dir_name
    if not rel.is_dir():
        continue
    link = app_root / link_name
    cur = link.resolve().name if link.exists() else ""
    entries = sorted([p for p in rel.iterdir() if p.is_dir()], key=lambda p: p.stat().st_mtime, reverse=True)
    keep = set()
    if cur:
        keep.add(cur)
    for p in entries:
        if len(keep) >= 2:
            break
        keep.add(p.name)
    for p in entries:
        if p.name not in keep:
            print(f"removing old {dir_name}/{p.name}")
            shutil.rmtree(p, ignore_errors=True)
    print(f"KEEP_{dir_name.upper().replace('-', '_')}", sorted(keep))
PY
# Drop obsolete app images (keep postgres/redis)
while read -r img; do
  echo "removing image $img"
  docker rmi -f "$img" 2>/dev/null || true
done < <(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^boxai-local:|^boxai2-local:|^ghcr.io/.*/boxai:' || true)
docker image prune -f >/dev/null 2>&1 || true
echo "RELEASE_OK ${REF}"
REMOTE

echo "==> public health"
if [[ -n "${BOXAI_BASE_URL:-}" ]]; then
  # Read each full body before truncating: piping into `head -c` closes the
  # pipe early, so curl exits 23 and pipefail fails a successful deploy.
  status_body="$(curl -fsS "${BOXAI_BASE_URL%/}/api/status")"
  if ! grep -q "\"version\":\"${REF}\"" <<<"$status_body"; then
    echo "public /api/status does not report version ${REF}" >&2
    exit 1
  fi
  echo "${status_body:0:200}"
  chat_body="$(curl -fsS "${BOXAI_BASE_URL%/}/chat-api/readyz")"
  echo "${chat_body:0:200}"
fi
echo "DEPLOY_OK ${REF}"
