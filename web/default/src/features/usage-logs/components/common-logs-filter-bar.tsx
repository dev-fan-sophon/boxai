import { useQueryClient, useIsFetching } from '@tanstack/react-query'
import type { Table } from '@tanstack/react-table'
import { useState, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Eye, EyeOff } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { MULTI_GROUP_ENABLED } from '@/lib/multi-group'

import {
  LOG_TYPE_ALL_VALUE,
  LOG_TYPE_ENUM,
  LOG_TYPE_FILTERS,
  LOG_TYPE_REQUEST_VALUE,
} from '../constants'
import { buildSearchParams } from '../lib/filter'
import { getDefaultLogTypeValue, getDefaultTimeRange } from '../lib/utils'
import type { CommonLogFilters, RequestStatusFilter } from '../types'
import { CommonLogsStats } from './common-logs-stats'
import { CompactDateTimeRangePicker } from './compact-date-time-range-picker'
import {
  LogsFilterField,
  LogsFilterInput,
  LogsFilterToolbar,
} from './logs-filter-toolbar'
import { useLogsViewScope, useUsageLogsContext } from './usage-logs-provider'

type LogTypeValue = (typeof LOG_TYPE_FILTERS)[number]['value']
const logTypeValueSet = new Set<string>(
  LOG_TYPE_FILTERS.map((type) => type.value)
)

type CommonLogDraft = {
  sourceKey: string
  filters: CommonLogFilters
  logType: LogTypeValue
}

function isLogTypeValue(value: string): value is LogTypeValue {
  return logTypeValueSet.has(value)
}

function getLogTypeValue(value: unknown, isAdmin: boolean): LogTypeValue {
  const fallback = getDefaultLogTypeValue(isAdmin) as LogTypeValue
  if (value == null) return fallback
  if (
    Array.isArray(value) &&
    value.length === 1 &&
    typeof value[0] === 'string' &&
    isLogTypeValue(value[0]) &&
    (isAdmin || value[0] !== LOG_TYPE_REQUEST_VALUE)
  ) {
    return value[0]
  }
  return LOG_TYPE_ALL_VALUE
}

function isRequestStatus(value: unknown): value is RequestStatusFilter {
  return value === 'success' || value === 'failed'
}

function buildSearchSourceKey(values: {
  startTime?: unknown
  endTime?: unknown
  channel?: unknown
  model?: unknown
  token?: unknown
  group?: unknown
  username?: unknown
  requestId?: unknown
  upstreamRequestId?: unknown
  quotaSaturation?: unknown
  auditAction?: unknown
  adminUsername?: unknown
  auditSuccess?: unknown
  status?: unknown
  userId?: unknown
  tokenId?: unknown
  ip?: unknown
  type?: unknown
}) {
  return [
    values.startTime,
    values.endTime,
    values.channel,
    values.model,
    values.token,
    values.group,
    values.username,
    values.requestId,
    values.upstreamRequestId,
    values.quotaSaturation ? '1' : '',
    values.auditAction,
    values.adminUsername,
    values.auditSuccess,
    values.status,
    values.userId,
    values.tokenId,
    values.ip,
    Array.isArray(values.type) ? values.type.join(',') : values.type,
  ]
    .map((value) => String(value ?? ''))
    .join('\u001f')
}

interface CommonLogsFilterBarProps<TData> {
  table: Table<TData>
}

export function CommonLogsFilterBar<TData>(
  props: CommonLogsFilterBarProps<TData>
) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { isAdminView: isAdmin } = useLogsViewScope()
  const { searchParams, navigateLogs, sensitiveVisible, setSensitiveVisible } =
    useUsageLogsContext()
  const fetchingLogs = useIsFetching({ queryKey: ['logs'] })

  const searchState = useMemo<CommonLogDraft>(() => {
    const { start, end } = getDefaultTimeRange()
    const sourceValues = {
      startTime: searchParams.startTime,
      endTime: searchParams.endTime,
      channel: searchParams.channel,
      model: searchParams.model,
      token: searchParams.token,
      group: searchParams.group,
      username: searchParams.username,
      requestId: searchParams.requestId,
      upstreamRequestId: searchParams.upstreamRequestId,
      quotaSaturation: searchParams.quotaSaturation,
      auditAction: searchParams.auditAction,
      adminUsername: searchParams.adminUsername,
      auditSuccess: searchParams.auditSuccess,
      status: searchParams.status,
      userId: searchParams.userId,
      tokenId: searchParams.tokenId,
      ip: searchParams.ip,
      type: searchParams.type,
    }
    const filters: CommonLogFilters = {
      startTime: searchParams.startTime
        ? new Date(searchParams.startTime)
        : start,
      endTime: searchParams.endTime ? new Date(searchParams.endTime) : end,
      channel: searchParams.channel || undefined,
      model: searchParams.model || undefined,
      token: searchParams.token || undefined,
      group: searchParams.group || undefined,
      username: searchParams.username || undefined,
      requestId: searchParams.requestId || undefined,
      upstreamRequestId: searchParams.upstreamRequestId || undefined,
      quotaSaturation: searchParams.quotaSaturation || undefined,
      auditAction: searchParams.auditAction || undefined,
      adminUsername: searchParams.adminUsername || undefined,
      auditSuccess: searchParams.auditSuccess || undefined,
      status: searchParams.status || undefined,
      userId: searchParams.userId || undefined,
      tokenId: searchParams.tokenId || undefined,
      ip: searchParams.ip || undefined,
    }
    return {
      sourceKey: buildSearchSourceKey(sourceValues),
      filters,
      logType: getLogTypeValue(searchParams.type, isAdmin),
    }
  }, [
    searchParams.startTime,
    searchParams.endTime,
    searchParams.channel,
    searchParams.model,
    searchParams.token,
    searchParams.group,
    searchParams.username,
    searchParams.requestId,
    searchParams.upstreamRequestId,
    searchParams.quotaSaturation,
    searchParams.auditAction,
    searchParams.adminUsername,
    searchParams.auditSuccess,
    searchParams.status,
    searchParams.userId,
    searchParams.tokenId,
    searchParams.ip,
    searchParams.type,
    isAdmin,
  ])
  const [draft, setDraft] = useState<CommonLogDraft>(() => searchState)
  const activeDraft =
    draft.sourceKey === searchState.sourceKey ? draft : searchState
  const filters = activeDraft.filters
  const logType = activeDraft.logType

  const handleChange = useCallback(
    (
      field: keyof CommonLogFilters,
      value: Date | string | boolean | undefined
    ) => {
      setDraft((current) => {
        const base =
          current.sourceKey === searchState.sourceKey ? current : searchState
        return {
          sourceKey: searchState.sourceKey,
          filters: { ...base.filters, [field]: value },
          logType: base.logType,
        }
      })
    },
    [searchState]
  )

  const isRequestView = isAdmin && logType === LOG_TYPE_REQUEST_VALUE

  const handleApply = useCallback(() => {
    // The outcome filter only applies to the request view.
    const filterParams = buildSearchParams(
      isRequestView ? filters : { ...filters, status: undefined },
      'common'
    )
    navigateLogs({
      section: 'common',
      search: {
        ...filterParams,
        type: [logType],
        page: 1,
      },
    })
    queryClient.invalidateQueries({ queryKey: ['logs'] })
    queryClient.invalidateQueries({ queryKey: ['usage-logs-stats'] })
  }, [filters, isRequestView, logType, navigateLogs, queryClient])

  const handleReset = useCallback(() => {
    const { start, end } = getDefaultTimeRange()
    const resetFilters: CommonLogFilters = { startTime: start, endTime: end }
    const defaultLogType = getDefaultLogTypeValue(isAdmin) as LogTypeValue
    const resetSearch = {
      type: [defaultLogType],
      startTime: start.getTime(),
      endTime: end.getTime(),
    }
    setDraft({
      sourceKey: buildSearchSourceKey(resetSearch),
      filters: resetFilters,
      logType: defaultLogType,
    })

    navigateLogs({
      section: 'common',
      search: {
        page: 1,
        ...resetSearch,
      },
    })
    queryClient.invalidateQueries({ queryKey: ['logs'] })
    queryClient.invalidateQueries({ queryKey: ['usage-logs-stats'] })
  }, [isAdmin, navigateLogs, queryClient])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') handleApply()
    },
    [handleApply]
  )

  const isAuditView =
    isAdmin &&
    (logType === String(LOG_TYPE_ENUM.MANAGE) ||
      !!filters.auditAction ||
      !!filters.adminUsername ||
      !!filters.auditSuccess)

  const hasExpandedFilters =
    !!filters.token ||
    !!filters.username ||
    !!filters.channel ||
    !!filters.requestId ||
    !!filters.upstreamRequestId ||
    !!filters.quotaSaturation ||
    !!filters.auditAction ||
    !!filters.adminUsername ||
    !!filters.auditSuccess ||
    !!filters.userId ||
    !!filters.tokenId ||
    !!filters.ip

  const hasTypeFilter = logType !== getDefaultLogTypeValue(isAdmin)
  const hasAdditionalFilters =
    !!filters.model ||
    !!filters.group ||
    hasTypeFilter ||
    (isRequestView && !!filters.status) ||
    hasExpandedFilters

  const expandedFilterCount = [
    filters.token,
    isAdmin ? filters.username : undefined,
    isAdmin ? filters.channel : undefined,
    filters.requestId,
    filters.upstreamRequestId,
    isAdmin ? filters.quotaSaturation : undefined,
    isAdmin ? filters.auditAction : undefined,
    isAdmin ? filters.adminUsername : undefined,
    isAdmin ? filters.auditSuccess : undefined,
    isAdmin ? filters.userId : undefined,
    isAdmin ? filters.tokenId : undefined,
    isAdmin ? filters.ip : undefined,
  ].filter(Boolean).length
  const sensitiveType = sensitiveVisible ? 'text' : 'password'
  const logTypeItems = useMemo(
    () =>
      LOG_TYPE_FILTERS.filter(
        (type) => isAdmin || type.value !== LOG_TYPE_REQUEST_VALUE
      ).map((type) => ({
        value: type.value,
        label: t(type.label),
      })),
    [isAdmin, t]
  )
  const logTypeLabel =
    logTypeItems.find((type) => type.value === logType)?.label ?? t('All Types')

  const statsBar = (
    <div className='flex flex-wrap items-center gap-2'>
      <CommonLogsStats />
    </div>
  )
  const sensitiveToggle = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant='ghost'
            size='icon'
            onClick={() => setSensitiveVisible(!sensitiveVisible)}
            aria-label={sensitiveVisible ? t('Hide') : t('Show')}
            className='text-muted-foreground hover:text-foreground size-7'
          />
        }
      >
        {sensitiveVisible ? <Eye /> : <EyeOff />}
      </TooltipTrigger>
      <TooltipContent>
        {sensitiveVisible ? t('Hide') : t('Show')}
      </TooltipContent>
    </Tooltip>
  )

  const dateRangeFilter = (
    <LogsFilterField wide>
      <CompactDateTimeRangePicker
        start={filters.startTime}
        end={filters.endTime}
        onChange={({ start, end }) => {
          handleChange('startTime', start)
          handleChange('endTime', end)
        }}
      />
    </LogsFilterField>
  )
  const modelFilter = (
    <LogsFilterField>
      <LogsFilterInput
        placeholder={t('Model Name')}
        value={filters.model || ''}
        onChange={(e) => handleChange('model', e.target.value)}
        onKeyDown={handleKeyDown}
      />
    </LogsFilterField>
  )
  const groupFilter = (
    <LogsFilterField>
      <LogsFilterInput
        placeholder={t('Group')}
        type={sensitiveType}
        value={filters.group || ''}
        onChange={(e) => handleChange('group', e.target.value)}
        onKeyDown={handleKeyDown}
      />
    </LogsFilterField>
  )
  const typeFilter = (
    <LogsFilterField>
      <Select
        items={logTypeItems}
        value={logType}
        onValueChange={(value) => {
          const nextLogType =
            value !== null && isLogTypeValue(value) ? value : LOG_TYPE_ALL_VALUE
          setDraft((current) => {
            const base =
              current.sourceKey === searchState.sourceKey
                ? current
                : searchState
            return {
              sourceKey: searchState.sourceKey,
              filters: base.filters,
              logType: nextLogType,
            }
          })
        }}
      >
        <SelectTrigger>
          <SelectValue>{logTypeLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {logTypeItems.map((type) => (
              <SelectItem key={type.value} value={type.value}>
                {type.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </LogsFilterField>
  )
  const advancedFilters = (
    <>
      <LogsFilterField>
        <LogsFilterInput
          placeholder={t('Token Name')}
          type={sensitiveType}
          value={filters.token || ''}
          onChange={(e) => handleChange('token', e.target.value)}
          onKeyDown={handleKeyDown}
        />
      </LogsFilterField>
      {isAdmin && (
        <LogsFilterField>
          <LogsFilterInput
            placeholder={t('Username')}
            type={sensitiveType}
            value={filters.username || ''}
            onChange={(e) => handleChange('username', e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </LogsFilterField>
      )}
      {isAdmin && (
        <LogsFilterField>
          <LogsFilterInput
            placeholder={t('User ID')}
            inputMode='numeric'
            value={filters.userId || ''}
            onChange={(e) => handleChange('userId', e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </LogsFilterField>
      )}
      {isAdmin && (
        <LogsFilterField>
          <LogsFilterInput
            placeholder={t('Token ID')}
            inputMode='numeric'
            value={filters.tokenId || ''}
            onChange={(e) => handleChange('tokenId', e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </LogsFilterField>
      )}
      {isAdmin && (
        <LogsFilterField>
          <LogsFilterInput
            placeholder={t('IP Address')}
            type={sensitiveType}
            value={filters.ip || ''}
            onChange={(e) => handleChange('ip', e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </LogsFilterField>
      )}
      {isAdmin && (
        <LogsFilterField>
          <LogsFilterInput
            placeholder={t('Channel ID')}
            value={filters.channel || ''}
            onChange={(e) => handleChange('channel', e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </LogsFilterField>
      )}
      <LogsFilterField>
        <LogsFilterInput
          placeholder={t('Request ID')}
          value={filters.requestId || ''}
          onChange={(e) => handleChange('requestId', e.target.value)}
          onKeyDown={handleKeyDown}
        />
      </LogsFilterField>
      <LogsFilterField>
        <LogsFilterInput
          placeholder={t('Upstream Request ID')}
          value={filters.upstreamRequestId || ''}
          onChange={(e) => handleChange('upstreamRequestId', e.target.value)}
          onKeyDown={handleKeyDown}
        />
      </LogsFilterField>
      {isAdmin && (
        <LogsFilterField>
          <Button
            type='button'
            size='sm'
            variant={filters.quotaSaturation ? 'default' : 'outline'}
            onClick={() =>
              handleChange(
                'quotaSaturation',
                filters.quotaSaturation ? undefined : true
              )
            }
          >
            {t('Quota saturation only')}
          </Button>
        </LogsFilterField>
      )}
    </>
  )

  let requestStatusLabel = t('All statuses')
  if (filters.status === 'success') {
    requestStatusLabel = t('Success')
  } else if (filters.status === 'failed') {
    requestStatusLabel = t('Failed')
  }
  const requestStatusFilter = isRequestView ? (
    <LogsFilterField>
      <Select
        value={filters.status || 'all'}
        onValueChange={(value) =>
          handleChange('status', isRequestStatus(value) ? value : undefined)
        }
      >
        <SelectTrigger aria-label={t('Status')}>
          <SelectValue>{requestStatusLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            <SelectItem value='all'>{t('All statuses')}</SelectItem>
            <SelectItem value='success'>{t('Success')}</SelectItem>
            <SelectItem value='failed'>{t('Failed')}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    </LogsFilterField>
  ) : null

  let auditStatusLabel = t('All results')
  if (filters.auditSuccess === 'true') {
    auditStatusLabel = t('Success')
  } else if (filters.auditSuccess === 'false') {
    auditStatusLabel = t('Failed')
  }

  const auditFilters = isAuditView ? (
    <>
      <LogsFilterField>
        <LogsFilterInput
          placeholder={t('Audit action')}
          value={filters.auditAction || ''}
          onChange={(e) => handleChange('auditAction', e.target.value)}
          onKeyDown={handleKeyDown}
        />
      </LogsFilterField>
      <LogsFilterField>
        <LogsFilterInput
          placeholder={t('Operator')}
          value={filters.adminUsername || ''}
          onChange={(e) => handleChange('adminUsername', e.target.value)}
          onKeyDown={handleKeyDown}
        />
      </LogsFilterField>
      <LogsFilterField>
        <Select
          value={filters.auditSuccess || 'all'}
          onValueChange={(value) =>
            handleChange(
              'auditSuccess',
              value && value !== 'all' ? value : undefined
            )
          }
        >
          <SelectTrigger>
            <SelectValue>{auditStatusLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              <SelectItem value='all'>{t('All results')}</SelectItem>
              <SelectItem value='true'>{t('Success')}</SelectItem>
              <SelectItem value='false'>{t('Failed')}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </LogsFilterField>
    </>
  ) : null

  return (
    <LogsFilterToolbar
      table={props.table}
      stats={statsBar}
      actionStart={sensitiveToggle}
      primaryFilters={
        <>
          {dateRangeFilter}
          {modelFilter}
          {(MULTI_GROUP_ENABLED || isAdmin) && groupFilter}
          {typeFilter}
          {requestStatusFilter}
          {auditFilters}
        </>
      }
      advancedFilters={advancedFilters}
      mobilePinnedFilters={dateRangeFilter}
      mobileFilters={
        <>
          {modelFilter}
          {(MULTI_GROUP_ENABLED || isAdmin) && groupFilter}
          {typeFilter}
          {requestStatusFilter}
          {auditFilters}
          {advancedFilters}
        </>
      }
      mobileFilterCount={
        [
          filters.model,
          filters.group,
          hasTypeFilter,
          isRequestView && filters.status,
        ].filter(Boolean).length + expandedFilterCount
      }
      hasAdvancedActiveFilters={hasExpandedFilters}
      advancedFilterCount={expandedFilterCount}
      hasActiveFilters={hasAdditionalFilters}
      onSearch={handleApply}
      searchLoading={fetchingLogs > 0}
      onReset={handleReset}
    />
  )
}
