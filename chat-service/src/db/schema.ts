import {
  bigint,
  bigserial,
  boolean,
  index,
  pgTable,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core'

/**
 * These tables were created by the gateway's GORM AutoMigrate and their
 * ownership transferred to boxai-chat as-is: same names, same columns, same
 * ids. Transferring ownership instead of copying data keeps conversation ids
 * stable for everything that references them (canvas share links, document
 * sandbox keys, build history) and makes rollback a route change.
 */

export const conversations = pgTable(
  'playground_conversations',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' }).notNull(),
    title: varchar('title', { length: 255 }).default(''),
    model: varchar('model', { length: 191 }).default(''),
    group: varchar('group', { length: 50 }).default(''),
    kind: varchar('kind', { length: 20 }).default(''),
    metaJson: text('meta_json').default(''),
    pinned: boolean('pinned').default(false),
    source: varchar('source', { length: 20 }).default(''),
    summary: text('summary').default(''),
    summaryTailKey: varchar('summary_tail_key', { length: 64 }).default(''),
    summarySeq: bigint('summary_seq', { mode: 'number' }),
    memorySeq: bigint('memory_seq', { mode: 'number' }),
    revision: bigint('revision', { mode: 'number' }).default(0),
    activeRunId: varchar('active_run_id', { length: 64 }).default(''),
    activeRunStartedAt: bigint('active_run_started_at', {
      mode: 'number',
    }).default(0),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('idx_playground_conversations_user_id').on(table.userId),
    index('idx_playground_conversations_updated_at').on(table.updatedAt),
  ]
)

export const messages = pgTable(
  'playground_messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    conversationId: bigint('conversation_id', { mode: 'number' }).notNull(),
    userId: bigint('user_id', { mode: 'number' }).notNull(),
    parentMessageId: bigint('parent_message_id', { mode: 'number' }).default(0),
    role: varchar('role', { length: 32 }).notNull(),
    content: text('content').default(''),
    contentJson: text('content_json').default(''),
    model: varchar('model', { length: 191 }).default(''),
    toolJson: text('tool_json').default(''),
    clientKey: varchar('client_key', { length: 64 }).default(''),
    source: varchar('source', { length: 20 }).default(''),
    status: varchar('status', { length: 20 }).default(''),
    activeRevision: bigint('active_revision', { mode: 'number' }).default(0),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).default(0),
  },
  (table) => [
    index('idx_playground_messages_conversation_id').on(table.conversationId),
    index('idx_playground_messages_user_id').on(table.userId),
    index('idx_playground_messages_parent_message_id').on(
      table.parentMessageId
    ),
  ]
)

export const messageRevisions = pgTable(
  'playground_message_revisions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    messageId: bigint('message_id', { mode: 'number' }).notNull(),
    conversationId: bigint('conversation_id', { mode: 'number' }).notNull(),
    userId: bigint('user_id', { mode: 'number' }).notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    content: text('content').default(''),
    contentJson: text('content_json').default(''),
    model: varchar('model', { length: 191 }).default(''),
    toolJson: text('tool_json').default(''),
    status: varchar('status', { length: 20 }).default(''),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    uniqueIndex('idx_pg_message_revision').on(table.messageId, table.revision),
    index('idx_playground_message_revisions_conversation_id').on(
      table.conversationId
    ),
    index('idx_playground_message_revisions_user_id').on(table.userId),
  ]
)

export const agentRuns = pgTable(
  'playground_agent_runs',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    conversationId: bigint('conversation_id', { mode: 'number' }).notNull(),
    userId: bigint('user_id', { mode: 'number' }).notNull(),
    requestKey: varchar('request_key', { length: 64 }).notNull(),
    operation: varchar('operation', { length: 32 }).notNull(),
    userMessageId: bigint('user_message_id', { mode: 'number' }).default(0),
    assistantMessageId: bigint('assistant_message_id', {
      mode: 'number',
    }).default(0),
    baseRevision: bigint('base_revision', { mode: 'number' }).default(0),
    status: varchar('status', { length: 20 }).notNull(),
    errorMessage: text('error_message').default(''),
    leaseExpiresAt: bigint('lease_expires_at', { mode: 'number' }).default(0),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    uniqueIndex('idx_pg_agent_request').on(table.userId, table.requestKey),
    index('idx_playground_agent_runs_conversation_id').on(table.conversationId),
    index('idx_playground_agent_runs_status').on(table.status),
    index('idx_playground_agent_runs_lease_expires_at').on(
      table.leaseExpiresAt
    ),
  ]
)

export const userMemories = pgTable(
  'playground_user_memories',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' }).notNull(),
    content: text('content').default(''),
    category: varchar('category', { length: 32 }).default(''),
    sourceConversationId: bigint('source_conversation_id', {
      mode: 'number',
    }).default(0),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_playground_user_memories_user_id').on(table.userId)]
)

export const personas = pgTable(
  'playground_personas',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' }).notNull(),
    name: varchar('name', { length: 128 }).notNull(),
    systemPrompt: text('system_prompt').default(''),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_playground_personas_user_id').on(table.userId)]
)
