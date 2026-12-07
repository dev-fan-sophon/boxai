import { useTranslation } from 'react-i18next'

import {
  ChevronDown,
  Columns3,
  Copy,
  FileDown,
  Layers,
  MoreHorizontal,
  Plus,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useLgUp } from '@/hooks'

import type { PricingModel } from '../../../pricing/types'
import { ModelBrandIcon } from '../catalog/model-brand-icon'

type WorkspaceHeaderProps = {
  model: string
  pricingModel?: PricingModel
  group: string
  mode: 'model' | 'duo'
  sessionTitle?: string
  /** Opens the catalog drawer on mobile (desktop catalog lives in the left rail) */
  onOpenCatalog: () => void
  /** Opens the Cmd/Ctrl+K command palette */
  onOpenCommandMenu?: () => void
  /** Start a new chat */
  onNewSession?: () => void
  /** Header menu actions */
  canExport?: boolean
  onExportMarkdown?: () => void
  onCopyConversation?: () => void
  onOpenDuo?: () => void
  /** Extra actions rendered at the right edge (settings toggle, etc.) */
  actions?: React.ReactNode
}

/**
 * Workspace header showing the current model (or duo mode). On mobile the
 * model block doubles as the catalog drawer trigger; on desktop it opens
 * the quick command switcher.
 */
export function WorkspaceHeader(props: WorkspaceHeaderProps) {
  const { t } = useTranslation()
  const isDesktop = useLgUp()
  const showMenu = Boolean(
    props.onExportMarkdown || props.onCopyConversation || props.onOpenDuo
  )

  let modelInfo: React.ReactNode
  if (props.mode === 'duo') {
    modelInfo = (
      <span className='flex min-w-0 items-center gap-2'>
        <span className='bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg'>
          <Layers className='size-4' aria-hidden='true' />
        </span>
        <span className='text-foreground truncate text-sm font-semibold'>
          {t('Multi-model collaboration')}
        </span>
      </span>
    )
  } else {
    modelInfo = (
      <span className='flex min-w-0 items-center gap-2'>
        <span className='bg-card ring-border flex size-8 shrink-0 items-center justify-center rounded-lg shadow-xs ring-1'>
          <ModelBrandIcon
            modelName={props.model}
            icon={props.pricingModel?.icon}
            vendorIcon={props.pricingModel?.vendor_icon}
            size={18}
          />
        </span>
        <span className='min-w-0'>
          <span
            className='text-foreground block truncate text-sm leading-5 font-semibold'
            title={props.sessionTitle}
          >
            {props.sessionTitle && props.sessionTitle !== 'New chat'
              ? props.sessionTitle
              : t('New chat')}
          </span>
          <span className='text-muted-foreground text-2xs block truncate font-mono leading-4'>
            {props.model || t('Select a model')}
          </span>
        </span>
      </span>
    )
  }

  let headerTrigger: React.ReactNode
  if (!isDesktop) {
    headerTrigger = (
      <button
        type='button'
        onClick={props.onOpenCatalog}
        className='focus-visible:ring-ring hover:bg-accent active:bg-accent flex min-h-10 min-w-0 items-center gap-1.5 rounded-xl py-1 pr-1.5 pl-0.5 text-left transition-colors outline-none focus-visible:ring-2'
        aria-label={t('Open catalog')}
      >
        {modelInfo}
        <ChevronDown
          className='text-muted-foreground size-3.5 shrink-0'
          aria-hidden='true'
        />
      </button>
    )
  } else if (props.onOpenCommandMenu) {
    headerTrigger = (
      <button
        type='button'
        onClick={props.onOpenCommandMenu}
        className='focus-visible:ring-ring hover:bg-accent flex min-w-0 items-center gap-2 rounded-xl py-1 pr-2 pl-0.5 text-left transition-colors outline-none focus-visible:ring-2'
        aria-label={t('Open command menu')}
      >
        {modelInfo}
        <kbd className='border-border bg-muted text-muted-foreground text-2xs hidden rounded border px-1.5 py-0.5 font-sans font-medium sm:inline-block'>
          ⌘K
        </kbd>
      </button>
    )
  } else {
    headerTrigger = (
      <div className='flex min-w-0 items-center gap-1.5 py-1 pr-1.5 pl-0.5'>
        {modelInfo}
      </div>
    )
  }

  return (
    <div className='playground-workspace-header border-border/70 flex h-12 shrink-0 items-center justify-between gap-2 border-b px-2 sm:h-14 sm:px-4'>
      {headerTrigger}
      <div className='flex shrink-0 items-center gap-0.5 sm:gap-1'>
        {props.onNewSession && (
          <Button
            size='icon'
            variant='ghost'
            className='text-muted-foreground hover:text-foreground size-9 touch-manipulation sm:size-8'
            aria-label={t('New chat')}
            onClick={props.onNewSession}
          >
            <Plus className='size-4' />
          </Button>
        )}
        {showMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size='icon'
                  variant='ghost'
                  className='text-muted-foreground hover:text-foreground size-9 touch-manipulation sm:size-8'
                  aria-label={t('Chat actions')}
                >
                  <MoreHorizontal className='size-4' />
                </Button>
              }
            />
            <DropdownMenuContent align='end' sideOffset={6}>
              {props.onExportMarkdown && (
                <DropdownMenuItem
                  disabled={!props.canExport}
                  onClick={props.onExportMarkdown}
                >
                  <FileDown className='size-4' aria-hidden='true' />
                  {t('Export Markdown')}
                </DropdownMenuItem>
              )}
              {props.onCopyConversation && (
                <DropdownMenuItem
                  disabled={!props.canExport}
                  onClick={props.onCopyConversation}
                >
                  <Copy className='size-4' aria-hidden='true' />
                  {t('Copy conversation')}
                </DropdownMenuItem>
              )}
              {props.onOpenDuo && props.mode !== 'duo' && (
                <>
                  {(props.onExportMarkdown || props.onCopyConversation) && (
                    <DropdownMenuSeparator />
                  )}
                  <DropdownMenuItem onClick={props.onOpenDuo}>
                    <Columns3 className='size-4' aria-hidden='true' />
                    {t('Compare in Duo mode')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {props.actions}
      </div>
    </div>
  )
}
