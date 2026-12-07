import { api } from '@/lib/api'

import type {
  MonitorAttemptChain,
  MonitorAttemptsParams,
  MonitorChannelDetail,
  MonitorChannelSummary,
  MonitorModelDetail,
  MonitorOverview,
  MonitorWindowName,
  SLAReport,
  SLOSetting,
} from './types'

type ApiResponse<T> = { success: boolean; message?: string; data: T }

export async function getMonitorOverview(
  window: MonitorWindowName
): Promise<MonitorOverview> {
  const res = await api.get<ApiResponse<MonitorOverview>>(
    '/api/monitor/overview',
    { params: { window } }
  )
  return res.data.data
}

export async function getMonitorModel(
  model: string,
  window: MonitorWindowName
): Promise<MonitorModelDetail> {
  const res = await api.get<ApiResponse<MonitorModelDetail>>(
    `/api/monitor/models/${encodeURIComponent(model)}`,
    { params: { window } }
  )
  return res.data.data
}

export async function getMonitorChannel(
  channelId: number,
  window: MonitorWindowName
): Promise<MonitorChannelDetail> {
  const res = await api.get<ApiResponse<MonitorChannelDetail>>(
    `/api/monitor/channels/${channelId}`,
    { params: { window } }
  )
  return res.data.data
}

export async function getMonitorAttempts(
  params: MonitorAttemptsParams
): Promise<{ items: MonitorAttemptChain[] | null; total: number }> {
  const res = await api.get<
    ApiResponse<{ items: MonitorAttemptChain[] | null; total: number }>
  >('/api/monitor/attempts', { params })
  return res.data.data
}

export async function getMonitorChannelSummaries(): Promise<
  MonitorChannelSummary[]
> {
  const res = await api.get<ApiResponse<MonitorChannelSummary[] | null>>(
    '/api/monitor/channels/summary'
  )
  return res.data.data ?? []
}

export async function getSLAReport(month: string): Promise<SLAReport> {
  const res = await api.get<ApiResponse<SLAReport>>('/api/monitor/sla_report', {
    params: { month, format: 'json' },
  })
  return res.data.data
}

export async function downloadSLAReportCSV(month: string): Promise<Blob> {
  const res = await api.get<Blob>('/api/monitor/sla_report', {
    params: { month, format: 'csv' },
    responseType: 'blob',
  })
  return res.data
}

export async function getMonitorSLO(): Promise<SLOSetting> {
  const res = await api.get<ApiResponse<SLOSetting>>('/api/monitor/slo')
  return res.data.data
}

/** Saves SLO targets; rejects with the server message when invalid. */
export async function updateMonitorSLO(
  setting: SLOSetting
): Promise<SLOSetting> {
  const res = await api.put<ApiResponse<SLOSetting>>(
    '/api/monitor/slo',
    setting,
    { skipBusinessError: true, skipErrorHandler: true }
  )
  if (!res.data.success) throw new Error(res.data.message || 'Save failed')
  return res.data.data
}
