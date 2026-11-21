import { useQuery } from '@tanstack/react-query'
import { Button, Card, Drawer, Table, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface Evaluation {
  ID: string
  JobID?: string
  Namespace?: string
  Priority?: number
  Status?: string
  Type?: string
  TriggeredBy?: string
  CreateIndex?: number
  ModifyIndex?: number
}

export default function EvaluationsPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const [detail, setDetail] = useState<Evaluation | null>(null)

  const evals = useQuery({
    queryKey: ['evaluations', clusterId],
    queryFn: () => api.proxy<Evaluation[]>(clusterId!, '/evaluations'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  return (
    <div className="page">
      <Card
        title="Evaluations"
        extra={<Button icon={<ReloadOutlined />} onClick={() => evals.refetch()}>Refresh</Button>}
      >
        <Table<Evaluation>
          rowKey="ID"
          size="small"
          loading={evals.isLoading}
          dataSource={evals.data ?? []}
          pagination={{ pageSize: 30 }}
          onRow={(e) => ({ onClick: () => setDetail(e), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            { title: 'Job', dataIndex: 'JobID', render: (v) => v || '-' },
            { title: 'Type', dataIndex: 'Type', render: (v) => v || '-' },
            { title: 'Triggered By', dataIndex: 'TriggeredBy', render: (v) => v || '-' },
            { title: 'Priority', dataIndex: 'Priority' },
            { title: 'Namespace', dataIndex: 'Namespace', render: (v) => v || 'default' },
            {
              title: 'Status',
              dataIndex: 'Status',
              render: (s?: string) => <Tag color={s === 'complete' ? 'green' : s === 'failed' ? 'red' : 'orange'}>{s ?? '-'}</Tag>,
            },
          ]}
        />
        {evals.data?.length === 0 && <Typography.Text type="secondary">No evaluations.</Typography.Text>}
      </Card>

      <Drawer title={detail ? `Evaluation ${detail.ID.slice(0, 8)}` : ''} open={!!detail} onClose={() => setDetail(null)} width={600}>
        <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto' }}>
          {JSON.stringify(detail ?? {}, null, 2)}
        </pre>
      </Drawer>
    </div>
  )
}
