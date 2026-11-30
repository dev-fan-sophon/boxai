import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { formatNumber } from '@/lib/format'

import {
  listEmailTemplatePresets,
  listEmailTemplates,
  previewCampaignAudience,
  sendUserCampaign,
} from '../../api'
import {
  blankEmailContent,
  isEmailContentReady,
  parseTemplateContent,
} from '../../lib/email'
import type { EmailContent, UserSegment } from '../../types'
import { EmailContentEditor } from './email-content-editor'

/** datetime-local value one hour from now, in local time. */
function defaultScheduleValue(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000)
  date.setMinutes(0, 0, 0)
  const offset = date.getTimezoneOffset() * 60 * 1000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

export function CampaignDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Audience: a saved segment or explicitly selected users. */
  segment?: UserSegment
  userIds?: number[]
  onSent: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [templateKey, setTemplateKey] = useState('')
  const [content, setContent] = useState<EmailContent>(blankEmailContent)
  const [scheduled, setScheduled] = useState(false)
  const [scheduleAt, setScheduleAt] = useState(defaultScheduleValue)

  const audience = props.segment
    ? { segment_id: props.segment.id }
    : { user_ids: props.userIds ?? [] }
  const hasAudience = Boolean(props.segment) || (props.userIds?.length ?? 0) > 0

  useEffect(() => {
    if (!props.open) return
    setName('')
    setTemplateKey('')
    setContent(blankEmailContent())
    setScheduled(false)
    setScheduleAt(defaultScheduleValue())
  }, [props.open])

  const templatesQuery = useQuery({
    queryKey: ['user-ops', 'email-templates'],
    queryFn: listEmailTemplates,
    enabled: props.open,
    select: (res) => (res.success ? (res.data ?? []) : []),
  })
  const presetsQuery = useQuery({
    queryKey: ['user-ops', 'email-template-presets'],
    queryFn: listEmailTemplatePresets,
    enabled: props.open,
    staleTime: Infinity,
    select: (res) => (res.success ? (res.data ?? []) : []),
  })
  const audienceQuery = useQuery({
    queryKey: ['user-ops', 'campaign-audience', audience],
    queryFn: () => previewCampaignAudience(audience),
    enabled: props.open && hasAudience,
    select: (res) => (res.success ? res.data : undefined),
  })

  const applyTemplate = (key: string) => {
    setTemplateKey(key)
    if (key.startsWith('saved:')) {
      const template = templatesQuery.data?.find(
        (item) => `saved:${item.id}` === key
      )
      if (template) {
        setContent(parseTemplateContent(template))
        if (!name.trim()) setName(template.name)
      }
      return
    }
    if (key.startsWith('preset:')) {
      const preset = presetsQuery.data?.find(
        (item) => `preset:${item.key}` === key
      )
      if (preset) {
        setContent(structuredClone(preset.content))
        if (!name.trim()) setName(t(preset.name))
      }
    }
  }

  const scheduledAt = scheduled
    ? Math.floor(new Date(scheduleAt).getTime() / 1000)
    : 0
  const scheduleValid =
    !scheduled ||
    (Number.isFinite(scheduledAt) && scheduledAt > Date.now() / 1000)

  const sendMutation = useMutation({
    mutationFn: () =>
      sendUserCampaign({
        ...audience,
        name: name.trim(),
        template_id: templateKey.startsWith('saved:')
          ? Number(templateKey.slice(6))
          : undefined,
        content,
        scheduled_at: scheduledAt || undefined,
      }),
    onSuccess: (result) => {
      if (!result.success) return
      const count =
        (result.data?.target_count ?? 0) - (result.data?.skipped_count ?? 0)
      toast.success(
        scheduled
          ? t('Campaign scheduled for {{count}} recipients', { count })
          : t('Campaign queued for {{count}} recipients', { count })
      )
      props.onOpenChange(false)
      props.onSent()
    },
  })

  const summary = audienceQuery.data
  const deliverable = summary?.deliverable ?? 0
  const audienceLabel = props.segment
    ? t('Recipients come from the segment "{{name}}".', {
        name: props.segment.name,
      })
    : t('Recipients are the {{count}} selected users.', {
        count: props.userIds?.length ?? 0,
      })

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='max-h-[92svh] overflow-y-auto sm:max-w-6xl'>
        <DialogHeader>
          <DialogTitle>{t('Send email campaign')}</DialogTitle>
          <DialogDescription>
            {hasAudience ? audienceLabel : t('Select a segment first.')}
          </DialogDescription>
        </DialogHeader>

        <div className='bg-muted/40 ring-border grid gap-3 rounded-lg p-3 text-xs ring-1 sm:grid-cols-5'>
          {[
            { label: t('Matched users'), value: summary?.matched },
            { label: t('Will receive'), value: summary?.deliverable },
            { label: t('Unsubscribed or bounced'), value: summary?.suppressed },
            { label: t('No email'), value: summary?.no_email },
            { label: t('Invalid email'), value: summary?.invalid },
          ].map((item) => (
            <div key={item.label} className='min-w-0'>
              <div className='text-muted-foreground truncate'>{item.label}</div>
              <div className='text-base font-semibold tabular-nums'>
                {audienceQuery.isLoading || item.value === undefined
                  ? '—'
                  : formatNumber(item.value)}
              </div>
            </div>
          ))}
        </div>

        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='campaign-template'>
              {t('Start from template')}
            </Label>
            <NativeSelect
              id='campaign-template'
              className='w-full'
              value={templateKey}
              onChange={(event) => applyTemplate(event.target.value)}
            >
              <NativeSelectOption value=''>
                {t('Blank email')}
              </NativeSelectOption>
              {(templatesQuery.data?.length ?? 0) > 0 && (
                <optgroup label={t('Saved templates')}>
                  {templatesQuery.data?.map((template) => (
                    <option key={template.id} value={`saved:${template.id}`}>
                      {template.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={t('Brand templates')}>
                {presetsQuery.data?.map((preset) => (
                  <option key={preset.key} value={`preset:${preset.key}`}>
                    {t(preset.name)}
                  </option>
                ))}
              </optgroup>
            </NativeSelect>
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='campaign-name'>{t('Campaign name')}</Label>
            <Input
              id='campaign-name'
              value={name}
              maxLength={128}
              placeholder={t('Defaults to the subject')}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        </div>

        <EmailContentEditor value={content} onChange={setContent} />

        <div className='flex flex-wrap items-center gap-3'>
          <div className='flex items-center gap-2'>
            <Switch
              id='campaign-schedule'
              checked={scheduled}
              onCheckedChange={setScheduled}
            />
            <Label htmlFor='campaign-schedule'>{t('Schedule for later')}</Label>
          </div>
          {scheduled && (
            <Input
              type='datetime-local'
              aria-label={t('Send time')}
              className='w-auto'
              value={scheduleAt}
              onChange={(event) => setScheduleAt(event.target.value)}
            />
          )}
          <p className='text-muted-foreground text-xs'>
            {t(
              'Emails go out gradually to protect deliverability. Every email has an unsubscribe link.'
            )}
          </p>
        </div>

        <DialogFooter>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={
              !hasAudience ||
              deliverable === 0 ||
              !isEmailContentReady(content) ||
              !scheduleValid ||
              sendMutation.isPending
            }
            onClick={() => sendMutation.mutate()}
          >
            {scheduled
              ? t('Schedule for {{count}} recipients', { count: deliverable })
              : t('Send to {{count}} recipients', { count: deliverable })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
