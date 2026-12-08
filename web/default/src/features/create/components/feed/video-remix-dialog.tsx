import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Loader2, Wand2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

/** Prompt modal to remix a completed video task (`/pg/videos/:video_id/remix`). */
export function VideoRemixDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string | null
  initialPrompt: string
  onSubmit: (videoId: string, prompt: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const [prompt, setPrompt] = useState(props.initialPrompt)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (props.open) {
      setPrompt(props.initialPrompt)
    }
  }, [props.open, props.initialPrompt])

  const submit = async () => {
    if (!props.taskId || submitting) return
    const trimmed = prompt.trim()
    if (!trimmed) {
      toast.error(t('Describe what you want to change in the remixed video.'))
      return
    }
    setSubmitting(true)
    try {
      await props.onSubmit(props.taskId, trimmed)
      props.onOpenChange(false)
      toast.success(t('Video remix queued'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Remix failed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Remix video')}
      description={t(
        'Describe how to reimagine or modify this video while keeping its base motion.'
      )}
      contentClassName='sm:max-w-lg border-border bg-popover text-foreground'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            disabled={submitting}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            disabled={submitting || !prompt.trim()}
            onClick={() => void submit()}
          >
            {submitting ? (
              <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
            ) : (
              <Wand2 className='size-3.5' aria-hidden='true' />
            )}
            {t('Start remix')}
          </Button>
        </>
      }
    >
      <div className='space-y-2'>
        <Label htmlFor='video-remix-prompt' className='text-xs'>
          {t('Remix prompt')}
        </Label>
        <Textarea
          id='video-remix-prompt'
          rows={4}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder={t(
            'Change the lighting to golden sunset, keep the same camera motion…'
          )}
          className='text-sm'
        />
      </div>
    </Dialog>
  )
}
