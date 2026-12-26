# Ebox and MCP servers

A team admin connects an MCP server in Ebox under **Connections**: its HTTPS address and key, which of its tools Ebox may use, and which desks get them. Tools the server marks as changing something cannot be picked. Only the picked tools reach a conversation, as `mcp_<tool>`, and each call sends the arguments the model wrote. When a server later changes a picked tool's description, schema or access, that tool stops until an admin looks at it again. The key is stored sealed with `EBOX_SECRET_KEY`; without that variable nothing can be connected. The code is `ebox/server/src/mcp-connections.ts`.

What follows is the older, stricter bridge that an operator sets in the server environment. It stays for records that need a live membership check on every read.

# Ebox enterprise status lookups

Disabled by default. This is a client for a **trusted operator-provided MCP adapter**, not a generic tool importer or a bundled ERP integration. Use it only for statuses safe to disclose to the desk, its workspace administrators and the model provider. Results and references can remain in conversation history after access changes. Do not use this for individual entitlements, payroll or sensitive records.

## Operator setup

1. Choose a members-only desk and confirm its numeric BoxAI workspace ID, desk UUID and every member's numeric BoxAI user ID. Only explicit managers and members qualify; any viewer or unlisted member disables the lookup. The creator, thread starter, participants, task requester and assignee must remain members. Private chats, workspace-wide desks, archived desks, deleted threads and development impersonation are excluded.
2. Provision the adapter below with a dedicated **read-only** service identity scoped to the exact tenant, desk and allowed records. Restrict outbound network access to the approved HTTPS host. Use a valid TLS certificate, no redirects, URL credentials, query parameters or fragments. Inject the bearer token separately into the Ebox service environment under `EBOX_MCP_TOKEN_` followed by uppercase letters, digits or underscores. Never put it in the URL, grant JSON, source or chat.
3. Set `EBOX_MCP_GRANTS` in the Ebox server environment, for example in a protected systemd EnvironmentFile (illustrative IDs and host only):

   ```sh
   EBOX_MCP_GRANTS='[{"workspace":7,"desk":"00000000-0000-4000-8000-000000000007","users":[11,12],"system":"erp","url":"https://erp.example.invalid/mcp","tokenEnv":"EBOX_MCP_TOKEN_ERP7"}]'
   ```

   Use one entry per workspace/desk/system combination, with 1–100 allowed user IDs. Add separate entries for `hr` or `finance`. Invalid configuration, duplicate combinations or missing tokens disable all grants. Restart Ebox after edits or token rotation. To disable, remove the grants, restart and revoke the adapter token.
4. In a non-production desk ask for a known fixture reference, then revoke a member and verify the lookup stops. For the isolated test from `ebox/server` use `node --test src/tools/mcp.test.ts` (Node 24+, in-memory HTTP fixture, temporary SQLite database).

## Required adapter contract

Use stateless MCP Streamable HTTP `2025-06-18`, JSON-RPC 2.0 POSTs. Return HTTP 200 `application/json` with matching IDs, HTTP 202 for `notifications/initialized`, no session ID, no SSE. Advertise the tools capability and list both required tools on one page with `annotations: {"readOnlyHint":true,"destructiveHint":false}`. Annotations are not a security boundary: enforce read-only access and rate limits at the adapter.

* `check_workspace_membership` receives `{"workspace_id":7,"desk_id":"…","user_ids":[11,12]}`. Verify the workspace is active and **every** user ID in the sorted desk roster is a current member against an authoritative live BoxAI roster. Return the same fields plus `"active":true` in `result.structuredContent` only on success. Deny on stale or unavailable membership. Ebox's durable Pi tools have no browser session or authoritative turn identity; this check is mandatory, not an echo of client input.
* The business tool receives the same scope plus `"reference":"A-17"` (1–64 ASCII letters, digits, `_` or `-`, starting alphanumeric). Revalidate membership and enforce record access for the entire scope at read time. Return `result.structuredContent` such as `{"reference":"A-17","status":"shipped"}`. Do not return private fields. Only one of the following tools is called per lookup:

| System | MCP name (Pi adds `mcp_`) | Accepted statuses |
| --- | --- | --- |
| `erp` | `get_order_status` | pending, confirmed, shipped, delivered, cancelled |
| `hr` | `get_leave_status` | pending, approved, rejected, cancelled |
| `finance` | `get_invoice_status` | draft, open, overdue, paid, void |

Local desk and task visibility are checked at registration and again during execution, including before releasing the result. Only the locally labeled status reaches Pi; remote instructions, descriptions, free text, links, errors and connection details are not forwarded. The entire lookup has an eight-second deadline and each JSON response is capped at 64 KiB. Failures give the same unavailable message. If the adapter cannot enforce the above contract, leave the bridge disabled.
