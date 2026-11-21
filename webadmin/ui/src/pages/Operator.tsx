import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Popconfirm, Tabs, Tag, Typography, message } from 'antd'
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'

function JsonCard({ title, data, isLoading, isError, error }: {
  title: string
  data: unknown
  isLoading: boolean
  isError: boolean
  error: unknown
}) {
  return (
    <Card size="small" title={title} style={{ marginBottom: 12 }}>
      {isError ? (
        <Typography.Text type="warning">
          {error instanceof Error ? error.message : 'request failed'} (may be Enterprise-only)
        </Typography.Text>
      ) : (
        <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto', maxHeight: 320, fontSize: 12 }}>
          {isLoading ? 'loading…' : JSON.stringify(data ?? {}, null, 2)}
        </pre>
      )}
    </Card>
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

  const refresh = () => {
    ;[autopilotHealth, autopilotConfig, raftConfig, schedulerConfig, utilization, keyring, peers]
      .forEach((x) => x.refetch())
  }

  if (!clusterId) return <Card>Select a cluster first.</Card>

  return (
    <div className="page">
      <Card
        title="Operator"
        extra={
          <span>
            <Button
              size="small"
              icon={<DownloadOutlined />}
              loading={snapshot.isPending}
              onClick={() => snapshot.mutate()}
              style={{ marginRight: 8 }}
            >
              Download Snapshot
            </Button>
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
                    <Popconfirm
                      title={autopilotEnabled ? 'Disable autopilot?' : 'Enable autopilot?'}
                      onConfirm={() => autopilot.mutate(!autopilotEnabled)}
                    >
                      <Button size="small" loading={autopilot.isPending}>
                        {autopilotEnabled ? 'Disable' : 'Enable'}
                      </Button>
                    </Popconfirm>
                  </div>
                  <JsonCard title="Health" {...autopilotHealth} />
                  <JsonCard title="Configuration" {...autopilotConfig} />
                </>
              ),
            },
            {
              key: 'raft',
              label: 'Raft',
              children: (
                <>
                  <JsonCard title="Configuration" {...raftConfig} />
                  <JsonCard title="Peers" {...peers} />
                </>
              ),
            },
            {
              key: 'scheduler',
              label: 'Scheduler',
              children: <JsonCard title="Configuration" {...schedulerConfig} />,
            },
            {
              key: 'utilization',
              label: 'Utilization',
              children: <JsonCard title="Cluster Utilization" {...utilization} />,
            },
            {
              key: 'keyring',
              label: 'Keyring',
              children: <JsonCard title="Keys" {...keyring} />,
            },
          ]}
        />
      </Card>
    </div>
  )
}
