import { BoxProblem, canEditTask, draftTask, filled, lockedFields, parseAmount, readValue, spaceTasks, suggest } from './box.ts'
import type { BoxDefinition, FieldValue, Task } from './box.ts'
import type { GatewayUser } from './gateway.ts'
import { createRecord, linkTask, phoneKey, proposeValues } from './records.ts'
import type { FileCheck, FileEvidence, FileFacts, SpaceFile } from './space-files.ts'
import type { Space } from './spaces.ts'
import { addParticipant, createThread } from './store.ts'

export type Comparison = { id: string; path: string; version: number; text: string; kind: 'policy' | 'version' }

function locate(text: string, field: string, raw: unknown): FileEvidence | undefined {
  if (typeof raw !== 'string') return
  const quote = raw.trim()
  if (quote.length < 3 || quote.length > 320) return
  const offset = text.indexOf(quote)
  if (offset < 0) return
  let line = 1
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++
  return { field, quote, line, offset }
}

type Reading = { value: string; evidence: FileEvidence }
type Readings = Map<string, Reading>

/** Only the server supplies locations and identifiers. A quote alone does not validate a different value. */
export function groundedReadings(data: Record<string, unknown>, text: string, references: Comparison[], facts: FileFacts, definition: BoxDefinition): Readings {
  const readings: Readings = new Map()
  const evidence: FileEvidence[] = []
  const checks: FileCheck[] = []
  facts.evidence = evidence
  facts.checks = checks
  const ambiguous = new Set<string>()
  for (const item of Array.isArray(data.evidence) ? data.evidence.slice(0, 40) : []) {
    if (typeof item?.field !== 'string' || !/^[a-z][a-z_0-9]{0,31}$/.test(item.field)) continue
    const source = locate(text, item.field, item.quote)
    if (!source) continue
    if (!definition.records?.private?.includes(item.field)) evidence.push(source)
    const value = typeof item.value === 'string' ? item.value.trim() : ''
    const at = source.quote.indexOf(value)
    if (!value || at < 0 || ambiguous.has(item.field)) continue
    // A suffix of a larger amount (or part of a phone number) is not support for that value.
    const start = source.offset + at
    if (/^\d/.test(value) && /\d[.,]?$/u.test(text.slice(Math.max(0, start - 2), start))) continue
    if (/\d$/.test(value) && /^[.,]?\d/u.test(text.slice(start + value.length, start + value.length + 2))) continue
    if (readings.has(item.field) && readings.get(item.field)?.value !== value) {
      ambiguous.add(item.field)
      readings.delete(item.field)
      continue
    }
    readings.set(item.field, { value, evidence: source })
  }
  for (const item of Array.isArray(data.comparisons) ? data.comparisons.slice(0, 8) : []) {
    const ref = references.find((r) => r.id === item?.id)
    if (!ref || typeof item.message !== 'string' || !item.message.trim()) continue
    const current = locate(text, ref.kind, item.quote)
    const other = locate(ref.text, ref.kind, item.reference_quote)
    if (!current || !other || (ref.kind === 'version' && current.quote === other.quote)) continue
    checks.push({ kind: ref.kind, status: 'review', message: item.message.trim().slice(0, 320), evidence: current,
      reference: { ...other, file_id: ref.id, path: ref.path, version: ref.version } })
  }
  return readings
}

function vnd(raw: string) {
  if (!/^(?:(?:vn[dđ]|₫|đ)\s*[\d., ]+|[\d., ]+\s*(?:vn[dđ]|₫|đ))$/i.test(raw)) return null
  const amount = parseAmount(raw.replace(/vnđ/i, 'VND'))
  return amount !== null && Number.isSafeInteger(amount) && amount > 0 ? amount : null
}

const profiles: Record<string, string[]> = {
  recruiting: ['cv'], onboarding: ['employee', 'contract'], purchasing: ['quote', 'invoice', 'supplier'], contracts: ['contract'],
}

/** Called only for Space-wide originals. A template key, never a name, joins two readings. */
export function proposeFileWork(user: GatewayUser, space: Space, definition: BoxDefinition, file: SpaceFile, previousId: string | undefined, facts: FileFacts, readings: Readings, model: string) {
  const template = definition.template ?? ''
  const kind = facts.kind ?? 'other'
  const checks = facts.checks!
  if (template === 'purchasing' && (kind === 'invoice' || kind === 'quote') && definition.privacy === 'space') {
    checkPurchase(user, space, definition, file, previousId, kind, readings, checks)
  }
  const schema = definition.records
  if (!schema || !profiles[template]?.includes(kind) || !schema.key.length || schema.private?.includes(schema.title)) return
  const values: Record<string, FieldValue> = {}
  for (const field of schema.fields) {
    const reading = readings.get(template === 'purchasing' && field.id === 'name' ? 'supplier' : field.id)
    if (!reading || field.type === 'file' || field.type === 'person') continue
    let raw: string | number | null = reading.value
    if (field.type === 'date') {
      raw = raw.replace(/^(\d\d?)[/.\-](\d\d?)[/.\-](\d{4})$/, (_, d, m, y) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`)
      if (!/^\d{4}-\d\d-\d\d$/.test(raw) || !Number.isFinite(Date.parse(raw)) || !new Date(raw).toISOString().startsWith(raw)) continue
    }
    if (field.type === 'number') raw = field.id === 'value' ? vnd(raw) : parseAmount(raw)
    if (raw === null || (typeof raw === 'number' && (raw < 0 || raw > Number.MAX_SAFE_INTEGER))) continue
    try {
      values[field.id] = readValue(field, raw)
    } catch (error) {
      if (!(error instanceof BoxProblem)) throw error
    }
  }
  if (schema.key.some((key) => !values[key] || schema.private?.includes(key) || !/[\p{L}\p{N}]/u.test(String(values[key]))) ||
      (template === 'recruiting' && !/^\+?\d{7,15}$/.test(phoneKey(values.phone)))) {
    checks.push({ kind: 'record', status: 'review' })
    return
  }
  const source = { id: file.id, name: `${file.path} · v${file.version}` }
  const actor = { id: user.id, name: 'Ebox', via: 'agent' as const, private: false }
  const result = createRecord(space, actor, values, source)
  const record = result.record ?? result.duplicate
  if (result.duplicate) for (const key of schema.key) delete values[key]
  const proposed = result.record || proposeValues(space, record, actor.name, values, source)
  const evidence = readings.get(schema.key[0]!)?.evidence
  checks.push({ kind: 'record', status: proposed ? 'proposed' : 'match', record_id: record.id, number: record.number, evidence })
  if (template === 'contracts') return { record, expiry: values.expiry }
  if (template !== 'recruiting' || definition.privacy !== 'space' || !result.record) return
  const existing = spaceTasks(space.id).find((task) => phoneKey(task.fields.phone) === phoneKey(values.phone))
  if (existing) {
    checks.push({ kind: 'duplicate', status: 'review', number: existing.number, thread_id: existing.thread_id, evidence })
    return
  }
  const fields: Task['fields'] = {}
  for (const field of definition.fields) {
    if (field.id === 'cv' && field.type === 'file') fields.cv = { file: file.id, name: file.path }
    if (['phone', 'position'].includes(field.id) && field.type === 'text' && values[field.id] && !schema.private?.includes(field.id)) fields[field.id] = values[field.id]!
  }
  const thread = createThread(user.id, record.title || file.path, model, space.id)
  addParticipant(thread.id, user.id, user.username)
  const task = draftTask(thread, space, { id: user.id, name: user.username }, null, source.name)
  linkTask(space, task, record)
  if (Object.keys(fields).length) suggest(task, actor, { fields, reason: source.name })
  checks.push({ kind: 'task', status: 'proposed', number: task.number, thread_id: thread.id, evidence })
}

const supplierKey = (name: unknown) => typeof name === 'string' ? name.toLowerCase().replace(/[\s.,-]/g, '') : ''

function checkPurchase(user: GatewayUser, space: Space, definition: BoxDefinition, file: SpaceFile, previousId: string | undefined, kind: 'quote' | 'invoice', readings: Readings, checks: FileCheck[]) {
  const supplier = readings.get('supplier')
  const total = readings.get('amount')
  const amount = total && vnd(total.value)
  const name = supplierKey(supplier?.value)
  const tasks = spaceTasks(space.id)
  const linked = tasks.filter((task) => Object.values(task.fields).some((v) => typeof v === 'object' && 'file' in v && (v.file === file.id || v.file === previousId)))
  const suppliers = tasks.filter((task) => name && supplierKey(task.fields.supplier) === name)
  const duplicates = suppliers.filter((task) => amount && task.fields.amount === amount)
  const candidates = linked.length ? linked : suppliers.filter((task) => !definition.stages.find((stage) => stage.id === task.stage)?.final)
  const task = candidates.length === 1 ? candidates[0] : undefined
  const duplicate = duplicates.find((other) => other !== task)
  if (duplicate) checks.push({ kind: 'duplicate', status: 'review', number: duplicate.number, thread_id: duplicate.thread_id, evidence: total?.evidence })
  if (!task) {
    checks.push({ kind: 'task', status: 'review' })
    return
  }
  const fields: Task['fields'] = {}
  const locked = lockedFields(definition, task)
  const thread_id = task.thread_id
  for (const key of ['amount', 'supplier'] as const) {
    const value = key === 'amount' ? amount : supplier?.value
    const matches = !!value && (key === 'amount' ? task.fields.amount === amount : supplierKey(task.fields.supplier) === name)
    // A difference needs two values: a field the task still waits for is a suggestion, not a mismatch.
    if (value && filled(task.fields[key])) {
      checks.push({ kind: key, thread_id, number: task.number, status: matches ? 'match' : 'review', evidence: readings.get(key)?.evidence })
    }
    const type = key === 'supplier' ? 'text' : 'number'
    if (value && !matches && !locked.includes(key) && definition.fields.some((f) => f.id === key && f.type === type)) fields[key] = value
  }
  const current = task.fields[kind]
  // A field marked "not known yet" is still waiting for this file.
  const waiting = !current || (typeof current === 'object' && 'missing' in current && current.missing === 'unknown')
  if ((waiting || (typeof current === 'object' && 'file' in current && current.file === previousId)) && definition.fields.some((f) => f.id === kind && f.type === 'file')) {
    fields[kind] = { file: file.id, name: file.path }
  }
  if (!Object.keys(fields).length || task.suggestion || duplicate || !canEditTask(user, space, task)) return
  suggest(task, { id: user.id, name: 'Ebox' }, { fields, reason: `${file.path} · v${file.version}` })
  checks.push({ kind: 'task', thread_id, number: task.number, status: 'proposed' })
}
