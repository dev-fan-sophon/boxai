/**
 * The page's side of speech: a microphone that gives PCM16 frames, a player
 * for the PCM16 Ebox sends back, and the sockets both travel on. Sound is
 * held in memory only, and only until it has become text.
 */

export type VoiceFeatures = { dictation: boolean; meeting: boolean; face: boolean; call: boolean }

/** Frames are this long; the wave on screen moves once per frame. */
export const FRAME_MS = 100
/** Below this nobody is speaking: a muted microphone gives zeros, a quiet room a little more. */
export const SILENCE = 0.008

const TAP = `
class Tap extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const { rate, frame } = options.processorOptions
    this.ratio = sampleRate / rate
    this.size = frame
    this.out = new Int16Array(frame)
    this.count = 0
    this.sum = 0
    this.weight = 0
  }
  process(inputs) {
    const channel = inputs[0][0]
    if (!channel) return true
    for (const sample of channel) {
      let left = 1
      while (left > 1e-9) {
        const take = Math.min(left, this.ratio - this.weight)
        this.sum += sample * take
        this.weight += take
        left -= take
        if (this.weight < this.ratio - 1e-9) continue
        const value = Math.max(-1, Math.min(1, this.sum / this.weight))
        this.out[this.count++] = value * 32767
        this.sum = 0
        this.weight = 0
        if (this.count < this.size) continue
        this.port.postMessage(this.out.buffer, [this.out.buffer])
        this.out = new Int16Array(this.size)
        this.count = 0
      }
    }
    return true
  }
}
registerProcessor('ebox-tap', Tap)
`

/** Why there is no microphone: the person or browser said no, or there is none. */
export type MicProblem = 'denied' | 'missing'
export class MicError extends Error {
  readonly problem: MicProblem
  constructor(problem: MicProblem) {
    super(problem)
    this.problem = problem
  }
}

export type Mic = {
  device: string
  /** How loud the last frame was, 0 to 1. */
  level: () => number
  close: () => void
}

/** How loud PCM16 is, 0 to 1. */
export function loudness(pcm: ArrayBuffer): number {
  const samples = new Int16Array(pcm)
  if (samples.length === 0) return 0
  let sum = 0
  for (const sample of samples) sum += (sample / 32768) ** 2
  return Math.sqrt(sum / samples.length)
}

/**
 * Opens the microphone at `rate`, mono. Call it straight from a tap: phones
 * start sound only then. `onLost` is called when the device goes away, such
 * as when a phone call takes it.
 */
export async function openMic(rate: number, onFrame: (pcm: ArrayBuffer) => void, options: { device?: string; onLost?: () => void } = {}): Promise<Mic> {
  if (!navigator.mediaDevices?.getUserMedia) throw new MicError('missing')
  const context = new AudioContext()
  void context.resume()
  const module = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }))
  // Loaded while the browser asks, so the first word after the answer is not missed.
  const loaded = context.audioWorklet.addModule(module).finally(() => URL.revokeObjectURL(module))
  loaded.catch(() => undefined)
  let stream: MediaStream | undefined
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(options.device ? { deviceId: { exact: options.device } } : {}) },
    })
    await loaded
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop())
    void context.close()
    const name = error instanceof DOMException ? error.name : ''
    throw new MicError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'missing')
  }
  const track = stream.getAudioTracks()[0]!
  const tap = new AudioWorkletNode(context, 'ebox-tap', { numberOfOutputs: 0, processorOptions: { rate, frame: (rate * FRAME_MS) / 1000 } })
  let level = 0
  tap.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    level = loudness(event.data)
    onFrame(event.data)
  }
  context.createMediaStreamSource(stream).connect(tap)
  track.addEventListener('ended', () => options.onLost?.())
  return {
    device: track.getSettings().deviceId ?? '',
    level: () => level,
    close: () => {
      tap.port.onmessage = null
      stream.getTracks().forEach((item) => item.stop())
      void context.close().catch(() => undefined)
    },
  }
}

/** The microphone after `device` in the computer's list; undefined when there is no other. */
export async function nextMic(device: string): Promise<string | undefined> {
  const devices = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((item) => item.kind === 'audioinput' && !['default', 'communications'].includes(item.deviceId))
  const others = devices.filter((item) => item.deviceId !== device)
  if (others.length === 0) return undefined
  const at = devices.findIndex((item) => item.deviceId === device)
  return devices[(at + 1) % devices.length]!.deviceId
}

export type Player = {
  play: (pcm: ArrayBuffer) => void
  /** Seconds of speech still to be heard. */
  left: () => number
  /** Whether a voice is being heard now; the line also carries silence. */
  talking: () => boolean
  /** Drops what has not been heard yet. */
  hush: () => void
  close: () => void
}

/** Plays PCM16 mono at 24 kHz as it arrives, one piece after another. Open it from a tap. */
export function openPlayer(): Player {
  const context = new AudioContext()
  void context.resume()
  let next = 0
  let voicedUntil = 0
  let queued = new Set<AudioBufferSourceNode>()
  return {
    play: (pcm) => {
      const samples = new Int16Array(pcm)
      if (samples.length === 0 || context.state === 'closed') return
      const buffer = context.createBuffer(1, samples.length, 24_000)
      const channel = buffer.getChannelData(0)
      samples.forEach((sample, index) => (channel[index] = sample / 32768))
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      // A little slack after a gap, so the next late packet does not click.
      next = next > context.currentTime ? next : context.currentTime + 0.08
      source.start(next)
      next += buffer.duration
      if (loudness(pcm) > SILENCE) voicedUntil = next
      queued.add(source)
      source.onended = () => queued.delete(source)
    },
    left: () => Math.max(0, next - context.currentTime),
    talking: () => context.currentTime < voicedUntil,
    hush: () => {
      for (const source of queued) source.stop()
      queued = new Set()
      next = 0
      voicedUntil = 0
    },
    close: () => void context.close().catch(() => undefined),
  }
}

export type VoiceSocket = {
  /** Sends a message or a frame; false while the line is down. */
  send: (data: ArrayBuffer | Record<string, unknown>) => boolean
  close: () => void
}

/** One connection to a voice route. `onClose` is called once, unless the page closed it; `opened` says whether it ever got through. */
export function openVoice(
  path: string,
  query: Record<string, string | null | undefined>,
  on: { open?: () => void; message: (message: Record<string, unknown> & { type: string }) => void; audio?: (pcm: ArrayBuffer) => void; close: (opened: boolean) => void }
): VoiceSocket {
  const url = new URL(`/ebox-api${path}`, window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  for (const [key, value] of Object.entries(query)) if (value) url.searchParams.set(key, value)
  const socket = new WebSocket(url)
  socket.binaryType = 'arraybuffer'
  let opened = false
  let over = false
  const lost = () => {
    if (over) return
    over = true
    window.removeEventListener('offline', lost)
    socket.close()
    on.close(opened)
  }
  socket.onopen = () => {
    opened = true
    on.open?.()
  }
  socket.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
    if (over) return
    if (typeof event.data !== 'string') return on.audio?.(event.data)
    on.message(JSON.parse(event.data) as Record<string, unknown> & { type: string })
  }
  socket.onclose = lost
  // A socket can take a minute to notice that the network is gone.
  window.addEventListener('offline', lost)
  return {
    send: (data) => {
      if (over || socket.readyState !== WebSocket.OPEN) return false
      socket.send(data instanceof ArrayBuffer ? data : JSON.stringify(data))
      return true
    },
    close: () => {
      over = true
      window.removeEventListener('offline', lost)
      socket.close()
    },
  }
}

/** Calls `retry` when the network is back, or after `ms` when it never went away; the result cancels it. */
export function whenOnline(retry: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const wait = () => {
    window.removeEventListener('online', wait)
    timer = setTimeout(retry, ms)
  }
  if (navigator.onLine) wait()
  else window.addEventListener('online', wait)
  return () => {
    clearTimeout(timer)
    window.removeEventListener('online', wait)
  }
}

/** Keeps the screen on, since a phone that locks stops recording; the result lets it sleep again. */
export function keepAwake(): () => void {
  let lock: WakeLockSentinel | undefined
  let over = false
  const ask = () => {
    if (over || document.visibilityState !== 'visible') return
    void navigator.wakeLock?.request('screen').then(
      (next) => {
        if (over) void next.release()
        else lock = next
      },
      () => undefined
    )
  }
  ask()
  document.addEventListener('visibilitychange', ask)
  return () => {
    over = true
    document.removeEventListener('visibilitychange', ask)
    void lock?.release().catch(() => undefined)
  }
}

/** Joins what was said in parts: Chinese and Japanese run on, other scripts take a space. */
export function joinSpeech(...parts: string[]): string {
  const wide = /[　-ヿ一-鿿＀-￯]/
  return parts.reduce((text, part) => {
    if (!text || !part) return text + part
    return /\s$/.test(text) || /^\s/.test(part) || wide.test(text.at(-1)!) || wide.test(part[0]!) ? text + part : `${text} ${part}`
  }, '')
}

/** PCM16 mono frames as a WAV file. */
export function wav(frames: ArrayBuffer[], rate: number): File {
  const size = frames.reduce((sum, frame) => sum + frame.byteLength, 0)
  const head = new DataView(new ArrayBuffer(44))
  const word = (at: number, text: string) => [...text].forEach((char, index) => head.setUint8(at + index, char.charCodeAt(0)))
  word(0, 'RIFF')
  head.setUint32(4, 36 + size, true)
  word(8, 'WAVEfmt ')
  head.setUint32(16, 16, true)
  head.setUint16(20, 1, true)
  head.setUint16(22, 1, true)
  head.setUint32(24, rate, true)
  head.setUint32(28, rate * 2, true)
  head.setUint16(32, 2, true)
  head.setUint16(34, 16, true)
  word(36, 'data')
  head.setUint32(40, size, true)
  return new File([head.buffer, ...frames], 'gap.wav', { type: 'audio/wav' })
}
