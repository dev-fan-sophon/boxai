import { defineTool } from '@earendil-works/pi-durable'

import { addAgent, AgentProblem } from '../agents.ts'
import { boxOf, BoxProblem } from '../box.ts'
import type { BoxDefinition } from '../box.ts'
import { fileRequest } from '../discussion.ts'
import type { Filed } from '../discussion.ts'
import { knownUser } from '../gateway.ts'
import type { GatewayUser } from '../gateway.ts'
import { listSpaces, SpaceProblem } from '../spaces.ts'
import type { Space } from '../spaces.ts'
import { findThread, speakerOf } from '../store.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/** The team's desk made from a template, as far as this person may see it. */
const deskOf = (user: GatewayUser, template: string): Space | undefined => listSpaces(user).filter((space) => boxOf(space.id).definition.template === template).at(-1)

/** An admin's first everyday request opens its desk; anyone else asks an admin. */
export function openDesk(user: GatewayUser, preset: string): Space | undefined {
  try {
    return addAgent(user, preset)
  } catch (error) {
    if (error instanceof AgentProblem) return undefined
    throw error
  }
}

/** What became of an everyday request, for the agent to say. */
export function filedText({ thread, task, missing }: Filed, from: string): string {
  const link = thread.id === from ? '' : ` Link: /ebox/t/${thread.id}`
  if (task) return `Submitted as #${task.number}. ${task.assignee_name ? `It waits for ${task.assignee_name}` : 'It waits for whoever decides on that desk'}; it is not approved. They can take it back until then.${link}`
  if (missing.length > 0) return `Not submitted: it still needs ${missing.join(', ')}. Ask for that in one short question, then call this again with everything.${link}`
  return `The request is ready as a card; this desk asks people to look it over and submit it themselves.${link}`
}

/** The option at `index` of a template's select field, in the words the desk stores. */
const option = (definition: BoxDefinition, field: string, index: number) => definition.fields.find((item) => item.id === field)?.options?.[index]
const EXPENSE_KINDS = ['travel', 'transport', 'meals', 'supplies', 'other']

/** Claims and cars in one sentence, from any conversation. */
export function requestTools(thread: { id: string; user_id: number }) {
  const file = async (preset: 'expenses' | 'vehicles', name: string, build: (definition: BoxDefinition) => { title: string; fields: Record<string, unknown> }) => {
    const user = knownUser(speakerOf(thread))
    if (!user) return text('Their access could not be checked just now. Ask them to try again.', true)
    const desk = deskOf(user, preset) ?? openDesk(user, preset)
    if (!desk) return text(`This team has no ${name} desk this person can open. A team admin opens it under Office on the home page.`, true)
    try {
      const { title, fields } = build(boxOf(desk.id).definition)
      const known = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== ''))
      return text(filedText(fileRequest(user, desk, findThread(thread.id), { title, fields: known }), thread.id))
    } catch (error) {
      if (error instanceof BoxProblem || error instanceof SpaceProblem) return text(error.message, true)
      throw error
    }
  }

  const expense = defineTool({
    name: 'request_expense',
    description:
      'Submit an expense claim for the person writing now, when they want back money they already spent, such as with a photo of an invoice or receipt. Read the amount, date, and seller from it. One invoice is one claim. A purchase nobody has paid yet is not a claim. Say back the amount, date, and kind.',
    parameters: {
      type: 'object',
      properties: {
        what: { type: 'string', description: 'What it was for, in a few words in their language, such as "Taxi to the airport"' },
        kind: { type: 'string', enum: EXPENSE_KINDS },
        amount: { type: 'number', description: 'Total paid, in VND' },
        date: { type: 'string', description: 'Date spent, YYYY-MM-DD' },
        seller: { type: 'string' },
        invoice: { type: 'string', description: 'The exact name of the invoice file they sent in this conversation' },
      },
      required: ['what'],
    } as const,
    replay: 'unsafe',
    execute: ({ what, kind, amount, date, seller, invoice }) =>
      file('expenses', 'expense claims', (definition) => ({
        title: String(what),
        fields: { kind: typeof kind === 'string' ? option(definition, 'kind', EXPENSE_KINDS.indexOf(kind)) : undefined, amount, date, seller, invoice },
      })),
  })

  const vehicle = defineTool({
    name: 'request_vehicle',
    description:
      'Submit a request for a company car for the person writing now. Turn "Wednesday morning" into a date and a time yourself. The office team assigns the car. Say back where, when, and how many people.',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Destination' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: 'Departure, such as 08:00, or "morning" in their language when that is all they said' },
        people: { type: 'integer', description: 'How many travel, them included' },
        purpose: { type: 'string', description: 'Only what they gave' },
      },
      required: ['to'],
    } as const,
    replay: 'unsafe',
    execute: ({ to, date, time, people, purpose }) =>
      file('vehicles', 'car', () => ({ title: [to, date, time].filter(Boolean).join(' · '), fields: { to, date, time, people, purpose } })),
  })

  return [expense, vehicle]
}
