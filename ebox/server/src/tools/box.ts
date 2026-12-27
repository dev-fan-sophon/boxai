import { defineTool } from '@earendil-works/pi-durable'

import {
  boxOf,
  BoxProblem,
  draftBox,
  draftTask,
  dueDate,
  findTask,
  missingFor,
  proposeKnowledge,
  spaceTasks,
  suggest,
  taskEvents,
  valueText,
} from '../box.ts'
import type { Task } from '../box.ts'
import { knownTeam, knownUser } from '../gateway.ts'
import { createProject, findProject, listProjects, ProjectProblem, projectInstructions, projectProgress, setTaskProject, threadProject } from '../projects.ts'
import { teamRoles } from '../roles.ts'
import { prepareRequest, requestView, resolveFields, submitRequest } from '../discussion.ts'
import { threadHidden } from '../space-files.ts'
import { createThread, db, findThread, speakerOf } from '../store.ts'
import { SpaceProblem } from '../spaces.ts'
import type { Space } from '../spaces.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

function problem(error: unknown) {
  if (error instanceof BoxProblem || error instanceof SpaceProblem) return text(error.message, true)
  throw error
}

const DISCUSSING = 'This conversation is still a discussion: it is not in the tracker, has no number, and waits for nobody.'

export function taskLine(task: Task): string {
  const due = task.due_at ? ` due ${dueDate(task.due_at)}` : ''
  const who = task.assignee_name ? ` → ${task.assignee_name}` : ' (unassigned)'
  const fields = Object.keys(task.fields).length > 0 ? ` {${Object.entries(task.fields).map(([key, value]) => `${key}: ${valueText(value)}`).join(', ')}}` : ''
  return `#${task.number} [${task.stage}] ${task.title}${who}${due} (by ${task.requester_name})${fields}`
}

/**
 * The Box's tools for a Space thread. The agent reads tasks and the Box, and
 * proposes: a change to a task, a drafted task, a new Box definition, or a
 * knowledge note. People decide every one of them in the Box; nothing here
 * moves a task between stages.
 */
export function boxTools(thread: { id: string; user_id: number; model: string; space_id: string }) {
  const space = () => db().prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE id = ?').get(thread.space_id) as Space
  const starter = () => {
    const row = db().prepare('SELECT username FROM thread_participants WHERE thread_id = ? AND user_id = ?').get(thread.id, thread.user_id) as
      | { username: string }
      | undefined
    return { id: thread.user_id, name: row?.username ?? String(thread.user_id) }
  }

  const getTask = defineTool({
    name: 'get_task',
    description:
      "Read this task as the Space's Box records it: its number, stage, assignee, due date, fields, the actions the Box defines, and the history of what people did.",
    parameters: { type: 'object', properties: {} },
    replay: 'safe',
    execute: async () => {
      const task = findTask(thread.id)
      if (!task) {
        const { definition } = boxOf(thread.space_id)
        return text(`${DISCUSSING} When it takes shape, prepare_request fills these fields: ${definition.fields.map((field) => `${field.id} (${field.label}, ${field.type}${field.options ? `: ${field.options.join(' | ')}` : ''})`).join('; ') || 'none'}.`)
      }
      const { definition } = boxOf(thread.space_id)
      const history = taskEvents(thread.id, 30)
        .map((event) => `${new Date(event.created_at).toISOString().slice(0, 16)} ${event.actor_name}${event.via === 'agent' ? ' (via Ebox)' : ''}: ${event.action} ${event.detail}`)
        .join('\n')
      const actions = definition.actions
        .filter((action) => action.from.includes(task.stage))
        .map((action) => {
          const missing = missingFor(definition, task, action)
          return `${action.id} (${action.label}) → ${action.to}, by ${action.by.join('/')}${missing.length > 0 ? `; still needs: ${missing.join(', ')}` : ''}`
        })
        .join('\n')
      return text(
        `${taskLine(task)}\nStages: ${definition.stages.map((stage) => stage.id).join(', ')}\nFields: ${definition.fields.map((field) => `${field.id} (${field.type})`).join(', ') || 'none'}\nActions now: ${actions || 'none'}\nPending suggestion: ${task.suggestion ? JSON.stringify(task.suggestion) : 'none'}\n\nHistory:\n${history}`
      )
    },
  })

  const listTasks = defineTool({
    name: 'list_tasks',
    description: "List the Space's tasks from its Box, newest first. Filter by stage, or only open ones.",
    parameters: {
      type: 'object',
      properties: {
        stage: { type: 'string' },
        open: { type: 'boolean', description: 'Only tasks not in a final stage' },
      },
    } as const,
    replay: 'safe',
    execute: async ({ stage, open }) => {
      const { definition } = boxOf(thread.space_id)
      // A Box that keeps tasks to their own people never shows others' tasks in a shared conversation.
      if (definition.privacy === 'own') {
        const task = findTask(thread.id)
        return text(task ? `This Box keeps tasks private to their people. This task:\n${taskLine(task)}` : 'This Box keeps tasks private.')
      }
      const final = new Set(definition.stages.filter((item) => item.final).map((item) => item.id))
      const tasks = spaceTasks(thread.space_id, 300).filter(
        (task) => (!stage || task.stage === stage) && (!open || !final.has(task.stage))
      )
      return text(tasks.length === 0 ? 'No tasks match.' : tasks.slice(0, 100).map(taskLine).join('\n'))
    },
  })

  const suggestChange = defineTool({
    name: 'suggest_task_change',
    description:
      'Propose a change to this task: an action of the Box (such as complete), a due date, an assignee, or field values. A person accepts or dismisses it in the Box; you never change a task yourself. Say why, citing the file or message it comes from. A new suggestion replaces the pending one.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'An action id from get_task' },
        due_date: { type: 'string', description: 'YYYY-MM-DD, Vietnam time' },
        assignee_user_id: { type: 'integer' },
        assignee_name: { type: 'string' },
        fields: { type: 'object', description: 'Field id to value: number, YYYY-MM-DD, a select option, a file as its path in the folder or the name of a file sent here, a person as { id, name } or their name as the team knows it (read_box lists the people), or { missing: "unknown" | "na" }' },
        reason: { type: 'string', description: 'Why, with the source' },
      },
      required: ['reason'],
    } as const,
    replay: 'safe',
    execute: async (input) => {
      const args = input as Record<string, unknown>
      const task = findTask(thread.id)
      if (!task) return text(`${DISCUSSING} Use prepare_request instead.`, true)
      try {
        const next = suggest(task, starter(), {
          action: typeof args.action === 'string' && args.action ? args.action : undefined,
          due_date: typeof args.due_date === 'string' && args.due_date ? args.due_date : undefined,
          assignee:
            typeof args.assignee_user_id === 'number'
              ? { id: args.assignee_user_id, name: String(args.assignee_name ?? args.assignee_user_id) }
              : undefined,
          fields: args.fields && typeof args.fields === 'object' ? asValues(args.fields as Record<string, unknown>) : undefined,
          reason: String(args.reason ?? ''),
        })
        const definition = boxOf(thread.space_id).definition
        const action = definition.actions.find((item) => item.id === next.suggestion?.action)
        // A requester never moves their own request on, so the agent must not ask them to; where staff work the cases they file, they may.
        const who = !action
          ? ''
          : definition.self_approve
            ? ` Only ${action.by.join('/')} may accept "${action.label}"; whoever filed the task may, if they are one of them.`
            : ` Only ${action.by.join('/')} may accept "${action.label}"; the requester (${next.requester_name}) cannot take it on their own request, so name who decides.`
        return text(`Suggested. The task’s people see it in the Box and decide; until then nothing changed. Do not say it is done.${who}`)
      } catch (error) {
        return problem(error)
      }
    },
  })

  const SHAPE = {
    title: { type: 'string', description: 'The matter in a few words, in their language, such as "Buy 10 office chairs"' },
    fields: { type: 'object', description: 'Field id to value, from get_task: a number, YYYY-MM-DD, a select option, a person’s name, a file as its path in the folder or the name of a file sent in this conversation. Leave out what nobody said.' },
    due_date: { type: 'string', description: 'YYYY-MM-DD, only when they gave one' },
    note: { type: 'string', description: 'What was agreed and why, in one or two sentences' },
  } as const
  const thisThread = () => findThread(thread.id)!
  const prepare = (input: Record<string, unknown>) => {
    const speaker = speakerOf(thread)
    const by = knownUser(speaker) ?? { id: speaker, username: starter().name }
    const given = input.fields && typeof input.fields === 'object' ? (input.fields as Record<string, unknown>) : {}
    const fields = resolveFields(boxOf(thread.space_id).definition, space(), thread.id, by, given, threadHidden(space(), thread.id, thread.user_id))
    prepareRequest(thisThread(), space(), {
      title: String(input.title ?? ''),
      fields,
      due_date: typeof input.due_date === 'string' && input.due_date ? input.due_date : null,
      note: typeof input.note === 'string' ? input.note : '',
    })
  }

  const prepareTool = defineTool({
    name: 'prepare_request',
    description:
      'When a discussion has become something to do or decide, such as a purchase whose item and amount are settled, fill in the request for the person to look over. They see a card with a submit button; nothing is submitted. Never for a question, an analysis, or while they are still deciding. Call it again to change the card.',
    parameters: { type: 'object', properties: SHAPE, required: ['title', 'fields'] } as const,
    replay: 'safe',
    execute: async (input) => {
      try {
        prepare(input as Record<string, unknown>)
        const user = knownUser(speakerOf(thread))
        const card = user && requestView(user, space(), thisThread())
        const missing = card?.missing ?? []
        return text(
          `The card is ready; nothing is submitted yet.${missing.length > 0 ? ` Its next step still needs: ${missing.join(', ')}. Ask for that in one short question.` : ' It is complete.'}` +
            `${card && card.deciders.length > 0 ? ` After submitting, ${card.deciders.join(' or ')} decides.` : ''} They tap the card’s button or say to submit it. Do not repeat the card’s content.`
        )
      } catch (error) {
        return problem(error)
      }
    },
  })

  const submitTool = defineTool({
    name: 'submit_request',
    description:
      'Submit this discussion as a request, only when the person writing now says so, such as "submit it", "gửi duyệt", or "提交审批". It submits the prepared card, or the title and fields you give here. Submitting is not approval: people who may decide it do.',
    parameters: { type: 'object', properties: SHAPE } as const,
    replay: 'unsafe',
    execute: async (input) => {
      const user = knownUser(speakerOf(thread))
      if (!user) return text('Their access could not be checked just now. Ask them to tap the card’s button.', true)
      const existing = findTask(thread.id)
      if (existing) return text(`This is already submitted as #${existing.number}.`, true)
      try {
        const given = input as Record<string, unknown>
        if (given.title || given.fields) prepare(given)
        const missing = requestView(user, space(), thisThread())?.missing ?? []
        const task = submitRequest(user, space(), thisThread())
        const stage = boxOf(thread.space_id).definition.stages.find((item) => item.id === task.stage)?.label ?? task.stage
        return text(`Submitted as #${task.number}; it is now in "${stage}".${task.assignee_name ? ` It waits for ${task.assignee_name}.` : ''}${missing.length > 0 ? ` Before anyone can decide it still needs: ${missing.join(', ')}. Ask for that.` : ''} It is not approved. They can take it back until someone decides.`)
      } catch (error) {
        return problem(error)
      }
    },
  })

  const draft = defineTool({
    name: 'draft_task',
    description:
      'Draft a new task in this Space, such as one for each contract expiry you found in a file. It waits in the Box as a draft until its requester or a manager confirms it.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        due_date: { type: 'string', description: 'YYYY-MM-DD' },
        reason: { type: 'string', description: 'Where it comes from, such as the file path and line' },
        project_id: { type: 'string', description: 'An open project of this desk from list_projects. Left out, the draft joins this task’s project, if it has one; "none" keeps it out of any project.' },
      },
      required: ['title', 'reason'],
    } as const,
    replay: 'unsafe',
    execute: async ({ title, due_date, reason, project_id }) => {
      const name = String(title ?? '').trim().slice(0, 200)
      if (!name) return text('title is empty', true)
      const wanted = typeof project_id === 'string' && project_id ? project_id : (findTask(thread.id)?.project_id ?? 'none')
      const project = wanted === 'none' ? undefined : findProject(wanted)
      if (wanted !== 'none' && (!project || project.space_id !== thread.space_id || project.state !== 'open')) {
        return text('No open project with that id on this desk; list_projects shows them.', true)
      }
      try {
        const child = createThread(thread.user_id, name, thread.model, thread.space_id)
        const task = draftTask(child, space(), starter(), typeof due_date === 'string' && due_date ? due_date : null, String(reason ?? ''))
        if (project) setTaskProject(task.thread_id, project.id)
        return text(`Drafted task #${task.number}${project ? ` in the project ${JSON.stringify(project.title)}` : ''}; it waits for confirmation in the Box.`)
      } catch (error) {
        return problem(error)
      }
    },
  })

  const asValues = (fields: Record<string, unknown>) =>
    resolveFields(boxOf(thread.space_id).definition, space(), thread.id, { id: thread.user_id, username: starter().name }, fields, threadHidden(space(), thread.id, thread.user_id))

  const readBox = defineTool({
    name: 'read_box',
    description: "Read the Space's Box definition in force, as JSON, before you draft a change to it.",
    parameters: { type: 'object', properties: {} },
    replay: 'safe',
    execute: async () => {
      const { version, definition } = boxOf(thread.space_id)
      const team = teamRoles(space().workspace_id)
      const roles = team.length > 0 ? team.map((role) => `${role.id} (${role.label})`).join(', ') : 'none yet'
      const people = knownTeam(thread.user_id).map((member) => `${member.user_id} ${member.display_name || member.username} (${member.username})`)
      return text(
        `Version ${version}${version === 0 ? ' (the default)' : ''}:\n${JSON.stringify(definition, null, 2)}\n\nThe team's roles: ${roles}. Declare a team role in roles with the same id, and everyone who holds it in the team plays it here.` +
          `\n\nThe team's people, for person fields as { id, name }: ${people.join('; ') || 'not known yet'}.`
      )
    },
  })

  const draftDefinition = defineTool({
    name: 'draft_box',
    description: `Draft a new Box definition for this Space when someone asks to change its stages, fields, roles, actions, leading picture, or reminders. A manager reviews and publishes it in the Box. Give the whole definition, keeping parts you do not change (read_box first):
{ title, privacy: "space" | "own" (own: members see only their own tasks),
  stages: [{ id, label, final?, sla_days? (working days a task may stay; then the assignee is told, at twice that the managers) }] (the first is where tasks start; at least one final; the first final stage means done, later ones rejected or cancelled),
  fields: [{ id, label, type: "text" | "number" | "date" | "select" | "person" | "file", options? (select: 2 to 20 choices) }],
  roles: [{ id, label }] (reuse a team role's id from read_box so its holders play it; other roles managers assign in the Space),
  actions: [{ id, label, from: [stage], to: stage, by: ["requester" | "assignee" | "manager" | "role:<id>"], note?: true,
    if?: { field, op: "gt"|"gte"|"lt"|"lte", value } (number field) or { field, op: "in"|"not_in", values: [options] } (select field),
    requires?: [field ids that must be filled first, such as the invoice file],
    then?: { template } or { space } (afterwards draft the task in that Space, such as onboarding after a hire),
    handover?: a person field (afterwards hand over that person's work),
    not_own?: a person field (neither whoever asked nor that person may take it, as for approving leave) }],
  dashboard: { type, field?, question?, example? } (the one picture that leads the desk's page; keep it unless someone wants the desk to show something else:
    "period" one run at a time, field: the text field naming the month as YYYY-MM; "funnel" people by stage, field: the text or select field they group by, such as the position;
    "money" amounts by stage, field: a number field; "dates" what falls due next, no field; "results" finished images or documents, field: the file field that holds them;
    "progress" each matter's way through the stages, field: optionally a select field whose last option is the most urgent;
    "away", "learning", "assets", and "budget" belong to the leave, training, asset, and budget templates: keep them there and choose them nowhere else, no field.
    question: what the desk asks while it is empty; example: something people say to you here; both at most 80 characters),
  remind_days: [days before due],
  dedupe?: [field ids, or "requester"] (open tasks equal in all of them are flagged as duplicates),
  due_from?: { field: a date field, days } (the due date follows it),
  records?: { label, fields: [as above], title: a text field, key: [identifying fields], track?: [{ field: a date field, days before }], private?: [fields only managers see], number?: { field: a text field, prefix } (numbers new records, such as TS-0007) },
  translations?: { zh|vi|en|fr|ru|ja: { label: that label in the language } } (keep the existing ones and add your new labels),
  draft_from_files?: true (deadlines in uploaded files, such as contract expiries, become draft tasks),
  self_approve?: true (staff file and work the tasks themselves, such as candidates or contracts; without it nobody approves their own request, as for purchases) }
Ids are lowercase letters, digits, and _. Labels use the team's language.`,
    parameters: {
      type: 'object',
      properties: {
        definition: { type: 'object' },
        note: { type: 'string', description: 'What changed and why, for the manager, in their language and with the Box’s labels, not field names such as remind_days' },
      },
      required: ['definition'],
    } as const,
    replay: 'safe',
    execute: async ({ definition, note }) => {
      try {
        const draft = draftBox(thread.space_id, definition, { name: starter().name, via: 'agent' }, String(note ?? ''))
        return text(`Saved as draft version ${draft.version}. A manager of the Space publishes or discards it in the Box; it is not in force yet.`)
      } catch (error) {
        return problem(error)
      }
    },
  })

  const knowledge = defineTool({
    name: 'propose_knowledge',
    description:
      'When a task is finished, propose a short note on how this kind of matter is handled here (steps, who decides, documents needed, pitfalls), so the next person can do it without asking. A manager approves it into the Space folder under knowledge/. Write it in Markdown in the team\'s language.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'File name, such as "xin-giay-xac-nhan.md"' },
        content: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['name', 'content'],
    } as const,
    replay: 'safe',
    execute: async ({ name, content, reason }) => {
      try {
        proposeKnowledge(thread.space_id, thread.id, starter().name, String(name ?? ''), String(content ?? ''), String(reason ?? ''))
        return text('Proposed. It enters the Space folder when a manager approves it in the Box.')
      } catch (error) {
        return problem(error)
      }
    },
  })

  const listProjectsTool = defineTool({
    name: 'list_projects',
    description:
      "List this desk's projects: work under the agent with its own owners and people in the tracker's roles (such as interviewers), a target, and how many of its tasks are in each stage and reached the done stage.",
    parameters: {
      type: 'object',
      properties: { closed: { type: 'boolean', description: 'Also list closed projects' } },
    } as const,
    replay: 'safe',
    execute: async ({ closed }) => {
      const projects = listProjects(thread.space_id, closed === true)
      if (projects.length === 0) return text('This desk has no projects.')
      const { definition } = boxOf(thread.space_id)
      const tasks = spaceTasks(thread.space_id)
      const names = new Map(knownTeam(thread.user_id).map((member) => [member.user_id, member.display_name || member.username]))
      const current = findTask(thread.id)?.project_id
      return text(
        projects
          .map((project) => {
            const progress = projectProgress(definition, project, tasks)
            const stages = progress.stages.filter((stage) => stage.count > 0).map((stage) => `${stage.id} ${stage.count}`).join(', ')
            const people = project.people.map((person) => `${names.get(person.user_id) ?? `#${person.user_id}`} (${person.role})`).join(', ')
            const goal = project.target ? `${progress.done}/${project.target} ${progress.done_stage}` : `${progress.done} ${progress.done_stage}`
            return `${project.id}${project.id === current ? ' (this task’s project)' : ''} [${project.state}] ${project.title}: ${goal}; ${progress.open} open${stages ? ` (${stages})` : ''}${project.brief ? `\n  Brief: ${project.brief}` : ''}${people ? `\n  People: ${people}` : ''}`
          })
          .join('\n')
      )
    },
  })

  const createProjectTool = defineTool({
    name: 'create_project',
    description:
      'Start a project on this desk when someone in this conversation asks for one, such as a position to hire for ("5 local sales staff by January"): its tasks then count toward its target. Only on their explicit request; look at list_projects first so you do not repeat one. They become its owner and can change or close it on the desk.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short, in their language; for hiring, the position, such as "Local sales staff"' },
        target: { type: 'integer', description: 'How many tasks should reach the done stage, such as people hired' },
        brief: { type: 'string', description: 'What, where, by when, and what good looks like, from what they said and the desk’s files' },
      },
      required: ['title'],
    } as const,
    replay: 'unsafe',
    execute: async ({ title, target, brief }) => {
      try {
        const project = createProject(space(), thread.user_id, { title, target: target ?? null, brief: brief ?? '' }, { roles: [], team: [] })
        return text(`Started the project ${JSON.stringify(project.title)} (${project.id})${project.target ? ` with a target of ${project.target}` : ''}. The desk shows it now.`)
      } catch (error) {
        if (error instanceof ProjectProblem) return text(error.message, true)
        throw error
      }
    },
  })

  return [getTask, listTasks, prepareTool, submitTool, suggestChange, draft, readBox, draftDefinition, knowledge, listProjectsTool, createProjectTool]
}

/** What a thread's instructions add about its task's project, or undefined when it has none. */
export function projectContext(threadId: string, spaceId: string, userId: number): string | undefined {
  const project = threadProject(threadId)
  if (!project) return undefined
  const names = new Map(knownTeam(userId).map((member) => [member.user_id, member.display_name || member.username]))
  const roles = new Map(boxOf(spaceId).definition.roles.map((role) => [role.id, role.label]))
  return projectInstructions(project, (id) => names.get(id) ?? `#${id}`, (role) => roles.get(role) ?? role)
}
