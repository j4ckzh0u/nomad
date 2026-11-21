import { useQuery } from '@tanstack/react-query'
import { Button, Card, Tabs, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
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

  const refresh = () => {
    ;[autopilotHealth, autopilotConfig, raftConfig, schedulerConfig, utilization, keyring, peers]
      .forEach((x) => x.refetch())
  }

  if (!clusterId) return <Card>Select a cluster first.</Card>

  return (
    <div className="page">
      <Card
        title="Operator"
        extra={<Button icon={<ReloadOutlined />} onClick={refresh}>Refresh</Button>}
      >
        <Tabs
          items={[
            {
              key: 'autopilot',
              label: 'Autopilot',
              children: (
                <>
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
