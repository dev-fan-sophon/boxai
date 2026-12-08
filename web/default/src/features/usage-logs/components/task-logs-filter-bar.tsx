import { useQueryClient, useIsFetching } from '@tanstack/react-query'
import type { Table } from '@tanstack/react-table'
import { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { buildSearchParams } from '../lib/filter'
import { getDefaultTimeRange } from '../lib/utils'
import type { TaskLogFilters } from '../types'
import { CompactDateTimeRangePicker } from './compact-date-time-range-picker'
import {
  LogsFilterField,
  LogsFilterInput,
  LogsFilterToolbar,
} from './logs-filter-toolbar'
import { useLogsViewScope, useUsageLogsContext } from './usage-logs-provider'

interface TaskLogsFilterBarProps<TData> {
  table: Table<TData>
}

export function TaskLogsFilterBar<TData>(props: TaskLogsFilterBarProps<TData>) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { searchParams, navigateLogs } = useUsageLogsContext()
  const { isAdminView: isAdmin } = useLogsViewScope()
  const fetchingLogs = useIsFetching({ queryKey: ['logs'] })

  const [filters, setFilters] = useState<TaskLogFilters>(() => {
    const { start, end } = getDefaultTimeRange()
    return { startTime: start, endTime: end }
  })

  useEffect(() => {
    const { start, end } = getDefaultTimeRange()
    const baseFilters = {
      startTime: searchParams.startTime
        ? new Date(searchParams.startTime)
        : start,
      endTime: searchParams.endTime ? new Date(searchParams.endTime) : end,
      ...(searchParams.channel
        ? { channel: String(searchParams.channel) }
        : {}),
    }
    setFilters({
      ...baseFilters,
      ...(searchParams.filter ? { taskId: searchParams.filter } : {}),
      ...(searchParams.username ? { username: searchParams.username } : {}),
      ...(searchParams.userId ? { userId: searchParams.userId } : {}),
    })
  }, [
    searchParams.startTime,
    searchParams.endTime,
    searchParams.channel,
    searchParams.filter,
    searchParams.username,
    searchParams.userId,
  ])

  const handleChange = useCallback(
    (field: keyof TaskLogFilters, value: Date | string | undefined) => {
      setFilters((prev) => ({ ...prev, [field]: value }))
    },
    []
  )

  const handleApply = useCallback(() => {
    const filterParams = buildSearchParams(filters, 'task')
    navigateLogs({
      section: 'task',
      search: {
        ...filterParams,
        page: 1,
      },
    })
    queryClient.invalidateQueries({ queryKey: ['logs'] })
  }, [filters, navigateLogs, queryClient])

  const handleReset = useCallback(() => {
    const { start, end } = getDefaultTimeRange()
    const resetFilters: TaskLogFilters = { startTime: start, endTime: end }
    setFilters(resetFilters)

    navigateLogs({
      section: 'task',
      search: {
        page: 1,
        startTime: start.getTime(),
        endTime: end.getTime(),
      },
    })
    queryClient.invalidateQueries({ queryKey: ['logs'] })
  }, [navigateLogs, queryClient])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') handleApply()
    },
    [handleApply]
  )

  const filterValue = filters.taskId || ''
  const hasAdditionalFilters =
    !!filterValue ||
    !!filters.channel ||
    Boolean(filters.username) ||
    Boolean(filters.userId)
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
  const taskIdFilter = (
    <LogsFilterField>
      <LogsFilterInput
        aria-label={t('Task ID')}
        placeholder={t('Filter by task ID')}
        value={filterValue}
        onChange={(e) => handleChange('taskId', e.target.value)}
        onKeyDown={handleKeyDown}
      />
    </LogsFilterField>
  )
  const channelFilter = isAdmin ? (
    <LogsFilterField>
      <LogsFilterInput
        placeholder={t('Channel ID')}
        value={filters.channel || ''}
        onChange={(e) => handleChange('channel', e.target.value)}
        onKeyDown={handleKeyDown}
      />
    </LogsFilterField>
  ) : null
  const usernameFilter = isAdmin ? (
    <LogsFilterField>
      <LogsFilterInput
        aria-label={t('Username')}
        placeholder={t('Username')}
        value={filters.username || ''}
        onChange={(e) =>
          setFilters((prev) => ({ ...prev, username: e.target.value }))
        }
        onKeyDown={handleKeyDown}
      />
    </LogsFilterField>
  ) : null
  const userIdFilter = isAdmin ? (
    <LogsFilterField>
      <LogsFilterInput
        aria-label={t('User ID')}
        placeholder={t('User ID')}
        value={filters.userId || ''}
        onChange={(e) =>
          setFilters((prev) => ({ ...prev, userId: e.target.value }))
        }
        onKeyDown={handleKeyDown}
      />
    </LogsFilterField>
  ) : null

  return (
    <LogsFilterToolbar
      table={props.table}
      primaryFilters={
        <>
          {dateRangeFilter}
          {taskIdFilter}
          {usernameFilter}
          {userIdFilter}
          {channelFilter}
        </>
      }
      mobilePinnedFilters={dateRangeFilter}
      mobileFilters={
        <>
          {taskIdFilter}
          {usernameFilter}
          {userIdFilter}
          {channelFilter}
        </>
      }
      mobileFilterCount={
        [filterValue, filters.channel, filters.username, filters.userId].filter(
          Boolean
        ).length
      }
      hasActiveFilters={hasAdditionalFilters}
      onSearch={handleApply}
      searchLoading={fetchingLogs > 0}
      onReset={handleReset}
    />
  )
}
