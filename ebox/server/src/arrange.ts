import { boxOf, DRAFT, onTaskStep } from './box.ts'
import type { Task } from './box.ts'
import { payrollReaders, periodKey } from './payslips.ts'
import { findRecord, linkTask, recordFromFile } from './records.ts'
import { folderOf, freeName, getSpaceFile, keepForGood, listSpaceFiles, moveSpaceFile, setAudience } from './space-files.ts'

/**
 * Where a desk's papers belong once a task holds them. A month's payroll keeps its sheet, check report and
 * payment proof together, for good once it is approved. A résumé lies under its position and candidate, and
 * under CV/unsorted while nobody has confirmed the position. Runs after every step on a task.
 */

export const PAYROLL_FOLDER = 'payroll'
export const RESUME_FOLDER = 'CV'
/** Shown to people as "position to confirm". */
export const UNSORTED = 'unsorted'

/** A name as one part of a folder path. */
export const folderPart = (name: string): string => Array.from(name.replace(/[/\\\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 80).join('').replace(/^\.+$/, '')

const fileIds = (task: Task, fields: string[]): string[] =>
  fields.flatMap((id) => {
    const value = task.fields[id]
    return typeof value === 'object' && 'file' in value ? [value.file] : []
  })

function arrangePayroll(task: Task, period: string): void {
  const { definition } = boxOf(task.space_id)
  const folder = `${PAYROLL_FOLDER}/${period}`
  const approved = ['approved', 'paid'].includes(task.stage)
  const ids = fileIds(task, definition.fields.filter((field) => field.type === 'file').map((field) => field.id))
  for (const id of ids) {
    const file = getSpaceFile(task.space_id, id)
    if (!file) continue
    // A sheet that already lies in a month's folder may serve another run; it stays there.
    if (!/^payroll\/\d{4}-\d{2}(\/|$)/.test(folderOf(file.path))) moveSpaceFile(task.space_id, id, { folder, name: freeName(task.space_id, folder, file.path.slice(file.path.lastIndexOf('/') + 1)) }, true)
    if (!file.audience) setAudience(task.space_id, id, payrollReaders(task.space_id))
  }
  if (approved) keepForGood(task.space_id, ids)
}

function arrangeResume(task: Task): void {
  const [id] = fileIds(task, ['cv'])
  const file = id ? getSpaceFile(task.space_id, id) : undefined
  if (!file) return
  const from = folderOf(file.path)
  // A folder someone chose for it is left alone.
  if (from && !/^cv(\/|$)/i.test(from)) return
  const record = task.record_id ? findRecord(task.space_id, task.record_id) : recordFromFile(task.space_id, file.id)
  // Ebox read the candidate from this very résumé, so the matter is about them.
  if (record && !task.record_id) linkTask({ id: task.space_id }, task, record)
  const candidate = folderPart(record?.title || task.title.split(/\s*[·|｜]\s*|\s[-–—]\s/)[0]!) || `#${task.number}`
  const position = typeof task.fields.position === 'string' ? folderPart(task.fields.position) : ''
  const folder = `${RESUME_FOLDER}/${task.stage === DRAFT || !position ? UNSORTED : position}/${candidate}`
  if (from === folder) return
  // What came with it, such as certificates in the same email, lies in the same candidate's folder and goes along.
  const together = from.split('/').length === 3 ? listSpaceFiles(task.space_id).filter((item) => folderOf(item.path) === from) : [file]
  for (const item of together) moveSpaceFile(task.space_id, item.id, { folder, name: freeName(task.space_id, folder, item.path.slice(item.path.lastIndexOf('/') + 1)) }, true)
}

export function arrange(task: Task): void {
  try {
    const { definition } = boxOf(task.space_id)
    if (definition.template === 'payroll') {
      const period = periodKey(task.fields[definition.dashboard?.field ?? 'period'])
      if (period) arrangePayroll(task, period)
    } else if (definition.fields.some((field) => field.id === 'cv' && field.type === 'file')) arrangeResume(task)
  } catch (error) {
    // A step a person took stands even when its papers could not be put in order.
    console.error(`ebox could not arrange the files of ${task.thread_id}:`, error)
  }
}

onTaskStep(arrange)
