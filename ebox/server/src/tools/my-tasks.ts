import { defineTool } from '@earendil-works/pi-durable'

import { boxOf, canSeeTask, DRAFT, isFinalStage, spaceTasks, waitingActions, waitsFor } from '../box.ts'
import { knownUser } from '../gateway.ts'
import { listSpaces } from '../spaces.ts'
import { taskLine } from './box.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/** The team's work seen from outside a desk, where the desk's own tools are not at hand: only what this person may open. */
export function myTasksTool(userId: number) {
  return defineTool({
    name: 'list_my_tasks',
    description:
      "List the open tasks this person can see across all their team's desks: expenses, leave, contracts, payroll, hiring, and other requests, with who each waits for. Use it first for any question about the company's work, such as what is not approved yet, what is overdue, or what waits for them. To act on a task the person opens its link.",
    parameters: {
      type: 'object',
      properties: { waiting: { type: 'boolean', description: 'Only tasks that wait for this person' } },
    } as const,
    replay: 'safe',
    execute: async ({ waiting }) => {
      const user = knownUser(userId)
      if (!user) return text('Their access could not be checked just now. Ask them to try again.', true)
      const spaces = listSpaces(user)
      if (spaces.length === 0) return text('They have no desks yet.')
      const found = spaces.flatMap((space) => {
        const { definition } = boxOf(space.id)
        return spaceTasks(space.id)
          .filter((task) => !isFinalStage(definition, task.stage) && canSeeTask(user, space, task, definition))
          .filter((task) => task.stage !== DRAFT || task.requester_id === user.id)
          .map((task) => ({ space, definition, task, waits: waitsFor(user, space, task, definition) }))
      })
      const tasks = found.filter((item) => !waiting || item.waits).sort((a, b) => Number(b.waits) - Number(a.waits) || (a.task.due_at ?? Infinity) - (b.task.due_at ?? Infinity))
      const names = `Their desks: ${spaces.map((space) => space.name).join(', ')}.`
      if (tasks.length === 0) return text(`${names}\n${waiting ? 'Nothing waits for them.' : 'No open tasks.'}`)
      const lines = tasks.slice(0, 80).map(({ space, definition, task, waits }) => {
        const stage = definition.stages.find((item) => item.id === task.stage)?.label ?? task.stage
        const actions = waitingActions(user, space, task, definition).map((action) => action.label)
        return `- ${space.name} · ${stage} · ${taskLine(task)}${waits ? ` · WAITS FOR THEM${actions.length > 0 ? `: ${actions.join(' / ')}` : ''}` : ''} · /ebox/t/${task.thread_id}`
      })
      return text(`${names}\n${tasks.length} open${tasks.length > lines.length ? `, the first ${lines.length} shown` : ''}; ${tasks.filter((item) => item.waits).length} wait for them.\n${lines.join('\n')}`)
    },
  })
}
