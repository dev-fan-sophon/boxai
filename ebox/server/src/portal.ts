import { BoxProblem, boxOf, rolesIn, valueText } from './box.ts'
import type { BoxDefinition, BoxField, FieldValue } from './box.ts'
import type { GatewayUser } from './gateway.ts'
import { notifyUser } from './push.ts'
import { changeRequests, findRecord, recordsOfUser, recordView, requestChange, spaceRecords } from './records.ts'
import type { ChangeRequest } from './records.ts'
import { listSpaceFiles, readable, readerOf } from './space-files.ts'
import type { FileKind } from './space-files.ts'
import { ruleInForce } from './rules.ts'
import { canManage, findRulebook, isRulebook, listSpaces, spaceManagers } from './spaces.ts'
import type { Space } from './spaces.ts'
import { db } from './store.ts'

/**
 * An employee's own page: their records (such as their employee file) with
 * every field, including private ones only managers and they see; the
 * changes they asked for; material worth knowing from the Spaces they see;
 * and the birthdays and work anniversaries coming up.
 */

const DAY = 24 * 60 * 60 * 1000
const CELEBRATION_DAYS = 30

export type MyRecord = {
  space_id: string
  space_name: string
  label: string
  fields: BoxField[]
  private: string[]
  /** The desk's agreed wording of its labels in other languages. */
  translations?: BoxDefinition['translations']
  record: ReturnType<typeof recordView>
}

export type Learning = {
  space_id: string
  space_name: string
  file_id: string
  path: string
  name: string
  headline: string | null
  kind: FileKind | null
  created_at: number
  /** Limited to a role the reader holds: meant for them. */
  for_you: boolean
}

export type Celebration = {
  kind: 'birthday' | 'anniversary'
  date: string
  days: number
  /** Years at the company on that day; null for a birthday. */
  years: number | null
  name: string
  user_id: number | null
  mine: boolean
  space_id: string
}

/** A Space by ID with no access check: a person's own record lives in Spaces they may not see. */
function spaceById(id: string): Space | undefined {
  return db()
    .prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE id = ? AND archived = 0')
    .get(id) as Space | undefined
}

export function myRecords(user: GatewayUser): MyRecord[] {
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1) return []
  return recordsOfUser(workspace.id, user.id).flatMap((record) => {
    const space = spaceById(record.space_id)
    const definition = space && boxOf(space.id).definition
    const kind = definition?.records
    if (!space || !kind) return []
    return [{ space_id: space.id, space_name: space.name, label: kind.label, fields: kind.fields, private: kind.private ?? [], translations: definition.translations, record: recordView(user, space, record) }]
  })
}

/** The person asks for a value on their own record to change; the Space's managers are told. */
export async function requestProfileChange(user: GatewayUser, input: { space_id?: unknown; record_id?: unknown; field?: unknown; value?: unknown }): Promise<ChangeRequest> {
  const space = typeof input.space_id === 'string' ? spaceById(input.space_id) : undefined
  if (!space || space.workspace_id !== user.workspace?.id) throw new BoxProblem('record not found', 404)
  const record = typeof input.record_id === 'string' ? findRecord(space.id, input.record_id) : undefined
  if (!record || record.user_id !== user.id) throw new BoxProblem('record not found', 404)
  const request = requestChange(user, space, record, String(input.field ?? ''), input.value)
  const label = boxOf(space.id).definition.records?.fields.find((field) => field.id === request.field)?.label ?? request.field
  const message = { title: `${user.username} · ${label}`, body: `${record.title}: ${valueText(request.value)}`, url: `/ebox/s/${space.id}`, tag: `record-${record.id}-request` }
  for (const managerId of spaceManagers(space)) {
    if (managerId !== user.id) void notifyUser(managerId, message, 'box').catch(() => 0)
  }
  return request
}

export function myRequests(user: GatewayUser): ChangeRequest[] {
  if (!user.workspace) return []
  return changeRequests(user.id, recordsOfUser(user.workspace.id, user.id).map((record) => record.id))
}

const LEARNING_FOLDER = /^(knowledge|polic|chinh[-_ ]?sach|quy[-_ ]?dinh|quy[-_ ]?che|noi[-_ ]?quy|handbook|so[-_ ]?tay|product|san[-_ ]?pham|training|dao[-_ ]?tao|制度|政策|产品|培训)/i

/** Readable reference material in the Spaces the person sees: knowledge notes, policies, product papers. Material for their roles first, then newest. */
export function learningShelf(user: GatewayUser, limit = 24): Learning[] {
  const items: Learning[] = []
  // Company rules come first where a rule and a desk's note are equally new.
  const rulebook = user.workspace?.status === 1 ? findRulebook(user.workspace.id) : undefined
  for (const space of [...(rulebook ? [rulebook] : []), ...listSpaces(user)]) {
    const roles = rolesIn(space, user.id)
    const reader = readerOf(space, user.id, canManage(user, space))
    for (const file of listSpaceFiles(space.id)) {
      if (!file.current || file.state !== 'active' || !readable(file, reader)) continue
      // An admin reads what waits for confirmation on the rules page.
      if (isRulebook(space) && !ruleInForce(space.id, file.path)) continue
      const top = file.path.split('/')[0] ?? ''
      const folder = file.path.includes('/') && LEARNING_FOLDER.test(top.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd'))
      if (!folder && !isRulebook(space) && file.facts?.kind !== 'policy') continue
      items.push({
        space_id: space.id,
        space_name: space.name,
        file_id: file.id,
        path: file.path,
        name: file.name,
        headline: file.facts?.headline ?? file.summary?.split('\n')[0]?.slice(0, 200) ?? null,
        kind: file.facts?.kind ?? null,
        created_at: file.created_at,
        for_you: !!file.audience?.some((role) => roles.includes(role)),
      })
    }
  }
  return items.sort((a, b) => Number(b.for_you) - Number(a.for_you) || b.created_at - a.created_at).slice(0, limit)
}

const BIRTH = /birth|dob|ngay[-_ ]?sinh|sinh[-_ ]?nhat|生日|出生/i
const START = /^start|start[-_ ]?date|hire|joined|ngay[-_ ]?vao|入职/i

const plainLabel = (field: BoxField) => `${field.id} ${field.label}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')

/** The next time a yearly date comes round on or after `today` (YYYY-MM-DD); 29 February falls on the 28th in other years. */
export function nextYearly(date: string, today: string): { date: string; years: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  const [, year, month, day] = match
  for (let at = Number(today.slice(0, 4)); at <= Number(today.slice(0, 4)) + 1; at += 1) {
    const leap = (at % 4 === 0 && at % 100 !== 0) || at % 400 === 0
    const shown = `${at}-${month}-${month === '02' && day === '29' && !leap ? '28' : day}`
    if (shown >= today) return { date: shown, years: at - Number(year) }
  }
  return null
}

/**
 * Birthdays and work anniversaries within a month: the person's own from their records, and
 * colleagues' from records in Spaces they see, where those dates are not private fields.
 */
export function celebrations(user: GatewayUser, now = Date.now()): Celebration[] {
  const today = new Date(now + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const until = new Date(Date.parse(today) + CELEBRATION_DAYS * DAY).toISOString().slice(0, 10)
  const result: Celebration[] = []
  const seen = new Set<string>()
  const add = (space: Space, record: { id: string; title: string; user_id: number | null; values: Record<string, FieldValue> }, fields: BoxField[], hidden: string[]) => {
    for (const field of fields) {
      if (field.type !== 'date' || hidden.includes(field.id)) continue
      const kind = BIRTH.test(plainLabel(field)) ? 'birthday' : START.test(plainLabel(field)) ? 'anniversary' : null
      const value = record.values[field.id]
      if (!kind || typeof value !== 'string') continue
      const next = nextYearly(value, today)
      if (!next || next.date > until || (kind === 'anniversary' && next.years < 1)) continue
      // The same person in two Spaces is celebrated once.
      const key = `${record.user_id ?? record.title}:${kind}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push({
        kind,
        date: next.date,
        days: Math.round((Date.parse(next.date) - Date.parse(today)) / DAY),
        years: kind === 'anniversary' ? next.years : null,
        name: record.title,
        user_id: record.user_id,
        mine: record.user_id === user.id,
        space_id: space.id,
      })
    }
  }
  for (const mine of myRecords(user)) {
    const space = spaceById(mine.space_id)
    if (space) add(space, { ...mine.record, values: mine.record.values }, mine.fields, [])
  }
  for (const space of listSpaces(user)) {
    const kind = boxOf(space.id).definition.records
    if (!kind || !kind.fields.some((field) => field.type === 'date')) continue
    for (const record of spaceRecords(space.id)) {
      if (record.state !== 'active') continue
      add(space, record, kind.fields, kind.private ?? [])
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date) || Number(b.mine) - Number(a.mine)).slice(0, 40)
}

export function portalFor(user: GatewayUser) {
  return { records: myRecords(user), requests: myRequests(user), learning: learningShelf(user), celebrations: celebrations(user) }
}
