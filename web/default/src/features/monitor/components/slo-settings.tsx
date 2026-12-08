import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { Lock, Plus, Trash2 } from '@/components/icons'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import {
  listModelRoutes,
  routeGroupQueryKeys,
} from '@/features/route-groups/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { getMonitorSLO, updateMonitorSLO } from '../api'
import type { SLOModelOverride, SLOSetting } from '../types'

type OverrideRow = { model: string } & SLOModelOverride

/** An empty field inherits the global value, sent as 0. */
function numberOrZero(value: string): number {
  const parsed = Number(value)
  return value.trim() === '' || !Number.isFinite(parsed) ? 0 : parsed
}

/**
 * Global SLO targets and per-model overrides, such as a longer TTFT target
 * for video models. Only the root user can save.
 */
export function SLOSettings() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const isRoot =
    (useAuthStore((state) => state.auth.user?.role) ?? 0) >= ROLE.SUPER_ADMIN
  const query = useQuery({
    queryKey: ['monitor', 'slo'],
    queryFn: getMonitorSLO,
  })
  const models = useQuery({
    queryKey: routeGroupQueryKeys.models(),
    queryFn: listModelRoutes,
  })
  const [draft, setDraft] = useState<SLOSetting | null>(null)
  const [overrides, setOverrides] = useState<OverrideRow[] | null>(null)
  const current = draft ?? query.data ?? null
  const rows =
    overrides ??
    Object.entries(query.data?.model_overrides ?? {})
      .map(([model, value]) => ({ model, ...value }))
      .sort((a, b) => a.model.localeCompare(b.model))

  const save = useMutation({
    mutationFn: () => {
      if (!current) throw new Error(t('Nothing to save'))
      const model_overrides: Record<string, SLOModelOverride> = {}
      for (const row of rows) {
        const name = row.model.trim()
        if (!name) continue
        model_overrides[name] = {
          availability_target: row.availability_target || 0,
          degraded_threshold: row.degraded_threshold || 0,
          ttft_p95_target_ms: row.ttft_p95_target_ms || 0,
        }
      }
      return updateMonitorSLO({ ...current, model_overrides })
    },
    onSuccess: (saved) => {
      toast.success(t('SLO targets saved'))
      queryClient.setQueryData(['monitor', 'slo'], saved)
      setDraft(null)
      setOverrides(null)
      void queryClient.invalidateQueries({ queryKey: ['monitor'] })
    },
    onError: (error) => toast.error(error.message),
  })

  if (query.isError && !query.data) {
    return (
      <ErrorState
        className='bg-card ring-border min-h-40 rounded-2xl ring-1'
        title={t('Failed to load SLO targets')}
        description={
          query.error instanceof Error ? query.error.message : undefined
        }
        onRetry={() => void query.refetch()}
      />
    )
  }

  if (!current) return <Skeleton className='h-40 w-full rounded-2xl' />

  const setGlobal = (patch: Partial<SLOSetting>) =>
    setDraft({ ...current, ...patch })
  const setRow = (index: number, patch: Partial<OverrideRow>) =>
    setOverrides(
      rows.map((row, i) => (i === index ? { ...row, ...patch } : row))
    )
  const dirty = draft !== null || overrides !== null
  const modelNames = (models.data ?? []).map((row) => row.model)

  return (
    <section className='bg-card ring-border flex flex-col gap-4 rounded-2xl p-4 ring-1 sm:p-5'>
      <div className='flex flex-wrap items-start gap-2'>
        <div className='me-auto'>
          <h3 className='text-sm font-semibold'>{t('SLO targets')}</h3>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Status colors, incidents and the SLA report use these targets. Leave a model field empty to inherit the global value.'
            )}
          </p>
        </div>
        {dirty && (
          <Button
            variant='ghost'
            size='sm'
            disabled={!isRoot || save.isPending}
            onClick={() => {
              setDraft(null)
              setOverrides(null)
            }}
          >
            {t('Discard')}
          </Button>
        )}
        <Button
          size='sm'
          disabled={!isRoot || !dirty || save.isPending}
          title={
            isRoot ? undefined : t('Only the root user can change SLO targets')
          }
          onClick={() => save.mutate()}
        >
          {t('Save')}
        </Button>
      </div>

      {!isRoot && (
        <Alert>
          <Lock />
          <AlertDescription>
            {t('Only the root user can change SLO targets')}
          </AlertDescription>
        </Alert>
      )}

      <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
        <NumberField
          id='slo-availability'
          label={t('Availability target (%)')}
          value={current.availability_target}
          step={0.1}
          disabled={!isRoot}
          onChange={(value) => setGlobal({ availability_target: value })}
        />
        <NumberField
          id='slo-degraded'
          label={t('Degraded below (%)')}
          value={current.degraded_threshold}
          step={0.1}
          disabled={!isRoot}
          onChange={(value) => setGlobal({ degraded_threshold: value })}
        />
        <NumberField
          id='slo-ttft'
          label={t('TTFT p95 target (ms)')}
          value={current.ttft_p95_target_ms}
          step={100}
          disabled={!isRoot}
          onChange={(value) => setGlobal({ ttft_p95_target_ms: value })}
        />
        <NumberField
          id='slo-min-requests'
          label={t('Incident minimum requests')}
          value={current.incident_min_requests}
          step={1}
          disabled={!isRoot}
          onChange={(value) => setGlobal({ incident_min_requests: value })}
        />
      </div>

      <div className='flex flex-col gap-2'>
        <div className='flex items-center justify-between'>
          <span className='text-sm font-medium'>
            {t('Model overrides ({{count}})', { count: rows.length })}
          </span>
          <Button
            variant='outline'
            size='sm'
            disabled={!isRoot}
            onClick={() => setOverrides([...rows, { model: '' }])}
          >
            <Plus className='me-1 h-4 w-4' />
            {t('Add model')}
          </Button>
        </div>
        <datalist id='slo-model-names'>
          {modelNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {rows.length === 0 ? (
          <p className='text-muted-foreground text-xs'>
            {t('Every model uses the global targets.')}
          </p>
        ) : (
          <ul className='flex flex-col gap-2'>
            {rows.map((row, index) => (
              <li
                // Rows have no stable id while their model name is edited.
                // oxlint-disable-next-line react/no-array-index-key
                key={index}
                className='grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_auto]'
              >
                <div className='col-span-2 space-y-1 sm:col-span-1'>
                  <Label className='text-xs' htmlFor={`slo-model-${index}`}>
                    {t('Model')}
                  </Label>
                  <Input
                    id={`slo-model-${index}`}
                    className='h-8 font-mono text-xs'
                    list='slo-model-names'
                    disabled={!isRoot}
                    value={row.model}
                    onChange={(e) => setRow(index, { model: e.target.value })}
                  />
                </div>
                <OverrideField
                  id={`slo-a-${index}`}
                  label={t('Availability (%)')}
                  value={row.availability_target}
                  inherited={current.availability_target}
                  disabled={!isRoot}
                  onChange={(value) =>
                    setRow(index, { availability_target: value })
                  }
                />
                <OverrideField
                  id={`slo-d-${index}`}
                  label={t('Degraded below (%)')}
                  value={row.degraded_threshold}
                  inherited={current.degraded_threshold}
                  disabled={!isRoot}
                  onChange={(value) =>
                    setRow(index, { degraded_threshold: value })
                  }
                />
                <OverrideField
                  id={`slo-t-${index}`}
                  label={t('TTFT p95 (ms)')}
                  value={row.ttft_p95_target_ms}
                  inherited={current.ttft_p95_target_ms}
                  disabled={!isRoot}
                  onChange={(value) =>
                    setRow(index, { ttft_p95_target_ms: value })
                  }
                />
                <Button
                  variant='ghost'
                  size='sm'
                  disabled={!isRoot}
                  aria-label={t('Remove override')}
                  onClick={() =>
                    setOverrides(rows.filter((_, i) => i !== index))
                  }
                >
                  <Trash2 className='h-4 w-4' />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

function NumberField(props: {
  id: string
  label: string
  value: number
  step: number
  disabled?: boolean
  onChange: (value: number) => void
}) {
  return (
    <div className='space-y-1'>
      <Label className='text-xs' htmlFor={props.id}>
        {props.label}
      </Label>
      <Input
        id={props.id}
        type='number'
        className='h-8'
        step={props.step}
        disabled={props.disabled}
        value={props.value}
        onChange={(e) => props.onChange(numberOrZero(e.target.value))}
      />
    </div>
  )
}

function OverrideField(props: {
  id: string
  label: string
  value?: number
  inherited: number
  disabled?: boolean
  onChange: (value: number) => void
}) {
  return (
    <div className='space-y-1'>
      <Label className='text-xs' htmlFor={props.id}>
        {props.label}
      </Label>
      <Input
        id={props.id}
        type='number'
        className='h-8'
        disabled={props.disabled}
        placeholder={String(props.inherited)}
        value={props.value ? props.value : ''}
        onChange={(e) => props.onChange(numberOrZero(e.target.value))}
      />
    </div>
  )
}
