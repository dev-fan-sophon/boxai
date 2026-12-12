import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { workspaceApi } from '../api'
import type { InvitePreview, Me } from '../api'
import { Button } from './button'

/** /ebox/join/:code: shows which team an invite link joins, then joins it. */
export function JoinPage(props: { code: string; me: Me; onJoined: () => void }) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<InvitePreview | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    workspaceApi.previewInvite(props.code).then(setPreview, (reason: unknown) =>
      setError(reason instanceof Error ? reason.message : String(reason))
    )
  }, [props.code])

  const join = async () => {
    setBusy(true)
    try {
      await workspaceApi.join(props.code)
      props.onJoined()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const current = props.me.workspace
  return (
    <main className='flex h-full items-center justify-center p-6'>
      <div className='w-full max-w-sm rounded-2xl border border-black/[0.07] bg-white/80 p-6 text-center'>
        <img src='/ebox/logo.png' alt='' className='mx-auto size-12 rounded-xl' />
        {error && <p className='mt-4 text-[14px] text-rose-600'>{t(error)}</p>}
        {!error && !preview && <p className='mt-4 text-[13px] text-neutral-400'>{t('Loading…')}</p>}
        {!error && preview && (
          <>
            <h1 className='mt-4 text-xl font-semibold text-neutral-900'>
              {t('Join {{name}}', { name: preview.name })}
            </h1>
            <p className='mt-1 text-[13px] text-neutral-500'>{preview.short_name}.you-box.com</p>
            {preview.invited_by && (
              <p className='mt-3 text-[14px] text-neutral-600'>{t('Invited by {{name}}.', { name: preview.invited_by })}</p>
            )}
            <p className='mt-3 text-[14px] text-neutral-600'>
              {t('You will join as {{role}}, signed in as {{username}}.', {
                role: preview.role === 'admin' ? t('Admin') : t('Member'),
                username: props.me.username,
              })}
            </p>
            {current && current.short_name === preview.short_name ? (
              <div className='mt-4'>
                <p className='text-[14px] text-neutral-600'>{t('You are already in this team.')}</p>
                <a href='/ebox/' className='mt-4 inline-flex text-[14px] font-medium text-[#0a7cff]'>
                  {t('Open Ebox')}
                </a>
              </div>
            ) : current ? (
              <p className='mt-4 text-[14px] text-rose-600'>
                {t('You already belong to {{name}}. Leave it before joining another team.', { name: current.name })}
              </p>
            ) : (
              <Button variant='primary' className='mt-6 w-full' disabled={busy} onClick={() => void join()}>
                {t('Join team')}
              </Button>
            )}
          </>
        )}
        <a href='/ebox/' className='mt-4 inline-block text-[13px] text-neutral-500 hover:text-neutral-900'>
          {t('Go to Ebox')}
        </a>
      </div>
    </main>
  )
}
