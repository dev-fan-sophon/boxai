import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Download,
  Loader2,
  Music2,
  Pause,
  Play,
  Repeat2,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { downloadGeneratedMedia } from '@/features/playground/lib/download-generated-media'
import { cn } from '@/lib/utils'

import { useStudioShell } from '../../context/studio-shell-context'
import { formatClock } from '../../lib/transcript'

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const

/**
 * Sticky mini audio waveform/progress player anchored above the Omni-Composer
 * Dock when the user pins a clip in Audio Studio, keeping playback alive
 * across tool switches and feed scrolling.
 */
export function StickyAudioBar() {
  const { t } = useTranslation()
  const shell = useStudioShell()
  const track = shell?.activeAudioTrack ?? null
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rateIndex, setRateIndex] = useState(1)
  const [loop, setLoop] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const playbackRate = PLAYBACK_RATES[rateIndex] ?? 1

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !track) return
    setCurrent(0)
    setDuration(0)
    audio.currentTime = 0
    void audio.play().catch(() => setPlaying(false))
  }, [track?.src, track?.playbackNonce, track])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.playbackRate = playbackRate
  }, [playbackRate])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.loop = loop
  }, [loop])

  if (!track || !shell) return null

  const progress = duration > 0 ? Math.min(1, current / duration) : 0

  const toggle = () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      void audio.play().catch(() => setPlaying(false))
    } else {
      audio.pause()
    }
  }

  const seekTo = (fraction: number) => {
    const audio = audioRef.current
    if (!audio || !duration) return
    audio.currentTime = Math.min(1, Math.max(0, fraction)) * duration
    setCurrent(audio.currentTime)
  }

  const downloadTrack = () => {
    setDownloading(true)
    const id = track.runId ? Math.abs(track.runId) : Date.now()
    void downloadGeneratedMedia(
      track.src,
      `boxai-audio-${id}`,
      'audio'
    ).finally(() => setDownloading(false))
  }

  return (
    <div
      className='border-border/75 bg-card/90 supports-backdrop-filter:bg-card/80 shadow-panel pointer-events-auto mx-auto mb-2 flex w-full max-w-4xl items-center gap-2.5 rounded-2xl border px-3 py-2 backdrop-blur-2xl'
      role='region'
      aria-label={t('Now playing')}
    >
      <Button
        type='button'
        size='icon-sm'
        className='size-8 shrink-0 rounded-full'
        aria-label={playing ? t('Pause') : t('Play')}
        onClick={toggle}
      >
        {playing ? (
          <Pause className='size-3.5' />
        ) : (
          <Play className='size-3.5' />
        )}
      </Button>

      <span className='bg-primary/12 text-primary hidden size-7 shrink-0 items-center justify-center rounded-lg sm:flex'>
        <Music2 className='size-3.5' aria-hidden='true' />
      </span>

      <div className='min-w-0 flex-1 space-y-1'>
        <div className='text-2xs flex items-center justify-between gap-2'>
          <span className='text-foreground truncate font-medium'>
            {track.title || t('Audio clip')}
          </span>
          <span className='text-muted-foreground text-3xs shrink-0 font-mono tabular-nums'>
            {formatClock(current)} / {formatClock(duration)}
          </span>
        </div>
        <div
          role='slider'
          tabIndex={0}
          aria-label={t('Seek')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(current)}
          className='bg-foreground/15 focus-visible:ring-ring relative h-1.5 w-full cursor-pointer overflow-hidden rounded-full outline-none focus-visible:ring-2'
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            seekTo((event.clientX - box.left) / box.width)
          }}
        >
          <div
            className='bg-primary absolute inset-0 origin-left rounded-full'
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
      </div>

      <div className='flex shrink-0 items-center gap-0.5'>
        <Button
          type='button'
          size='xs'
          variant='ghost'
          className='text-muted-foreground hover:text-foreground text-2xs h-7 px-1.5 font-mono tabular-nums'
          aria-label={t('Playback speed')}
          onClick={() =>
            setRateIndex((prev) => (prev + 1) % PLAYBACK_RATES.length)
          }
        >
          {playbackRate}×
        </Button>
        <Button
          type='button'
          size='icon-xs'
          variant={loop ? 'secondary' : 'ghost'}
          className={cn(
            loop
              ? 'text-primary'
              : 'text-muted-foreground hover:text-foreground'
          )}
          aria-label={t('Loop playback')}
          aria-pressed={loop}
          onClick={() => setLoop((prev) => !prev)}
        >
          <Repeat2 className='size-3.5' aria-hidden='true' />
        </Button>
        <Button
          type='button'
          size='icon-xs'
          variant='ghost'
          className='text-muted-foreground hover:text-foreground'
          aria-label={t('Download audio')}
          disabled={downloading}
          onClick={downloadTrack}
        >
          {downloading ? (
            <Loader2 className='size-3.5 animate-spin' />
          ) : (
            <Download className='size-3.5' />
          )}
        </Button>
        <Button
          type='button'
          size='icon-xs'
          variant='ghost'
          className='text-muted-foreground hover:text-foreground'
          aria-label={t('Close')}
          onClick={() => {
            audioRef.current?.pause()
            shell.stopAudioTrack()
          }}
        >
          <X className='size-3.5' />
        </Button>
      </div>

      {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- user-generated studio audio */}
      <audio
        ref={audioRef}
        src={track.src}
        preload='metadata'
        className='hidden'
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const sec = event.currentTarget.duration
          setDuration(Number.isFinite(sec) ? sec : 0)
        }}
        onDurationChange={(event) => {
          const sec = event.currentTarget.duration
          if (Number.isFinite(sec)) setDuration(sec)
        }}
      />
    </div>
  )
}
