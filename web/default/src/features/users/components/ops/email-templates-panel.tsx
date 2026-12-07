import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyPlus, FileText, Pencil, Plus, Trash2 } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PanelWrapper } from '@/features/dashboard/components/ui/panel-wrapper'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { formatTimestamp } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import {
  deleteEmailTemplate,
  listEmailTemplatePresets,
  listEmailTemplates,
} from '../../api'
import {
  EMAIL_LOCALES,
  EMAIL_TEMPLATE_CATEGORIES,
  parseTemplateContent,
} from '../../lib/email'
import type { EmailTemplate } from '../../types'
import {
  EmailTemplateDialog,
  type EmailTemplateDraft,
} from './email-template-dialog'

function categoryLabelKey(category: string): string {
  return (
    EMAIL_TEMPLATE_CATEGORIES.find((option) => option.value === category)
      ?.labelKey ?? 'Other'
  )
}

export function EmailTemplatesPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((s) => s.auth.user)
  const canSendCampaign = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.USER_OPERATIONS,
    ADMIN_PERMISSION_ACTIONS.CAMPAIGN
  )
  const [draft, setDraft] = useState<EmailTemplateDraft | undefined>()
  const [editorOpen, setEditorOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<EmailTemplate>()

  const templatesQuery = useQuery({
    queryKey: ['user-ops', 'email-templates'],
    queryFn: listEmailTemplates,
    select: (res) => (res.success ? (res.data ?? []) : []),
  })
  const presetsQuery = useQuery({
    queryKey: ['user-ops', 'email-template-presets'],
    queryFn: listEmailTemplatePresets,
    staleTime: Infinity,
    select: (res) => (res.success ? (res.data ?? []) : []),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteEmailTemplate(id),
    onSuccess: (result) => {
      if (!result.success) return
      toast.success(t('Template deleted'))
      void queryClient.invalidateQueries({
        queryKey: ['user-ops', 'email-templates'],
      })
    },
  })

  const openEditor = (next?: EmailTemplateDraft) => {
    setDraft(next)
    setEditorOpen(true)
  }

  const templates = templatesQuery.data ?? []
  const presets = presetsQuery.data ?? []

  return (
    <>
      <PanelWrapper
        title={t('Email templates')}
        description={t(
          'Branded, multilingual emails for campaigns. Start from a brand template or write your own.'
        )}
        loading={templatesQuery.isLoading}
        height='h-32'
        headerActions={
          <Button
            size='sm'
            disabled={!canSendCampaign}
            title={
              !canSendCampaign
                ? t('No permission to perform this action')
                : undefined
            }
            onClick={() => {
              if (!canSendCampaign) return
              openEditor(undefined)
            }}
          >
            <Plus />
            {t('New template')}
          </Button>
        }
      >
        <div className='space-y-4'>
          <div>
            <div className='text-muted-foreground mb-2 text-xs font-medium'>
              {t('Brand templates')}
            </div>
            <div className='grid gap-2 sm:grid-cols-2 xl:grid-cols-5'>
              {presets.map((preset) => (
                <button
                  key={preset.key}
                  type='button'
                  disabled={!canSendCampaign}
                  title={
                    !canSendCampaign
                      ? t('No permission to perform this action')
                      : undefined
                  }
                  className='ring-border hover:bg-muted/50 focus-visible:ring-ring flex flex-col items-start gap-1 rounded-lg p-3 text-left ring-1 transition-colors outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50'
                  onClick={() => {
                    if (!canSendCampaign) return
                    openEditor({
                      name: t(preset.name),
                      category: preset.category,
                      content: structuredClone(preset.content),
                    })
                  }}
                >
                  <span className='flex items-center gap-1.5 text-sm font-medium'>
                    <CopyPlus className='text-muted-foreground size-3.5' />
                    {t(preset.name)}
                  </span>
                  <span className='text-muted-foreground line-clamp-2 text-xs'>
                    {preset.content.locales.vi?.subject}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className='text-muted-foreground mb-2 text-xs font-medium'>
              {t('Saved templates')}
            </div>
            {templates.length === 0 ? (
              <p className='text-muted-foreground text-xs'>
                {t('No saved templates yet. Pick a brand template above.')}
              </p>
            ) : (
              <div className='grid gap-2 sm:grid-cols-2 xl:grid-cols-3'>
                {templates.map((template) => {
                  const content = parseTemplateContent(template)
                  return (
                    <div
                      key={template.id}
                      className='ring-border flex flex-col gap-2 rounded-lg p-3 ring-1'
                    >
                      <div className='flex items-start justify-between gap-2'>
                        <div className='min-w-0'>
                          <div className='flex items-center gap-1.5 truncate text-sm font-medium'>
                            <FileText className='text-muted-foreground size-3.5 shrink-0' />
                            <span className='truncate'>{template.name}</span>
                          </div>
                          <div className='text-muted-foreground truncate text-xs'>
                            {content.locales[content.default_locale]?.subject}
                          </div>
                        </div>
                        <Badge variant='secondary' className='shrink-0'>
                          {t(categoryLabelKey(template.category))}
                        </Badge>
                      </div>
                      <div className='text-muted-foreground text-2xs flex flex-wrap items-center gap-1'>
                        {EMAIL_LOCALES.filter(
                          (option) => content.locales[option.value]
                        ).map((option) => (
                          <Badge
                            key={option.value}
                            variant='outline'
                            className='font-mono uppercase'
                          >
                            {option.value}
                          </Badge>
                        ))}
                        <span className='ml-auto'>
                          {t('Updated {{time}}', {
                            time: formatTimestamp(template.updated_at),
                          })}
                        </span>
                      </div>
                      <div className='flex gap-1.5'>
                        <Button
                          variant='outline'
                          size='sm'
                          disabled={!canSendCampaign}
                          title={
                            !canSendCampaign
                              ? t('No permission to perform this action')
                              : undefined
                          }
                          onClick={() => {
                            if (!canSendCampaign) return
                            openEditor({
                              id: template.id,
                              name: template.name,
                              category: template.category,
                              content,
                            })
                          }}
                        >
                          <Pencil />
                          {t('Edit')}
                        </Button>
                        <Button
                          variant='ghost'
                          size='sm'
                          aria-label={t('Delete template')}
                          title={
                            !canSendCampaign
                              ? t('No permission to perform this action')
                              : undefined
                          }
                          disabled={!canSendCampaign}
                          onClick={() => {
                            if (!canSendCampaign) return
                            setPendingDelete(template)
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </PanelWrapper>

      <EmailTemplateDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        draft={draft}
        onSaved={() => {
          void queryClient.invalidateQueries({
            queryKey: ['user-ops', 'email-templates'],
          })
        }}
      />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(undefined)
        }}
        title={t('Delete template')}
        desc={t('Campaigns already sent with it are not affected.')}
        destructive
        handleConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id)
          setPendingDelete(undefined)
        }}
      />
    </>
  )
}
