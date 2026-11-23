import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, InputNumber, Popconfirm, Space, Table, Tag, Typography, message } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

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
  const { t } = useI18n()
  const can = useCan()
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
    onSuccess: () => { message.success(t('nodes.eligDone')); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  const isDraining = (n: Node) => n.Drain?.DesiredTransition === 'drain'

  return (
    <div className="page">
      <Card
        title={t('nodes.title')}
        extra={<Button icon={<ReloadOutlined />} onClick={invalidate}>{t('nodes.refresh')}</Button>}
      >
        <Table<Node>
          rowKey="ID"
          size="small"
          loading={nodes.isLoading}
          dataSource={nodes.data ?? []}
          pagination={false}
          columns={[
            { title: t('col.name'), dataIndex: 'Name' },
            { title: t('col.id'), dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            {
              title: t('col.status'),
              dataIndex: 'Status',
              render: (s: string) => <Tag color={s === 'ready' ? 'green' : 'orange'}>{s}</Tag>,
            },
            {
              title: t('dash.eligibility'),
              dataIndex: 'SchedulingEligibility',
              render: (s?: string) => <Tag>{s ?? 'eligible'}</Tag>,
            },
            {
              title: t('nodes.drain'),
              render: (_, n) =>
                isDraining(n) ? <Tag color="orange">{t('nodes.draining')}</Tag> : <Tag>{t('nodes.no')}</Tag>,
            },
            { title: t('nodes.datacenter'), dataIndex: 'Datacenter' },
            { title: t('jobs.pool'), dataIndex: 'NodePool', render: (v?: string) => v || 'default' },
            {
              title: t('nodes.resources'),
              render: (_, n) => <NodeResourcesCell clusterId={clusterId!} nodeId={n.ID} />,
            },
            {
              title: t('nodes.actions'),
              render: (_, n) => (
                <Space>
                  {can('node', 'drain') && (isDraining(n) ? (
                    <Popconfirm
                      title={t('nodes.undrainQ')}
                      onConfirm={() => drain.mutate({ id: n.ID, spec: null, markEligible: true })}
                    >
                      <Button size="small">{t('nodes.undrain')}</Button>
                    </Popconfirm>
                  ) : (
                    <Button size="small" onClick={() => { setDrainTarget(n); setDeadlineMin(0) }}>
                      {t('nodes.drain')}
                    </Button>
                  ))}
                  {can('node', 'write') && (
                  <Popconfirm
                    title={(n.SchedulingEligibility ?? 'eligible') === 'ineligible' ? t('nodes.eligQ1') : t('nodes.eligQ2')}
                    onConfirm={() =>
                      eligibility.mutate({ id: n.ID, elig: (n.SchedulingEligibility ?? 'eligible') === 'ineligible' ? 'eligible' : 'ineligible' })
                    }
                  >
                    <Button size="small">
                      {(n.SchedulingEligibility ?? 'eligible') === 'ineligible' ? t('nodes.enable') : t('nodes.disable')}
                    </Button>
                  </Popconfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
        {nodes.data && nodes.data.length === 0 && (
          <Typography.Text type="secondary">{t('nodes.noNodes')}</Typography.Text>
        )}
      </Card>

      <Card title={t('nodes.drainTitle')} style={{ marginTop: 16, display: drainTarget ? 'block' : 'none' }}>
        {drainTarget && (
          <Space>
            <span>{t('nodes.drainPrefix')} <b>{drainTarget.Name}</b> {t('nodes.drainSuffix')}</span>
            <InputNumber min={0} value={deadlineMin} onChange={(v) => setDeadlineMin(v ?? 0)} />
            <Popconfirm
              title={t('nodes.drainQ')}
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
              <Button type="primary" danger>{t('nodes.startDrain')}</Button>
            </Popconfirm>
          </Space>
        )}
      </Card>
    </div>
  )
}
