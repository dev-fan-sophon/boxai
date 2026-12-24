import { useCallback, useEffect, useRef, useState } from 'react'

import type { Language, Problem } from '../api'
import { voiceApi } from '../api-voice'
import type { LiveLine, Meeting, MeetingLine, MeetingToDo } from '../api-voice'
import { reportProblem } from '../funding'
import { FRAME_MS, keepAwake, loudness, MicError, openMic, openVoice, SILENCE, wav, whenOnline } from '../voice'
import type { Mic, VoiceSocket } from '../voice'
import type { VoiceProblem } from './voice-parts'

/**
 * A meeting as everyone at it sees it, and, on the host's device, its
 * microphone. While the line is down the host's device keeps the sound and
 * sends it as recordings once it is back, so the minutes miss nothing.
 */

export const MEETING_RATE = 16_000
/** One recording holds at most this much; an upload may not pass 20 MB. */
const GAP_FRAMES = (5 * 60_000) / FRAME_MS
/** Less speech than this is a cough or a door. */
const GAP_SPEECH = 600 / FRAME_MS

type Gap = { frames: ArrayBuffer[]; at: number; spoken: number }
type Recorder = { mic?: Mic; sending: boolean; gaps: Gap[]; uploading: boolean }

export type LiveMeeting = {
  meeting: Meeting | null
  lines: MeetingLine[]
  todos: MeetingToDo[]
  /** Someone's device is recording. */
  recording: boolean
  live: LiveLine[]
  /** Translations into the reader's language, by line. */
  texts: Record<number, string>
  offline: boolean
  /** The meeting could not be opened. */
  lost: boolean
}
const EMPTY: LiveMeeting = { meeting: null, lines: [], todos: [], recording: false, live: [], texts: {}, offline: false, lost: false }

const inOrder = (lines: MeetingLine[]) => [...lines].sort((a, b) => a.at_ms - b.at_ms || a.seq - b.seq)

export function useMeeting(id: string, lang: Language) {
  const [state, setState] = useState<LiveMeeting>(EMPTY)
  const [mine, setMine] = useState(false)
  const [problem, setProblem] = useState<VoiceProblem | null>(null)
  const [quiet, setQuiet] = useState(false)
  const socket = useRef<VoiceSocket | null>(null)
  const recorder = useRef<Recorder | null>(null)
  /** The server's clock minus this device's, and when the meeting began by the server's. */
  const clock = useRef({ skew: 0, began: 0 })

  const stopMic = useCallback(() => {
    recorder.current?.mic?.close()
    recorder.current = null
    setMine(false)
  }, [])

  /** Sends the kept sound; what fails stays for the next time. */
  const upload = useCallback(
    async (current: Recorder) => {
      if (current.uploading) return
      current.uploading = true
      try {
        while (current.gaps.length > 0) {
          const gap = current.gaps[0]!
          if (gap.spoken >= GAP_SPEECH) await voiceApi.fillGap(id, wav(gap.frames, MEETING_RATE), gap.at + clock.current.skew - clock.current.began)
          current.gaps.shift()
        }
      } catch (error) {
        console.error('ebox could not send kept sound:', error)
      } finally {
        current.uploading = false
      }
    },
    [id]
  )

  useEffect(() => {
    let over = false
    let tries = 0
    let cancelRetry: (() => void) | undefined
    const change = (next: Partial<LiveMeeting>) => setState((current) => ({ ...current, ...next }))
    const connect = () => {
      socket.current = openVoice(
        `/voice/meetings/${id}`,
        { lang },
        {
          message: (message) => {
            switch (message.type) {
              case 'state': {
                tries = 0
                const meeting = message.meeting as Meeting
                clock.current = { skew: Number(message.now) - Date.now(), began: meeting.created_at }
                change({ meeting, lines: message.lines as MeetingLine[], todos: message.todos as MeetingToDo[], recording: message.recording === true, live: message.live as LiveLine[], offline: false, lost: false })
                if (recorder.current?.mic) socket.current?.send({ type: 'record' })
                return
              }
              case 'line': {
                const line = message.line as MeetingLine
                return setState((current) => ({
                  ...current,
                  lines: inOrder([...current.lines.filter((item) => item.seq !== line.seq), line]),
                  texts: message.lang === lang && typeof message.translated === 'string' ? { ...current.texts, [line.seq]: message.translated } : current.texts,
                }))
              }
              case 'translations':
                if (message.lang !== lang) return
                return setState((current) => ({ ...current, texts: { ...current.texts, ...(message.texts as Record<number, string>) } }))
              case 'live':
                return change({ live: message.live as LiveLine[] })
              case 'recording': {
                const recording = message.recording === true
                const current = recorder.current
                if (current) {
                  current.sending = recording
                  if (recording) void upload(current)
                }
                if (recording) setQuiet(false)
                return change({ recording, ...(recording ? {} : { live: [] }) })
              }
              case 'todos':
                return change({ todos: message.todos as MeetingToDo[] })
              case 'meeting':
                // What everyone hears leaves out what only this reader may do.
                return setState((current) => ({ ...current, meeting: { ...(message.meeting as Meeting), can_confirm: current.meeting?.can_confirm } }))
              case 'problem':
                reportProblem(message.problem as Problem)
                stopMic()
                return setProblem(message.problem as Problem)
              case 'idle':
                stopMic()
                return setQuiet(true)
            }
          },
          close: (opened) => {
            if (over) return
            tries += 1
            if (recorder.current) recorder.current.sending = false
            // Refused again and again with a working network: this reader has no such meeting.
            if (!opened && tries >= 4 && navigator.onLine) return change({ lost: true })
            change({ offline: true, live: [] })
            cancelRetry = whenOnline(connect, Math.min(tries, 5) * 1000)
          },
        }
      )
    }
    setState(EMPTY)
    connect()
    return () => {
      over = true
      cancelRetry?.()
      socket.current?.close()
      stopMic()
    }
  }, [id, lang, stopMic, upload])

  /** Starts, or takes up again, listening on this device. */
  const record = useCallback(() => {
    if (recorder.current) return
    const current: Recorder = { sending: false, gaps: [], uploading: false }
    recorder.current = current
    setMine(true)
    setProblem(null)
    setQuiet(false)
    openMic(
      MEETING_RATE,
      (pcm) => {
        if (current.sending && socket.current?.send(pcm)) return
        let gap = current.gaps.at(-1)
        // A gap being sent, or one that is full, is closed: later sound starts the next.
        if (!gap || gap.frames.length >= GAP_FRAMES || current.uploading) {
          gap = { frames: [], at: Date.now() - FRAME_MS, spoken: 0 }
          current.gaps.push(gap)
        }
        gap.frames.push(pcm)
        if (loudness(pcm) > SILENCE) gap.spoken += 1
      },
      {
        onLost: () => {
          if (recorder.current !== current) return
          socket.current?.send({ type: 'pause' })
          stopMic()
        },
      }
    ).then(
      (mic) => {
        if (recorder.current !== current) return mic.close()
        current.mic = mic
        socket.current?.send({ type: 'record' })
      },
      (error: unknown) => {
        if (recorder.current === current) stopMic()
        setProblem(error instanceof MicError ? error.problem : 'missing')
      }
    )
  }, [stopMic])

  /** Sends what is still on this device, then ends the meeting for everyone. */
  const end = useCallback(async () => {
    const current = recorder.current
    current?.mic?.close()
    if (current) await upload(current)
    await voiceApi.endMeeting(id)
    stopMic()
  }, [id, stopMic, upload])

  useEffect(() => {
    if (!mine) return
    const sleep = keepAwake()
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => {
      sleep()
      window.removeEventListener('beforeunload', ask)
    }
  }, [mine])

  const level = useCallback(() => recorder.current?.mic?.level() ?? 0, [])
  const accept = useCallback((change: { meeting?: Meeting; todos?: MeetingToDo[] }) => {
    setState((current) => ({
      ...current,
      ...(change.todos ? { todos: change.todos } : {}),
      ...(change.meeting ? { meeting: { ...change.meeting, can_confirm: current.meeting?.can_confirm } } : {}),
    }))
  }, [])
  return { ...state, mine, problem, quiet, level, record, end, accept }
}
