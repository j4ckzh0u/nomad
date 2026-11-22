import { useQuery } from '@tanstack/react-query'
import { Card, Drawer, Table, Typography } from 'antd'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'

interface SentinelPolicy {
  Name?: string
  Description?: string
  Priority?: number
  Policy?: unknown
  CreateIndex?: number
  ModifyIndex?: number
}

export default function SentinelPage() {
  const { t } = useI18n()
  const clusterId = useAppStore((s) => s.clusterId)
  const [detail, setDetail] = useState<SentinelPolicy | null>(null)

  const policies = useQuery({
    queryKey: ['sentinel-policies', clusterId],
    queryFn: () => api.proxy<SentinelPolicy[]>(clusterId!, '/sentinel/policies'),
    enabled: !!clusterId,
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  return (
    <div className="page">
      <Card title={t('sentinel.title')}>
        {policies.isError && (
          <Typography.Text type="warning">
            {policies.error instanceof Error ? policies.error.message : t('sentinel.reqFail')}
            {' '}{t('sentinel.entOnly')}
          </Typography.Text>
        )}
        <Table<SentinelPolicy>
          rowKey={(p) => p.Name ?? ''}
          size="small"
          loading={policies.isLoading}
          dataSource={policies.data ?? []}
          pagination={false}
          onRow={(p) => ({ onClick: () => setDetail(p), style: { cursor: 'pointer' } })}
          columns={[
            { title: t('col.name'), dataIndex: 'Name' },
            { title: t('col.description'), dataIndex: 'Description', render: (v) => v || '-' },
            { title: t('col.priority'), dataIndex: 'Priority' },
          ]}
        />
        {policies.data?.length === 0 && (
          <Typography.Text type="secondary">{t('sentinel.none')}</Typography.Text>
        )}
      </Card>

      <Drawer title={detail?.Name} open={!!detail} onClose={() => setDetail(null)} width={640}>
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
      </Drawer>
    </div>
  )
}
