#!/usr/bin/env bash
# Publish Ebox (ebox/server + web/ebox) to the production host.
#
# Ebox is one Node process (boxai-ebox.service) that serves /ebox/ and
# /ebox-api/, and redirects /agent/ there. A restart interrupts running
# steps; the service resumes those conversations from their SQLite files when
# it starts. The gateway, chat service, and main SPA are untouched.
#
# The first run after the rename moves BoxAI Agent's setup over: it stops
# boxai-agent.service, renames agent.env's AGENT_ variables to EBOX_ in
# ebox.env (keeping the Web Push keys, so browsers stay subscribed), moves
# /opt/boxai/data/agent to /opt/boxai/data/ebox, and swaps the agent
# locations in nginx for the Ebox ones (backed up, tested, then reloaded).
#
# When the host has /opt/boxai/ebox-demo.env, the public demo
# (boxai-ebox-demo.service, demo.you-box.com) restarts on the new release too.
#
# Usage: ./scripts/deploy-ebox.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ -f .env.boxai-admin ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.boxai-admin
  set +a
fi
# shellcheck disable=SC1091
source "$ROOT/deploy/production.env"

KEY_FILE="${BOXAI_SSH_KEY_FILE:-$HOME/.ssh/boxai_orb_ed25519}"
[[ -r "$KEY_FILE" ]] || { echo "SSH key missing: $KEY_FILE" >&2; exit 1; }
SSH=(ssh -i "$KEY_FILE" -p "${BOXAI_SSH_PORT:-22}" -o BatchMode=yes -o IdentitiesOnly=yes
  -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$BOXAI_SSH_KNOWN_HOSTS_FILE"
  -- "${BOXAI_SSH_USER}@${BOXAI_SSH_HOST}")

GIT_SHA="$(git rev-parse --short=12 HEAD)"
if [[ -n "$(git status --porcelain -- ebox web/ebox deploy/boxai-ebox.service)" ]]; then
  GIT_SHA="${GIT_SHA}-dirty"
fi
RELEASE_ID="$(date -u +%Y%m%dT%H%M%SZ)-${GIT_SHA}"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

echo "==> build web/ebox"
(cd web && bun install --frozen-lockfile >/dev/null && cd ebox && bun run build >/dev/null)
cp -r web/ebox/dist "$STAGE/web"

echo "==> stage ebox/server with production dependencies"
mkdir -p "$STAGE/server"
cp -r ebox/server/package.json ebox/server/package-lock.json ebox/server/src "$STAGE/server/"
mkdir -p "$STAGE/server/data"
cp -r ebox/server/data/law "$STAGE/server/data/"
(cd "$STAGE/server" && npm ci --omit=dev --no-audit --no-fund >/dev/null)

echo "==> upload release ${RELEASE_ID}"
"${SSH[@]}" "mkdir -p /opt/boxai/ebox-releases/${RELEASE_ID}"
tar -C "$STAGE" -czf - web server | "${SSH[@]}" "tar -xz -C /opt/boxai/ebox-releases/${RELEASE_ID}"
"${SSH[@]}" "cat > /etc/systemd/system/boxai-ebox.service" < deploy/boxai-ebox.service
for unit in boxai-ebox-demo.service boxai-ebox-demo-reset.service boxai-ebox-demo-reset.timer; do
  "${SSH[@]}" "cat > /etc/systemd/system/${unit}" < "deploy/${unit}"
done
"${SSH[@]}" "cat > /opt/boxai/ebox-releases/${RELEASE_ID}/ebox.conf" < deploy/nginx/ebox.conf.example

"${SSH[@]}" bash -s -- "$RELEASE_ID" <<'REMOTE'
set -euo pipefail
RELEASE_ID="$1"
RELEASE="/opt/boxai/ebox-releases/${RELEASE_ID}"

# One-time move from BoxAI Agent. The old service holds the data directory's
# SQLite files open, so it stops before anything moves.
if systemctl list-unit-files boxai-agent.service >/dev/null 2>&1 && [[ -f /etc/systemd/system/boxai-agent.service ]]; then
  echo "==> retire boxai-agent.service"
  systemctl stop boxai-agent.service || true
  systemctl disable boxai-agent.service >/dev/null 2>&1 || true
fi
if [[ ! -s /opt/boxai/ebox.env && -s /opt/boxai/agent.env ]]; then
  echo "==> create /opt/boxai/ebox.env from agent.env"
  umask 077
  sed -E 's/^AGENT_/EBOX_/' /opt/boxai/agent.env > /opt/boxai/ebox.env
fi
if [[ -d /opt/boxai/data/agent && ! -e /opt/boxai/data/ebox ]]; then
  echo "==> move /opt/boxai/data/agent to /opt/boxai/data/ebox"
  mv /opt/boxai/data/agent /opt/boxai/data/ebox
fi
mkdir -p /opt/boxai/data/ebox

if [[ ! -s /opt/boxai/ebox.env ]]; then
  echo "==> create /opt/boxai/ebox.env from chat.env secrets"
  umask 077
  {
    grep -E '^(INTERNAL_SERVICE_SECRET|TAVILY_API_KEY)=' /opt/boxai/chat.env
    echo 'GATEWAY_BASE_URL=http://127.0.0.1:8008'
  } > /opt/boxai/ebox.env
fi

# Web Push keys are made once: replacing them drops every browser's subscription.
if ! grep -q '^EBOX_VAPID_PRIVATE_KEY=' /opt/boxai/ebox.env; then
  echo "==> generate Web Push (VAPID) keys"
  (cd "$RELEASE/server" && node -e "
    const keys = require('web-push').generateVAPIDKeys()
    console.log('EBOX_VAPID_PUBLIC_KEY=' + keys.publicKey)
    console.log('EBOX_VAPID_PRIVATE_KEY=' + keys.privateKey)
  ") >> /opt/boxai/ebox.env
fi

# The key that seals mailbox passwords is made once: replacing it locks every connected mailbox.
if ! grep -q '^EBOX_SECRET_KEY=' /opt/boxai/ebox.env; then
  echo "==> generate the Ebox secret key"
  echo "EBOX_SECRET_KEY=$(openssl rand -base64 32)" >> /opt/boxai/ebox.env
fi

tmp="/opt/boxai/ebox.next.$$"
ln -s "$RELEASE" "$tmp"
mv -Tf "$tmp" /opt/boxai/ebox

systemctl daemon-reload
systemctl enable boxai-ebox.service >/dev/null 2>&1
systemctl restart boxai-ebox.service
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3200/healthz >/dev/null 2>&1; then break; fi
  sleep 1
done
if ! curl -fsS http://127.0.0.1:3200/healthz >/dev/null; then
  journalctl -u boxai-ebox -n 60 --no-pager
  echo "EBOX_HEALTH_FAIL" >&2
  exit 1
fi

# The public demo runs this same release. It is set up once by hand (see
# docs/environment.md) and then follows every deploy.
if [[ -s /opt/boxai/ebox-demo.env ]]; then
  echo "==> restart the demo"
  systemctl enable boxai-ebox-demo.service boxai-ebox-demo-reset.timer >/dev/null 2>&1
  systemctl restart boxai-ebox-demo.service
  systemctl start boxai-ebox-demo-reset.timer
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:3210/healthz >/dev/null 2>&1; then break; fi
    sleep 1
  done
  if ! curl -fsS http://127.0.0.1:3210/healthz >/dev/null; then
    journalctl -u boxai-ebox-demo -n 60 --no-pager
    echo "EBOX_DEMO_HEALTH_FAIL" >&2
    exit 1
  fi
fi

CONF=/etc/nginx/conf.d/boxai.conf
if ! grep -q 'location ^~ /ebox-api/' "$CONF"; then
  echo "==> route /ebox/ and /ebox-api/ in nginx"
  backup="/opt/boxai/nginx-backups/boxai.conf.$(date +%Y%m%d%H%M%S)"
  mkdir -p /opt/boxai/nginx-backups
  cp -p "$CONF" "$backup"
  # Drop BoxAI Agent's block if present, then insert the Ebox block before the
  # first `location / {`, which belongs to the you-box.com server block (the
  # port 80 block uses a one-line `location / { return ...}`).
  python3 - "$CONF" "$RELEASE/ebox.conf" <<'PY'
import re
import sys
conf, snippet = sys.argv[1], sys.argv[2]
text = open(conf).read()
text = re.sub(
    r"    # BoxAI Agent edge routing.*?\n    location ~ \^/agent\(/\|\$\) \{.*?\n    \}\n\n?",
    "",
    text,
    count=1,
    flags=re.S,
)
block = "".join("    " + line if line.strip() else line for line in open(snippet).read().splitlines(True))
marker = "    location / {\n"
index = text.index(marker)
open(conf, "w").write(text[:index] + block + "\n" + text[index:])
PY
  if ! nginx -t; then
    cp -p "$backup" "$CONF"
    echo "NGINX_TEST_FAIL (restored $backup)" >&2
    exit 1
  fi
  systemctl reload nginx
fi

# Hosts routed before voice existed lack the WebSocket headers on the Ebox API
# and on the demo host.
add_websocket_headers() {
  local conf="$1" location="$2" backup
  [[ -f "$conf" ]] || return 0
  backup="/opt/boxai/nginx-backups/$(basename "$conf").$(date +%Y%m%d%H%M%S)"
  mkdir -p /opt/boxai/nginx-backups
  cp -p "$conf" "$backup"
  python3 - "$conf" "$location" <<'PY'
import sys
path, location = sys.argv[1:]
text = open(path).read()
start = text.index(location + " {\n        proxy_pass")
end = text.index("\n    }", start)
block = text[start:end]
if "proxy_set_header Upgrade" not in block:
    version = "        proxy_http_version 1.1;\n"
    headers = (
        "        proxy_set_header Upgrade $http_upgrade;\n"
        "        proxy_set_header Connection $connection_upgrade;\n"
    )
    assert version in block
    open(path, "w").write(text[:start] + block.replace(version, version + headers, 1) + text[end:])
PY
  if cmp -s "$conf" "$backup"; then
    rm -f "$backup"
    return 0
  fi
  if ! nginx -t; then
    cp -p "$backup" "$conf"
    echo "NGINX_TEST_FAIL (restored $backup)" >&2
    exit 1
  fi
  systemctl reload nginx
  echo "NGINX_WEBSOCKET_OK $conf"
}
add_websocket_headers "$CONF" "location ^~ /ebox-api/"
add_websocket_headers /etc/nginx/conf.d/ebox-demo.conf "    location /"

# BoxAI Agent's leftovers, once Ebox serves in its place.
if [[ -f /etc/systemd/system/boxai-agent.service ]]; then
  rm -f /etc/systemd/system/boxai-agent.service /opt/boxai/agent
  rm -rf /opt/boxai/agent-releases
  systemctl daemon-reload
fi

# Keep the current and previous releases.
ls -1dt /opt/boxai/ebox-releases/*/ | tail -n +3 | xargs -r rm -rf
echo "EBOX_RELEASE_OK ${RELEASE_ID}"
REMOTE

echo "==> public smoke"
BASE="${BOXAI_BASE_URL:-https://you-box.com}"
curl -fsS -o /dev/null -w "GET /ebox/ → %{http_code}\n" "$BASE/ebox/"
curl -sS -o /dev/null -w "GET /agent/ → %{http_code} %{redirect_url}\n" "$BASE/agent/"
curl -sS -o /dev/null -w "GET /ebox-api/me (no session) → %{http_code}\n" "$BASE/ebox-api/me"
echo "DEPLOY_EBOX_OK ${RELEASE_ID}"
