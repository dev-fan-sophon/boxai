import { defineTool } from '@earendil-works/pi-durable'

import { boxOf } from '../box.ts'
import { knownUser } from '../gateway.ts'
import type { GatewayUser } from '../gateway.ts'
import { addProjectTasks, startProjects } from '../project-tasks.ts'
import { findProject, ProjectProblem } from '../projects.ts'
import type { Project } from '../projects.ts'
import { fold } from '../space-files.ts'
import { canWrite, listSpaces } from '../spaces.ts'
import type { Space } from '../spaces.ts'
import { speakerOf } from '../store.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/** What the conversation shows for them: each opens in its place. */
export type StartedDetails = {
  started: { space_id: string; space_name: string; projects: { id: string; title: string; target: number | null }[]; tasks: { thread_id: string; number: number; title: string; draft: boolean }[] }
}

/**
 * Starting several projects or tasks from one sentence. On a hiring desk a task is a candidate, so each
 * position is a project of its own; elsewhere a project holds the tasks. They work from any conversation.
 */
export function projectTools(thread: { id: string; user_id: number; model: string; space_id: string | null }) {
  /** The desk meant, with the rights of whoever writes now. */
  const deskOf = (wanted: unknown): { user: GatewayUser; space: Space } => {
    const user = knownUser(speakerOf(thread))
    if (!user) throw new ProjectProblem('Their access could not be checked just now. Ask them to try again.')
    const desks = listSpaces(user).filter((space) => canWrite(user, space))
    const name = fold(String(wanted ?? '').trim())
    const space = name ? desks.find((item) => item.id === wanted || fold(item.name) === name) : desks.find((item) => item.id === thread.space_id)
    if (!space) throw new ProjectProblem(`Name the desk. They can write on: ${desks.map((item) => `${JSON.stringify(item.name)} (${boxOf(item.id).definition.template ?? 'own'})`).join(', ') || 'none'}`)
    return { user, space }
  }
  const DESK = { desk: { type: 'string', description: 'The desk’s name. Leave it out for the desk this conversation is on.' } } as const
  const answer = (space: Space, projects: { list: Project[]; known: Project[] } | null, tasks: ReturnType<typeof addProjectTasks> | null) => {
    const lines: string[] = []
    if (projects) {
      for (const project of projects.list) lines.push(`Started ${JSON.stringify(project.title)} (${project.id})${project.target ? `, target ${project.target}` : ''}.`)
      for (const project of projects.known) lines.push(`${JSON.stringify(project.title)} (${project.id}) was already open; nothing was added.`)
    }
    if (tasks) {
      for (const task of tasks.added) lines.push(`${task.draft ? 'Drafted' : 'Started'} task #${task.number} ${JSON.stringify(task.title)}.`)
      if (tasks.known.length > 0) lines.push(`Already in the project, not added again: ${tasks.known.join(', ')}.`)
      if (tasks.added.some((task) => task.draft)) lines.push('Drafts are not submitted: each waits for them to fill it in and confirm it.')
    }
    lines.push('The conversation shows them as a list, so do not repeat it. Say in one sentence what was made and offer the next step.')
    const details: StartedDetails = {
      started: { space_id: space.id, space_name: space.name, projects: projects?.list.map(({ id, title, target }) => ({ id, title, target })) ?? [], tasks: tasks?.added ?? [] },
    }
    return { ...text(lines.join('\n')), details }
  }
  const attempt = <T>(work: () => T) => {
    try {
      return work()
    } catch (error) {
      if (error instanceof ProjectProblem) return text(error.message, true)
      throw error
    }
  }

  const start = defineTool({
    name: 'create_projects',
    description:
      'Start one or several projects on a desk at once, when the person asks for them. On a hiring desk every position is a project of its own whose target is the number of people to hire, and its tasks are candidates: "hire for A, B, C, D and E" is five projects in one call, without tasks. ' +
      'On other desks a project is a piece of work, and tasks lists the pieces they named. All are made or none. Only on their explicit request, and only what they named: never invent positions, tasks, or numbers.',
    parameters: {
      type: 'object',
      properties: {
        ...DESK,
        projects: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short, in their language; for hiring, the position alone, such as "Kế toán kho"' },
              target: { type: 'integer', description: 'How many should reach the done stage, such as people to hire, when they said it' },
              brief: { type: 'string', description: 'What, where, by when, from what they said' },
              tasks: { type: 'array', items: { type: 'string' }, maxItems: 20, description: 'Titles of its first tasks; never on a hiring desk' },
            },
            required: ['title'],
          },
        },
      },
      required: ['projects'],
    } as const,
    replay: 'unsafe',
    execute: async (given) =>
      attempt(() => {
        const input = given as Record<string, unknown>
        const { user, space } = deskOf(input.desk)
        const { list, known, tasks } = startProjects(user, space, (input.projects ?? []) as Parameters<typeof startProjects>[2], thread.model)
        return answer(space, { list, known }, tasks)
      }),
  })

  const add = defineTool({
    name: 'add_project_tasks',
    description: 'Add several tasks at once to an open project on a desk, when the person asks for them, one title each. list_projects on the desk gives the project’s id.',
    parameters: {
      type: 'object',
      properties: { ...DESK, project_id: { type: 'string' }, titles: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20 } },
      required: ['project_id', 'titles'],
    } as const,
    replay: 'unsafe',
    execute: async (given) =>
      attempt(() => {
        const input = given as Record<string, unknown>
        const { user, space } = deskOf(input.desk)
        const project = findProject(String(input.project_id))
        if (!project || project.space_id !== space.id) throw new ProjectProblem('no project with that id on this desk; list_projects shows them', 404)
        return answer(space, null, addProjectTasks(user, space, project, input.titles, thread.model, 'agent'))
      }),
  })

  return thread.space_id ? [start, add] : [start]
}
