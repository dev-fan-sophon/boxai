import { request } from './api'
import type { Space, SpaceFile } from './api'

/** Client for the company's rules: each is one file, however many desks follow it. */

export type RuleScope = { desks: string[]; open: boolean }
export type Rule = {
  id: string
  /** Where its file lies: the rulebook, or the desk it comes from until it is confirmed. */
  space_id: string
  file: SpaceFile
  state: 'reading' | 'waiting' | 'confirmed'
  /** Everyone in the team may read it. */
  open: boolean
  desks: { id: string; name: string; template: string | null }[]
  /** The rule in force it looks like a newer edition of. */
  replaces: { path: string; headline: string | null } | null
  doubtful: boolean
  from: string | null
  confirmed_by: string | null
}
export type RuleCandidate = { space_id: string; space_name: string; file_id: string; path: string }
export type Rulebook = { can_edit: boolean; rules: Rule[]; candidates: RuleCandidate[]; edits: { id: string; space_id: string }[] }

const send = (path: string, method: string, body?: unknown) => request<Rulebook>(`/rules${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })

export const rulesApi = {
  get: () => request<Rulebook>('/rules'),
  add: (file: File) => {
    const form = new FormData()
    form.set('file', file)
    return request<Rulebook>('/rules', { method: 'POST', body: form })
  },
  /** Offers desk files as rules. They stay on their desk until they are confirmed. */
  collect: (files: { space_id: string; file_id: string }[]) => send('/collect', 'POST', { files }),
  confirm: (rules: (RuleScope & { id: string; replace: boolean })[]) => send('/confirm', 'POST', { rules }),
  change: (id: string, scope: RuleScope) => send(`/${id}`, 'PATCH', scope),
  decline: (id: string) => send(`/${id}/decline`, 'POST'),
}

/** The rulebook's files are read like a desk's, though it is not a desk: nobody created it. */
export const isRulebook = (space: Pick<Space, 'created_by'>): boolean => space.created_by === 0
/** What the server calls it wherever a desk's name would stand. */
export const RULEBOOK_NAME = 'Company rules'
