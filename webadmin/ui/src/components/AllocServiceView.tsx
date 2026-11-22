import { useQuery } from '@tanstack/react-query'
import { Alert, Card, Col, Descriptions, Progress, Row, Table, Tabs, Tag, Typography } from 'antd'
import { api } from '../api/client'
import { LogsPanel, FilesPanel } from './AllocPanels'
import ExecTerminal from '../pages/ExecTerminal'

interface PortMap {
  label: string
  ip: string
  port: number
}

interface AllocDetail {
  ID: string
  JobID: string
  Namespace: string
  NodeID: string
  NodeName: string
  TaskGroup: string
  ClientStatus: string
  DesiredStatus: string
  CreateTime: number
  ModifyTime: number
  Job?: { Priority?: number; Type?: string; Region?: string }
  AllocatedResources?: {
    Shared?: {
      Networks?: {
        IP?: string
        ReservedPorts?: { Label?: string; Value?: number; HostNetwork?: string }[]
        DynamicPorts?: { Label?: string; Value?: number; HostIP?: string; To?: number }[]
      }[]
    }
    Tasks?: Record<string, {
      Cpu?: { CpuShares?: number }
      Memory?: { MemoryMB?: number; MemoryMaxMB?: number }
    }>
  }
  TaskStates?: Record<string, {
    State?: string
    Failed?: boolean
    Restarts?: number
    StartedAt?: string
    Events?: { Type?: string; DisplayMessage?: string; Time?: string }[]
  }>
}

interface AllocStats {
  Timestamp?: number
  ResourceUsage?: {
    CpuStats?: { Percent?: number; Measured?: unknown }
    MemoryStats?: { Usage?: number; Measured?: unknown }
  }
}

interface NodeDetail {
  Name?: string
  Datacenter?: string
  Status?: string
  Attributes?: Record<string, string>
}

function collectEndpoints(a: AllocDetail): PortMap[] {
  const nets = a.AllocatedResources?.Shared?.Networks ?? []
  const out: PortMap[] = []
  for (const n of nets) {
    for (const p of n.ReservedPorts ?? []) {
      if (p.Value) out.push({ label: p.Label || 'port', ip: n.IP || '', port: p.Value })
    }
    for (const p of n.DynamicPorts ?? []) {
      if (p.Value) out.push({ label: p.Label || 'port', ip: p.HostIP || n.IP || '', port: p.Value })
    }
  }
  return out
}

function OverviewPanel({ clusterId, allocId }: { clusterId: string; allocId: string }) {
  const alloc = useQuery({
    queryKey: ['alloc-detail', clusterId, allocId],
    queryFn: () => api.proxy<AllocDetail>(clusterId, `/allocation/${allocId}`),
    refetchInterval: 15_000,
  })
  const stats = useQuery({
    queryKey: ['alloc-stats', clusterId, allocId],
    queryFn: () => api.proxy<AllocStats>(clusterId, `/client/allocation/${allocId}/stats`),
    refetchInterval: 10_000,
    retry: false,
  })
  const nodeId = alloc.data?.NodeID ?? ''
  const node = useQuery({
    queryKey: ['node', clusterId, nodeId],
    queryFn: () => api.proxy<NodeDetail>(clusterId, `/node/${nodeId}`),
    enabled: !!nodeId,
    staleTime: 60_000,
  })

  if (alloc.isLoading) return <Card loading size="small" />
  if (alloc.isError || !alloc.data) {
    return <Alert type="error" message={alloc.error instanceof Error ? alloc.error.message : 'failed to load allocation'} />
  }
  const a = alloc.data
  const endpoints = collectEndpoints(a)
  const nodeIp =
    node.data?.Attributes?.['unique.advertise.address']?.split(':')[0] ||
    node.data?.Attributes?.['unique.network.ip-address'] || ''

  // Reserved resources across tasks.
  let cpuShares = 0
  let memMB = 0
  let memMaxMB = 0
  for (const t of Object.values(a.AllocatedResources?.Tasks ?? {})) {
    cpuShares += t.Cpu?.CpuShares ?? 0
    memMB += t.Memory?.MemoryMB ?? 0
    memMaxMB += t.Memory?.MemoryMaxMB ?? 0
  }

  const cpuPct = stats.data?.ResourceUsage?.CpuStats?.Percent ?? null
  const memBytes = stats.data?.ResourceUsage?.MemoryStats?.Usage ?? null
  const cpuMeasured = stats.data?.ResourceUsage?.CpuStats?.Measured != null
  const memMeasured = stats.data?.ResourceUsage?.MemoryStats?.Measured != null

  const taskRows = Object.entries(a.TaskStates ?? {}).map(([name, ts]) => ({
    key: name,
    task: name,
    state: ts.State,
    restarts: ts.Restarts ?? 0,
    started: ts.StartedAt ? new Date(ts.StartedAt).toLocaleString() : '-',
    lastEvent: ts.Events?.length ? ts.Events[ts.Events.length - 1].DisplayMessage : '-',
  }))

  return (
    <div>
      <Row gutter={16}>
        <Col span={12}>
          <Card size="small" title="Deployment" style={{ marginBottom: 16 }}>
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="Job">{a.JobID}</Descriptions.Item>
              <Descriptions.Item label="Namespace / Type">
                {a.Namespace} / {a.Job?.Type ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Task Group">{a.TaskGroup}</Descriptions.Item>
              <Descriptions.Item label="Node">
                {node.data?.Name ?? a.NodeName ?? a.NodeID.slice(0, 8)}{' '}
                <Typography.Text type="secondary" code>{a.NodeID.slice(0, 8)}</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="Node IP">{nodeIp || '-'}</Descriptions.Item>
              <Descriptions.Item label="Datacenter">{node.data?.Datacenter ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Node status">
                <Tag color={node.data?.Status === 'ready' ? 'green' : 'default'}>{node.data?.Status ?? '-'}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Created">
                {new Date(a.CreateTime > 1e15 ? a.CreateTime / 1e6 : a.CreateTime * 1000).toLocaleString()}
              </Descriptions.Item>
              <Descriptions.Item label="Status">
                <Tag color={a.ClientStatus === 'running' ? 'green' : a.ClientStatus === 'pending' ? 'orange' : 'red'}>
                  {a.ClientStatus}
                </Tag>{' '}
                <Typography.Text type="secondary">desired: {a.DesiredStatus}</Typography.Text>
              </Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>
        <Col span={12}>
          <Card size="small" title="Network Endpoints" style={{ marginBottom: 16 }}>
            {endpoints.length === 0 ? (
              <Typography.Text type="secondary">
                No ports allocated. Add a <code>network &#123; port ... &#125;</code> block to the job
                to expose endpoints.
              </Typography.Text>
            ) : (
              <Table<PortMap>
                rowKey={(r) => `${r.label}-${r.port}`}
                size="small"
                pagination={false}
                dataSource={endpoints}
                columns={[
                  { title: 'Label', dataIndex: 'label' },
                  { title: 'IP', dataIndex: 'ip', render: (v: string) => v || '-' },
                  { title: 'Port', dataIndex: 'port' },
                  {
                    title: 'URL',
                    render: (_, r) => {
                      const host = r.ip || nodeIp
                      if (!host) return '-'
                      return (
                        <a href={`http://${host}:${r.port}`} target="_blank" rel="noreferrer">
                          http://{host}:{r.port}
                        </a>
                      )
                    },
                  },
                ]}
              />
            )}
          </Card>

          <Card size="small" title="Resources" style={{ marginBottom: 16 }}>
            <Descriptions size="small" column={2}>
              <Descriptions.Item label="Reserved CPU">{cpuShares} MHz</Descriptions.Item>
              <Descriptions.Item label="Reserved Mem">{memMB} MB{memMaxMB ? ` (max ${memMaxMB})` : ''}</Descriptions.Item>
            </Descriptions>
            <div style={{ marginTop: 12 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>Live usage (10s poll)</Typography.Text>
              <Row gutter={16} style={{ marginTop: 8 }}>
                <Col span={12}>
                  <Typography.Text style={{ fontSize: 12 }}>CPU</Typography.Text>
                  {cpuMeasured && cpuPct != null ? (
                    <Progress percent={Math.min(100, cpuPct)} size="small" />
                  ) : (
                    <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                      not reported (raw_exec has no cgroup metrics)
                    </Typography.Text>
                  )}
                </Col>
                <Col span={12}>
                  <Typography.Text style={{ fontSize: 12 }}>Memory</Typography.Text>
                  {memMeasured && memBytes != null ? (
                    <Typography.Text>{(memBytes / 1048576).toFixed(1)} MB</Typography.Text>
                  ) : (
                    <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                      not reported (raw_exec has no cgroup metrics)
                    </Typography.Text>
                  )}
                </Col>
              </Row>
            </div>
          </Card>
        </Col>
      </Row>

      <Card size="small" title="Tasks" style={{ marginBottom: 16 }}>
        <Table
          rowKey="task"
          size="small"
          pagination={false}
          dataSource={taskRows}
          columns={[
            { title: 'Task', dataIndex: 'task' },
            { title: 'State', dataIndex: 'state', render: (s?: string) => <Tag>{s ?? '-'}</Tag> },
            { title: 'Restarts', dataIndex: 'restarts' },
            { title: 'Started', dataIndex: 'started' },
            { title: 'Last event', dataIndex: 'lastEvent', ellipsis: true },
          ]}
        />
      </Card>
    </div>
  )
}

export default function AllocServiceView({ clusterId, allocId }: { clusterId: string; allocId: string }) {
  return (
    <Tabs
      items={[
        { key: 'overview', label: 'Overview', children: <OverviewPanel clusterId={clusterId} allocId={allocId} /> },
        { key: 'logs', label: 'Logs', children: <LogsPanel clusterId={clusterId} allocId={allocId} /> },
        { key: 'files', label: 'Files', children: <FilesPanel clusterId={clusterId} allocId={allocId} /> },
        { key: 'exec', label: 'Exec', children: <ExecTerminal clusterId={clusterId} allocId={allocId} /> },
      ]}
    />
  )
}
