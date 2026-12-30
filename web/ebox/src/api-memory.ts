import { request } from './api'

/** Client for what Ebox keeps in mind: a person's own preferences, and their team's terms and habits. */

/** Something Ebox offers to remember, for the person who said it. */
export type MemoryOffer = { id: string; text: string; replaces: string | null; team: boolean; can_team: boolean; state: 'waiting' | 'mine' | 'team' | 'dismissed' }

const put = <T>(path: string, body: unknown, method = 'PUT') => request<T>(path, { method, body: JSON.stringify(body) })

export const memoryApi = {
  /** `team` is null for someone without a team. */
  get: () => request<{ personal: string; team: string | null }>('/memory'),
  /** `was` is the text the change started from, so a line kept meanwhile is not lost. */
  savePersonal: (text: string, was: string) => put<{ text: string }>('/memory/me', { text, was }),
  /** Also works the terms out in each language, which takes a few seconds. */
  saveTeam: (text: string, was: string) => put<{ text: string; terms_ready: boolean }>('/memory/team', { text, was }),
  offer: (id: string) => request<MemoryOffer>(`/memory/offers/${id}`),
  decide: (id: string, choice: 'mine' | 'team' | 'dismissed') => put<MemoryOffer>(`/memory/offers/${id}`, { choice }, 'POST'),
}
