import { isDeepStrictEqual } from 'node:util'
import { defineTool } from '@earendil-works/pi-durable'

import { canSeeTask, findTask } from '../box.ts'
import { config } from '../config.ts'
import { spacePeople } from '../spaces.ts'
import type { Space } from '../spaces.ts'
import { db, findThread, participants } from '../store.ts'

// Only local schemas, descriptions and finite status vocabularies reach Pi.
const lookups = {
  erp: { name: 'get_order_status', subject: 'ERP order', statuses: ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'] },
  hr: { name: 'get_leave_status', subject: 'HR leave request', statuses: ['pending', 'approved', 'rejected', 'cancelled'] },
  finance: { name: 'get_invoice_status', subject: 'finance invoice', statuses: ['draft', 'open', 'overdue', 'paid', 'void'] },
}
type Grant = { workspace: number; desk: string; users: number[]; system: keyof typeof lookups; url: string; tokenEnv: string }
type Conversation = { id: string; user_id: number; space_id: string }
const protocol = '2025-06-18'
const membership = 'check_workspace_membership'
const positiveId = (id: number) => Number.isSafeInteger(id) && id > 0

function grants(): Grant[] {
  if (config.devUserId || !process.env.EBOX_MCP_GRANTS) return []
  try {
    const entries: Grant[] = JSON.parse(process.env.EBOX_MCP_GRANTS)
    if (!Array.isArray(entries)) return []
    const seen = new Set<string>()
    for (const entry of entries) {
      const { workspace, desk, users, system, url, tokenEnv } = entry
      const key = JSON.stringify([workspace, desk, system])
      if (Object.keys(entry).length !== 6 || seen.has(key) || !positiveId(workspace) || typeof desk !== 'string' || !desk ||
        !Array.isArray(users) || !users.length || users.length > 100 || !users.every(positiveId) ||
        typeof system !== 'string' || !Object.hasOwn(lookups, system) ||
        typeof tokenEnv !== 'string' || !/^EBOX_MCP_TOKEN_[A-Z0-9_]+$/.test(tokenEnv) || !process.env[tokenEnv]?.trim() ||
        typeof url !== 'string' || !/^https:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/.test(url) || new URL(url).protocol !== 'https:') return []
      seen.add(key)
    }
    return entries
  } catch {
    return []
  }
}

// A conversation outlives the submitting request. Never infer its author from
// the starter or a message prefix. Require a grant for the entire closed desk.
function audience(thread: Conversation, grant: Grant): number[] | undefined {
  const current = findThread(thread.id)
  if (current?.user_id !== thread.user_id || current.space_id !== grant.desk || thread.space_id !== grant.desk) return
  const space = db().prepare("SELECT * FROM spaces WHERE id = ? AND workspace_id = ? AND archived = 0 AND visibility = 'members'")
    .get(grant.desk, grant.workspace) as Space | undefined
  if (!space) return
  const people = spacePeople(space.id)
  if (people.some((p) => !grant.users.includes(p.user_id) || (p.role !== 'manager' && p.role !== 'member'))) return
  const ids = people.map((p) => p.user_id).sort((a, b) => a - b)
  if (!ids.includes(space.created_by)) return
  const task = findTask(thread.id)
  if (task && task.space_id !== space.id) return
  const readers = new Set([thread.user_id, ...participants(thread.id).map((p) => p.user_id)])
  if (task) {
    readers.add(task.requester_id)
    if (task.assignee_id !== null) readers.add(task.assignee_id)
  }
  for (const id of readers) {
    if (!ids.includes(id)) return
    // Evaluate local visibility without granting any workspace admin bypass.
    // The connector must separately attest live workspace membership.
    const workspace = { id: grant.workspace, name: '', short_name: '', status: 1, role: 'member' as const }
    if (task && !canSeeTask({ id, username: '', group: '', role: 1, workspace }, space, task)) return
  }
  return ids
}

type ObjectValue = Record<string, unknown>
function object(value: unknown): ObjectValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
  return value as ObjectValue
}

/** Stateless Streamable HTTP profile. Never follow redirects or server-provided links. */
async function rpc(grant: Grant, signal: AbortSignal, id: number | undefined, method: string, params: ObjectValue) {
  const token = process.env[grant.tokenEnv]?.trim()
  if (!token) throw new Error()
  const response = await fetch(grant.url, {
    method: 'POST', redirect: 'error', signal,
    headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(method === 'initialize' ? {} : { 'MCP-Protocol-Version': protocol }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })
  if (response.headers.has('mcp-session-id') || response.status !== (id === undefined ? 202 : 200)) throw new Error()
  if (id === undefined) {
    await response.body?.cancel()
    return {}
  }
  if (!response.body || response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') throw new Error()
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > 64 * 1024) throw new Error()
    chunks.push(chunk)
  }
  const reply = object(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  if (reply.jsonrpc !== '2.0' || reply.id !== id || 'error' in reply || 'method' in reply) throw new Error()
  return object(reply.result)
}

function data(result: ObjectValue) {
  if ('isError' in result && result.isError !== false) throw new Error()
  return object(result.structuredContent)
}

export function mcpTools(thread: Conversation) {
  return grants().filter((grant) => grant.desk === thread.space_id && audience(thread, grant)).map((grant) => {
    const lookup = lookups[grant.system]
    return defineTool({
      name: `mcp_${lookup.name}`,
      description: `Read one ${lookup.subject} status only when a person explicitly requests it and supplies its reference. Never send other conversation or document data.`,
      parameters: {
        type: 'object', additionalProperties: false, required: ['reference'],
        properties: { reference: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' } },
      } as const,
      replay: 'safe',
      execute: async (args, _api, context) => {
        const stop = new AbortController()
        const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(8000), ...(context.abortSignal ? [context.abortSignal] : [])])
        try {
          const input = object(args)
          const { reference } = input
          if (Object.keys(input).length !== 1 || typeof reference !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(reference)) throw new Error()
          if (!grants().some((current) => isDeepStrictEqual(current, grant))) throw new Error()
          const users = audience(thread, grant)
          if (!users) throw new Error()
          const scope = { workspace_id: grant.workspace, desk_id: grant.desk, user_ids: users }
          const init = await rpc(grant, signal, 1, 'initialize', { protocolVersion: protocol, capabilities: {}, clientInfo: { name: 'ebox', version: '1' } })
          if (init.protocolVersion !== protocol || !object(init.capabilities).tools) throw new Error()
          await rpc(grant, signal, undefined, 'notifications/initialized', {})
          const list = await rpc(grant, signal, 2, 'tools/list', {})
          if (!Array.isArray(list.tools) || list.nextCursor) throw new Error()
          for (const name of [membership, lookup.name]) {
            const matches = list.tools.filter((item) => object(item).name === name)
            if (matches.length !== 1) throw new Error()
            const hints = object(matches[0].annotations)
            if (hints.readOnlyHint !== true || hints.destructiveHint !== false) throw new Error()
          }
          if (!isDeepStrictEqual(audience(thread, grant), users)) throw new Error()
          const check = data(await rpc(grant, signal, 3, 'tools/call', { name: membership, arguments: scope }))
          if (check.active !== true || check.workspace_id !== grant.workspace || check.desk_id !== grant.desk ||
            !isDeepStrictEqual(check.user_ids, users) || !isDeepStrictEqual(audience(thread, grant), users)) throw new Error()
          const result = data(await rpc(grant, signal, 4, 'tools/call', { name: lookup.name, arguments: { ...scope, reference } }))
          if (result.reference !== reference || typeof result.status !== 'string' || !lookup.statuses.includes(result.status) ||
            !isDeepStrictEqual(audience(thread, grant), users)) throw new Error()
          signal.throwIfAborted()
          return { output: [{ type: 'text', text: `${lookup.subject} status: ${result.status}` }] }
        } catch {
          return { isError: true, output: [{ type: 'text', text: 'Enterprise lookup unavailable.' }] }
        } finally {
          stop.abort()
        }
      },
    })
  })
}
