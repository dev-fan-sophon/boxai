import { defineTool } from '@earendil-works/pi-durable'

import { boxOf, BoxProblem, findTask } from '../box.ts'
import { knownTeam, knownUser } from '../gateway.ts'
import { startRecordImport } from '../imports.ts'
import { proposeRepeat, RHYTHMS } from '../repeats.ts'
import type { Space } from '../spaces.ts'
import { db, participants } from '../store.ts'
import { courseLearners, deskCourses } from '../training.ts'
import { forecast } from '../workforce.ts'
import type { RoleInput } from '../workforce.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })
function problem(error: unknown) {
  if (error instanceof BoxProblem) return text(error.message, true)
  throw error
}

/** What some desks can do beyond moving tasks: read a list from Excel, repeat work, follow a course, and work out headcount. */
export function officeTools(thread: { id: string; user_id: number; space_id: string }) {
  const space = () => db().prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE id = ?').get(thread.space_id) as Space
  const { definition } = boxOf(thread.space_id)

  const repeat = defineTool({
    name: 'repeat_task',
    description:
      'Propose work that comes back by itself, such as a monthly fire-extinguisher check. A manager confirms it on the desk; then each date makes a task with its owner and due date. Propose it once per kind of work.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What is done each time, in the team’s language' },
        every: { type: 'string', enum: [...RHYTHMS] },
        first_on: { type: 'string', description: 'The first date, YYYY-MM-DD; the weekday or day of the month repeats from it' },
        due_days: { type: 'integer', description: 'Days to finish it in; 2 if not said' },
        assignee_name: { type: 'string', description: 'The team member who does it, as the team knows them' },
        fields: { type: 'object', description: 'Field values each task starts with, by field id, such as the kind and the place' },
        reason: { type: 'string', description: 'Why, with the source, such as the rule that asks for it' },
      },
      required: ['title', 'every', 'first_on'],
    } as const,
    replay: 'unsafe',
    execute: async (input) => {
      const args = input as Record<string, unknown>
      const wanted = typeof args.assignee_name === 'string' ? args.assignee_name.trim().toLowerCase() : ''
      const member = wanted ? knownTeam(thread.user_id).find((item) => [item.display_name, item.username].some((name) => name?.toLowerCase() === wanted)) : undefined
      if (wanted && !member) return text('Nobody in the team has that name. Leave the owner out or ask who does it.', true)
      const name = participants(thread.id).find((item) => item.user_id === thread.user_id)?.username ?? String(thread.user_id)
      try {
        const made = proposeRepeat(space(), { id: thread.user_id, name }, {
          title: args.title,
          every: args.every,
          first_on: args.first_on,
          due_days: args.due_days,
          assignee: member ? { id: member.user_id, name: member.display_name || member.username } : null,
          fields: args.fields && typeof args.fields === 'object' ? (args.fields as Record<string, unknown>) : undefined,
          reason: args.reason,
        })
        return text(`Proposed: ${JSON.stringify(made.title)}, every ${made.every} from ${made.next_on}. A manager confirms it on the desk; until then nothing repeats.`)
      } catch (error) {
        return problem(error)
      }
    },
  })

  const importRecords = defineTool({
    name: 'import_records',
    description:
      'Read a spreadsheet (.xlsx or .csv) in the desk’s folder into its records in one go, such as an asset list, leave balances, or a budget. It matches the columns, and a manager confirms the whole sheet once on the desk. Use propose_record for a single paper.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The file as list_files shows it' } }, required: ['path'] } as const,
    replay: 'unsafe',
    execute: async ({ path }) => {
      const user = knownUser(thread.user_id)
      if (!user) return text('Their access could not be checked just now. Ask them to try again.', true)
      try {
        const item = await startRecordImport(user, space(), String(path), knownTeam(user.id))
        const fields = definition.records?.fields ?? []
        const columns = Object.entries(item.columns).map(([id, header]) => `${fields.find((field) => field.id === id)?.label ?? id} ← ${JSON.stringify(header)}`)
        const without = fields.filter((field) => !(field.id in item.columns)).map((field) => field.label)
        return text(`Read ${item.rows.length} row(s). Columns: ${columns.join('; ')}.${without.length > 0 ? ` Not in the sheet: ${without.join(', ')}.` : ''}${item.left_out.length > 0 ? ` Columns not taken in, tell the person: ${item.left_out.map((header) => JSON.stringify(header)).join(', ')}.` : ''}${item.skipped > 0 ? ` ${item.skipped} cell(s) could not be read and stay empty.` : ''} A manager confirms it on the desk; nothing is saved yet.`)
      } catch (error) {
        return problem(error)
      }
    },
  })

  const progress = defineTool({
    name: 'training_progress',
    description: 'Who has a handed-out course, who opened it, and who finished: this task’s course, or every course of the desk with all: true.',
    parameters: { type: 'object', properties: { all: { type: 'boolean' } } } as const,
    replay: 'safe',
    execute: async ({ all }) => {
      const courses = all ? deskCourses(thread.space_id) : [{ thread_id: thread.id, learners: courseLearners(thread.id) }]
      const given = courses.filter((course) => course.learners.length > 0)
      if (given.length === 0) return text(all ? 'No course has been handed out yet.' : 'This course has not been handed out yet.')
      return text(
        given
          .map(({ thread_id, learners }) => {
            const names = (list: typeof learners) => list.map((learner) => learner.name).join(', ') || 'nobody'
            return `${findTask(thread_id)?.title ?? thread_id}: ${learners.filter((learner) => learner.finished_at).length} of ${learners.length} finished. Not finished but opened: ${names(learners.filter((learner) => !learner.finished_at && learner.opened_at))}. Not opened: ${names(learners.filter((learner) => !learner.opened_at))}.`
          })
          .join('\n')
      )
    },
  })

  const plan = defineTool({
    name: 'workforce_forecast',
    description:
      'Work out people needed, hires, and monthly cost by role from the numbers you give, in three cases. Use it for every headcount calculation. Take the inputs from files or the person, never from guesses; say which are assumptions.',
    parameters: {
      type: 'object',
      properties: {
        months: { type: 'integer', description: 'Length of the plan, 1 to 36' },
        growth: {
          type: 'object',
          description: 'Growth of the workload over the plan as a fraction for each case, such as 0.3 for 30%',
          properties: { cautious: { type: 'number' }, base: { type: 'number' }, expand: { type: 'number' } },
          required: ['cautious', 'base', 'expand'],
        },
        roles: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string' },
              headcount: { type: 'integer', description: 'People today' },
              yearly_leavers: { type: 'number', description: 'Share who leave in a year as a fraction, such as 0.18' },
              follows_workload: { type: 'number', description: '1 when the role grows fully with the workload, 0 when it stays the same; between for shared roles' },
              productivity_gain: { type: 'number', description: 'More output per person over the plan as a fraction, 0 if none' },
              monthly_cost: { type: 'number', description: 'Full cost of one person a month in VND, with insurance' },
            },
            required: ['role', 'headcount', 'yearly_leavers', 'follows_workload', 'monthly_cost'],
          },
        },
      },
      required: ['months', 'growth', 'roles'],
    } as const,
    replay: 'safe',
    execute: async (input) => {
      const args = input as unknown as { months: number; growth: { cautious: number; base: number; expand: number }; roles: RoleInput[] }
      try {
        return text(JSON.stringify(forecast(args)))
      } catch (error) {
        return text(error instanceof Error ? error.message : 'the numbers could not be used', true)
      }
    },
  })

  return [repeat, ...(definition.records ? [importRecords] : []), ...(definition.template === 'training' ? [progress] : []), ...(definition.template === 'workforce' ? [plan] : [])]
}
