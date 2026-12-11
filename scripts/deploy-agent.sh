#!/usr/bin/env bash
# Publish BoxAI Agent (agent/server + web/agent) to the production host.
#
# The agent is one Node process (boxai-agent.service) that serves /agent/ and
# /agent-api/. A restart interrupts running steps; the service resumes those
# conversations from their SQLite files when it starts. The gateway, chat
# service, and main SPA are untouched.
#
# First run also creates /opt/boxai/agent.env from chat.env's shared secrets
# and adds the agent locations to nginx (backed up, tested, then reloaded).
#
# Usage: ./scripts/deploy-agent.sh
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
if [[ -n "$(git status --porcelain -- agent web/agent deploy/boxai-agent.service)" ]]; then
  GIT_SHA="${GIT_SHA}-dirty"
fi
RELEASE_ID="$(date -u +%Y%m%dT%H%M%SZ)-${GIT_SHA}"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

echo "==> build web/agent"
(cd web && bun install --frozen-lockfile >/dev/null && cd agent && bun run build >/dev/null)
cp -r web/agent/dist "$STAGE/web"

echo "==> stage agent/server with production dependencies"
mkdir -p "$STAGE/server"
cp -r agent/server/package.json agent/server/package-lock.json agent/server/src "$STAGE/server/"
(cd "$STAGE/server" && npm ci --omit=dev --no-audit --no-fund >/dev/null)

echo "==> upload release ${RELEASE_ID}"
"${SSH[@]}" "mkdir -p /opt/boxai/agent-releases/${RELEASE_ID} /opt/boxai/data/agent"
tar -C "$STAGE" -czf - web server | "${SSH[@]}" "tar -xz -C /opt/boxai/agent-releases/${RELEASE_ID}"
"${SSH[@]}" "cat > /etc/systemd/system/boxai-agent.service" < deploy/boxai-agent.service
"${SSH[@]}" "cat > /opt/boxai/agent-releases/${RELEASE_ID}/agent.conf" < deploy/nginx/agent.conf.example

"${SSH[@]}" bash -s -- "$RELEASE_ID" <<'REMOTE'
set -euo pipefail
RELEASE_ID="$1"
RELEASE="/opt/boxai/agent-releases/${RELEASE_ID}"

if [[ ! -s /opt/boxai/agent.env ]]; then
  echo "==> create /opt/boxai/agent.env from chat.env secrets"
  umask 077
  {
    grep -E '^(INTERNAL_SERVICE_SECRET|TAVILY_API_KEY)=' /opt/boxai/chat.env
    echo 'GATEWAY_BASE_URL=http://127.0.0.1:8008'
  } > /opt/boxai/agent.env
fi

# Web Push keys are made once: replacing them drops every browser's subscription.
if ! grep -q '^AGENT_VAPID_PRIVATE_KEY=' /opt/boxai/agent.env; then
  echo "==> generate Web Push (VAPID) keys"
  (cd "$RELEASE/server" && node -e "
    const keys = require('web-push').generateVAPIDKeys()
    console.log('AGENT_VAPID_PUBLIC_KEY=' + keys.publicKey)
    console.log('AGENT_VAPID_PRIVATE_KEY=' + keys.privateKey)
  ") >> /opt/boxai/agent.env
fi

tmp="/opt/boxai/agent.next.$$"
ln -s "$RELEASE" "$tmp"
mv -Tf "$tmp" /opt/boxai/agent

systemctl daemon-reload
systemctl enable boxai-agent.service >/dev/null 2>&1
systemctl restart boxai-agent.service
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3200/healthz >/dev/null 2>&1; then break; fi
  sleep 1
done
if ! curl -fsS http://127.0.0.1:3200/healthz >/dev/null; then
  journalctl -u boxai-agent -n 60 --no-pager
  echo "AGENT_HEALTH_FAIL" >&2
  exit 1
fi

CONF=/etc/nginx/conf.d/boxai.conf
if ! grep -q 'location ^~ /agent-api/' "$CONF"; then
  echo "==> add agent locations to nginx"
  backup="/opt/boxai/nginx-backups/boxai.conf.$(date +%Y%m%d%H%M%S)"
  mkdir -p /opt/boxai/nginx-backups
  cp -p "$CONF" "$backup"
  # Insert before the first `location / {`, which belongs to the you-box.com
  # server block (the port 80 block uses a one-line `location / { return ...}`).
  python3 - "$CONF" "$RELEASE/agent.conf" <<'PY'
import sys
conf, snippet = sys.argv[1], sys.argv[2]
text = open(conf).read()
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

# Keep the current and previous releases.
ls -1dt /opt/boxai/agent-releases/*/ | tail -n +3 | xargs -r rm -rf
echo "AGENT_RELEASE_OK ${RELEASE_ID}"
REMOTE

echo "==> public smoke"
curl -fsS -o /dev/null -w "GET /agent/ → %{http_code}\n" "${BOXAI_BASE_URL:-https://you-box.com}/agent/"
curl -sS -o /dev/null -w "GET /agent-api/me (no session) → %{http_code}\n" "${BOXAI_BASE_URL:-https://you-box.com}/agent-api/me"
echo "DEPLOY_AGENT_OK ${RELEASE_ID}"
