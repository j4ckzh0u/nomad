import { useQuery } from '@tanstack/react-query'
import { Button, Card, Drawer, Table, Tabs } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface Volume {
  ID: string
  Name?: string
  Type?: string
  PluginID?: string
  Namespace?: string
  CapacityMinBytes?: number
  CapacityMaxBytes?: number
  Topologies?: unknown
  Constraints?: unknown
  CreateIndex?: number
  MountOptions?: unknown
  Secrets?: unknown
}

interface VolumeClaim {
  ID: string
  Namespace?: string
  VolumeID?: string
  JobID?: string
  AllocID?: string
  CreateIndex?: number
  ModifyIndex?: number
}

function fmtBytes(n?: number) {
  if (!n) return '-'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(1)} ${u[i]}`
}

export default function StoragePage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const [detail, setDetail] = useState<unknown>(null)
  const [detailTitle, setDetailTitle] = useState('')

  const csi = useQuery({
    queryKey: ['volumes-csi', clusterId],
    queryFn: () => api.proxy<Volume[]>(clusterId!, '/volumes?type=csi'),
    enabled: !!clusterId,
  })
  const host = useQuery({
    queryKey: ['volumes-host', clusterId],
    queryFn: () => api.proxy<Volume[]>(clusterId!, '/volumes?type=host'),
    enabled: !!clusterId,
  })
  const claims = useQuery({
    queryKey: ['volumes-claims', clusterId],
    queryFn: () => api.proxy<VolumeClaim[]>(clusterId!, '/volumes/claims'),
    enabled: !!clusterId,
  })
  const snapshots = useQuery({
    queryKey: ['volumes-snapshots', clusterId],
    queryFn: () => api.proxy<unknown[]>(clusterId!, '/volumes/snapshot'),
    enabled: !!clusterId,
  })

  const refresh = () => { csi.refetch(); host.refetch(); claims.refetch(); snapshots.refetch() }
  if (!clusterId) return <Card>Select a cluster first.</Card>

  const volColumns = [
    { title: 'ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
    { title: 'Name', dataIndex: 'Name', render: (v?: string) => v || '-' },
    { title: 'Plugin', dataIndex: 'PluginID', render: (v?: string) => v || '-' },
    { title: 'Namespace', dataIndex: 'Namespace', render: (v?: string) => v || 'default' },
    { title: 'Min', render: (_: unknown, r: Volume) => fmtBytes(r.CapacityMinBytes) },
    { title: 'Max', render: (_: unknown, r: Volume) => fmtBytes(r.CapacityMaxBytes) },
  ]

  return (
    <div className="page">
      <Card
        title="Storage"
        extra={<Button icon={<ReloadOutlined />} onClick={refresh}>Refresh</Button>}
      >
        <Tabs
          items={[
            {
              key: 'csi',
              label: `CSI Volumes${csi.data ? ` (${csi.data.length})` : ''}`,
              children: (
                <Table<Volume>
                  rowKey="ID"
                  size="small"
                  loading={csi.isLoading}
                  dataSource={csi.data ?? []}
                  pagination={{ pageSize: 20 }}
                  onRow={(v) => ({ onClick: () => { setDetail(v); setDetailTitle('CSI Volume') }, style: { cursor: 'pointer' } })}
                  columns={volColumns}
                />
              ),
            },
            {
              key: 'host',
              label: `Host Volumes${host.data ? ` (${host.data.length})` : ''}`,
              children: (
                <Table<Volume>
                  rowKey="ID"
                  size="small"
                  loading={host.isLoading}
                  dataSource={host.data ?? []}
                  pagination={{ pageSize: 20 }}
                  onRow={(v) => ({ onClick: () => { setDetail(v); setDetailTitle('Host Volume') }, style: { cursor: 'pointer' } })}
                  columns={volColumns}
                />
              ),
            },
            {
              key: 'claims',
              label: `Claims${claims.data ? ` (${claims.data.length})` : ''}`,
              children: (
                <Table<VolumeClaim>
                  rowKey="ID"
                  size="small"
                  loading={claims.isLoading}
                  dataSource={claims.data ?? []}
                  pagination={{ pageSize: 20 }}
                  columns={[
                    { title: 'Claim ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
                    { title: 'Volume', dataIndex: 'VolumeID', render: (v?: string) => (v ?? '-').slice(0, 8) },
                    { title: 'Job', dataIndex: 'JobID', render: (v?: string) => v || '-' },
                    { title: 'Alloc', dataIndex: 'AllocID', render: (v?: string) => (v ?? '-').slice(0, 8) },
                  ]}
                />
              ),
            },
            {
              key: 'snapshots',
              label: 'Snapshots',
              children: (
                <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto', maxHeight: 480 }}>
                  {JSON.stringify(snapshots.data ?? [], null, 2)}
                </pre>
              ),
            },
          ]}
        />
      </Card>

      <Drawer title={detailTitle} open={!!detail} onClose={() => setDetail(null)} width={600}>
        <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto' }}>
          {JSON.stringify(detail ?? {}, null, 2)}
        </pre>
      </Drawer>
    </div>
  )
}
