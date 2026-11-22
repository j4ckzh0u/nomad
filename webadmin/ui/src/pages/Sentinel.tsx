import { useQuery } from '@tanstack/react-query'
import { Card, Drawer, Table, Typography } from 'antd'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'

interface SentinelPolicy {
  Name?: string
  Description?: string
  Priority?: number
  Policy?: unknown
  CreateIndex?: number
  ModifyIndex?: number
}

export default function SentinelPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const [detail, setDetail] = useState<SentinelPolicy | null>(null)

  const policies = useQuery({
    queryKey: ['sentinel-policies', clusterId],
    queryFn: () => api.proxy<SentinelPolicy[]>(clusterId!, '/sentinel/policies'),
    enabled: !!clusterId,
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  return (
    <div className="page">
      <Card title="Sentinel Policies">
        {policies.isError && (
          <Typography.Text type="warning">
            {policies.error instanceof Error ? policies.error.message : 'request failed'}
            {' '}— Sentinel is Enterprise-only or not configured.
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
            { title: 'Name', dataIndex: 'Name' },
            { title: 'Description', dataIndex: 'Description', render: (v) => v || '-' },
            { title: 'Priority', dataIndex: 'Priority' },
          ]}
        />
        {policies.data?.length === 0 && (
          <Typography.Text type="secondary">No Sentinel policies.</Typography.Text>
        )}
      </Card>

      <Drawer title={detail?.Name} open={!!detail} onClose={() => setDetail(null)} width={640}>
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
      </Drawer>
    </div>
  )
}
