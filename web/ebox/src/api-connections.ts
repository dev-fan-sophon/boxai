import { request } from './api'

/** Client for the systems a team has connected: ERP, MES, and MCP servers, and which desks read from them. */

export type ErpSystem = 'kingdee' | 'u8' | 'sap_b1' | 'odoo' | 'misa'
export type MesSystem = 'blacklake' | 'xinheyun'
export type System = ErpSystem | MesSystem | 'mcp'
export type SystemError = 'auth' | 'address' | 'connect' | 'rights' | 'failed' | 'changed' | 'computer' | 'permission' | 'certificate' | 'update'
/** What everyone on a desk may see of a system it reads. */
export type DeskSystem = { id: string; system: System; name: string; demo: boolean; state: 'active' | 'paused'; last_ok: number | null; last_error: SystemError | null }
export type SystemSettings = Partial<Record<'url' | 'account' | 'user' | 'app' | 'source' | 'via', string>> & { tools?: string[] }
export type TeamConnection = DeskSystem & {
  family: 'erp' | 'mes' | 'mcp'
  can_write: boolean
  writes: { org: string } | null
  settings: SystemSettings
  /** The computer that reaches it, for a system inside the company's network. */
  computer: { name: string; online: boolean } | null
  by_name: string
  connected_at: number
  desks: { id: string; name: string }[]
}
export type TeamMailbox = { desk: { id: string; name: string }; address: string | null; state: 'active' | 'paused' | null; last_ok: number | null; last_error: string | null; syncing: boolean }
export type Center = {
  key_ready: boolean
  connections: TeamConnection[]
  mailboxes: TeamMailbox[]
  desks: { id: string; name: string; production: boolean }[]
}
export type OfferedTool = { name: string; description: string; access: 'reads' | 'unsaid' | 'changes' }
export type SystemInput = { system: System; id?: string; name: string; secret: string; desks?: string[]; tools?: string[] } & Omit<SystemSettings, 'tools'>

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })
const at = (id: string, path = '') => `/team/connections/${id}${path}`

/** Every change answers with the whole center as it is afterwards. */
export const connectionsApi = {
  get: () => request<Center>('/team/connections'),
  ofDesk: (spaceId: string) => request<DeskSystem[]>(`/spaces/${spaceId}/connections`),
  tools: (input: { url: string; secret: string; id?: string }) => request<{ tools: OfferedTool[] }>('/team/connections/tools', post(input)),
  save: (input: SystemInput) => request<Center>('/team/connections', post(input)),
  desks: (id: string, desks: string[]) => request<Center>(at(id, '/desks'), { method: 'PUT', body: JSON.stringify({ desks }) }),
  pause: (id: string, paused: boolean) => request<Center>(at(id, '/pause'), post({ paused })),
  check: (id: string) => request<Center>(at(id, '/check'), post({})),
  writes: (id: string, on: boolean, org = '') => request<Center>(at(id, '/writes'), post({ on, org })),
  remove: (id: string) => request<Center>(at(id), { method: 'DELETE' }),
}
