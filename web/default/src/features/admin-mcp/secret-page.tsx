import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Check, Eye, KeyRound, LockKeyhole } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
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
import {
  SecureVerificationDialog,
  useSecureVerification,
} from '@/features/auth/secure-verification'
import { getChannelKey } from '@/features/channels/api'

import { getAdminMcpSecretRequest, submitAdminMcpSecret } from './api'

/**
 * Where an Admin MCP client sends the administrator for a secret: either to
 * type a key the agent will use (the agent only gets a reference), or to view
 * a channel key after Passkey or 2FA (the agent never sees it).
 */
export function AdminMcpSecretPage(props: {
  requestId?: string
  revealChannel?: number
}) {
  const { t } = useTranslation()
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Admin MCP secret')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <main className='mx-auto flex w-full max-w-lg flex-col gap-4 py-2 sm:py-6'>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Secrets stay between you and BoxAI. The AI agent never receives what you enter or view here.'
            )}
          </p>
          {props.requestId && <SecretInputDialog requestId={props.requestId} />}
          {!props.requestId && props.revealChannel && (
            <ChannelKeyRevealDialog channelId={props.revealChannel} />
          )}
          {!props.requestId && !props.revealChannel && (
            <p className='text-sm'>{t('The secret request is missing')}</p>
          )}
        </main>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function SecretInputDialog(props: { requestId: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const [value, setValue] = useState('')
  const requestQuery = useQuery({
    queryKey: ['admin-mcp', 'secret', props.requestId],
    queryFn: () => getAdminMcpSecretRequest(props.requestId),
  })
  const submit = useMutation({
    mutationFn: () => submitAdminMcpSecret(props.requestId, value),
    onSuccess: (res) => {
      if (!res.success) {
        toast.error(res.message || t('The secret could not be saved'))
        return
      }
      setValue('')
      requestQuery.refetch()
    },
  })

  const request = requestQuery.data?.success ? requestQuery.data.data : null
  const saved = request?.status === 'ready'
  let body: React.ReactNode
  if (requestQuery.isLoading) {
    body = <p className='text-muted-foreground text-sm'>{t('Loading...')}</p>
  } else if (!request) {
    body = (
      <p className='text-destructive text-sm'>
        {t('This secret request has expired or belongs to another account.')}
      </p>
    )
  } else if (saved) {
    body = (
      <p className='text-success flex items-center gap-2 text-sm font-medium'>
        <Check className='size-4' aria-hidden='true' />
        {t('Saved. Return to your agent; it can use the secret now.')}
      </p>
    )
  } else {
    body = (
      <form
        id='admin-mcp-secret-form'
        className='flex flex-col gap-3'
        onSubmit={(event) => {
          event.preventDefault()
          if (value) submit.mutate()
        }}
      >
        <dl className='bg-muted/40 rounded-xl px-3 py-2 text-sm'>
          <dt className='text-muted-foreground text-xs'>{t('Requested by')}</dt>
          <dd className='font-medium'>{request.client_name}</dd>
          <dt className='text-muted-foreground mt-2 text-xs'>{t('For')}</dt>
          <dd className='font-medium break-words'>{request.label}</dd>
        </dl>
        <Input
          type='password'
          autoComplete='off'
          autoFocus
          placeholder={t('Paste the key or password')}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-label={t('Secret value')}
        />
      </form>
    )
  }

  return (
    <>
      {!open && (
        <Button className='self-start' onClick={() => setOpen(true)}>
          <KeyRound data-icon='inline-start' />
          {t('Enter secret')}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className='flex items-center gap-2'>
              <LockKeyhole className='size-4' aria-hidden='true' />
              {t('Enter a secret for your agent')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'It is encrypted and kept for 30 minutes. Your agent only gets a reference to it.'
              )}
            </DialogDescription>
          </DialogHeader>
          {body}
          {request && !saved && (
            <DialogFooter>
              <Button variant='outline' onClick={() => setOpen(false)}>
                {t('Cancel')}
              </Button>
              <Button
                type='submit'
                form='admin-mcp-secret-form'
                disabled={!value}
                loading={submit.isPending}
              >
                {t('Save')}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function ChannelKeyRevealDialog(props: { channelId: number }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const [key, setKey] = useState<string | null>(null)
  const {
    open: verificationOpen,
    methods,
    state,
    executeVerification,
    withVerification,
    cancel,
    setCode,
    switchMethod,
  } = useSecureVerification()

  const reveal = async () => {
    try {
      await withVerification(
        async () => {
          const res = await getChannelKey(props.channelId)
          if (!res.success) {
            throw new Error(res.message || t('Failed to fetch channel key'))
          }
          setKey(res.data?.key ?? '')
          return res
        },
        {
          preferredMethod: 'passkey',
          title: 'Verify to view channel key',
          description:
            'Use Passkey or 2FA to confirm your identity before revealing this channel key.',
        }
      )
    } catch (error) {
      if (error instanceof Error) toast.error(error.message)
    }
  }

  return (
    <>
      {!open && (
        <Button className='self-start' onClick={() => setOpen(true)}>
          <Eye data-icon='inline-start' />
          {t('View channel key')}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setKey(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('Channel #{{id}} key', { id: props.channelId })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'Your agent asked to show you this key. It is shown only here, after verification.'
              )}
            </DialogDescription>
          </DialogHeader>
          {key === null ? (
            <Button onClick={reveal}>
              <Eye data-icon='inline-start' />
              {t('Verify and show')}
            </Button>
          ) : (
            <div className='border-border/60 bg-background flex items-start gap-2 rounded-xl border py-2 pr-1.5 pl-3'>
              <pre className='min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs break-all whitespace-pre-wrap'>
                {key}
              </pre>
              <CopyButton value={key} size='sm' className='size-7' />
            </div>
          )}
        </DialogContent>
      </Dialog>
      <SecureVerificationDialog
        open={verificationOpen}
        onOpenChange={(next) => {
          if (!next) cancel()
        }}
        methods={methods}
        state={state}
        onVerify={async (method, code) => {
          await executeVerification(method, code)
        }}
        onCancel={cancel}
        onCodeChange={setCode}
        onMethodChange={switchMethod}
      />
    </>
  )
}
