# Admin workspace health

The gateway and Ebox must run on the same host with the same existing
`INTERNAL_SERVICE_SECRET` in `/opt/boxai/.env` and `/opt/boxai/ebox.env`.
Keep `EBOX_HOST=127.0.0.1` (default). If overriding `EBOX_PORT` (default
`3200`), set the same port in both services. Do not proxy `/internal/` to
Ebox in nginx. The internal route is disabled for demo and development
login bypasses. No additional credentials or object-store access are needed.

`GET /api/workspace-admin/workspaces/:id/health` requires gateway admin
authorization. `runtime_status: ok` means the Ebox process answered and
its SQLite index query succeeded, not that model providers or storage are
reachable. Missing credentials, timeouts or invalid responses return
`success: false`, not zero usage.

`metrics.storage_used_bytes` counts all undeleted Space file versions,
including archived spaces, matching the upload quota rather than physical
bucket usage. Processing and failed file counts cover current versions only.
Thread counters include non-deleted Space threads, not personal conversations.
