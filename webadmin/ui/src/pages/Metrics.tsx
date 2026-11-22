import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Card, Input, Typography } from 'antd'
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons'
import { api, ApiError } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'

export default function MetricsPage() {
  const { t } = useI18n()
  const clusterId = useAppStore((s) => s.clusterId)
  const [filter, setFilter] = useState('')
  const [applied, setApplied] = useState('')

  const metrics = useQuery({
    queryKey: ['metrics', clusterId],
    queryFn: async () => {
      const res = await api.proxyFetch(clusterId!, '/metrics?format=prometheus')
      if (!res.ok) {
        const t = await res.text()
        throw new ApiError(res.status, t.slice(0, 200) || `HTTP ${res.status}`)
      }
      return res.text()
    },
    enabled: !!clusterId,
    refetchInterval: 30_000,
    retry: false,
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  const lines = (metrics.data ?? '').split('\n')
  const shown = applied
    ? lines.filter((l) => l.toLowerCase().includes(applied.toLowerCase()))
    : lines

  return (
    <div className="page">
      <Card
        title={t('metrics.title')}
        extra={
          <span>
            <Input
              size="small"
              placeholder={t('metrics.filterPh')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onPressEnter={() => setApplied(filter)}
              style={{ width: 220, marginRight: 8 }}
              allowClear
            />
            <Button size="small" icon={<SearchOutlined />} onClick={() => setApplied(filter)}>{t('metrics.filter')}</Button>{' '}
            <Button icon={<ReloadOutlined />} onClick={() => metrics.refetch()}>{t('common.refresh')}</Button>
          </span>
        }
      >
        {metrics.isError ? (
          <Typography.Text type="warning">
            {metrics.error.message} {t('metrics.errHint')}
          </Typography.Text>
        ) : (
          <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto', maxHeight: '70vh', fontSize: 12 }}>
            {metrics.isLoading ? t('common.loading') : shown.join('\n') || t('common.empty')}
          </pre>
        )}
      </Card>
    </div>
  )
}
