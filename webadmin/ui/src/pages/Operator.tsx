import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert, Button, Card, Col, Modal, Popconfirm, Progress, Row, Table, Tabs, Tag, Typography, message,
} from 'antd'
import { DownloadOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons'
import { useRef, useState } from 'react'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { ScalarDescriptions } from '../components/ScalarDescriptions'

interface AutopilotServer {
  ID?: string
  Name?: string
  Address?: string
  SerfStatus?: string
  Version?: string
  Leader?: boolean
  LastTerm?: number
  LastIndex?: number
  Healthy?: boolean
  Voter?: boolean
  LastContact?: string
  StableSince?: string
}
interface AutopilotHealth {
  Healthy?: boolean
  FailureTolerance?: number
  Leader?: string
  Servers?: AutopilotServer[]
  Voters?: string[]
}

interface KeyringKey {
  Name?: string
  CreateIndex?: number
  ModifyIndex?: number
  [k: string]: unknown
}

interface UtilNode {
  Name?: string
  NodeID?: string
  NodePool?: string
  Cpu?: { CpuShares?: number; ReservedCores?: number; AllocatableCores?: number[] }
  Memory?: { MemoryMB?: number; ReservedMemoryMB?: number }
  Disk?: { DiskMB?: number; UsedMB?: number }
  HostVolumes?: unknown
  Allocated?: { Cpu?: { CpuShares?: number }; Memory?: { MemoryMB?: number }; Disk?: { DiskMB?: number } }
  Reserved?: { Cpu?: { CpuShares?: number }; Memory?: { MemoryMB?: number }; Disk?: { DiskMB?: number } }
}
interface Utilization {
  NodePoolSummaries?: {
    NodePool?: string
    Allocated?: { Cpu?: { CpuShares?: number }; Memory?: { MemoryMB?: number }; Disk?: { DiskMB?: number } }
    Reserved?: { Cpu?: { CpuShares?: number }; Memory?: { MemoryMB?: number }; Disk?: { DiskMB?: number } }
    Usage?: { Cpu?: { CpuShares?: number }; Memory?: { MemoryMB?: number }; Disk?: { DiskMB?: number } }
    Nodes?: UtilNode[]
  }[]
}

function pct(used?: number, total?: number) {
  if (!used || !total) return 0
  return Math.min(100, Math.round((used / total) * 100))
}

function UsageBar({ used, total, suffix }: { used?: number; total?: number; suffix: string }) {
  return (
    <div style={{ minWidth: 140 }}>
      <Progress percent={pct(used, total)} size="small" format={() => `${used ?? 0}/${total ?? 0} ${suffix}`} />
    </div>
  )
}

export default function OperatorPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()

  const q = (key: string, path: string) =>
    useQuery({
      queryKey: [key, clusterId],
      queryFn: () => api.proxy<unknown>(clusterId!, path),
      enabled: !!clusterId,
      retry: false,
    })

  const autopilotHealth = q('op-autopilot-health', '/operator/autopilot/health')
  const autopilotConfig = q('op-autopilot-config', '/operator/autopilot/configuration')
  const raftConfig = q('op-raft-config', '/operator/raft/configuration')
  const schedulerConfig = q('op-scheduler-config', '/operator/scheduler/configuration')
  const utilization = q('op-utilization', '/operator/utilization')
  const keyring = q('op-keyring', '/operator/keyring/keys')
  const peers = q('op-peers', '/status/peers')

  const autopilot = useMutation({
    mutationFn: (enabled: boolean) => {
      const cfg = (autopilotConfig.data ?? {}) as Record<string, unknown>
      return api.proxySend(clusterId!, '/operator/autopilot/configuration', 'POST', { ...cfg, Enabled: enabled })
    },
    onSuccess: (_d, enabled) => {
      message.success(`autopilot ${enabled ? 'enabled' : 'disabled'}`)
      qc.invalidateQueries({ queryKey: ['op-autopilot-config', clusterId] })
      qc.invalidateQueries({ queryKey: ['op-autopilot-health', clusterId] })
    },
    onError: (e) => message.error(e.message),
  })
  const autopilotEnabled = !!(autopilotConfig.data as { Enabled?: boolean } | undefined)?.Enabled

  const snapshot = useMutation({
    mutationFn: async () => {
      const res = await api.proxyFetch(clusterId!, '/operator/snapshot?region=global')
      if (!res.ok) throw new Error(`snapshot failed: HTTP ${res.status}`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `nomad-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.snap`
      a.click()
      URL.revokeObjectURL(url)
    },
    onSuccess: () => message.success('snapshot downloaded'),
    onError: (e) => message.error(e.message),
  })

  const fileRef = useRef<HTMLInputElement>(null)
  const [restoreFile, setRestoreFile] = useState<File | null>(null)

  const restore = useMutation({
    mutationFn: (file: File) =>
      api.proxyUpload(clusterId!, '/operator/snapshot?region=global', 'PUT', file),
    onSuccess: () => {
      message.success('snapshot restore completed')
      setRestoreFile(null)
    },
    onError: (e) => message.error(`restore failed: ${e.message}`),
  })

  const refresh = () => {
    ;[autopilotHealth, autopilotConfig, raftConfig, schedulerConfig, utilization, keyring, peers]
      .forEach((x) => x.refetch())
  }

  if (!clusterId) return <Card>Select a cluster first.</Card>

  const health = autopilotHealth.data as AutopilotHealth | undefined
  const servers = health?.Servers ?? []
  const util = utilization.data as Utilization | undefined
  const keyringKeys = Array.isArray(keyring.data) ? (keyring.data as KeyringKey[]) : []
  const peerList = Array.isArray(peers.data) ? (peers.data as string[]) : []

  return (
    <div className="page">
      <Card
        title="Operator"
        extra={
          <span>
            <Button size="small" icon={<DownloadOutlined />} loading={snapshot.isPending}
              onClick={() => snapshot.mutate()} style={{ marginRight: 8 }}>
              Download Snapshot
            </Button>
            <Button size="small" danger icon={<UploadOutlined />} onClick={() => fileRef.current?.click()} style={{ marginRight: 8 }}>
              Restore Snapshot
            </Button>
            <input ref={fileRef} type="file" accept=".snap" style={{ display: 'none' }}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) setRestoreFile(f); e.target.value = '' }} />
            <Button icon={<ReloadOutlined />} onClick={refresh}>Refresh</Button>
          </span>
        }
      >
        <Tabs
          items={[
            {
              key: 'autopilot',
              label: 'Autopilot',
              children: (
                <>
                  <div style={{ marginBottom: 12 }}>
                    <Tag color={autopilotEnabled ? 'green' : 'default'}>
                      autopilot {autopilotEnabled ? 'enabled' : 'disabled'}
                    </Tag>
                    {health?.Healthy != null && (
                      <Tag color={health.Healthy ? 'green' : 'red'}>health: {health.Healthy ? 'healthy' : 'unhealthy'}</Tag>
                    )}
                    {health?.FailureTolerance != null && (
                      <Tag>failure tolerance: {health.FailureTolerance}</Tag>
                    )}
                    <Popconfirm
                      title={autopilotEnabled ? 'Disable autopilot?' : 'Enable autopilot?'}
                      onConfirm={() => autopilot.mutate(!autopilotEnabled)}
                    >
                      <Button size="small" loading={autopilot.isPending}>
                        {autopilotEnabled ? 'Disable' : 'Enable'}
                      </Button>
                    </Popconfirm>
                  </div>
                  {autopilotHealth.isError ? (
                    <Alert type="warning" showIcon message={autopilotHealth.error instanceof Error ? autopilotHealth.error.message : 'unavailable'} />
                  ) : (
                    <>
                      <Card size="small" title={`Servers (${servers.length})`} style={{ marginBottom: 12 }} loading={autopilotHealth.isLoading}>
                        <Table<AutopilotServer>
                          rowKey="ID"
                          size="small"
                          pagination={false}
                          dataSource={servers}
                          columns={[
                            { title: 'Name', dataIndex: 'Name', render: (v, s) => v || s.ID?.slice(0, 8) },
                            { title: 'Address', dataIndex: 'Address' },
                            { title: 'Serf', dataIndex: 'SerfStatus', render: (v?: string) => <Tag color={v === 'alive' ? 'green' : 'red'}>{v ?? '-'}</Tag> },
                            { title: 'Leader', dataIndex: 'Leader', render: (v?: boolean) => v ? <Tag color="gold">leader</Tag> : '-' },
                            { title: 'Voter', dataIndex: 'Voter', render: (v?: boolean) => v ? 'yes' : 'no' },
                            { title: 'Healthy', dataIndex: 'Healthy', render: (v?: boolean) => <Tag color={v ? 'green' : 'red'}>{v ? 'yes' : 'no'}</Tag> },
                            { title: 'Version', dataIndex: 'Version' },
                            { title: 'Last Contact', dataIndex: 'LastContact' },
                            { title: 'Stable Since', dataIndex: 'StableSince' },
                          ]}
                        />
                      </Card>
                      <Card size="small" title="Configuration" loading={autopilotConfig.isLoading}>
                        {autopilotConfig.isError ? (
                          <Alert type="warning" showIcon message={autopilotConfig.error instanceof Error ? autopilotConfig.error.message : 'unavailable'} />
                        ) : (
                          <ScalarDescriptions data={autopilotConfig.data} />
                        )}
                      </Card>
                    </>
                  )}
                </>
              ),
            },
            {
              key: 'raft',
              label: 'Raft',
              children: (
                <>
                  <Card size="small" title="Configuration" style={{ marginBottom: 12 }} loading={raftConfig.isLoading}>
                    {raftConfig.isError ? (
                      <Alert type="warning" showIcon message={raftConfig.error instanceof Error ? raftConfig.error.message : 'unavailable (may be Enterprise-only)'} />
                    ) : (
                      <ScalarDescriptions data={raftConfig.data} />
                    )}
                  </Card>
                  <Card size="small" title={`Peers (${peerList.length})`} loading={peers.isLoading}>
                    {peers.isError ? (
                      <Alert type="warning" showIcon message={peers.error instanceof Error ? peers.error.message : 'unavailable'} />
                    ) : (
                      <Table<string>
                        rowKey={(v) => v}
                        size="small"
                        pagination={false}
                        dataSource={peerList}
                        columns={[{ title: 'Raft peer address', render: (_: unknown, v: string) => v }]}
                      />
                    )}
                  </Card>
                </>
              ),
            },
            {
              key: 'scheduler',
              label: 'Scheduler',
              children: (
                <Card size="small" title="Configuration" loading={schedulerConfig.isLoading}>
                  {schedulerConfig.isError ? (
                    <Alert type="warning" showIcon message={schedulerConfig.error instanceof Error ? schedulerConfig.error.message : 'unavailable (may be Enterprise-only)'} />
                  ) : (
                    <ScalarDescriptions data={schedulerConfig.data} />
                  )}
                </Card>
              ),
            },
            {
              key: 'utilization',
              label: 'Utilization',
              children: utilization.isError ? (
                <Alert type="warning" showIcon message={utilization.error instanceof Error ? utilization.error.message : 'unavailable'} />
              ) : (
                <Row gutter={16}>
                  {(util?.NodePoolSummaries ?? []).map((pool) => (
                    <Col span={12} key={pool.NodePool ?? 'default'} style={{ marginBottom: 16 }}>
                      <Card size="small" title={`Node pool: ${pool.NodePool ?? 'default'}`} loading={utilization.isLoading}>
                        <Table<UtilNode>
                          rowKey={(n) => n.NodeID ?? n.Name ?? ''}
                          size="small"
                          pagination={false}
                          dataSource={pool.Nodes ?? []}
                          columns={[
                            { title: 'Node', render: (_, n) => n.Name || n.NodeID?.slice(0, 8) },
                            { title: 'CPU', width: 170, render: (_, n) => <UsageBar used={n.Allocated?.Cpu?.CpuShares} total={n.Cpu?.CpuShares} suffix="MHz" /> },
                            { title: 'Memory', width: 170, render: (_, n) => <UsageBar used={n.Allocated?.Memory?.MemoryMB} total={n.Memory?.MemoryMB} suffix="MB" /> },
                            { title: 'Disk', width: 170, render: (_, n) => <UsageBar used={n.Allocated?.Disk?.DiskMB ?? n.Disk?.UsedMB} total={n.Disk?.DiskMB} suffix="MB" /> },
                          ]}
                        />
                        {pool.Usage && (
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            Pool usage — CPU {pool.Usage.Cpu?.CpuShares ?? 0} MHz · Mem {pool.Usage.Memory?.MemoryMB ?? 0} MB · Disk {pool.Usage.Disk?.DiskMB ?? 0} MB
                          </Typography.Text>
                        )}
                      </Card>
                    </Col>
                  ))}
                  {util && (util.NodePoolSummaries ?? []).length === 0 && !utilization.isLoading && (
                    <Col span={24}><Card size="small"><Typography.Text type="secondary">No utilization data.</Typography.Text></Card></Col>
                  )}
                </Row>
              ),
            },
            {
              key: 'keyring',
              label: 'Keyring',
              children: (
                <Card size="small" title={`Keys (${keyringKeys.length})`} loading={keyring.isLoading}>
                  {keyring.isError ? (
                    <Alert type="warning" showIcon message={keyring.error instanceof Error ? keyring.error.message : 'unavailable (may be Enterprise-only)'} />
                  ) : keyringKeys.length === 0 ? (
                    <Typography.Text type="secondary">No keys.</Typography.Text>
                  ) : (
                    <Table<KeyringKey>
                      rowKey={(k) => k.Name ?? JSON.stringify(k)}
                      size="small"
                      pagination={false}
                      dataSource={keyringKeys}
                      columns={[
                        { title: 'Name', dataIndex: 'Name', render: (v) => v ?? '-' },
                        ...Object.keys(keyringKeys[0] ?? {})
                          .filter((k) => !['Name', 'CreateIndex', 'ModifyIndex'].includes(k) && typeof keyringKeys[0][k] !== 'object')
                          .slice(0, 4)
                          .map((k) => ({ title: k, dataIndex: k as keyof KeyringKey, render: (v: unknown) => String(v ?? '-') })),
                        { title: 'CreateIndex', dataIndex: 'CreateIndex' },
                        { title: 'ModifyIndex', dataIndex: 'ModifyIndex' },
                      ]}
                    />
                  )}
                </Card>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="Restore cluster snapshot?"
        open={!!restoreFile}
        onCancel={() => setRestoreFile(null)}
        onOk={() => restoreFile && restore.mutate(restoreFile)}
        okText="Restore"
        okButtonProps={{ danger: true, loading: restore.isPending }}
        cancelButtonProps={{ disabled: restore.isPending }}
      >
        <Typography.Paragraph type="danger">
          This will <strong>overwrite</strong> the cluster's state (jobs, namespaces, quotas,
          variables, ACL policies) with the contents of the snapshot. Running allocations are
          not restored. This operation is disruptive — make sure you have a current snapshot
          before proceeding.
        </Typography.Paragraph>
        <Typography.Text>File: {restoreFile?.name} ({restoreFile ? Math.ceil(restoreFile.size / 1024) : 0} KB)</Typography.Text>
      </Modal>
    </div>
  )
}
