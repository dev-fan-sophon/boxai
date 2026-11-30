import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Send } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useDebounce } from '@/hooks/use-debounce'
import { cn } from '@/lib/utils'

import { previewEmail, sendTestEmail } from '../../api'
import { EMAIL_LOCALES, EMAIL_VARIABLES } from '../../lib/email'
import type { EmailContent, EmailLocale, EmailLocaleContent } from '../../types'

const EMPTY_VERSION: EmailLocaleContent = {
  subject: '',
  preheader: '',
  body: '',
}

/**
 * Edits every language version of a branded email next to a live preview
 * rendered by the server inside the brand layout.
 */
export function EmailContentEditor(props: {
  value: EmailContent
  onChange: (value: EmailContent) => void
}) {
  const { t } = useTranslation()
  const [locale, setLocale] = useState<EmailLocale>(props.value.default_locale)
  const version = props.value.locales[locale] ?? EMPTY_VERSION
  const debounced = useDebounce(props.value, 500)
  const previewReady = Boolean(
    debounced.locales[debounced.default_locale]?.subject.trim() &&
    debounced.locales[debounced.default_locale]?.body.trim()
  )

  const previewQuery = useQuery({
    queryKey: ['user-ops', 'email-preview', debounced, locale],
    queryFn: () => previewEmail(debounced, locale),
    enabled: previewReady,
    select: (res) => (res.success ? res.data : undefined),
    placeholderData: (previous) => previous,
  })

  const testMutation = useMutation({
    mutationFn: () => sendTestEmail(props.value, locale),
    onSuccess: (result) => {
      if (!result.success) return
      toast.success(
        t('Test email sent to {{email}}', { email: result.data?.email ?? '' })
      )
    },
  })

  const updateVersion = (patch: Partial<EmailLocaleContent>) => {
    props.onChange({
      ...props.value,
      locales: { ...props.value.locales, [locale]: { ...version, ...patch } },
    })
  }

  const insertVariable = (token: string) => {
    updateVersion({ body: version.body + token })
  }

  return (
    <div className='grid min-h-0 gap-4 lg:grid-cols-2'>
      <div className='min-w-0 space-y-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <Tabs
            value={locale}
            onValueChange={(value) => setLocale(value as EmailLocale)}
          >
            <TabsList>
              {EMAIL_LOCALES.map((option) => {
                const filled = Boolean(
                  props.value.locales[option.value]?.subject.trim()
                )
                return (
                  <TabsTrigger
                    key={option.value}
                    value={option.value}
                    className='px-2.5 text-xs'
                  >
                    {t(option.labelKey)}
                    <span
                      aria-hidden='true'
                      className={cn(
                        'size-1.5 rounded-full',
                        filled ? 'bg-primary' : 'bg-muted-foreground/30'
                      )}
                    />
                  </TabsTrigger>
                )
              })}
            </TabsList>
          </Tabs>
          <div className='flex items-center gap-1.5'>
            <Label
              htmlFor='email-default-locale'
              className='text-muted-foreground text-xs font-normal'
            >
              {t('Fallback language')}
            </Label>
            <NativeSelect
              id='email-default-locale'
              size='sm'
              value={props.value.default_locale}
              onChange={(event) =>
                props.onChange({
                  ...props.value,
                  default_locale: event.target.value as EmailLocale,
                })
              }
            >
              {EMAIL_LOCALES.map((option) => (
                <NativeSelectOption key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Each user receives the version in their language. Users without one receive the fallback language.'
          )}
        </p>

        <div className='space-y-1.5'>
          <Label htmlFor='email-subject'>{t('Subject')}</Label>
          <Input
            id='email-subject'
            value={version.subject}
            maxLength={200}
            onChange={(event) => updateVersion({ subject: event.target.value })}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='email-preheader'>{t('Preview text')}</Label>
          <Input
            id='email-preheader'
            value={version.preheader}
            maxLength={255}
            placeholder={t('Shown next to the subject in the inbox')}
            onChange={(event) =>
              updateVersion({ preheader: event.target.value })
            }
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='email-body'>{t('Body (HTML)')}</Label>
          <Textarea
            id='email-body'
            value={version.body}
            rows={14}
            className='font-mono text-xs'
            onChange={(event) => updateVersion({ body: event.target.value })}
          />
          <div className='flex flex-wrap items-center gap-1'>
            <span className='text-muted-foreground mr-1 text-xs'>
              {t('Insert')}
            </span>
            {EMAIL_VARIABLES.map((variable) => (
              <Button
                key={variable.token}
                type='button'
                variant='outline'
                size='xs'
                title={t(variable.labelKey)}
                onClick={() => insertVariable(variable.token)}
              >
                <code className='text-2xs'>{variable.token}</code>
              </Button>
            ))}
          </div>
        </div>
      </div>

      <div className='flex min-w-0 flex-col gap-2'>
        <div className='flex items-center justify-between gap-2'>
          <div className='min-w-0'>
            <div className='text-sm font-medium'>{t('Preview')}</div>
            <div className='text-muted-foreground truncate text-xs'>
              {previewQuery.data?.subject ||
                t('Fill in the fallback language to see a preview.')}
            </div>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={!previewReady || testMutation.isPending}
            onClick={() => testMutation.mutate()}
          >
            <Send />
            {t('Send test to me')}
          </Button>
        </div>
        <div className='ring-border bg-muted/40 relative min-h-[420px] flex-1 overflow-hidden rounded-lg ring-1'>
          {previewQuery.data?.html ? (
            <iframe
              title={t('Email preview')}
              sandbox=''
              srcDoc={previewQuery.data.html}
              className='absolute inset-0 size-full bg-white'
            />
          ) : (
            previewQuery.isFetching && (
              <Skeleton className='absolute inset-4 rounded-md' />
            )
          )}
        </div>
      </div>
    </div>
  )
}
