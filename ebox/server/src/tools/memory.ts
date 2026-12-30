import { defineTool } from '@earendil-works/pi-durable'

import { offerMemory } from '../memory.ts'
import { SpaceProblem } from '../spaces.ts'
import { speakerOf } from '../store.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/** Offers to remember a lasting preference; the person who said it saves it with one tap. */
export function memoryTool(thread: { id: string; user_id: number }) {
  return defineTool({
    name: 'offer_to_remember',
    description:
      'Offer to remember how the person writing now wants things from now on, when they say so, such as "always", "from now on", "以后都这样", "lần nào cũng vậy", or correct you a second time in the same way. They see a card with one button; nothing is remembered until they tap it. ' +
      'Follow the preference in this answer right away. Never for a one-time request, a fact about one matter, a company rule (admins keep those), or anything about who approves or sees what.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The preference as one short sentence in their language, clear without this conversation, such as "回答先给结论" or "Ghi số tiền bằng đồng Việt Nam"' },
        replaces: { type: 'string', description: 'The exact line of their preferences, or of the team’s memory, that this one contradicts' },
        for_team: { type: 'boolean', description: 'true only when they said it is for the whole team; an admin decides' },
      },
      required: ['text'],
    } as const,
    replay: 'safe',
    execute: async (given) => {
      const input = given as { text?: unknown; replaces?: unknown; for_team?: unknown }
      try {
        const id = offerMemory(speakerOf(thread), { text: String(input.text ?? ''), replaces: typeof input.replaces === 'string' ? input.replaces : undefined, team: input.for_team === true })
        return { ...text('The card asks them whether to remember it. Do not say it is remembered, and do not repeat the question.'), details: { memory_offer: id } }
      } catch (error) {
        if (error instanceof SpaceProblem) return text(error.message, true)
        throw error
      }
    },
  })
}
