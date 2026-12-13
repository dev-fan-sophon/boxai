import { defineTool } from '@earendil-works/pi-durable'

import {
  ArtifactProblem,
  askHtml,
  listArtifacts,
  nextAskName,
  publishArtifact,
  readArtifact,
} from '../artifacts.ts'
import type { ArtifactRecord } from '../artifacts.ts'
import { notifyUser } from '../push.ts'

/** What the feed needs to show an artifact card for a tool call. */
export type ArtifactDetails = Pick<ArtifactRecord, 'name' | 'version' | 'title' | 'kind' | 'wait'>

const detailsOf = (record: ArtifactRecord): ArtifactDetails => ({
  name: record.name,
  version: record.version,
  title: record.title,
  kind: record.kind,
  wait: record.wait,
})

const text = (value: string) => [{ type: 'text' as const, text: value }]

/** A problem the model can fix by calling again, returned as an error result instead of a fault. */
function problem(error: unknown) {
  if (!(error instanceof ArtifactProblem)) throw error
  return { output: text(error.message), isError: true }
}

const VOCABULARY = `The HTML is a fragment, not a page. Allowed: section, h2, h3, p, ul, ol, li, strong, em, code, pre, blockquote, a (https only), table, thead, tbody, tr, th, td, hr, br, img (https only), details, summary, and these controls:
- <og-choice name="key" [multiple]><og-option value="v" [recommended]>Label</og-option>…</og-choice>: pick one (or several with multiple).
- <og-text name="key" [multiline] [placeholder="…"]></og-text>: free text.
- <og-range name="key" min="0" max="10" [step="1"] [value="5"]></og-range>: a number.
- <og-submit [label="…"]></og-submit>: sends the controls' values.
- <og-action value="v">Label</og-action>: sends an answer only. It never changes a Box task.
No scripts, styles, classes, iframes, or forms. Give each section an id so the user's comments can point at it. Use the user's language.`

export function artifactTools(thread: { id: string; user_id: number; title: string }) {
  const publish = defineTool({
    name: 'publish_artifact',
    description: `Publish or update an artifact: a document shown as a card in the conversation that the user reads, comments on, and answers. Use one for a plan the user should approve (kind plan, at most one per conversation), a choice with several options (kind decision), or a result worth keeping, such as findings, a comparison, or a checklist (kind report). Short answers belong in your reply, not in an artifact.

Create one with name, title, kind, and html. Update one with name plus html (a full replacement) or edits (exact old/new replacements; each old must occur exactly once), and pass baseVersion, the version you last saw; a stale baseVersion is refused with the newest HTML. Each update is a new version.

Set wait to true when you need the user's answer before you can go on: your turn ends after this call, and their answer arrives as their next message. The card then needs controls.

${VOCABULARY}`,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Stable id: lowercase letters, digits, hyphens; at most 48' },
        title: { type: 'string', description: 'At most 120 characters' },
        kind: { type: 'string', enum: ['report', 'decision', 'plan'] },
        html: { type: 'string', description: 'The full HTML fragment' },
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: { old: { type: 'string' }, new: { type: 'string' } },
            required: ['old', 'new'],
          },
        },
        baseVersion: { type: 'integer', description: 'The version this update starts from' },
        wait: { type: 'boolean', description: 'End the turn and wait for the user to answer' },
        boxActions: {
          type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 10, uniqueItems: true,
          description: 'For a decision on the current Space task, offer action IDs from get_task, e.g. ["complete"]. Ebox adds labeled buttons and required notes outside the HTML. Only an authorized person clicking a button moves the task. Omit for an answer only; supply again on each update.',
        },
      },
      required: ['name'],
    },
    replay: 'safe',
    execute: async (args) => {
      try {
        const record = publishArtifact(thread.id, args as Parameters<typeof publishArtifact>[1])
        const waiting = record.wait
        return {
          output: text(
            `Published ${record.name} version ${record.version}.` +
              (waiting ? ' The user sees it; wait for their answer.' : ' The user sees it as a card; do not repeat its content.')
          ),
          details: detailsOf(record),
          control: waiting ? { terminate: true } : undefined,
        }
      } catch (error) {
        return problem(error)
      }
    },
  })

  const read = defineTool({
    name: 'read_artifact',
    description: 'Read an artifact of this conversation: its newest version, or an earlier one, with its state and the user\'s answer.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' }, version: { type: 'integer' } },
      required: ['name'],
    },
    replay: 'safe',
    execute: async ({ name, version }) => {
      const found = readArtifact(thread.id, String(name), typeof version === 'number' ? version : undefined)
      if (!found) return { output: text(`No artifact ${name}${version ? ` version ${version}` : ''}.`), isError: true }
      const { record, html } = found
      const offered = record.decision ? `\nboxActions: ${JSON.stringify(record.decision.actions.map((action) => action.id))}` : ''
      const answer = record.response ? `\nAnswer: ${JSON.stringify(record.response)}` : ''
      return {
        output: text(
          `${record.name} version ${record.version}, ${record.kind}, ${record.state}: ${record.title}${offered}${answer}\n\n${html}`
        ),
      }
    },
  })

  const list = defineTool({
    name: 'list_artifacts',
    description: 'List this conversation\'s artifacts with their newest version and state.',
    parameters: { type: 'object', properties: {} },
    replay: 'safe',
    execute: async () => {
      const records = listArtifacts(thread.id)
      if (records.length === 0) return { output: text('No artifacts yet.') }
      return {
        output: text(
          records
            .map((record) => `${record.name} v${record.version} ${record.kind} ${record.state}${record.wait ? ' waiting' : ''}: ${record.title}`)
            .join('\n')
        ),
      }
    },
  })

  const ask = defineTool({
    name: 'ask_user',
    description:
      'Ask the user one question when you cannot reasonably decide yourself, such as a choice between approaches with real tradeoffs or a missing fact only they know. Offer 2 to 10 short choices and mark the one you recommend; allow free text when none may fit. Your turn ends; the answer arrives as their next message. Do not ask what you can find out with your tools.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The question, in the user\'s language' },
        choices: { type: 'array', items: { type: 'string' }, maxItems: 10 },
        recommended: { type: 'integer', description: 'Index of the recommended choice, from 0' },
        allowFreeText: { type: 'boolean' },
      },
      required: ['prompt'],
    },
    replay: 'safe',
    execute: async ({ prompt, choices, recommended, allowFreeText }) => {
      const options = Array.isArray(choices) ? choices.map(String).filter((choice) => choice.trim()).slice(0, 10) : []
      const question = String(prompt).trim()
      if (!question) return { output: text('prompt is empty'), isError: true }
      try {
        const record = publishArtifact(thread.id, {
          name: nextAskName(thread.id),
          title: Array.from(question.replace(/\s+/g, ' ')).slice(0, 120).join(''),
          kind: 'decision',
          html: askHtml(question, options, typeof recommended === 'number' ? recommended : undefined, allowFreeText === true),
          wait: true,
        })
        return {
          output: text('The user sees your question. Wait for their answer.'),
          details: detailsOf(record),
          control: { terminate: true },
        }
      } catch (error) {
        return problem(error)
      }
    },
  })

  let notifiedAt = 0
  const notify = defineTool({
    name: 'notify_user',
    description:
      'Send the user a push notification of one line, for an important result of long work they may have left, or something that needs them. At most once per task; the user is told when you finish or wait for them anyway.',
    parameters: {
      type: 'object',
      properties: { message: { type: 'string', description: 'One short line in the user\'s language' } },
      required: ['message'],
    },
    replay: 'unsafe',
    execute: async ({ message }) => {
      if (Date.now() - notifiedAt < 10 * 60_000) {
        return { output: text('You already notified the user recently; not sent.'), isError: true }
      }
      notifiedAt = Date.now()
      await notifyUser(thread.user_id, {
        title: thread.title,
        body: Array.from(String(message).replace(/\s+/g, ' ')).slice(0, 140).join(''),
        url: `/ebox/t/${thread.id}`,
        tag: `${thread.id}-notify`,
      }, 'done')
      return { output: text('Sent.') }
    },
  })

  return [publish, read, list, ask, notify]
}
