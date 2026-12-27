import { defineTool } from '@earendil-works/pi-durable'

import { BoxProblem } from '../box.ts'
import { filedText, openDesk } from './requests.ts'
import { knownTeam, knownUser } from '../gateway.ts'
import { LEAVE_KINDS, leaveDays, leaveDesk, mayKnowLeave, requestLeave } from '../leave.ts'
import type { LeaveKind } from '../leave.ts'
import { SpaceProblem } from '../spaces.ts'
import { findThread, participants, speakerOf } from '../store.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })
const NO_DESK = 'This team has no leave desk this person can open. An admin opens it under HR › Employee relations on the home page.'

/** Asking for leave and counting it, from any conversation: someone says it where they are, not where the desk is. */
export function leaveTools(thread: { id: string; user_id: number; space_id: string | null }) {
  const request = defineTool({
    name: 'request_leave',
    description:
      'File a leave request for the person writing now, when they say they want time off. Turn "next Monday" into a date yourself from today’s date; ask only when no date can be worked out. Their approver decides; it is not approved by filing. Say back the dates, the kind, and the working days the result gives.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...LEAVE_KINDS], description: 'annual unless they say otherwise' },
        from: { type: 'string', description: 'First day off, YYYY-MM-DD' },
        to: { type: 'string', description: 'Last day off, YYYY-MM-DD; the same day for one day' },
        reason: { type: 'string', description: 'Only what they gave as the reason' },
      },
      required: ['kind', 'from', 'to'],
    } as const,
    replay: 'unsafe',
    execute: async ({ kind, from, to, reason }) => {
      const user = knownUser(speakerOf(thread))
      if (!user) return text('Their access could not be checked just now. Ask them to try again.', true)
      const desk = leaveDesk(user) ?? openDesk(user, 'leave')
      if (!desk) return text(NO_DESK, true)
      try {
        const input = { kind: kind as LeaveKind, from: String(from), to: String(to), reason: typeof reason === 'string' ? reason : undefined }
        const { days, ...filed } = requestLeave(user, desk, input, knownTeam(user.id), findThread(thread.id))
        return text(`${from} to ${to}, ${days} working day(s). ${filedText(filed, thread.id)}`)
      } catch (error) {
        if (error instanceof BoxProblem || error instanceof SpaceProblem) return text(error.message, true)
        throw error
      }
    },
  })

  const days = defineTool({
    name: 'leave_days',
    description:
      'How many days of leave someone took this year, by kind, how many wait for an answer, and how many annual days are left, counted from the leave desk. Give no name for the person asking. It answers only what everyone in this conversation may know.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: 'The team member’s name as people say it' }, year: { type: 'integer' } },
    } as const,
    replay: 'safe',
    execute: async ({ name, year }) => {
      const user = knownUser(speakerOf(thread))
      if (!user) return text('Their access could not be checked just now. Ask them to try again.', true)
      const desk = leaveDesk(user)
      if (!desk) return text(NO_DESK, true)
      const team = knownTeam(user.id)
      if (team.length === 0) return text('The team’s list of people could not be read just now. Ask them to try again.', true)
      const plain = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().trim()
      const wanted = typeof name === 'string' ? plain(name) : ''
      const names = (member: (typeof team)[number]) => [member.display_name, member.username].filter(Boolean).map(plain)
      const exact = team.filter((member) => names(member).includes(wanted))
      const found = !wanted ? team.filter((member) => member.user_id === user.id) : exact.length > 0 ? exact : team.filter((member) => names(member).some((item) => item.includes(wanted)))
      if (found.length !== 1) return text(found.length === 0 ? 'Nobody in the team has that name.' : `Several people match: ${found.map((member) => member.display_name || member.username).join(', ')}. Ask which one.`, true)
      const person = found[0]!
      // The answer is written where everyone in the conversation reads it, so each of them must be allowed to know.
      const readers = thread.space_id ? [...new Set([thread.user_id, ...participants(thread.id).map((item) => item.user_id)])] : [thread.user_id]
      if (!readers.every((id) => id === person.user_id || ((reader) => reader && mayKnowLeave(reader, desk, person))(knownUser(id)))) {
        return text(
          thread.space_id && readers.length > 1
            ? 'Not everyone in this conversation may see that person’s leave. Whoever may can ask Ebox in a private conversation.'
            : 'This person may not see that colleague’s leave: people see their own, approvers see who reports to them, and HR sees everyone.',
          true
        )
      }
      const result = leaveDays(desk, person, typeof year === 'number' ? year : Number(new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 4)))
      const taken = LEAVE_KINDS.filter((kind) => result.taken[kind] > 0).map((kind) => `${kind} ${result.taken[kind]}`)
      return text(
        `${result.name}, ${result.year}: ${taken.length > 0 ? `approved working days off: ${taken.join(', ')}` : 'no approved leave'}; ${result.waiting} waiting for an answer. ` +
          (result.left === null ? 'No annual balance was imported for them, so what is left is not known.' : `Annual leave: ${result.entitlement} in total, ${result.left} left.`) +
          (result.requests.length > 0 ? `\n${result.requests.map((item) => `#${item.number} ${item.kind} ${item.from} to ${item.to}, ${item.days} day(s), ${item.stage}`).join('\n')}` : '')
      )
    },
  })

  return [request, days]
}
