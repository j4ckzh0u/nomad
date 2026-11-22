import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Card, Drawer, Table, Tabs, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'

interface Quota {
  Name: string
  Description?: string
  Limit?: unknown
  Usage?: unknown
}

export default function QuotasPage() {
  const { t } = useI18n()
  const clusterId = useAppStore((s) => s.clusterId)
  const [detail, setDetail] = useState<Quota | null>(null)

  const quotas = useQuery({
    queryKey: ['quotas', clusterId],
    queryFn: () => api.proxy<Quota[]>(clusterId!, '/quotas'),
    enabled: !!clusterId,
  })
  const usages = useQuery({
    queryKey: ['quota-usages', clusterId],
    queryFn: () => api.proxy<unknown[]>(clusterId!, '/quota-usages'),
    enabled: !!clusterId,
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  return (
    <div className="page">
      <Card
        title={t('quotas.title')}
        extra={<Button icon={<ReloadOutlined />} onClick={() => { quotas.refetch(); usages.refetch() }}>{t('common.refresh')}</Button>}
      >
        <Tabs
          items={[
            {
              key: 'quotas',
              label: t('quotas.tab'),
              children: (
                <Table<Quota>
                  rowKey="Name"
                  size="small"
                  loading={quotas.isLoading}
                  dataSource={quotas.data ?? []}
                  pagination={false}
                  onRow={(q) => ({ onClick: () => setDetail(q), style: { cursor: 'pointer' } })}
                  columns={[
                    { title: t('col.name'), dataIndex: 'Name' },
                    { title: t('col.description'), dataIndex: 'Description', render: (v) => v || '-' },
                  ]}
                />
              ),
            },
            {
              key: 'usage',
              label: t('quotas.usage'),
              children: (
                <JsonBlock data={usages.data ?? []} label={t('quotas.usageRaw')} />
              ),
            },
          ]}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('quotas.clickHint')}</Typography.Text>
      </Card>

      <Drawer title={detail?.Name} open={!!detail} onClose={() => setDetail(null)} width={560}>
        {detail && (
          <>
            <ScalarDescriptions data={detail} />
            <div style={{ marginTop: 12 }}><JsonBlock data={detail} /></div>
          </>
        )}
      </Drawer>
    </div>
  )
}
