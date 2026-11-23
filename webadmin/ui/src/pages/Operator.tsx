import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert, Button, Card, Col, Modal, Popconfirm, Progress, Row, Table, Tabs, Tag, Typography, message,
} from 'antd'
import { DownloadOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons'
import { useRef, useState } from 'react'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'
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
  const { t } = useI18n()
  const can = useCan()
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
      message.success(t(enabled ? 'op.apOn' : 'op.apOff'))
      qc.invalidateQueries({ queryKey: ['op-autopilot-config', clusterId] })
      qc.invalidateQueries({ queryKey: ['op-autopilot-health', clusterId] })
    },
    onError: (e) => message.error(e.message),
  })
  const autopilotEnabled = !!(autopilotConfig.data as { Enabled?: boolean } | undefined)?.Enabled

  const snapshot = useMutation({
    mutationFn: async () => {
      const res = await api.proxyFetch(clusterId!, '/operator/snapshot?region=global')
      if (!res.ok) throw new Error(t('op.snapFail').replace('{code}', String(res.status)))
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `nomad-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.snap`
      a.click()
      URL.revokeObjectURL(url)
    },
    onSuccess: () => message.success(t('op.snapDown')),
    onError: (e) => message.error(e.message),
  })

  const fileRef = useRef<HTMLInputElement>(null)
  const [restoreFile, setRestoreFile] = useState<File | null>(null)

  const restore = useMutation({
    mutationFn: (file: File) =>
      api.proxyUpload(clusterId!, '/operator/snapshot?region=global', 'PUT', file),
    onSuccess: () => {
      message.success(t('op.restoreDone'))
      setRestoreFile(null)
    },
    onError: (e) => message.error(t('op.restoreFail').replace('{err}', e.message)),
  })

  const refresh = () => {
    ;[autopilotHealth, autopilotConfig, raftConfig, schedulerConfig, utilization, keyring, peers]
      .forEach((x) => x.refetch())
  }

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  const health = autopilotHealth.data as AutopilotHealth | undefined
  const servers = health?.Servers ?? []
  const util = utilization.data as Utilization | undefined
  const keyringKeys = Array.isArray(keyring.data) ? (keyring.data as KeyringKey[]) : []
  const peerList = Array.isArray(peers.data) ? (peers.data as string[]) : []

  return (
    <div className="page">
      <Card
        title={t('op.title')}
        extra={
          <span>
            <Button size="small" icon={<DownloadOutlined />} loading={snapshot.isPending}
              onClick={() => snapshot.mutate()} style={{ marginRight: 8 }}>
              {t('op.downloadSnap')}
            </Button>
            {can('cluster', 'write') && (
            <Button size="small" danger icon={<UploadOutlined />} onClick={() => fileRef.current?.click()} style={{ marginRight: 8 }}>
              {t('op.restoreSnap')}
            </Button>
            )}
            <input ref={fileRef} type="file" accept=".snap" style={{ display: 'none' }}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) setRestoreFile(f); e.target.value = '' }} />
            <Button icon={<ReloadOutlined />} onClick={refresh}>{t('common.refresh')}</Button>
          </span>
        }
      >
        <Tabs
          items={[
            {
              key: 'autopilot',
              label: t('op.tabAutopilot'),
              children: (
                <>
                  <div style={{ marginBottom: 12 }}>
                    <Tag color={autopilotEnabled ? 'green' : 'default'}>
                      {t(autopilotEnabled ? 'op.apOn' : 'op.apOff')}
                    </Tag>
                    {health?.Healthy != null && (
                      <Tag color={health.Healthy ? 'green' : 'red'}>{t('op.healthTag').replace('{v}', t(health.Healthy ? 'op.healthy' : 'op.unhealthy'))}</Tag>
                    )}
                    {health?.FailureTolerance != null && (
                      <Tag>{t('op.failTol').replace('{n}', String(health.FailureTolerance))}</Tag>
                    )}
                    {can('cluster', 'write') && (
                    <Popconfirm
                      title={t(autopilotEnabled ? 'op.disableQ' : 'op.enableQ')}
                      onConfirm={() => autopilot.mutate(!autopilotEnabled)}
                    >
                      <Button size="small" loading={autopilot.isPending}>
                        {t(autopilotEnabled ? 'nodes.disable' : 'nodes.enable')}
                      </Button>
                    </Popconfirm>
                    )}
                  </div>
                  {autopilotHealth.isError ? (
                    <Alert type="warning" showIcon message={autopilotHealth.error instanceof Error ? autopilotHealth.error.message : t('op.unavailable')} />
                  ) : (
                    <>
                      <Card size="small" title={t('op.servers').replace('{n}', String(servers.length))} style={{ marginBottom: 12 }} loading={autopilotHealth.isLoading}>
                        <Table<AutopilotServer>
                          rowKey="ID"
                          size="small"
                          pagination={false}
                          dataSource={servers}
                          columns={[
                            { title: t('col.name'), dataIndex: 'Name', render: (v, s) => v || s.ID?.slice(0, 8) },
                            { title: t('col.address'), dataIndex: 'Address' },
                            { title: 'Serf', dataIndex: 'SerfStatus', render: (v?: string) => <Tag color={v === 'alive' ? 'green' : 'red'}>{v ?? '-'}</Tag> },
                            { title: t('op.leader'), dataIndex: 'Leader', render: (v?: boolean) => v ? <Tag color="gold">{t('op.leader')}</Tag> : '-' },
                            { title: t('op.voter'), dataIndex: 'Voter', render: (v?: boolean) => (v ? t('clusters.yes') : t('clusters.no')) },
                            { title: t('op.healthyCol'), dataIndex: 'Healthy', render: (v?: boolean) => <Tag color={v ? 'green' : 'red'}>{v ? t('clusters.yes') : t('clusters.no')}</Tag> },
                            { title: t('col.version'), dataIndex: 'Version' },
                            { title: t('op.lastContact'), dataIndex: 'LastContact' },
                            { title: t('op.stableSince'), dataIndex: 'StableSince' },
                          ]}
                        />
                      </Card>
                      <Card size="small" title={t('op.config')} loading={autopilotConfig.isLoading}>
                        {autopilotConfig.isError ? (
                          <Alert type="warning" showIcon message={autopilotConfig.error instanceof Error ? autopilotConfig.error.message : t('op.unavailable')} />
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
              label: t('op.tabRaft'),
              children: (
                <>
                  <Card size="small" title={t('op.config')} style={{ marginBottom: 12 }} loading={raftConfig.isLoading}>
                    {raftConfig.isError ? (
                      <Alert type="warning" showIcon message={raftConfig.error instanceof Error ? raftConfig.error.message : t('op.unavailEnt')} />
                    ) : (
                      <ScalarDescriptions data={raftConfig.data} />
                    )}
                  </Card>
                  <Card size="small" title={t('op.peers').replace('{n}', String(peerList.length))} loading={peers.isLoading}>
                    {peers.isError ? (
                      <Alert type="warning" showIcon message={peers.error instanceof Error ? peers.error.message : t('op.unavailable')} />
                    ) : (
                      <Table<string>
                        rowKey={(v) => v}
                        size="small"
                        pagination={false}
                        dataSource={peerList}
                        columns={[{ title: t('op.peerAddr'), render: (_: unknown, v: string) => v }]}
                      />
                    )}
                  </Card>
                </>
              ),
            },
            {
              key: 'scheduler',
              label: t('op.tabScheduler'),
              children: (
                <Card size="small" title={t('op.config')} loading={schedulerConfig.isLoading}>
                  {schedulerConfig.isError ? (
                    <Alert type="warning" showIcon message={schedulerConfig.error instanceof Error ? schedulerConfig.error.message : t('op.unavailEnt')} />
                  ) : (
                    <ScalarDescriptions data={schedulerConfig.data} />
                  )}
                </Card>
              ),
            },
            {
              key: 'utilization',
              label: t('op.tabUtil'),
              children: utilization.isError ? (
                <Alert type="warning" showIcon message={utilization.error instanceof Error ? utilization.error.message : t('op.unavailable')} />
              ) : (
                <Row gutter={16}>
                  {(util?.NodePoolSummaries ?? []).map((pool) => (
                    <Col span={12} key={pool.NodePool ?? 'default'} style={{ marginBottom: 16 }}>
                      <Card size="small" title={t('op.nodePool').replace('{name}', pool.NodePool ?? 'default')} loading={utilization.isLoading}>
                        <Table<UtilNode>
                          rowKey={(n) => n.NodeID ?? n.Name ?? ''}
                          size="small"
                          pagination={false}
                          dataSource={pool.Nodes ?? []}
                          columns={[
                            { title: t('col.node'), render: (_, n) => n.Name || n.NodeID?.slice(0, 8) },
                            { title: 'CPU', width: 170, render: (_, n) => <UsageBar used={n.Allocated?.Cpu?.CpuShares} total={n.Cpu?.CpuShares} suffix="MHz" /> },
                            { title: t('op.memory'), width: 170, render: (_, n) => <UsageBar used={n.Allocated?.Memory?.MemoryMB} total={n.Memory?.MemoryMB} suffix="MB" /> },
                            { title: t('op.disk'), width: 170, render: (_, n) => <UsageBar used={n.Allocated?.Disk?.DiskMB ?? n.Disk?.UsedMB} total={n.Disk?.DiskMB} suffix="MB" /> },
                          ]}
                        />
                        {pool.Usage && (
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {t('op.poolUsage').replace('{cpu}', String(pool.Usage.Cpu?.CpuShares ?? 0)).replace('{mem}', String(pool.Usage.Memory?.MemoryMB ?? 0)).replace('{disk}', String(pool.Usage.Disk?.DiskMB ?? 0))}
                          </Typography.Text>
                        )}
                      </Card>
                    </Col>
                  ))}
                  {util && (util.NodePoolSummaries ?? []).length === 0 && !utilization.isLoading && (
                    <Col span={24}><Card size="small"><Typography.Text type="secondary">{t('op.noUtil')}</Typography.Text></Card></Col>
                  )}
                </Row>
              ),
            },
            {
              key: 'keyring',
              label: t('op.tabKeyring'),
              children: (
                <Card size="small" title={t('op.keys').replace('{n}', String(keyringKeys.length))} loading={keyring.isLoading}>
                  {keyring.isError ? (
                    <Alert type="warning" showIcon message={keyring.error instanceof Error ? keyring.error.message : t('op.unavailEnt')} />
                  ) : keyringKeys.length === 0 ? (
                    <Typography.Text type="secondary">{t('op.noKeys')}</Typography.Text>
                  ) : (
                    <Table<KeyringKey>
                      rowKey={(k) => k.Name ?? JSON.stringify(k)}
                      size="small"
                      pagination={false}
                      dataSource={keyringKeys}
                      columns={[
                        { title: t('col.name'), dataIndex: 'Name', render: (v) => v ?? '-' },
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
        title={t('op.restoreTitle')}
        open={!!restoreFile}
        onCancel={() => setRestoreFile(null)}
        onOk={() => restoreFile && restore.mutate(restoreFile)}
        okText={t('op.restore')}
        okButtonProps={{ danger: true, loading: restore.isPending }}
        cancelButtonProps={{ disabled: restore.isPending }}
      >
        <Typography.Paragraph type="danger">
          {t('op.restoreWarn')}
        </Typography.Paragraph>
        <Typography.Text>{t('op.fileInfo').replace('{name}', restoreFile?.name ?? '').replace('{size}', String(restoreFile ? Math.ceil(restoreFile.size / 1024) : 0))}</Typography.Text>
      </Modal>
    </div>
  )
}
