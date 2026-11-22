import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Card, Drawer, Table, Tabs, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'

interface Quota {
  Name: string
  Description?: string
  Limit?: unknown
  Usage?: unknown
}

export default function QuotasPage() {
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

  if (!clusterId) return <Card>Select a cluster first.</Card>

  return (
    <div className="page">
      <Card
        title="Quotas"
        extra={<Button icon={<ReloadOutlined />} onClick={() => { quotas.refetch(); usages.refetch() }}>Refresh</Button>}
      >
        <Tabs
          items={[
            {
              key: 'quotas',
              label: 'Quotas',
              children: (
                <Table<Quota>
                  rowKey="Name"
                  size="small"
                  loading={quotas.isLoading}
                  dataSource={quotas.data ?? []}
                  pagination={false}
                  onRow={(q) => ({ onClick: () => setDetail(q), style: { cursor: 'pointer' } })}
                  columns={[
                    { title: 'Name', dataIndex: 'Name' },
                    { title: 'Description', dataIndex: 'Description', render: (v) => v || '-' },
                  ]}
                />
              ),
            },
            {
              key: 'usage',
              label: 'Usage',
              children: (
                <JsonBlock data={usages.data ?? []} label="Raw usage data" />
              ),
            },
          ]}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>Click a quota for its spec.</Typography.Text>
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
