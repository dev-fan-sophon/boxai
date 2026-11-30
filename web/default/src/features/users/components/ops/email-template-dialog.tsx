import { useMutation } from '@tanstack/react-query'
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

import { saveEmailTemplate } from '../../api'
import {
  EMAIL_TEMPLATE_CATEGORIES,
  blankEmailContent,
  isEmailContentReady,
} from '../../lib/email'
import type { EmailContent } from '../../types'
import { EmailContentEditor } from './email-content-editor'

export interface EmailTemplateDraft {
  id?: number
  name: string
  category: string
  content: EmailContent
}

export function EmailTemplateDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  draft?: EmailTemplateDraft
  onSaved: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [category, setCategory] = useState('other')
  const [content, setContent] = useState<EmailContent>(blankEmailContent)

  useEffect(() => {
    if (!props.open) return
    setName(props.draft?.name ?? '')
    setCategory(props.draft?.category || 'other')
    setContent(props.draft?.content ?? blankEmailContent())
  }, [props.open, props.draft])

  const saveMutation = useMutation({
    mutationFn: () =>
      saveEmailTemplate(
        { name: name.trim(), category, content },
        props.draft?.id
      ),
    onSuccess: (result) => {
      if (!result.success) return
      toast.success(t('Template saved'))
      props.onOpenChange(false)
      props.onSaved()
    },
  })

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='max-h-[92svh] overflow-y-auto sm:max-w-6xl'>
        <DialogHeader>
          <DialogTitle>
            {props.draft?.id
              ? t('Edit email template')
              : t('New email template')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Templates are rendered inside the brand layout with your logo, brand color, and an unsubscribe footer.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className='grid gap-3 sm:grid-cols-[1fr_200px]'>
          <div className='space-y-1.5'>
            <Label htmlFor='template-name'>{t('Template name')}</Label>
            <Input
              id='template-name'
              value={name}
              maxLength={128}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='template-category'>{t('Category')}</Label>
            <NativeSelect
              id='template-category'
              className='w-full'
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {EMAIL_TEMPLATE_CATEGORIES.map((option) => (
                <NativeSelectOption key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>

        <EmailContentEditor value={content} onChange={setContent} />

        <DialogFooter>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={
              !name.trim() ||
              !isEmailContentReady(content) ||
              saveMutation.isPending
            }
            onClick={() => saveMutation.mutate()}
          >
            {t('Save template')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
