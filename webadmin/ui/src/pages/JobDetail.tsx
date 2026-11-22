import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import {
  Alert, Button, Card, Col, Descriptions, Drawer, Input, InputNumber, Modal, Popconfirm,
  Row, Space, Statistic, Table, Tabs, Tag, Typography, message,
} from 'antd'
import { ApiOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'
import AllocServiceView from '../components/AllocServiceView'

// ---- Nomad API shapes (only fields the UI renders) ----

interface TaskRes {
  Cpu?: { CpuShares?: number }
  Memory?: { MemoryMB?: number; MemoryMaxMB?: number }
}
interface Task {
  Name: string
  Driver?: string
  Config?: { command?: string; args?: string[] }
  Resources?: TaskRes
  Env?: Record<string, string>
}
interface NetworkPort {
  Label?: string
  Value?: number
  To?: number
  Static?: number
}
interface TaskGroup {
  Name: string
  Count: number
  Tasks?: Task[]
  Networks?: { Ports?: NetworkPort[]; Mode?: string }[]
  Meta?: Record<string, string>
  Constraints?: { LTarget: string; RTarget: string; Operand: string }[]
  Reschedule?: { Attempts?: number; Interval?: number; Delay?: number; DelayFunction?: string; MaxDelay?: number; Unlimited?: boolean }
  Migrate?: { MaxParallel?: number; HealthyDeadline?: number; UnhealthyDeadline?: number; HealthCheck?: string }
  EphemeralDisk?: { SizeMB?: number; Sticky?: boolean }
}
interface Deployment {
  ID: string
  JobID?: string
  Status: string
  StatusDescription?: string
  CreateTime?: number
  ModifyTime?: number
  JobVersion?: number
  Progress?: { Starting?: number; Running?: number; Failed?: number; Complete?: number }
}
interface Allocation {
  ID: string
  JobID: string
  Namespace: string
  NodeID: string
  NodeName?: string
  TaskGroup: string
  ClientStatus: string
  DesiredStatus: string
  CreateTime: number
  TaskStates?: Record<string, { State?: string; Failed?: boolean; Restarts?: number }>
}
interface JobSpec {
  ID: string
  Name?: string
  Type?: string
  Status?: string
  StatusDescription?: string
  Namespace?: string
  Datacenters?: string[]
  NodePool?: string
  Region?: string
  Priority?: number
  SubmitTime?: number // ns
  CreateIndex?: number
  TaskGroups?: TaskGroup[]
  Constraints?: { LTarget: string; RTarget: string; Operand: string }[]
  Affinities?: unknown[]
  Spreads?: unknown[]
  Meta?: Record<string, string>
  Periodic?: { Enabled?: boolean; SpecType?: string; Spec?: unknown; ProhibitOverlap?: boolean }
  ParameterizedJob?: { Payload?: string; MetaRequired?: string[]; MetaOptional?: string[] }
  Dispatched?: boolean
  ParentID?: string
}

const statusColor = (s?: string) =>
  s === 'running' ? 'green' : s === 'pending' || s === 'starting' ? 'orange' : s === 'dead' ? 'red' : 'default'

const fmtNs = (ns?: number) =>
  ns ? new Date(ns / 1e6).toLocaleString() : '-'

function humanBytesOrMB(mb?: number) { return mb ? `${mb} MB` : '-' }

function TaskGroupCard({ g }: { g: TaskGroup }) {
  return (
    <Card
      size="small"
      style={{ marginBottom: 12 }}
      title={
        <Space>
          <Typography.Text strong>{g.Name}</Typography.Text>
          <Tag>{g.Count} instance{g.Count === 1 ? '' : 's'}</Tag>
        </Space>
      }
    >
      {(g.Tasks ?? []).map((t) => (
        <div key={t.Name} style={{ marginBottom: 10, paddingBottom: 10, borderBottom: '1px dashed #f0f0f0' }}>
          <Space wrap>
            <Typography.Text code>{t.Name}</Typography.Text>
            {t.Driver && <Tag color="blue">{t.Driver}</Tag>}
            <Typography.Text type="secondary">
              CPU {t.Resources?.Cpu?.CpuShares ?? '-'} MHz · Mem {humanBytesOrMB(t.Resources?.Memory?.MemoryMB)}
              {t.Resources?.Memory?.MemoryMaxMB ? ` (max ${t.Resources.Memory.MemoryMaxMB} MB)` : ''}
            </Typography.Text>
          </Space>
          {t.Config?.command && (
            <div style={{ marginTop: 4, fontSize: 12 }}>
              <Typography.Text type="secondary">command: </Typography.Text>
              <Typography.Text code copyable={{ text: [t.Config.command, ...(t.Config.args ?? [])].join(' ') }}>
                {[t.Config.command, ...(t.Config.args ?? [])].join(' ')}
              </Typography.Text>
            </div>
          )}
          {t.Env && Object.keys(t.Env).length > 0 && (
            <div style={{ marginTop: 4, fontSize: 12 }}>
              <Typography.Text type="secondary">env: </Typography.Text>
              {Object.entries(t.Env).slice(0, 6).map(([k, v]) => (
                <Tag key={k} style={{ marginBottom: 2 }}>{k}={v}</Tag>
              ))}
              {Object.keys(t.Env).length > 6 && <Typography.Text type="secondary">+{Object.keys(t.Env).length - 6} more</Typography.Text>}
            </div>
          )}
        </div>
      ))}
      <Space size={24} wrap>
        {g.EphemeralDisk?.SizeMB ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>disk {g.EphemeralDisk.SizeMB} MB</Typography.Text> : null}
        {g.Reschedule?.Attempts != null && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            reschedule ×{g.Reschedule.Attempts} per {Math.round((g.Reschedule.Interval ?? 0) / 1e9)}s
          </Typography.Text>
        )}
        {g.Migrate?.MaxParallel ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>migrate ×{g.Migrate.MaxParallel}</Typography.Text> : null}
      </Space>
    </Card>
  )
}

export default function JobDetailPage() {
  const { id = '' } = useParams()
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [scaleOpen, setScaleOpen] = useState(false)
  const [scaleCount, setScaleCount] = useState(1)
  const [dispatchOpen, setDispatchOpen] = useState(false)
  const [dispatchMeta, setDispatchMeta] = useState('{}')
  const [rawOpen, setRawOpen] = useState(false)
  const [openAlloc, setOpenAlloc] = useState<Allocation | null>(null)

  const job = useQuery({
    queryKey: ['job', clusterId, id],
    queryFn: () => api.proxy<JobSpec>(clusterId!, `/job/${encodeURIComponent(id)}`),
    enabled: !!clusterId && !!id,
    refetchInterval: 15_000,
  })
  const allocs = useQuery({
    queryKey: ['job-allocs', clusterId, id],
    queryFn: () => api.proxy<Allocation[]>(clusterId!, `/job/${encodeURIComponent(id)}/allocations`),
    enabled: !!clusterId && !!id,
    refetchInterval: 10_000,
  })
  const deployments = useQuery({
    queryKey: ['job-deploys', clusterId, id],
    queryFn: () => api.proxy<Deployment[]>(clusterId!, `/deployments?job=${encodeURIComponent(id)}`),
    enabled: !!clusterId && !!id,
    retry: false,
  })

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['job', clusterId, id] })
    qc.invalidateQueries({ queryKey: ['job-allocs', clusterId, id] })
    qc.invalidateQueries({ queryKey: ['jobs', clusterId] })
  }

  const deregister = useMutation({
    mutationFn: (purge: boolean) =>
      api.proxySend(clusterId!, `/job/${encodeURIComponent(id)}?purge=${purge}`, 'DELETE'),
    onSuccess: () => { message.success('job deregistered'); invalidate() },
    onError: (e) => message.error(e.message),
  })
  const dispatch = useMutation({
    mutationFn: () => {
      let meta: Record<string, string> = {}
      try { meta = JSON.parse(dispatchMeta || '{}') } catch { throw new Error('meta must be a JSON object') }
      return api.proxySend(clusterId!, `/job/${encodeURIComponent(id)}/dispatch`, 'PUT', { JobID: id, Meta: meta })
    },
    onSuccess: () => { message.success('job dispatched'); setDispatchOpen(false); invalidate() },
    onError: (e) => message.error(e.message),
  })
  const scale = useMutation({
    mutationFn: (count: number) =>
      api.proxySend(clusterId!, `/job/${encodeURIComponent(id)}/scale`, 'PUT', { Count: count }),
    onSuccess: () => { message.success('job scaled'); setScaleOpen(false); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>
  if (job.isLoading) return <Card loading />
  if (job.isError) return <Card><Alert type="error" message={job.error.message} /></Card>
  const j = job.data!

  const groups = j.TaskGroups ?? []
  const desired = groups.reduce((n, g) => n + g.Count, 0)
  const allocList = allocs.data ?? []
  const running = allocList.filter((a) => a.ClientStatus === 'running').length
  const failed = allocList.filter((a) => a.ClientStatus === 'failed').length
  const totalCpu = groups.reduce(
    (n, g) => n + (g.Tasks ?? []).reduce((m, t) => m + (t.Resources?.Cpu?.CpuShares ?? 0), 0) * g.Count, 0)
  const totalMem = groups.reduce(
    (n, g) => n + (g.Tasks ?? []).reduce((m, t) => m + (t.Resources?.Memory?.MemoryMB ?? 0), 0) * g.Count, 0)
  const ports = groups.flatMap((g) =>
    (g.Networks ?? []).flatMap((n) => (n.Ports ?? []).map((p) => `${p.Label ?? 'port'}:${p.Static ?? p.To ?? p.Value ?? '?'}`)))

  return (
    <div className="page">
      <Card
        title={
          <Space size={12}>
            <Typography.Title level={4} style={{ margin: 0 }}>{j.Name || j.ID}</Typography.Title>
            <Tag color={statusColor(j.Status)}>{j.Status ?? 'unknown'}</Tag>
            {j.Type && <Tag>{j.Type}</Tag>}
            {j.Dispatched && <Tag color="purple">dispatched</Tag>}
            {j.ParentID && <Tag color="cyan">child of {j.ParentID}</Tag>}
          </Space>
        }
        extra={
          <Space wrap>
            <Link to={`/jobs/${encodeURIComponent(id)}/edit`}><Button type="primary">Edit</Button></Link>
            <Button onClick={() => setScaleOpen(true)}>Scale</Button>
            <Button onClick={() => setDispatchOpen(true)}>Dispatch</Button>
            <Button icon={<ApiOutlined />} onClick={() => setRawOpen(true)}>Raw spec</Button>
            <Popconfirm title="Deregister this job? Running allocations will be stopped." onConfirm={() => deregister.mutate(false)}>
              <Button danger>Deregister</Button>
            </Popconfirm>
            <Popconfirm title="Purge this job? This removes it and its history." onConfirm={() => deregister.mutate(true)}>
              <Button danger type="primary">Purge</Button>
            </Popconfirm>
          </Space>
        }
      >
        {j.StatusDescription && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={j.StatusDescription} />
        )}

        {/* At-a-glance stats */}
        <Row gutter={16} style={{ marginBottom: 8 }}>
          <Col span={3}><Card size="small"><Statistic title="Desired" value={desired} /></Card></Col>
          <Col span={3}><Card size="small"><Statistic title="Running" value={running} valueStyle={{ color: '#3f8600' }} /></Card></Col>
          <Col span={3}><Card size="small"><Statistic title="Failed" value={failed} valueStyle={failed ? { color: '#cf1322' } : undefined} /></Card></Col>
          <Col span={3}><Card size="small"><Statistic title="CPU reserved" value={totalCpu} suffix="MHz" /></Card></Col>
          <Col span={3}><Card size="small"><Statistic title="Mem reserved" value={totalMem} suffix="MB" /></Card></Col>
          <Col span={3}><Card size="small"><Statistic title="Priority" value={j.Priority ?? 50} /></Card></Col>
          <Col span={3}><Card size="small"><Statistic title="Datacenters" value={(j.Datacenters ?? []).join(', ') || '-'} /></Card></Col>
          <Col span={3}><Card size="small"><Statistic title="Submitted" value={fmtNs(j.SubmitTime)} valueStyle={{ fontSize: 14 }} /></Card></Col>
        </Row>

        <Tabs
          items={[
            {
              key: 'overview',
              label: 'Overview',
              children: (
                <>
                  <Descriptions size="small" column={3} bordered style={{ marginBottom: 16 }}>
                    <Descriptions.Item label="Job ID">{j.ID}</Descriptions.Item>
                    <Descriptions.Item label="Namespace">{j.Namespace ?? 'default'}</Descriptions.Item>
                    <Descriptions.Item label="Node Pool">{j.NodePool || 'default'}</Descriptions.Item>
                    <Descriptions.Item label="Region">{j.Region || 'global'}</Descriptions.Item>
                    <Descriptions.Item label="Type">{j.Type ?? '-'}</Descriptions.Item>
                    <Descriptions.Item label="Datacenters">{(j.Datacenters ?? []).join(', ') || '-'}</Descriptions.Item>
                  </Descriptions>
                  {(j.Constraints ?? []).length > 0 && (
                    <Alert
                      type="info" showIcon style={{ marginBottom: 16 }}
                      message={`Constraints: ${(j.Constraints ?? []).map((c) => `${c.LTarget} ${c.Operand} ${c.RTarget}`).join('; ')}`}
                    />
                  )}
                  <Typography.Title level={5}>Task Groups</Typography.Title>
                  {groups.map((g) => <TaskGroupCard key={g.Name} g={g} />)}
                  {ports.length > 0 && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      Declared ports: {ports.join(', ')} — live endpoints are shown per instance.
                    </Typography.Text>
                  )}
                </>
              ),
            },
            {
              key: 'instances',
              label: `Instances (${allocList.length})`,
              children: (
                <Table<Allocation>
                  rowKey="ID"
                  size="small"
                  loading={allocs.isLoading}
                  dataSource={allocList}
                  pagination={{ pageSize: 20 }}
                  onRow={(a) => ({ onClick: () => setOpenAlloc(a), style: { cursor: 'pointer' } })}
                  columns={[
                    { title: 'Alloc', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
                    { title: 'Group', dataIndex: 'TaskGroup' },
                    { title: 'Node', dataIndex: 'NodeName', render: (v, a) => v || a.NodeID.slice(0, 8) },
                    {
                      title: 'Status', dataIndex: 'ClientStatus',
                      render: (s: string) => <Tag color={statusColor(s)}>{s}</Tag>,
                    },
                    {
                      title: 'Tasks',
                      render: (_, a) =>
                        Object.entries(a.TaskStates ?? {})
                          .map(([n, t]) => `${n}:${t.State}${t.Failed ? '✗' : ''}${t.Restarts ? `↻${t.Restarts}` : ''}`)
                          .join('  ') || '-',
                    },
                    { title: 'Desired', dataIndex: 'DesiredStatus' },
                    { title: 'Created', dataIndex: 'CreateTime', render: (t: number) => new Date(t / 1e6).toLocaleString() },
                  ]}
                />
              ),
            },
            {
              key: 'deployments',
              label: 'Deployments',
              children: (
                <Table<Deployment>
                  rowKey="ID"
                  size="small"
                  loading={deployments.isLoading}
                  dataSource={deployments.data ?? []}
                  pagination={{ pageSize: 10 }}
                  columns={[
                    { title: 'ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
                    { title: 'Status', dataIndex: 'Status', render: (s: string) => <Tag color={statusColor(s)}>{s}</Tag> },
                    { title: 'Version', dataIndex: 'JobVersion' },
                    { title: 'Progress', render: (_, d) => d.Progress ? `${d.Progress.Running ?? 0}/${(d.Progress.Starting ?? 0) + (d.Progress.Running ?? 0) + (d.Progress.Complete ?? 0) + (d.Progress.Failed ?? 0)} running` : '-' },
                    { title: 'Description', dataIndex: 'StatusDescription', ellipsis: true },
                    { title: 'Created', dataIndex: 'CreateTime', render: (t?: number) => t ? new Date(t / 1e6).toLocaleString() : '-' },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>

      {/* Instance detail: full service view */}
      <Modal
        title={openAlloc ? `Instance ${openAlloc.ID.slice(0, 8)} — ${openAlloc.TaskGroup}` : ''}
        open={!!openAlloc}
        onCancel={() => setOpenAlloc(null)}
        footer={null}
        width={1100}
        destroyOnHidden
      >
        {openAlloc && clusterId && <AllocServiceView clusterId={clusterId} allocId={openAlloc.ID} />}
      </Modal>

      {/* Raw JSON for programmatic use / debugging */}
      <Drawer
        title={`Raw spec — ${j.ID}`}
        open={rawOpen}
        onClose={() => setRawOpen(false)}
        width={720}
      >
        <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto', fontSize: 12 }}>
          {JSON.stringify(j, null, 2)}
        </pre>
      </Drawer>

      <Modal title={`Scale ${id}`} open={scaleOpen} onCancel={() => setScaleOpen(false)}
        onOk={() => scale.mutate(scaleCount)} confirmLoading={scale.isPending}>
        <p>New count for the job's task group(s):</p>
        <InputNumber min={0} value={scaleCount} onChange={(v) => setScaleCount(v ?? 0)} />
      </Modal>
      <Modal title={`Dispatch ${id}`} open={dispatchOpen} onCancel={() => setDispatchOpen(false)}
        onOk={() => dispatch.mutate()} confirmLoading={dispatch.isPending}>
        <p>Dispatch a new instance of this (parameterized) job. Optional meta JSON object:</p>
        <Input.TextArea rows={4} value={dispatchMeta} onChange={(e) => setDispatchMeta(e.target.value)} />
      </Modal>
    </div>
  )
}
