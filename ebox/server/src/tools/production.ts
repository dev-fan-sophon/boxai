import { defineTool } from '@earendil-works/pi-durable'

import { BoxProblem } from '../box.ts'
import { knownUser } from '../gateway.ts'
import type { GatewayUser } from '../gateway.ts'
import { deskConnections } from '../connections.ts'
import { deskView, importLists, rights, tryRush } from '../pmc/desk.ts'
import { answer } from '../pmc/factory.ts'
import type { Space } from '../spaces.ts'
import { db } from '../store.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/** The production desk in a conversation: read the calculated plan, try a rush order, take in sheets and answers. Taking, asking, and publishing stay with people on the page. */
export function productionTools(thread: { id: string; user_id: number; space_id: string }) {
  const space = () => db().prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE id = ?').get(thread.space_id) as Space
  const as = async (work: (user: GatewayUser) => string | Promise<string>) => {
    const user = knownUser(thread.user_id)
    if (!user) return text('Their access could not be checked just now. Ask them to try again.', true)
    try {
      return text(await work(user))
    } catch (error) {
      if (error instanceof BoxProblem) return text(error.message, true)
      throw error
    }
  }

  const plan = defineTool({
    name: 'production_plan',
    description:
      'The production plan as calculated now: each order’s finish date and what it waits for, what to buy, open questions, the worked-out ways to save a late order, suppliers likely to be late, what held the lines up in the last month, and what the lines make today. `systems` says which ERP or MES the numbers come from and whether it still answers: when one has an error, say so before you state a date. Every date and quantity you state comes from here. `late` is in working days.',
    parameters: { type: 'object', properties: {} } as const,
    replay: 'safe',
    execute: () =>
      as((user) => {
        const view = deskView(user, space())
        return JSON.stringify({
          sample_factory: view.lists.some((list) => list.source.startsWith('demo:')),
          lists: view.lists.map(({ kind, count, source, taken_at }) => ({ kind, count, source, taken_at: new Date(taken_at).toISOString() })),
          systems: deskConnections(thread.space_id).map(({ system, name, demo, state, last_ok, last_error }) => ({ system, name, sample: demo, state, last_read: last_ok && new Date(last_ok).toISOString(), error: last_error })),
          lists_missing: view.missing,
          stock_over_a_day_old: view.stale,
          open_questions: view.questions,
          orders: view.plan?.orders.map(({ id, customer, name, qty, done, due, line, start, finish, late, waits_for, gaps, uncertain }) => ({ id, customer, product: name, qty, done, due, line, start, finish, late, waits_for, gaps, uncertain })) ?? null,
          to_buy: view.plan?.materials.filter((item) => item.order > 0).map(({ name, short, order, needed_on, substitutes }) => ({ name, short, order, needed_on, substitutes })) ?? null,
          choices: view.advice,
          suppliers_likely_late: view.risks,
          stoppages: view.stops,
          waiting_for_an_answer: view.waiting.map(({ kind, target, party, was, wanted, helps }) => ({ kind, target, party, was, wanted, helps })),
          today: view.today.work.map(({ line, order_id, name, qty, report, counted }) => ({ line, order_id, name, target: qty, made: report?.qty ?? null, counted_by_mes: counted, reason: report?.reason ?? null })),
        })
      }),
  })

  const rush = defineTool({
    name: 'try_rush_order',
    description: 'Work out whether a new order can be made by a date, before everything else (first) or after it (last), with the orders it would delay and what more must be bought. When `unknown` names a part, the date is not certain: ask the person how many working days buying it takes, keep it with answer_production_question under the key lead:<item>, and try again. It changes nothing; a planner takes the order on the desk’s page.',
    parameters: {
      type: 'object',
      properties: {
        item: { type: 'string', description: 'The product’s code or name as the plan shows it' },
        qty: { type: 'integer' },
        wanted: { type: 'string', description: 'The date the customer wants, YYYY-MM-DD' },
        customer: { type: 'string' },
      },
      required: ['item', 'qty', 'wanted', 'customer'],
    } as const,
    replay: 'safe',
    execute: (input) => as(() => JSON.stringify(tryRush(space(), input as Record<string, unknown>))),
  })

  const lists = defineTool({
    name: 'import_production_lists',
    description: 'Read a spreadsheet (.xlsx or .csv) in the desk’s folder into the plan: orders, parts lists, stock, purchases on the way, line output, or lead times, several in one file. The newest list of each kind counts.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The file as list_files shows it' } }, required: ['path'] } as const,
    replay: 'unsafe',
    execute: ({ path }) =>
      as(async (user) => {
        const read = await importLists(user, space(), String(path))
        return `Taken in: ${JSON.stringify(read.map(({ kind, rows, left_out, unreadable }) => ({ kind, rows: rows.length, columns_not_used: left_out, rows_not_read: unreadable })))}. Tell the person about rows that could not be read, then look at production_plan for open questions.`
      }),
  })

  const reply = defineTool({
    name: 'answer_production_question',
    description:
      'Keep the person’s answer to one of production_plan’s open_questions, by its key, or a part’s buying time under lead:<item>. Only what the person said, never your guess. The value by kind: unit – how many `base` are in one `unit`; lead – working days to buy it; arrived – "yes" or the new date YYYY-MM-DD; left_in and left_out – the quantity still to come; rate – { "line", "per_day" }; process – the name of the last process, exactly as listed.',
    parameters: { type: 'object', properties: { key: { type: 'string' }, value: { description: 'The answer' } }, required: ['key', 'value'] } as const,
    replay: 'unsafe',
    execute: ({ key, value }) =>
      as((user) => {
        if (!rights(user, space()).plan) throw new BoxProblem('only a planner decides this', 403)
        answer(space(), String(key), value, user.username)
        return 'Kept. The plan now counts with it.'
      }),
  })

  return [plan, rush, lists, reply]
}
