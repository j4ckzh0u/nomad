import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, InputNumber, Popconfirm, Space, Table, Tag, Typography, message } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface Node {
  ID: string
  Name: string
  Status: string
  Datacenter?: string
  SchedulingEligibility?: string
  Drain?: { DesiredTransition?: string; Deadline?: number } | null
  NodePool?: string
}

interface NodeDetail {
  NodeResources?: {
    Cpu?: { CpuShares?: number }
    Memory?: { MemoryMB?: number }
    Disk?: { DiskMB?: number }
  }
}

function NodeResourcesCell({ clusterId, nodeId }: { clusterId: string; nodeId: string }) {
  const d = useQuery({
    queryKey: ['node-detail', clusterId, nodeId],
    queryFn: () => api.proxy<NodeDetail>(clusterId, `/node/${nodeId}`),
    staleTime: 60_000,
  })
  const r = d.data?.NodeResources
  if (d.isLoading) return <Typography.Text type="secondary">…</Typography.Text>
  if (!r) return <Typography.Text type="secondary">-</Typography.Text>
  return (
    <span>
      {r.Cpu?.CpuShares ?? '?'} MHz · {r.Memory?.MemoryMB ?? '?'} MB
      {r.Disk?.DiskMB ? ` · ${Math.round(r.Disk.DiskMB / 1024)} GB disk` : ''}
    </span>
  )
}

export default function NodesPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [drainTarget, setDrainTarget] = useState<Node | null>(null)
  const [deadlineMin, setDeadlineMin] = useState(0)

  const nodes = useQuery({
    queryKey: ['nodes', clusterId],
    queryFn: () => api.proxy<Node[]>(clusterId!, '/nodes'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: ['nodes', clusterId] })

  const drain = useMutation({
    mutationFn: ({ id, spec, markEligible }: { id: string; spec: unknown; markEligible: boolean }) =>
      api.proxySend(clusterId!, `/node/${id}/drain`, 'PUT', {
        NodeID: id,
        DrainSpec: spec,
        MarkEligible: markEligible,
      }),
    onSuccess: () => { message.success('drain updated'); setDrainTarget(null); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const eligibility = useMutation({
    mutationFn: ({ id, elig }: { id: string; elig: string }) =>
      api.proxySend(clusterId!, `/node/${id}/eligibility`, 'PUT', { NodeID: id, Eligibility: elig }),
    onSuccess: () => { message.success('eligibility updated'); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  const isDraining = (n: Node) => n.Drain?.DesiredTransition === 'drain'

  return (
    <div className="page">
      <Card
        title="Nodes"
        extra={<Button icon={<ReloadOutlined />} onClick={invalidate}>Refresh</Button>}
      >
        <Table<Node>
          rowKey="ID"
          size="small"
          loading={nodes.isLoading}
          dataSource={nodes.data ?? []}
          pagination={false}
          columns={[
            { title: 'Name', dataIndex: 'Name' },
            { title: 'ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            {
              title: 'Status',
              dataIndex: 'Status',
              render: (s: string) => <Tag color={s === 'ready' ? 'green' : 'orange'}>{s}</Tag>,
            },
            {
              title: 'Eligibility',
              dataIndex: 'SchedulingEligibility',
              render: (s?: string) => <Tag>{s ?? 'eligible'}</Tag>,
            },
            {
              title: 'Drain',
              render: (_, n) =>
                isDraining(n) ? <Tag color="orange">draining</Tag> : <Tag>no</Tag>,
            },
            { title: 'Datacenter', dataIndex: 'Datacenter' },
            { title: 'Pool', dataIndex: 'NodePool', render: (v?: string) => v || 'default' },
            {
              title: 'Resources',
              render: (_, n) => <NodeResourcesCell clusterId={clusterId!} nodeId={n.ID} />,
            },
            {
              title: 'Actions',
              render: (_, n) => (
                <Space>
                  {isDraining(n) ? (
                    <Popconfirm
                      title="Stop draining this node?"
                      onConfirm={() => drain.mutate({ id: n.ID, spec: null, markEligible: true })}
                    >
                      <Button size="small">Undrain</Button>
                    </Popconfirm>
                  ) : (
                    <Button size="small" onClick={() => { setDrainTarget(n); setDeadlineMin(0) }}>
                      Drain
                    </Button>
                  )}
                  <Popconfirm
                    title={(n.SchedulingEligibility ?? 'eligible') === 'ineligible' ? 'Mark eligible?' : 'Mark ineligible?'}
                    onConfirm={() =>
                      eligibility.mutate({ id: n.ID, elig: (n.SchedulingEligibility ?? 'eligible') === 'ineligible' ? 'eligible' : 'ineligible' })
                    }
                  >
                    <Button size="small">
                      {(n.SchedulingEligibility ?? 'eligible') === 'ineligible' ? 'Enable' : 'Disable'}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
        {nodes.data && nodes.data.length === 0 && (
          <Typography.Text type="secondary">No nodes registered.</Typography.Text>
        )}
      </Card>

      <Card title="Drain node" style={{ marginTop: 16, display: drainTarget ? 'block' : 'none' }}>
        {drainTarget && (
          <Space>
            <span>Drain <b>{drainTarget.Name}</b> — deadline (minutes, 0 = drain immediately):</span>
            <InputNumber min={0} value={deadlineMin} onChange={(v) => setDeadlineMin(v ?? 0)} />
            <Popconfirm
              title="Confirm drain? Allocations will be rescheduled off this node."
              onConfirm={() =>
                drain.mutate({
                  id: drainTarget.ID,
                  spec: {
                    Deadline: deadlineMin * 60 * 1e9, // Duration is nanoseconds in JSON
                    IgnoreSystemJobs: false,
                  },
                  markEligible: false,
                })
              }
            >
              <Button type="primary" danger>Start drain</Button>
            </Popconfirm>
          </Space>
        )}
      </Card>
    </div>
  )
}
