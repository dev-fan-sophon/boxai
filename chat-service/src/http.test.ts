import { afterEach, expect, test } from 'bun:test'
import { getTableColumns } from 'drizzle-orm'

import {
  conversations,
  messageRevisions,
  messages,
} from './db/schema'
import { parsePagination, parsePositiveId } from './http'
import { memorySettings } from './memory/settings'

const envKeys = [
  'PLAYGROUND_MEMORY_EXTRACT_EVERY',
  'PLAYGROUND_MEMORY_SUMMARY_TRIGGER',
  'PLAYGROUND_MEMORY_SUMMARY_KEEP',
  'DATABASE_URL',
] as const

const savedEnv = new Map<string, string | undefined>(
  envKeys.map((k) => [k, process.env[k]])
)

afterEach(() => {
  for (const key of envKeys) {
    const val = savedEnv.get(key)
    if (val === undefined) delete process.env[key]
    else process.env[key] = val
  }
})

test('parsePositiveId accepts positive safe integers only', () => {
  expect(parsePositiveId('1')).toBe(1)
  expect(parsePositiveId('42')).toBe(42)
  expect(parsePositiveId('0')).toBeNull()
  expect(parsePositiveId('-1')).toBeNull()
  expect(parsePositiveId('12abc')).toBeNull()
  expect(parsePositiveId('9007199254740992')).toBeNull()
})

test('parsePagination rejects negative or zero page_size instead of producing LIMIT -1', () => {
  expect(parsePagination('-2', ['-1'], 10, 100)).toEqual({
    page: 1,
    pageSize: 10,
  })
  expect(parsePagination('2', ['-1', '25'], 10, 100)).toEqual({
    page: 2,
    pageSize: 25,
  })
  expect(parsePagination('3', ['500'], 10, 100)).toEqual({
    page: 3,
    pageSize: 100,
  })
})

test('memorySettings ignores empty strings and enforces summaryKeepRecent < summaryTriggerMessages', () => {
  process.env.PLAYGROUND_MEMORY_EXTRACT_EVERY = ''
  process.env.PLAYGROUND_MEMORY_SUMMARY_TRIGGER = '8'
  process.env.PLAYGROUND_MEMORY_SUMMARY_KEEP = '12'

  const settings = memorySettings()
  expect(settings.extractEveryMessages).toBe(8)
  expect(settings.summaryTriggerMessages).toBe(8)
  expect(settings.summaryKeepRecent).toBe(7)
})

test('parseMemoryOps validates add/update/delete schema', async () => {
  process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:5432/test'
  const { parseMemoryOps } = await import('./memory/maintenance')
  expect(
    parseMemoryOps('prefix {"add":[{"content":"likes Go","category":"preference"}],"update":[],"delete":[2]} suffix')
  ).toEqual({
    add: [{ content: 'likes Go', category: 'preference' }],
    update: [],
    delete: [2],
  })

  expect(() => parseMemoryOps('{"delete": ["bad"]}')).toThrow(
    'invalid JSON schema'
  )
})

test('schema uses bigint for Postgres BIGINT columns', () => {
  const convCols = getTableColumns(conversations)
  const msgCols = getTableColumns(messages)
  const revCols = getTableColumns(messageRevisions)

  expect(convCols.summarySeq.getSQLType()).toBe('bigint')
  expect(convCols.memorySeq.getSQLType()).toBe('bigint')
  expect(msgCols.activeRevision.getSQLType()).toBe('bigint')
  expect(msgCols.seq.getSQLType()).toBe('bigint')
  expect(revCols.revision.getSQLType()).toBe('bigint')
})
