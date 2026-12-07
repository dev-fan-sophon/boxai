import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { Download } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import { downloadSLAReportCSV, getSLAReport } from '../api'
import { formatMs, formatPercent, recentMonths } from '../lib/monitor'
import { SLOSettings } from './slo-settings'

export function SLASection() {
  const { t } = useTranslation()
  const months = useMemo(() => recentMonths(new Date()), [])
  const [month, setMonth] = useState(months[0])
  const [downloading, setDownloading] = useState(false)
  const query = useQuery({
    queryKey: ['monitor', 'sla', month],
    queryFn: () => getSLAReport(month),
  })

  const download = async () => {
    setDownloading(true)
    try {
      const blob = await downloadSLAReportCSV(month)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `sla-${month}.csv`
      link.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error(t('Failed to download report'))
    } finally {
      setDownloading(false)
    }
  }

  const rows = query.data?.rows ?? []

  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-wrap items-center gap-2'>
        <NativeSelect
          aria-label={t('Month')}
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        >
          {months.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </NativeSelect>
        <Button
          variant='outline'
          disabled={downloading}
          onClick={() => void download()}
        >
          <Download data-icon='inline-start' />
          {t('Download CSV')}
        </Button>
        <p className='text-muted-foreground text-xs'>
          {t('Months are calendar months in UTC.')}
        </p>
      </div>

      <SLOSettings />

      {query.isError && (
        <ErrorState
          className='min-h-[160px] border border-dashed'
          onRetry={() => void query.refetch()}
        />
      )}
      {query.isLoading && <Skeleton className='h-48 w-full rounded-2xl' />}
      {query.data && (
        <section className='bg-card ring-border overflow-x-auto rounded-2xl ring-1'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Model')}</TableHead>
                <TableHead>{t('Availability')}</TableHead>
                <TableHead>{t('Target')}</TableHead>
                <TableHead>{t('SLA')}</TableHead>
                <TableHead>{t('Requests')}</TableHead>
                <TableHead>{t('Non-stream p95 latency')}</TableHead>
                <TableHead>{t('TTFT p95')}</TableHead>
                <TableHead>{t('Downtime (min)')}</TableHead>
                <TableHead>{t('Incidents')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className='text-muted-foreground text-sm'
                  >
                    {t('No traffic in this month')}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((row) => (
                <TableRow key={row.model_name}>
                  <TableCell className='font-mono text-xs'>
                    {row.model_name}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatPercent(row.availability, 3)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatPercent(row.availability_target)}
                  </TableCell>
                  <TableCell>
                    {row.insufficient_data ? (
                      <Badge
                        variant='secondary'
                        title={t('Fewer than 100 eligible requests this month')}
                      >
                        {t('Insufficient data')}
                      </Badge>
                    ) : (
                      <Badge variant={row.met ? 'success' : 'destructive'}>
                        {row.met ? t('Met') : t('Missed')}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className='tabular-nums'>{row.requests}</TableCell>
                  <TableCell className='tabular-nums'>
                    {formatMs(row.latency_p95_ms)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatMs(row.ttft_p95_ms)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {row.downtime_minutes}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {row.incidents}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
    </div>
  )
}
