import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Drawer, Popconfirm, Space, Table, Tag, Typography, message } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'

interface Deployment {
  ID: string
  JobID?: string
  Namespace?: string
  Status?: string
  JobVersion?: number
  JobModifyIndex?: number
  CreateIndex?: number
  ModifyIndex?: number
}

export default function DeploymentsPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [detail, setDetail] = useState<Deployment | null>(null)

  const deps = useQuery({
    queryKey: ['deployments', clusterId],
    queryFn: () => api.proxy<Deployment[]>(clusterId!, '/deployments'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })
  const invalidate = () => qc.invalidateQueries({ queryKey: ['deployments', clusterId] })

  const act = useMutation({
    mutationFn: ({ id, op }: { id: string; op: string }) =>
      api.proxySend(clusterId!, `/deployment/${op}/${id}`, 'PUT', {}),
    onSuccess: (_, v) => { message.success(`${v.op} ok`); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  const statusColor = (s?: string) =>
    s === 'successful' ? 'green' : s === 'failed' ? 'red' : s === 'running' || s === 'pending' ? 'orange' : 'default'

  const actionBtn = (op: string, label: string, danger = false) =>
    detail ? (
      <Popconfirm key={op} title={`Confirm ${op}?`} onConfirm={() => act.mutate({ id: detail.ID, op })}>
        <Button size="small" danger={danger}>{label}</Button>
      </Popconfirm>
    ) : null

  return (
    <div className="page">
      <Card
        title="Deployments"
        extra={<Button icon={<ReloadOutlined />} onClick={invalidate}>Refresh</Button>}
      >
        <Table<Deployment>
          rowKey="ID"
          size="small"
          loading={deps.isLoading}
          dataSource={deps.data ?? []}
          pagination={{ pageSize: 20 }}
          onRow={(d) => ({ onClick: () => setDetail(d), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'Deployment', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            { title: 'Job', dataIndex: 'JobID' },
            { title: 'Namespace', dataIndex: 'Namespace', render: (v) => v || 'default' },
            { title: 'Version', dataIndex: 'JobVersion' },
            {
              title: 'Status',
              dataIndex: 'Status',
              render: (s?: string) => <Tag color={statusColor(s)}>{s ?? '-'}</Tag>,
            },
          ]}
        />
        {deps.data?.length === 0 && <Typography.Text type="secondary">No deployments.</Typography.Text>}
      </Card>

      <Drawer
        title={detail ? `Deployment ${detail.ID.slice(0, 8)} — ${detail.JobID ?? ''}` : ''}
        open={!!detail}
        onClose={() => setDetail(null)}
        width={640}
        extra={
          detail && (
            <Space>
              {actionBtn('promote', 'Promote')}
              {actionBtn('pause', 'Pause', true)}
              {actionBtn('unblock', 'Unblock')}
              {actionBtn('fail', 'Fail', true)}
            </Space>
          )
        }
      >
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
      </Drawer>
    </div>
  )
}
