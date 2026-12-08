import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { User } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'

import type { UserProfile } from '../types'
import { ProfileSectionLabel, ProfileSurface } from './profile-surface'

interface ProfileAccountCardProps {
  profile: UserProfile | null
  loading: boolean
  saving: boolean
  onSaveDisplayName: (displayName: string) => Promise<boolean>
}

export function ProfileAccountCard({
  profile,
  loading,
  saving,
  onSaveDisplayName,
}: ProfileAccountCardProps) {
  const { t } = useTranslation()
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '')

  useEffect(() => {
    setDisplayName(profile?.display_name ?? '')
  }, [profile?.display_name])

  if (loading || !profile) {
    return (
      <section>
        <ProfileSectionLabel
          title={t('Profile details')}
          description={t('Manage how your account appears across the console.')}
        />
        <ProfileSurface padded>
          <div className='space-y-4'>
            <Skeleton className='h-9 w-full' />
            <Skeleton className='h-9 w-full' />
          </div>
        </ProfileSurface>
      </section>
    )
  }

  const savedName = (profile.display_name ?? '').trim()
  const trimmedName = displayName.trim()
  const isDirty = trimmedName !== savedName && trimmedName.length > 0

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!isDirty || saving) return
    await onSaveDisplayName(trimmedName)
  }

  return (
    <section>
      <ProfileSectionLabel
        title={t('Profile details')}
        description={t('Manage how your account appears across the console.')}
      />
      <ProfileSurface padded>
        <form onSubmit={(e) => void handleSubmit(e)} className='space-y-4'>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='profile-username'>{t('Username')}</Label>
              <Input
                id='profile-username'
                value={profile.username}
                readOnly
                disabled
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='profile-display-name'>{t('Display name')}</Label>
              <div className='flex gap-2'>
                <Input
                  id='profile-display-name'
                  value={displayName}
                  maxLength={20}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={profile.username}
                />
                <Button
                  type='submit'
                  loading={saving}
                  disabled={!isDirty || saving}
                  className='shrink-0'
                >
                  <User className='size-3.5' aria-hidden='true' />
                  {t('Save')}
                </Button>
              </div>
              <p className='text-muted-foreground text-xs'>
                {t('Maximum 20 characters.')}
              </p>
            </div>
          </div>
        </form>
      </ProfileSurface>
    </section>
  )
}
