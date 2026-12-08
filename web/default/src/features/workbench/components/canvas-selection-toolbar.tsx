import { useTranslation } from 'react-i18next'

import {
  AlignCenter,
  AlignHorizontalDistributeCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalDistributeCenter,
  ArrowUpFromLine,
  ArrowDownFromLine,
  Columns3,
  Grid2X2,
  Loader2,
  Play,
  Rows3,
  Route,
} from '@/components/icons'
import { Button } from '@/components/ui/button'

import type { CanvasLayoutAction } from '../engine/canvas-layout'
import { useCanvasTheme } from '../engine/canvas-theme'
import { useCanvasGeneration } from '../hooks/use-canvas-generation'
import { isGenerationNode, useCanvasStore } from '../store/canvas-store'

const ACTIONS: Array<{
  action: CanvasLayoutAction
  label: string
  icon: typeof AlignLeft
}> = [
  { action: 'align-left', label: 'Align left', icon: AlignLeft },
  {
    action: 'align-center-x',
    label: 'Align horizontal centers',
    icon: AlignCenter,
  },
  { action: 'align-right', label: 'Align right', icon: AlignRight },
  { action: 'align-top', label: 'Align top', icon: ArrowUpFromLine },
  {
    action: 'align-center-y',
    label: 'Align vertical centers',
    icon: AlignCenter,
  },
  { action: 'align-bottom', label: 'Align bottom', icon: ArrowDownFromLine },
  {
    action: 'distribute-x',
    label: 'Distribute horizontally',
    icon: AlignHorizontalDistributeCenter,
  },
  {
    action: 'distribute-y',
    label: 'Distribute vertically',
    icon: AlignVerticalDistributeCenter,
  },
  { action: 'row', label: 'Arrange in row', icon: Rows3 },
  { action: 'column', label: 'Arrange in column', icon: Columns3 },
  { action: 'grid', label: 'Arrange in grid', icon: Grid2X2 },
  { action: 'connections', label: 'Arrange by connections', icon: Route },
]

export function CanvasSelectionToolbar() {
  const { t } = useTranslation()
  const theme = useCanvasTheme()
  const generation = useCanvasGeneration()
  const selectedNodeIds = useCanvasStore((state) => state.selectedNodeIds)
  const nodes = useCanvasStore((state) => state.nodes)
  const count = selectedNodeIds.length
  if (count < 2) return null
  const hasRunnableSelected = nodes.some(
    (node) => selectedNodeIds.includes(node.id) && isGenerationNode(node)
  )
  return (
    <div
      role='toolbar'
      aria-label={t('Arrange selected nodes')}
      data-canvas-no-zoom
      className='landing-animate-scale-in z-sticky absolute top-16 left-1/2 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-full border px-2 py-1 shadow-xl backdrop-blur-xl'
      style={{
        background: theme.toolbar.panel,
        borderColor: theme.toolbar.border,
        color: theme.toolbar.item,
      }}
    >
      <span className='text-muted-foreground text-2xs shrink-0 px-2 font-semibold tabular-nums'>
        {t('{{count}} selected', { count })}
      </span>
      {hasRunnableSelected ? (
        <Button
          size='sm'
          variant='ghost'
          disabled={generation.isWorkflowRunning}
          className='h-7 shrink-0 gap-1 rounded-full px-2.5 text-xs font-medium'
          aria-label={t('Run selected')}
          title={t('Run selected')}
          onClick={() => void generation.runWorkflow(selectedNodeIds)}
        >
          {generation.isWorkflowRunning ? (
            <Loader2 className='size-3.5 animate-spin' />
          ) : (
            <Play className='size-3.5' />
          )}
          {t('Run selected')}
        </Button>
      ) : null}
      {ACTIONS.map((item) => (
        <Button
          key={item.action}
          size='icon-sm'
          variant='ghost'
          aria-label={t(item.label)}
          title={t(item.label)}
          className='rounded-full'
          onClick={() => useCanvasStore.getState().layoutSelection(item.action)}
        >
          <item.icon className='size-4' />
        </Button>
      ))}
    </div>
  )
}
