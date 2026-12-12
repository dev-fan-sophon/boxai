import { defineTool } from '@earendil-works/pi-durable'

import { boxOf, BoxProblem, findTask, valueText } from '../box.ts'
import { createRecord, findRecord, linkTask, proposeValues, recordTasks, spaceRecords } from '../records.ts'
import type { SpaceRecord } from '../records.ts'
import { fileByPath } from '../space-files.ts'
import type { Space } from '../spaces.ts'
import { db } from '../store.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/**
 * Tools for a Box's records, such as employees or candidates. The agent reads
 * them and proposes what it read in a file; people confirm every value, and
 * private fields such as salary are never shown to the agent.
 */
export function recordTools(thread: { id: string; user_id: number; space_id: string }) {
  const space = () => db().prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE id = ?').get(thread.space_id) as Space
  const kind = () => boxOf(thread.space_id).definition.records
  const line = (record: SpaceRecord) => {
    const hidden = new Set(kind()?.private ?? [])
    const values = Object.entries(record.values)
      .filter(([key]) => !hidden.has(key))
      .map(([key, value]) => `${key}=${valueText(value)}`)
      .join(', ')
    return `${record.id} #${record.number} ${record.title || '(untitled)'}${record.state === 'draft' ? ' [draft]' : ''} — ${values}`
  }

  const listRecords = defineTool({
    name: 'list_records',
    description:
      "List this Space's records (such as employees, candidates, suppliers, contracts) with their confirmed values; give a query to match names and values. Private fields are not shown.",
    parameters: { type: 'object', properties: { query: { type: 'string' } } } as const,
    replay: 'safe',
    execute: async ({ query }) => {
      const type = kind()
      if (!type) return text('This Box keeps no records.')
      const wanted = typeof query === 'string' ? query.trim().toLowerCase() : ''
      const records = spaceRecords(thread.space_id).filter((record) => !wanted || line(record).toLowerCase().includes(wanted))
      const fields = type.fields.filter((field) => !type.private?.includes(field.id)).map((field) => `${field.id} (${field.type}${field.options ? `: ${field.options.join('|')}` : ''}) ${field.label}`)
      return text(
        `${type.label}: fields ${fields.join('; ')}; identified by ${type.key.join(' + ') || 'nothing'}.\n${records.length === 0 ? 'No records match.' : records.slice(0, 80).map(line).join('\n')}`
      )
    },
  })

  const getRecord = defineTool({
    name: 'get_record',
    description: 'Read one record by its id: confirmed values and the tasks about it.',
    parameters: { type: 'object', properties: { record_id: { type: 'string' } }, required: ['record_id'] } as const,
    replay: 'safe',
    execute: async ({ record_id }) => {
      const record = findRecord(thread.space_id, String(record_id))
      if (!record) return text('No such record.', true)
      const tasks = recordTasks(record.id).map((task) => `#${task.number} ${task.title} [${task.stage}]`)
      return text(`${line(record)}\nTasks: ${tasks.join('; ') || 'none'}`)
    },
  })

  const propose = defineTool({
    name: 'propose_record',
    description:
      'Propose a record’s values you read in a file, such as an employee’s start date from a contract, with the file path as the source. ' +
      'Without record_id it drafts a new record; if one with the same identifying values exists you get it back to update instead. ' +
      'Values that differ from the confirmed ones wait beside them until a person chooses; never claim they are saved. ' +
      'Give values as field id to value: numbers as numbers, dates YYYY-MM-DD, a select field one of its options, { "missing": "unknown" } when the file does not say.',
    parameters: {
      type: 'object',
      properties: {
        record_id: { type: 'string' },
        values: { type: 'object' },
        source_path: { type: 'string', description: 'The Space file the values come from.' },
      },
      required: ['values'],
    } as const,
    replay: 'unsafe',
    execute: async ({ record_id, values, source_path }) => {
      if (!kind()) return text('This Box keeps no records.', true)
      const file = typeof source_path === 'string' && source_path ? fileByPath(thread.space_id, source_path) : undefined
      const source = { id: file?.id ?? null, name: file ? `${file.path} · v${file.version}` : String(source_path ?? '') }
      try {
        if (record_id) {
          const record = findRecord(thread.space_id, String(record_id))
          if (!record) return text('No such record.', true)
          const count = proposeValues(space(), record, 'Ebox', values, source)
          return text(count === 0 ? 'Nothing new: the record already has these values.' : `Proposed ${count} value(s) for #${record.number}; a person confirms them on the record.`)
        }
        const result = createRecord(space(), { id: thread.user_id, name: 'Ebox', via: 'agent', private: true }, values, source)
        if (result.duplicate) {
          return text(`#${result.duplicate.number} ${result.duplicate.title} (${result.duplicate.id}) already has these identifying values. Propose to it with record_id instead.`, true)
        }
        // A record drafted in a task's conversation is about that task.
        const task = findTask(thread.id)
        if (task && !task.record_id) linkTask(space(), task, result.record)
        return text(`Drafted record #${result.record.number}${task ? ' and tied this task to it' : ''}; a person confirms it in the Box.`)
      } catch (error) {
        if (error instanceof BoxProblem) return text(error.message, true)
        throw error
      }
    },
  })

  const link = defineTool({
    name: 'link_record',
    description: 'Tie this task to the record it is about, so the record lists it.',
    parameters: { type: 'object', properties: { record_id: { type: 'string' } }, required: ['record_id'] } as const,
    replay: 'safe',
    execute: async ({ record_id }) => {
      const task = findTask(thread.id)
      const record = findRecord(thread.space_id, String(record_id))
      if (!task || !record) return text('No such task or record.', true)
      linkTask(space(), task, record)
      return text(`This task is now about #${record.number} ${record.title}.`)
    },
  })

  return kind() ? [listRecords, getRecord, propose, link] : []
}
