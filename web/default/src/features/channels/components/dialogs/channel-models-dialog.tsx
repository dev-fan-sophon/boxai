import type { ColumnDef, RowSelectionState } from '@tanstack/react-table'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTablePagination,
  DataTableView,
  useDataTable,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import {
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Gauge,
  Info,
  Loader2,
  RefreshCw,
  Settings,
  Trash2,
  XCircle,
} from '@/components/icons'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useIsMobile } from '@/hooks/use-mobile'
import { getCommonHeaders } from '@/lib/api'

import { deleteOllamaModel } from '../../api'
import { ROUTE_POSITION_OPTIONS } from '../../constants'
import { formatResponseTime, getChannelTestResponseTime } from '../../lib'
import { formatBytes, type PullProgress } from '../../lib/ollama-utils'
import type { ChannelTestResponse, RoutePosition } from '../../types'

type TestStatus = 'idle' | 'testing' | 'success' | 'error'

type TestResult = {
  status: TestStatus
  responseTime?: number
  completedAt?: number
  error?: string
  errorCode?: string
}

type BatchProgress = {
  total: number
  completed: number
  success: number
  failed: number
}

const endpointTypeOptions: Array<{ value: string; label: string }> = [
  { value: 'auto', label: 'Auto detect (default)' },
  { value: 'openai', label: 'OpenAI (/v1/chat/completions)' },
  { value: 'openai-response', label: 'OpenAI Responses (/v1/responses)' },
  {
    value: 'openai-response-compact',
    label: 'OpenAI Response Compaction (/v1/responses/compact)',
  },
  { value: 'anthropic', label: 'Anthropic (/v1/messages)' },
  {
    value: 'gemini',
    label: 'Gemini (/v1beta/models/{model}:generateContent)',
  },
  { value: 'jina-rerank', label: 'Jina Rerank (/v1/rerank)' },
  {
    value: 'image-generation',
    label: 'Image Generation (/v1/images/generations)',
  },
  { value: 'embeddings', label: 'Embeddings (/v1/embeddings)' },
]

const endpointSelectContentClass = 'w-[460px] max-w-[calc(100vw-2rem)]'
const endpointSelectItemClass =
  'items-start py-2 [&_[data-slot=select-item-text]]:min-w-0 [&_[data-slot=select-item-text]]:shrink [&_[data-slot=select-item-text]]:whitespace-normal'

const STREAM_INCOMPATIBLE_ENDPOINTS = new Set([
  'embeddings',
  'image-generation',
  'jina-rerank',
  'openai-response-compact',
])

const MODEL_PRICE_ERROR_CODE = 'model_price_error'
const FAILURE_SUMMARY_MAX_LENGTH = 96
const BATCH_TEST_CONCURRENCY = 5
const BATCH_TEST_DELAY_MS = 100

type FailureStatusDisplay = {
  summary: string
  details?: string
}

type FailureDetailsState = {
  model: string
  summary: string
  details: string
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms))
}

function normalizeInlineError(errorText: string) {
  return errorText.replaceAll(/\s+/g, ' ').trim()
}

function getFirstErrorLine(errorText: string) {
  return errorText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
}

function truncateFailureSummary(summary: string) {
  if (summary.length <= FAILURE_SUMMARY_MAX_LENGTH) {
    return summary
  }

  return `${summary.slice(0, FAILURE_SUMMARY_MAX_LENGTH).trimEnd()}...`
}

function getFailureStatusDisplay({
  errorText,
  fallbackSummary,
  isModelPriceError,
  modelPriceSummary,
}: {
  errorText?: string
  fallbackSummary: string
  isModelPriceError: boolean
  modelPriceSummary: string
}): FailureStatusDisplay {
  const rawError = errorText?.trim()

  if (!rawError) {
    return { summary: fallbackSummary }
  }

  if (isModelPriceError) {
    return {
      summary: modelPriceSummary,
      details: rawError === modelPriceSummary ? undefined : rawError,
    }
  }

  const firstLine = getFirstErrorLine(rawError) ?? rawError
  const summary = truncateFailureSummary(normalizeInlineError(firstLine))
  const normalizedRawError = normalizeInlineError(rawError)

  return {
    summary,
    details: summary === normalizedRawError ? undefined : rawError,
  }
}

function getTestTableColumnClass(columnId: string) {
  switch (columnId) {
    case 'select':
      return 'w-10 min-w-10'
    case 'model':
      return 'w-auto min-w-48 whitespace-nowrap'
    case 'status':
      return 'w-28 min-w-28 whitespace-nowrap'
    case 'result':
      return 'w-80 min-w-80 max-w-80 whitespace-normal'
    case 'actions':
      return 'bg-popover w-px whitespace-nowrap'
    default:
      return undefined
  }
}
/**
 * Where the models workbench reads and writes a channel: a saved channel from
 * the list, or the unsaved form of the channel drawer.
 */
export type ChannelModelsSource = {
  key: string
  name: string
  models: string[]
  defaultTestModel?: string
  /** model_mapping source names: aliases the upstream never lists. */
  mappingSources: string[]
  canDiscover: boolean
  discover: () => Promise<string[]>
  test: (
    model: string,
    options: { endpoint_type?: string; stream?: boolean }
  ) => Promise<ChannelTestResponse>
  /** Saves the included models; resolves false to keep the dialog open. */
  save: (models: string[], routePosition: RoutePosition) => Promise<boolean>
  saveLabel: string
  /** Offer the model route position for newly added models. */
  routeChoice: boolean
  /** Saved Ollama channel id, enabling pull and delete. */
  ollamaChannelId?: number
  onTested?: () => void
}

type ModelRow = {
  model: string
  isNew: boolean
  notUpstream: boolean
}

type RowFilter = 'all' | 'new' | 'not-upstream' | 'failed' | 'untested'

function uniqueModels(models: readonly string[]) {
  return [...new Set(models.map((m) => m.trim()).filter(Boolean))]
}

function getRequestErrorMessage(error: unknown, fallback: string) {
  const response = (error as { response?: { data?: { message?: unknown } } })
    ?.response
  if (typeof response?.data?.message === 'string') return response.data.message
  if (error instanceof Error && error.message) return error.message
  return fallback
}

export function ChannelModelsDialog({
  open,
  onOpenChange,
  source,
  autoDiscover = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  source: ChannelModelsSource | null
  autoDiscover?: boolean
}) {
  if (!open || !source) return null
  return (
    <ChannelModelsDialogContent
      key={source.key}
      onOpenChange={onOpenChange}
      source={source}
      autoDiscover={autoDiscover}
    />
  )
}

function ChannelModelsDialogContent({
  onOpenChange,
  source,
  autoDiscover,
}: {
  onOpenChange: (open: boolean) => void
  source: ChannelModelsSource
  autoDiscover: boolean
}) {
  const { t } = useTranslation()
  const { copyToClipboard } = useCopyToClipboard()
  const batchStopRequestedRef = useRef(false)
  const batchProgressToastIdRef = useRef<ReturnType<
    typeof toast.loading
  > | null>(null)
  const [initialModels] = useState(() => uniqueModels(source.models))
  const [included, setIncluded] = useState(() => new Set(initialModels))
  const [discovered, setDiscovered] = useState<string[] | null>(null)
  const [isDiscovering, setIsDiscovering] = useState(false)
  const [endpointType, setEndpointType] = useState('auto')
  const [isStreamTest, setIsStreamTest] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [filter, setFilter] = useState<RowFilter>('all')
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({})
  const [testingModels, setTestingModels] = useState<Set<string>>(
    () => new Set()
  )
  const [isBatchTesting, setIsBatchTesting] = useState(false)
  const [isBatchStopRequested, setIsBatchStopRequested] = useState(false)
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null)
  const [routePosition, setRoutePosition] = useState<RoutePosition>('backup')
  const [isSaving, setIsSaving] = useState(false)
  const [failureDetails, setFailureDetails] =
    useState<FailureDetailsState | null>(null)
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 50 })
  const [pullName, setPullName] = useState('')
  const [pullProgress, setPullProgress] = useState<PullProgress | null>(null)
  const pullAbortRef = useRef<AbortController | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const streamDisabled = STREAM_INCOMPATIBLE_ENDPOINTS.has(endpointType)
  const effectiveStreamTest = !streamDisabled && isStreamTest

  const endpointSelectItems = useMemo(
    () =>
      endpointTypeOptions.map((option) => ({
        value: option.value,
        label: t(option.label),
      })),
    [t]
  )
  const routeSelectItems = useMemo(
    () =>
      ROUTE_POSITION_OPTIONS.map((option) => ({
        value: option.value,
        label: t(option.label),
      })),
    [t]
  )

  const initialSet = useMemo(() => new Set(initialModels), [initialModels])
  const discoveredSet = useMemo(() => new Set(discovered ?? []), [discovered])
  const mappingSourceSet = useMemo(
    () => new Set(uniqueModels(source.mappingSources)),
    [source.mappingSources]
  )

  const rows = useMemo<ModelRow[]>(
    () =>
      uniqueModels([...initialModels, ...(discovered ?? []), ...included]).map(
        (model) => ({
          model,
          isNew: !initialSet.has(model),
          notUpstream:
            discovered !== null &&
            initialSet.has(model) &&
            !discoveredSet.has(model) &&
            !mappingSourceSet.has(model),
        })
      ),
    [
      discovered,
      discoveredSet,
      included,
      initialModels,
      initialSet,
      mappingSourceSet,
    ]
  )

  const counts = useMemo(
    () => ({
      all: rows.length,
      new: rows.filter((row) => row.isNew).length,
      'not-upstream': rows.filter((row) => row.notUpstream).length,
      failed: rows.filter((row) => testResults[row.model]?.status === 'error')
        .length,
      untested: rows.filter((row) => !testResults[row.model]).length,
    }),
    [rows, testResults]
  )

  const visibleRows = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase()
    return rows.filter((row) => {
      if (keyword && !row.model.toLowerCase().includes(keyword)) return false
      switch (filter) {
        case 'new':
          return row.isNew
        case 'not-upstream':
          return row.notUpstream
        case 'failed':
          return testResults[row.model]?.status === 'error'
        case 'untested':
          return !testResults[row.model]
        default:
          return true
      }
    })
  }, [filter, rows, searchTerm, testResults])

  const orderedIncluded = useMemo(
    () => rows.map((row) => row.model).filter((model) => included.has(model)),
    [included, rows]
  )
  const addedModels = orderedIncluded.filter((model) => !initialSet.has(model))
  const removedModels = initialModels.filter((model) => !included.has(model))
  const isDirty = addedModels.length > 0 || removedModels.length > 0
  const passedModels = rows
    .map((row) => row.model)
    .filter((model) => testResults[model]?.status === 'success')
  const failedIncluded = orderedIncluded.filter(
    (model) => testResults[model]?.status === 'error'
  )
  const passedNotIncluded = rows
    .map((row) => row.model)
    .filter(
      (model) =>
        testResults[model]?.status === 'success' && !included.has(model)
    )

  const rowSelection = useMemo<RowSelectionState>(
    () => Object.fromEntries([...included].map((model) => [model, true])),
    [included]
  )

  const handleRowSelectionChange = useCallback(
    (
      updater:
        | RowSelectionState
        | ((old: RowSelectionState) => RowSelectionState)
    ) => {
      setIncluded((prev) => {
        const old = Object.fromEntries([...prev].map((m) => [m, true]))
        const next = typeof updater === 'function' ? updater(old) : updater
        return new Set(Object.keys(next).filter((model) => next[model]))
      })
    },
    []
  )

  const discover = useCallback(async () => {
    setIsDiscovering(true)
    try {
      const list = uniqueModels(await source.discover())
      setDiscovered(list)
      const newCount = list.filter((model) => !initialSet.has(model)).length
      toast.success(t('Fetched {{count}} models', { count: list.length }), {
        description: t('{{count}} new model(s) not yet in this channel', {
          count: newCount,
        }),
      })
      if (newCount > 0) setFilter('new')
    } catch (error: unknown) {
      toast.error(getRequestErrorMessage(error, t('Failed to fetch models')))
    } finally {
      setIsDiscovering(false)
    }
  }, [initialSet, source, t])

  useEffect(() => {
    if (autoDiscover && source.canDiscover) void discover()
    // Discover once when the workbench opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const dismissBatchProgressToast = useCallback(() => {
    if (batchProgressToastIdRef.current === null) return
    toast.dismiss(batchProgressToastIdRef.current)
    batchProgressToastIdRef.current = null
  }, [])

  useEffect(() => {
    if (!batchProgress) {
      dismissBatchProgressToast()
      return
    }
    const title = isBatchStopRequested
      ? t('Stopping batch test...')
      : t('Batch testing models...')
    const description = t(
      '{{completed}}/{{total}} completed, {{success}} succeeded, {{failed}} failed',
      {
        completed: batchProgress.completed,
        total: batchProgress.total,
        success: batchProgress.success,
        failed: batchProgress.failed,
      }
    )
    batchProgressToastIdRef.current = toast.loading(title, {
      id: batchProgressToastIdRef.current ?? undefined,
      description,
    })
  }, [batchProgress, dismissBatchProgressToast, isBatchStopRequested, t])

  useEffect(
    () => () => {
      dismissBatchProgressToast()
      batchStopRequestedRef.current = true
      pullAbortRef.current?.abort()
    },
    [dismissBatchProgressToast]
  )

  const testModel = useCallback(
    async (model: string): Promise<TestResult> => {
      setTestingModels((prev) => new Set(prev).add(model))
      setTestResults((prev) => ({ ...prev, [model]: { status: 'testing' } }))
      setFailureDetails((current) =>
        current?.model === model ? null : current
      )
      let result: TestResult
      try {
        const response = await source.test(model, {
          endpoint_type: endpointType === 'auto' ? undefined : endpointType,
          stream: effectiveStreamTest || undefined,
        })
        result = {
          status: response.success ? 'success' : 'error',
          responseTime: getChannelTestResponseTime(response),
          completedAt: Date.now(),
          error: response.success
            ? undefined
            : response.message || t('Test failed'),
          errorCode: response.error_code,
        }
      } catch (error: unknown) {
        result = {
          status: 'error',
          completedAt: Date.now(),
          error: getRequestErrorMessage(error, t('Test failed')),
        }
      }
      setTestResults((prev) => ({ ...prev, [model]: result }))
      setTestingModels((prev) => {
        const next = new Set(prev)
        next.delete(model)
        return next
      })
      return result
    },
    [effectiveStreamTest, endpointType, source, t]
  )

  const handleTestOne = useCallback(
    async (model: string) => {
      await testModel(model)
      source.onTested?.()
    },
    [source, testModel]
  )

  const handleBatchTest = useCallback(
    async (modelsToTest: string[]) => {
      const queue = uniqueModels(modelsToTest)
      if (!queue.length) return

      batchStopRequestedRef.current = false
      setIsBatchTesting(true)
      setIsBatchStopRequested(false)
      const progress = {
        total: queue.length,
        completed: 0,
        success: 0,
        failed: 0,
      }
      setBatchProgress({ ...progress })

      try {
        for (
          let start = 0;
          start < queue.length && !batchStopRequestedRef.current;
          start += BATCH_TEST_CONCURRENCY
        ) {
          await Promise.all(
            queue
              .slice(start, start + BATCH_TEST_CONCURRENCY)
              .map(async (model) => {
                const result = await testModel(model)
                progress.completed += 1
                if (result.status === 'success') progress.success += 1
                else progress.failed += 1
                setBatchProgress({ ...progress })
              })
          )
          if (start + BATCH_TEST_CONCURRENCY < queue.length) {
            await sleep(BATCH_TEST_DELAY_MS)
          }
        }

        dismissBatchProgressToast()
        if (progress.completed < progress.total) {
          toast.info(
            t(
              'Batch test stopped: {{completed}}/{{total}} completed, {{success}} succeeded, {{failed}} failed',
              progress
            )
          )
        } else if (progress.failed > 0) {
          toast.error(
            t(
              'Batch test completed: {{success}} succeeded, {{failed}} failed',
              progress
            )
          )
        } else {
          toast.success(
            t('Batch test completed: {{count}} succeeded', {
              count: progress.success,
            })
          )
        }
      } finally {
        batchStopRequestedRef.current = false
        setIsBatchTesting(false)
        setIsBatchStopRequested(false)
        setBatchProgress(null)
        source.onTested?.()
      }
    },
    [dismissBatchProgressToast, source, t, testModel]
  )

  const handleStopBatchTest = useCallback(() => {
    if (!isBatchTesting || isBatchStopRequested) return
    batchStopRequestedRef.current = true
    setIsBatchStopRequested(true)
  }, [isBatchStopRequested, isBatchTesting])

  const handleSave = useCallback(async () => {
    setIsSaving(true)
    try {
      const saved = await source.save(orderedIncluded, routePosition)
      if (saved) onOpenChange(false)
    } catch (error: unknown) {
      toast.error(getRequestErrorMessage(error, t('Failed to update models')))
    } finally {
      setIsSaving(false)
    }
  }, [onOpenChange, orderedIncluded, routePosition, source, t])

  const pullModel = useCallback(async () => {
    const channelId = source.ollamaChannelId
    const name = pullName.trim()
    if (!channelId || !name) return

    pullAbortRef.current?.abort()
    const controller = new AbortController()
    pullAbortRef.current = controller
    setPullProgress({ status: 'starting', completed: 0, total: 0 })
    let pulled = false
    try {
      const response = await fetch('/api/channel/ollama/pull/stream', {
        method: 'POST',
        credentials: 'include',
        headers: { ...getCommonHeaders(), Accept: 'text/event-stream' },
        body: JSON.stringify({ channel_id: channelId, model_name: name }),
        signal: controller.signal,
      })
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const eventData = line.slice(6)
          if (!eventData || eventData === '[DONE]') continue
          let data: PullProgress & { error?: unknown; message?: unknown }
          try {
            data = JSON.parse(eventData)
          } catch {
            continue
          }
          if (data.error) throw new Error(String(data.error))
          if (data.message) {
            pulled = true
            toast.success(String(data.message))
          } else if (data.status) {
            setPullProgress(data)
          }
        }
      }
      if (pulled) {
        setPullName('')
        setIncluded((prev) => new Set(prev).add(name))
        await discover()
      }
    } catch (error: unknown) {
      if ((error as { name?: unknown })?.name !== 'AbortError') {
        toast.error(
          t('Model pull failed: {{msg}}', {
            msg: getRequestErrorMessage(error, ''),
          })
        )
      }
    } finally {
      setPullProgress(null)
      pullAbortRef.current = null
    }
  }, [discover, pullName, source.ollamaChannelId, t])

  const handleDeleteOllamaModel = useCallback(async () => {
    const channelId = source.ollamaChannelId
    if (!channelId || !deleteTarget) return
    setIsDeleting(true)
    try {
      const response = await deleteOllamaModel({
        channel_id: channelId,
        model_name: deleteTarget,
      })
      if (!response.success) {
        toast.error(response.message || t('Model deletion failed'))
        return
      }
      toast.success(t('Model deleted successfully'))
      setDiscovered((prev) => prev?.filter((m) => m !== deleteTarget) ?? null)
      setIncluded((prev) => {
        const next = new Set(prev)
        next.delete(deleteTarget)
        return next
      })
      setDeleteTarget(null)
    } catch (error: unknown) {
      toast.error(getRequestErrorMessage(error, t('Model deletion failed')))
    } finally {
      setIsDeleting(false)
    }
  }, [deleteTarget, source.ollamaChannelId, t])

  const isAnyTesting = testingModels.size > 0 || isBatchTesting
  const isPulling = pullProgress !== null
  const pullPercent =
    pullProgress?.total && pullProgress.completed
      ? Math.round((pullProgress.completed / pullProgress.total) * 100)
      : 0

  const columns = useMemo<ColumnDef<ModelRow>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllRowsSelected()}
            indeterminate={
              table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()
            }
            onCheckedChange={(value) => table.toggleAllRowsSelected(!!value)}
            aria-label={t('Include all shown models')}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('Include model {{model}}', {
              model: row.original.model,
            })}
          />
        ),
        enableSorting: false,
        enableHiding: false,
        size: 40,
      },
      {
        accessorKey: 'model',
        header: t('Model'),
        cell: ({ row }) => {
          const { model, isNew, notUpstream } = row.original
          return (
            <div className='flex w-max items-center gap-2 whitespace-nowrap'>
              <span className='font-medium whitespace-nowrap' title={model}>
                {model}
              </span>
              {source.defaultTestModel === model && (
                <StatusBadge
                  label={t('Default')}
                  variant='info'
                  size='sm'
                  copyable={false}
                />
              )}
              {isNew && (
                <StatusBadge
                  label={t('New')}
                  variant='success'
                  size='sm'
                  copyable={false}
                />
              )}
              {notUpstream && (
                <StatusBadge
                  label={t('Not in upstream')}
                  variant='warning'
                  size='sm'
                  copyable={false}
                />
              )}
            </div>
          )
        },
      },
      {
        id: 'status',
        header: t('Status'),
        cell: ({ row }) => (
          <TestStatusCell result={testResults[row.original.model]} />
        ),
        enableSorting: false,
        size: 112,
      },
      {
        id: 'result',
        header: t('Result'),
        cell: ({ row }) => (
          <TestResultCell
            result={testResults[row.original.model]}
            model={row.original.model}
            onOpenDetails={setFailureDetails}
          />
        ),
        enableSorting: false,
        size: 320,
      },
      {
        id: 'actions',
        header: t('Actions'),
        cell: ({ row }) => {
          const model = row.original.model
          const isTestingModel = testingModels.has(model)
          return (
            <div className='flex items-center'>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant='ghost'
                      size='icon-sm'
                      onClick={() => void handleTestOne(model)}
                      disabled={isTestingModel || isBatchTesting}
                      aria-label={t('Test model {{model}}', { model })}
                    />
                  }
                >
                  {isTestingModel ? (
                    <Loader2 className='size-4 animate-spin' />
                  ) : (
                    <Gauge className='size-4' />
                  )}
                </TooltipTrigger>
                <TooltipContent>{t('Test')}</TooltipContent>
              </Tooltip>
              {source.ollamaChannelId && discoveredSet.has(model) && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant='ghost'
                        size='icon-sm'
                        className='text-destructive hover:text-destructive'
                        onClick={() => setDeleteTarget(model)}
                        aria-label={t('Delete model {{model}} from Ollama', {
                          model,
                        })}
                      />
                    }
                  >
                    <Trash2 className='size-4' />
                  </TooltipTrigger>
                  <TooltipContent>{t('Delete from Ollama')}</TooltipContent>
                </Tooltip>
              )}
            </div>
          )
        },
        enableSorting: false,
      },
    ],
    [
      discoveredSet,
      handleTestOne,
      isBatchTesting,
      source.defaultTestModel,
      source.ollamaChannelId,
      t,
      testResults,
      testingModels,
    ]
  )

  const { table } = useDataTable({
    data: visibleRows,
    columns,
    rowSelection,
    pagination,
    enableRowSelection: true,
    getRowId: (row) => row.model,
    onRowSelectionChange: handleRowSelectionChange,
    onPaginationChange: setPagination,
    withFilteredRowModel: false,
    withSortedRowModel: false,
    withFacetedRowModel: false,
  })

  let emptyContent = t('This channel has no configured models.')
  if (rows.length) {
    emptyContent = t('No models matched your search.')
  } else if (source.canDiscover) {
    emptyContent = t('No models yet. Fetch them from the upstream.')
  }

  const filterTabs: Array<{ value: RowFilter; label: string }> = [
    { value: 'all', label: t('All ({{count}})', { count: counts.all }) },
    { value: 'new', label: t('New ({{count}})', { count: counts.new }) },
    {
      value: 'not-upstream',
      label: t('Not in upstream ({{count}})', {
        count: counts['not-upstream'],
      }),
    },
    {
      value: 'failed',
      label: t('Failed ({{count}})', { count: counts.failed }),
    },
    {
      value: 'untested',
      label: t('Not tested ({{count}})', { count: counts.untested }),
    },
  ]

  return (
    <>
      <Dialog
        open
        onOpenChange={(next) => !next && onOpenChange(false)}
        title={
          <span className='inline-flex max-w-full min-w-0 items-center gap-1.5'>
            <span className='shrink-0'>{t('Channel models')}:</span>
            <span className='min-w-0 truncate'>
              {source.name || t('New channel')}
            </span>
          </span>
        }
        description={t(
          'Discover upstream models, choose what this channel serves, test them, then save.'
        )}
        contentClassName='max-h-[92vh] overflow-hidden sm:max-w-5xl'
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <div className='flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
            <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm'>
              <span>
                {t('{{n}} model(s) selected', { n: orderedIncluded.length })}
              </span>
              {isDirty && (
                <span>
                  {t('{{added}} to add, {{removed}} to remove', {
                    added: addedModels.length,
                    removed: removedModels.length,
                  })}
                </span>
              )}
              {source.routeChoice && addedModels.length > 0 && (
                <div className='flex items-center gap-2'>
                  <Label htmlFor='route-position' className='text-xs'>
                    {t('Model routes')}
                  </Label>
                  <Select
                    items={routeSelectItems}
                    value={routePosition}
                    onValueChange={(value) =>
                      value && setRoutePosition(value as RoutePosition)
                    }
                  >
                    <SelectTrigger
                      id='route-position'
                      size='sm'
                      className='w-56'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {routeSelectItems.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <div className='flex justify-end gap-2'>
              <Button variant='outline' onClick={() => onOpenChange(false)}>
                {isDirty ? t('Cancel') : t('Close')}
              </Button>
              <Button
                onClick={handleSave}
                disabled={!isDirty || isSaving || isAnyTesting}
              >
                {isSaving && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
                {source.saveLabel}
              </Button>
            </div>
          </div>
        }
      >
        <div className='max-h-[70vh] space-y-4 overflow-y-auto pr-1'>
          <div className='grid gap-4 md:grid-cols-[1fr_auto_auto] md:items-end'>
            <div className='grid gap-2'>
              <Label htmlFor='endpoint-type'>{t('Endpoint Type')}</Label>
              <Select
                items={endpointSelectItems}
                value={endpointType}
                onValueChange={(value) => {
                  if (value === null) return
                  setEndpointType(value)
                  if (STREAM_INCOMPATIBLE_ENDPOINTS.has(value)) {
                    setIsStreamTest(false)
                  }
                }}
              >
                <SelectTrigger id='endpoint-type' className='w-full min-w-0'>
                  <SelectValue
                    className='min-w-0 truncate'
                    placeholder={t('Auto detect (default)')}
                  />
                </SelectTrigger>
                <SelectContent
                  alignItemWithTrigger={false}
                  className={endpointSelectContentClass}
                >
                  <SelectGroup>
                    {endpointSelectItems.map((option) => (
                      <SelectItem
                        key={option.value}
                        value={option.value}
                        className={endpointSelectItemClass}
                      >
                        <span className='min-w-0 leading-snug break-words whitespace-normal'>
                          {option.label}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <div className='flex h-9 items-center gap-2'>
              <Switch
                id='stream-toggle'
                checked={effectiveStreamTest}
                onCheckedChange={setIsStreamTest}
                disabled={streamDisabled}
              />
              <Label htmlFor='stream-toggle'>{t('Stream Mode')}</Label>
            </div>
            <Button
              variant='outline'
              onClick={() => void discover()}
              disabled={!source.canDiscover || isDiscovering}
            >
              {isDiscovering ? (
                <Loader2 data-icon='inline-start' className='animate-spin' />
              ) : (
                <RefreshCw data-icon='inline-start' />
              )}
              {discovered === null
                ? t('Fetch from Upstream')
                : t('Refetch from Upstream')}
            </Button>
          </div>

          {source.ollamaChannelId && (
            <div className='bg-muted/30 space-y-2 rounded-lg border p-3'>
              <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
                <Label htmlFor='ollama-pull' className='shrink-0 text-sm'>
                  {t('Pull Ollama model')}
                </Label>
                <Input
                  id='ollama-pull'
                  value={pullName}
                  onChange={(e) => setPullName(e.target.value)}
                  placeholder={t('e.g. llama3.1:8b')}
                  disabled={isPulling}
                />
                {isPulling ? (
                  <Button
                    variant='outline'
                    onClick={() => pullAbortRef.current?.abort()}
                  >
                    {t('Cancel')}
                  </Button>
                ) : (
                  <Button
                    onClick={() => void pullModel()}
                    disabled={!pullName.trim()}
                  >
                    <Download data-icon='inline-start' />
                    {t('Pull')}
                  </Button>
                )}
              </div>
              {pullProgress && (
                <div className='space-y-1'>
                  <Progress value={pullPercent} />
                  <p className='text-muted-foreground text-xs'>
                    {String(pullProgress.status ?? '')}
                    {pullProgress.total
                      ? ` · ${formatBytes(pullProgress.completed ?? 0)} / ${formatBytes(pullProgress.total)}`
                      : ''}
                  </p>
                </div>
              )}
            </div>
          )}

          <div className='flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'>
            <Tabs
              value={filter}
              onValueChange={(value) => setFilter(value as RowFilter)}
            >
              <TabsList className='h-auto flex-wrap'>
                {filterTabs.map((tab) => (
                  <TabsTrigger key={tab.value} value={tab.value}>
                    {tab.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <Input
              placeholder={t('Filter models...')}
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value)
                setPagination((prev) => ({ ...prev, pageIndex: 0 }))
              }}
              className='lg:w-64'
            />
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            {isBatchTesting ? (
              <Button
                variant='outline'
                size='sm'
                onClick={handleStopBatchTest}
                disabled={isBatchStopRequested}
              >
                {isBatchStopRequested ? t('Stopping...') : t('Stop testing')}
              </Button>
            ) : (
              <>
                <Button
                  size='sm'
                  onClick={() =>
                    void handleBatchTest(
                      visibleRows
                        .map((row) => row.model)
                        .filter((m) => included.has(m))
                    )
                  }
                  disabled={
                    isAnyTesting ||
                    !visibleRows.some((row) => included.has(row.model))
                  }
                >
                  <Gauge data-icon='inline-start' />
                  {t('Test {{count}} selected models', {
                    count: visibleRows.filter((row) => included.has(row.model))
                      .length,
                  })}
                </Button>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() =>
                    void handleBatchTest(visibleRows.map((row) => row.model))
                  }
                  disabled={isAnyTesting || visibleRows.length === 0}
                >
                  {t('Test {{count}} shown models', {
                    count: visibleRows.length,
                  })}
                </Button>
                {passedNotIncluded.length > 0 && (
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={() =>
                      setIncluded(
                        (prev) => new Set([...prev, ...passedNotIncluded])
                      )
                    }
                  >
                    <CheckCircle2 data-icon='inline-start' />
                    {t('Select passed models ({{count}})', {
                      count: passedNotIncluded.length,
                    })}
                  </Button>
                )}
                {failedIncluded.length > 0 && (
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={() =>
                      setIncluded((prev) => {
                        const next = new Set(prev)
                        for (const model of failedIncluded) next.delete(model)
                        return next
                      })
                    }
                  >
                    <XCircle data-icon='inline-start' />
                    {t('Deselect failed models ({{count}})', {
                      count: failedIncluded.length,
                    })}
                  </Button>
                )}
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={() =>
                    void copyToClipboard(orderedIncluded.join(','))
                  }
                  disabled={orderedIncluded.length === 0}
                >
                  <Copy data-icon='inline-start' />
                  {t('Copy selected models')}
                </Button>
              </>
            )}
            {passedModels.length > 0 && (
              <span className='text-muted-foreground text-xs'>
                {t('{{count}} passed', { count: passedModels.length })}
              </span>
            )}
          </div>

          <div className='space-y-3'>
            <DataTableView
              table={table}
              containerClassName='rounded-md'
              containerProps={{
                role: 'region',
                'aria-label': t('Channel models'),
              }}
              tableContainerClassName='max-h-96 overflow-auto **:data-[slot=table-container]:overflow-visible'
              tableClassName='w-max min-w-full table-auto'
              pinnedColumns={[
                {
                  columnId: 'actions',
                  side: 'right',
                  cellClassName: 'bg-popover',
                },
              ]}
              colgroup={
                <colgroup>
                  <col className='w-10 min-w-10' />
                  <col className='w-auto' />
                  <col className='w-28' />
                  <col className='w-80' />
                  <col className='w-px' />
                </colgroup>
              }
              getColumnClassName={(columnId) =>
                getTestTableColumnClass(columnId)
              }
              emptyContent={emptyContent}
              emptyCellClassName='text-muted-foreground h-16 text-center text-sm'
            />
            <DataTablePagination table={table} />
          </div>
        </div>
      </Dialog>
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => !next && setDeleteTarget(null)}
        title={t('Delete from Ollama')}
        desc={t(
          'Delete {{model}} from the Ollama server? This cannot be undone.',
          {
            model: deleteTarget ?? '',
          }
        )}
        destructive
        isLoading={isDeleting}
        confirmText={t('Delete')}
        handleConfirm={handleDeleteOllamaModel}
      />
      <FailureDetailsSheet
        details={failureDetails}
        onOpenChange={(sheetOpen) => {
          if (!sheetOpen) setFailureDetails(null)
        }}
      />
    </>
  )
}

function TestStatusCell({ result }: { result?: TestResult }) {
  const { t } = useTranslation()

  if (!result || result.status === 'idle') {
    return (
      <StatusBadge label={t('Not tested')} variant='neutral' copyable={false} />
    )
  }

  if (result.status === 'testing') {
    return (
      <StatusBadge variant='info' copyable={false}>
        <Loader2 className='size-3.5 shrink-0 animate-spin' />
        <span className='min-w-0 truncate leading-normal'>
          {t('Testing...')}
        </span>
      </StatusBadge>
    )
  }

  if (result.status === 'success') {
    return (
      <StatusBadge label={t('Success')} variant='success' copyable={false} />
    )
  }

  return <StatusBadge label={t('Failed')} variant='danger' copyable={false} />
}

function TestResultCell({
  result,
  model,
  onOpenDetails,
}: {
  result?: TestResult
  model: string
  onOpenDetails: (details: FailureDetailsState) => void
}) {
  const { t } = useTranslation()

  if (!result || result.status === 'idle') {
    return <span className='text-muted-foreground text-sm'>-</span>
  }

  if (result.status === 'testing') {
    return (
      <div className='text-muted-foreground flex min-w-0 items-center gap-2 text-sm'>
        <Loader2 className='size-4 shrink-0 animate-spin' />
        <span className='truncate'>{t('Testing...')}</span>
      </div>
    )
  }

  if (result.status === 'success') {
    return typeof result.responseTime === 'number' ? (
      <span className='text-muted-foreground text-sm'>
        {formatResponseTime(result.responseTime, t)}
      </span>
    ) : (
      <span className='text-muted-foreground text-sm'>-</span>
    )
  }

  return (
    <FailureResultContent
      result={result}
      model={model}
      onOpenDetails={onOpenDetails}
    />
  )
}

function FailureResultContent({
  result,
  model,
  onOpenDetails,
}: {
  result: TestResult
  model: string
  onOpenDetails: (details: FailureDetailsState) => void
}) {
  const { t } = useTranslation()
  const errorText = result.error?.trim()
  const isModelPriceError = result.errorCode === MODEL_PRICE_ERROR_CODE
  const modelPriceSummary = t(
    'Model price is not configured. Please complete model pricing in settings.'
  )
  const { summary, details } = getFailureStatusDisplay({
    errorText,
    fallbackSummary: t('Test failed'),
    isModelPriceError,
    modelPriceSummary,
  })

  return (
    <div className='flex min-w-0 items-center gap-2 text-xs whitespace-normal'>
      <p className='text-muted-foreground line-clamp-2 min-w-0 flex-1 leading-snug wrap-break-word'>
        {summary}
      </p>
      <div className='flex shrink-0 flex-wrap items-center justify-end gap-1.5'>
        {isModelPriceError && (
          <Button
            variant='outline'
            size='sm'
            className='h-7 w-fit px-2 text-xs'
            onClick={() =>
              window.open(
                `/pricing-center?model=${encodeURIComponent(model)}`,
                '_blank'
              )
            }
          >
            <Settings className='mr-1 h-3 w-3 shrink-0' />
            {t('Go to Settings')}
          </Button>
        )}
        {details && (
          <Button
            variant='ghost'
            size='sm'
            className='h-7 w-fit px-2 text-xs'
            aria-haspopup='dialog'
            onClick={() => onOpenDetails({ model, summary, details })}
          >
            <Info className='mr-1 h-3 w-3 shrink-0' />
            {t('Details')}
          </Button>
        )}
      </div>
    </div>
  )
}

function FailureDetailsSheet({
  details,
  onOpenChange,
}: {
  details: FailureDetailsState | null
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const { copiedText, copyToClipboard } = useCopyToClipboard({ notify: false })

  return (
    <Sheet open={Boolean(details)} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? 'bottom' : 'right'}
        className={
          isMobile
            ? sideDrawerContentClassName('h-auto max-h-[85dvh] rounded-t-xl')
            : sideDrawerContentClassName('sm:max-w-lg')
        }
      >
        {details && (
          <>
            <SheetHeader className={sideDrawerHeaderClassName('sm:px-5')}>
              <SheetTitle className='pr-10'>{t('Details')}</SheetTitle>
              <SheetDescription className='pr-10 wrap-break-word'>
                {details.model}
              </SheetDescription>
            </SheetHeader>
            <div className={sideDrawerFormClassName('gap-4 sm:px-5')}>
              <section className='space-y-1'>
                <div className='text-muted-foreground text-xs font-medium'>
                  {t('Model')}
                </div>
                <p className='text-sm font-medium break-all'>{details.model}</p>
              </section>
              <section className='space-y-1'>
                <div className='text-muted-foreground text-xs font-medium'>
                  {t('Failed')}
                </div>
                <p className='text-muted-foreground text-sm leading-relaxed wrap-break-word'>
                  {details.summary}
                </p>
              </section>
              <section className='space-y-2'>
                <div className='text-muted-foreground text-xs font-medium'>
                  {t('Details')}
                </div>
                <pre className='bg-muted/30 text-muted-foreground m-0 max-w-full rounded-md border p-3 text-xs leading-relaxed wrap-break-word whitespace-pre-wrap'>
                  {details.details}
                </pre>
              </section>
            </div>
            <SheetFooter className={sideDrawerFooterClassName('sm:px-5')}>
              <Button
                variant='outline'
                className='w-full sm:w-auto'
                onClick={() => copyToClipboard(details.details)}
              >
                {copiedText === details.details ? (
                  <Check className='text-success mr-2 h-4 w-4' />
                ) : (
                  <Copy className='mr-2 h-4 w-4' />
                )}
                {t('Copy')}
              </Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
