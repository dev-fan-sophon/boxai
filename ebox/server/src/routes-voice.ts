import { Hono } from 'hono'
import type { Context } from 'hono'

import { isAudio, MAX_UPLOAD_BYTES } from './attachments.ts'
import type { AuthEnv } from './auth.ts'
import { act, BoxProblem, boxOf, findTask, startTask } from './box.ts'
import { DEFAULT_MODEL } from './catalog.ts'
import { teamMembers } from './gateway.ts'
import type { GatewayUser, TeamMember } from './gateway.ts'
import { interpretFace, languagePair } from './interpret.ts'
import { canConfirm, endMeeting, fillGap, findMeeting, isRecording, joinMeeting, keepToDo, meetingLines, meetingToDos, nameSpeaker, publishMeeting, startMeeting, writeMinutes } from './meetings.ts'
import type { Meeting } from './meetings.ts'
import { isLanguage, prefsOf } from './prefs.ts'
import type { Language } from './prefs.ts'
import { problemOf } from './problems.ts'
import { finalAnswer } from './runtime.ts'
import type { SubmitInput } from './runtime.ts'
import { addSpaceFile } from './space-files.ts'
import { canWrite, getSpace, SpaceProblem, touchSpace } from './spaces.ts'
import type { Space } from './spaces.ts'
import { addParticipant, createThread, findThread } from './store.ts'
import type { Thread } from './store.ts'
import { nameThread } from './title.ts'
import { dictate, setVoiceFeatures, voiceFeatures, voiceKeywords } from './voice.ts'
import type { SocketBindings, VoiceFeature } from './voice.ts'
import { talk } from './voice-call.ts'

type Env = AuthEnv & { Bindings: SocketBindings }
type Deps = {
  submitAs: (user: GatewayUser, thread: Thread, input: SubmitInput & { text: string }) => Promise<void>
  visibleThread: (user: GatewayUser, id: string) => Thread | undefined
  readOnly: (user: GatewayUser, thread: Thread) => boolean
}

const MODEL_ID = /^[\w.:/@+-]{1,128}$/
const refuse = (c: Context<Env>, message: string, status: 400 | 403 | 404 | 409 | 426 = 400) => c.json({ success: false, message }, status)

function fail(c: Context<Env>, error: unknown) {
  if (error instanceof SpaceProblem || error instanceof BoxProblem) return refuse(c, error.message, error.status)
  throw error
}

/**
 * Voice: the sockets the page talks through, and the meetings they fill.
 * A socket route checks who asks like any other route and then accepts the
 * upgrade; called without one it only says so.
 */
export function voiceRoutes(deps: Deps): Hono<Env> {
  const routes = new Hono<Env>()

  const on = (user: GatewayUser, feature: VoiceFeature) => voiceFeatures(user.workspace?.id)[feature]
  const OFF = 'your team turned this voice feature off'
  const team = (c: Context<Env>): Promise<TeamMember[]> =>
    c.get('user').workspace ? teamMembers(c.req.header('cookie') ?? '', c.get('user').id).catch(() => []) : Promise.resolve([])
  const readerLanguage = (user: GatewayUser, asked?: string): Language => (isLanguage(asked) ? asked : (prefsOf(user.id).lang ?? 'vi'))

  /** The desk in `?space=`, when the caller may write there. */
  const deskOf = (c: Context<Env>): Space | null => {
    const id = c.req.query('space')
    if (!id) return null
    const space = getSpace(c.get('user'), id)
    if (!canWrite(c.get('user'), space)) throw new SpaceProblem('you can only view this space', 403)
    return space
  }

  routes.get('/team/voice', (c) => c.json({ success: true, data: voiceFeatures(c.get('user').workspace?.id) }))
  routes.put('/team/voice', async (c) => {
    const workspace = c.get('user').workspace
    if (!workspace || workspace.status !== 1 || workspace.role !== 'admin') return refuse(c, 'only the team’s admins change this', 403)
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    return c.json({ success: true, data: setVoiceFeatures(workspace.id, body ?? {}) })
  })

  routes.get('/voice/dictation', async (c) => {
    const user = c.get('user')
    if (!c.env.accept) return refuse(c, 'open this as a WebSocket', 426)
    if (!on(user, 'dictation')) return refuse(c, OFF, 403)
    try {
      const space = deskOf(c)
      const keywords = voiceKeywords(user.workspace?.id, await team(c), space?.id)
      const languages = [...new Set<string>([readerLanguage(user, c.req.query('lang')), 'vi', 'zh', 'en'])]
      c.env.accept((client) => void dictate(client, user.id, { languages, keywords }))
      return c.json({ success: true })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.get('/voice/face', (c) => {
    const user = c.get('user')
    if (!c.env.accept) return refuse(c, 'open this as a WebSocket', 426)
    if (!on(user, 'face')) return refuse(c, OFF, 403)
    const pair = languagePair(c.req.query('a'), c.req.query('b'))
    c.env.accept((client) => void interpretFace(client, { id: user.id, workspace: user.workspace?.id ?? null }, { ...pair, speak: c.req.query('speak') === '1' }))
    return c.json({ success: true })
  })

  /** Keeps an interpreted conversation, which is otherwise forgotten, as a file on a desk. */
  routes.post('/spaces/:id/conversations', async (c) => {
    try {
      const user = c.get('user')
      const space = getSpace(user, c.req.param('id'))
      if (!canWrite(user, space)) return refuse(c, 'you can only view this space', 403)
      const body = (await c.req.json().catch(() => null)) as { lines?: unknown } | null
      const lines = (Array.isArray(body?.lines) ? (body.lines as Record<string, unknown>[]) : []).slice(0, 1000).flatMap((line) =>
        typeof line?.text === 'string' && line.text.trim() ? [`- ${line.text.trim().slice(0, 4000)}\n  ${String(line.translated ?? '').trim().slice(0, 4000)}`] : []
      )
      if (lines.length === 0) return refuse(c, 'there is nothing to keep')
      const stamp = new Date(Date.now() + 7 * 3_600_000).toISOString()
      const name = `${stamp.slice(0, 10)} ${stamp.slice(11, 13)}${stamp.slice(14, 16)} ${user.username}.md`
      const file = await addSpaceFile(user, space, new File([lines.join('\n')], name, { type: 'text/markdown' }), 'conversations')
      touchSpace(space.id)
      return c.json({ success: true, data: file })
    } catch (error) {
      return fail(c, error)
    }
  })

  /** A call with Ebox, in the task `?thread=` names or a new one on the desk `?space=` names. */
  routes.get('/voice/call', async (c) => {
    const user = c.get('user')
    if (!c.env.accept) return refuse(c, 'open this as a WebSocket', 426)
    if (!on(user, 'call')) return refuse(c, OFF, 403)
    try {
      const asked = c.req.query('thread')
      let thread = asked ? deps.visibleThread(user, asked) : undefined
      if (asked && (!thread || deps.readOnly(user, thread))) return refuse(c, 'thread not found', 404)
      const space = thread ? (thread.space_id ? getSpace(user, thread.space_id) : null) : deskOf(c)
      const wanted = c.req.query('model') ?? ''
      const model = MODEL_ID.test(wanted) ? wanted : (thread?.model ?? prefsOf(user.id).model ?? DEFAULT_MODEL)
      const lang = readerLanguage(user, c.req.query('lang'))
      const keywords = voiceKeywords(user.workspace?.id, await team(c), space?.id)
      c.env.accept((client) => {
        const ask = async (request: string) => {
          if (!thread) {
            const title = Array.from(request.replace(/\s+/g, ' ')).slice(0, 80).join('')
            thread = createThread(user.id, title, model, space?.id ?? null)
            if (space) {
              addParticipant(thread.id, user.id, user.username)
              startTask(thread, space, { id: user.id, name: user.username })
            }
            void nameThread(thread, request)
          }
          const current = findThread(thread.id) ?? thread
          if (client.readyState === client.OPEN) client.send(JSON.stringify({ type: 'thread', id: current.id }))
          await deps.submitAs(user, current, {
            text: request,
            content: [
              {
                type: 'text',
                text: `${request}\n\n[Voice] They said this aloud and will hear your reply. Start with the answer in one to three short plain sentences in the language they spoke, without tables or lists; put details in cards or an artifact on their screen. Prepare anything that sends, approves, or pays, and leave the last step for them to tap.`,
              },
            ],
            model,
            requestId: crypto.randomUUID(),
            entry: { kind: 'boxai.user', data: { text: request, attachments: [] } },
          })
          const { text, error } = await finalAnswer(current)
          return { answer: text, problem: error === null ? null : problemOf(error) }
        }
        void talk(client, user, { lang, desk: space?.name ?? null, keywords, ask })
      })
      return c.json({ success: true })
    } catch (error) {
      return fail(c, error)
    }
  })

  // ---- Meetings ----

  /** The meeting in the path and its desk, for someone who may see the desk. */
  const meetingOf = (c: Context<Env>): { meeting: Meeting; space: Space } => {
    const meeting = findMeeting(c.req.param('meetingId') ?? '')
    if (!meeting) throw new SpaceProblem('meeting not found', 404)
    return { meeting, space: getSpace(c.get('user'), meeting.space_id) }
  }
  const view = (user: GatewayUser, space: Space, meeting: Meeting) => ({ ...meeting, can_confirm: canConfirm(user, space, meeting) })

  routes.post('/spaces/:id/meetings', async (c) => {
    try {
      const user = c.get('user')
      const space = getSpace(user, c.req.param('id'))
      if (!canWrite(user, space)) return refuse(c, 'you can only view this space', 403)
      if (!on(user, 'meeting')) return refuse(c, OFF, 403)
      if (boxOf(space.id).definition.template !== 'meetings') return refuse(c, 'meetings start on a meetings desk')
      const body = ((await c.req.json().catch(() => null)) ?? {}) as { title?: unknown; a?: unknown; b?: unknown }
      return c.json({ success: true, data: view(user, space, startMeeting(user, space, { title: body.title, ...languagePair(body.a, body.b) })) })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.get('/meetings/:meetingId', (c) => {
    try {
      const { meeting, space } = meetingOf(c)
      return c.json({ success: true, data: { meeting: view(c.get('user'), space, meeting), lines: meetingLines(meeting.id), todos: meetingToDos(meeting.id), recording: isRecording(meeting.id) } })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.get('/voice/meetings/:meetingId', (c) => {
    if (!c.env.accept) return refuse(c, 'open this as a WebSocket', 426)
    try {
      const user = c.get('user')
      const { meeting, space } = meetingOf(c)
      c.env.accept((client) => joinMeeting(client, user, view(user, space, meeting), readerLanguage(user, c.req.query('lang'))))
      return c.json({ success: true })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.post('/meetings/:meetingId/end', async (c) => {
    try {
      const { meeting, space } = meetingOf(c)
      if (!canConfirm(c.get('user'), space, meeting)) return refuse(c, 'only who started the meeting ends it', 403)
      // Writing takes a minute, longer than a request should hang: the page follows on its socket.
      const run = meeting.state === 'live' ? endMeeting(meeting.id) : meeting.state === 'failed' ? writeMinutes(meeting.id) : undefined
      run?.catch((error: unknown) => console.error('ebox could not end a meeting:', error))
      return c.json({ success: true })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.put('/meetings/:meetingId/speakers/:key', async (c) => {
    try {
      const { meeting, space } = meetingOf(c)
      if (!canConfirm(c.get('user'), space, meeting)) return refuse(c, 'only who started the meeting names its speakers', 403)
      const key = c.req.param('key')
      if (!/^\d+\.\d+$/.test(key)) return refuse(c, 'unknown speaker')
      const body = ((await c.req.json().catch(() => null)) ?? {}) as { user_id?: unknown; name?: unknown }
      const person = (await team(c)).find((member) => member.user_id === body.user_id)
      const name = person ? person.display_name || person.username : typeof body.name === 'string' ? body.name.trim().slice(0, 60) : ''
      return c.json({ success: true, data: nameSpeaker(meeting, key, name ? { id: person?.user_id ?? null, name } : null) })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.patch('/meetings/:meetingId/todos/:todoId', async (c) => {
    try {
      const { meeting, space } = meetingOf(c)
      if (!canConfirm(c.get('user'), space, meeting) || meeting.state === 'published') return refuse(c, 'only who started the meeting decides its to-dos', 403)
      const body = ((await c.req.json().catch(() => null)) ?? {}) as { keep?: unknown }
      return c.json({ success: true, data: keepToDo(meeting, c.req.param('todoId'), body.keep === true) })
    } catch (error) {
      return fail(c, error)
    }
  })

  /** Sound the host's device kept while it had no network. */
  routes.post('/meetings/:meetingId/gap', async (c) => {
    try {
      const { meeting } = meetingOf(c)
      if (c.get('user').id !== meeting.host_id || meeting.state !== 'live') return refuse(c, 'this meeting is not being recorded', 409)
      const form = await c.req.formData().catch(() => null)
      const file = form?.get('file')
      const at = Number(form?.get('at_ms'))
      if (!(file instanceof File) || file.size === 0 || file.size > MAX_UPLOAD_BYTES || !isAudio(file.type)) return refuse(c, 'no recording')
      await fillGap(meeting, file, Number.isFinite(at) ? Math.max(0, Math.round(at)) : Date.now() - meeting.created_at, await team(c))
      return c.json({ success: true })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.post('/meetings/:meetingId/confirm', async (c) => {
    try {
      const user = c.get('user')
      const { meeting, space } = meetingOf(c)
      if (!canConfirm(user, space, meeting)) return refuse(c, 'only who started the meeting confirms its minutes', 403)
      const task = findTask(meeting.thread_id)
      if (meeting.state !== 'review' || !task) return refuse(c, 'these minutes are not waiting for you', 409)
      if (boxOf(space.id).definition.actions.some((action) => action.id === 'publish' && action.from.includes(task.stage))) act(user, space, task, 'publish', task.version, '')
      return c.json({ success: true, data: publishMeeting(user, space, meeting.thread_id, await team(c)) })
    } catch (error) {
      return fail(c, error)
    }
  })

  return routes
}
