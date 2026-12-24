import { request } from './api'
import type { Language, Problem, SpaceFile } from './api'
import type { VoiceFeatures } from './voice'

/** Meetings with live captions, and which voice features a team uses. */

export type MeetingState = 'live' | 'writing' | 'failed' | 'review' | 'published' | 'empty'
export type Speaker = { id: number | null; name: string }
export type MeetingLine = { seq: number; speaker: string; lang: string; text: string; at_ms: number }
/** `who` is a voice, such as "1.2", or a name that was said. */
export type MeetingToDo = { id: string; who: string; what: string; due: string | null; keep: boolean }
export type Meeting = {
  id: string
  space_id: string
  host_id: number
  host_name: string
  title: string
  lang_a: Language
  lang_b: Language
  state: MeetingState
  problem: Problem | null
  speakers: Record<string, Speaker>
  minutes: { summary: Partial<Record<Language, string>>; decisions: string[]; points: string[] } | null
  created_at: number
  /** Whether the reader confirms the minutes; only in answers to the reader, not in what everyone hears. */
  can_confirm?: boolean
}
/** Words still being said. */
export type LiveLine = { speaker: string; lang: string; text: string; translated: string }

const send = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const voiceApi = {
  setFeatures: (change: Partial<VoiceFeatures>) => request<VoiceFeatures>('/team/voice', send('PUT', change)),
  startMeeting: (spaceId: string, input: { title?: string; a: Language; b: Language }) => request<Meeting>(`/spaces/${spaceId}/meetings`, send('POST', input)),
  /** Ends the meeting, or writes minutes that failed again; the socket says how it goes. */
  endMeeting: (id: string) => request<void>(`/meetings/${id}/end`, { method: 'POST' }),
  nameSpeaker: (id: string, key: string, who: { user_id: number } | { name: string }) => request<Meeting>(`/meetings/${id}/speakers/${key}`, send('PUT', who)),
  keepToDo: (id: string, todoId: string, keep: boolean) => request<MeetingToDo[]>(`/meetings/${id}/todos/${todoId}`, send('PATCH', { keep })),
  /** Sound kept while there was no network, and when in the meeting it was said. */
  fillGap: (id: string, recording: File, atMs: number) => {
    const form = new FormData()
    form.set('file', recording)
    form.set('at_ms', String(Math.max(0, Math.round(atMs))))
    return request<void>(`/meetings/${id}/gap`, { method: 'POST', body: form })
  },
  confirmMeeting: (id: string) => request<Meeting>(`/meetings/${id}/confirm`, { method: 'POST' }),
  keepConversation: (spaceId: string, lines: { text: string; translated: string }[]) => request<SpaceFile>(`/spaces/${spaceId}/conversations`, send('POST', { lines })),
}
