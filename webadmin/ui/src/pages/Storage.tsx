import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Drawer, Input, message, Modal, Popconfirm, Table, Tabs } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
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
  const qc = useQueryClient()
  const [detail, setDetail] = useState<unknown>(null)
  const [detailTitle, setDetailTitle] = useState('')
  const [regOpen, setRegOpen] = useState<'' | 'csi' | 'host'>('')
  const [regJson, setRegJson] = useState('')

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
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['volumes-csi', clusterId] })
    qc.invalidateQueries({ queryKey: ['volumes-host', clusterId] })
    qc.invalidateQueries({ queryKey: ['volumes-claims', clusterId] })
    qc.invalidateQueries({ queryKey: ['volumes-snapshots', clusterId] })
  }

  const register = useMutation({
    mutationFn: () => {
      let body: unknown
      try { body = JSON.parse(regJson) } catch { throw new Error('invalid JSON') }
      const path = regOpen === 'host' ? '/volume/host/register' : '/volumes'
      return api.proxySend(clusterId!, path, 'POST', body)
    },
    onSuccess: () => { message.success('volume registered'); setRegOpen(''); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const csiOp = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'create' | 'delete' | 'detach' }) =>
      api.proxySend(clusterId!, `/volume/csi/${encodeURIComponent(id)}/${op}`, op === 'create' ? 'PUT' : 'DELETE'),
    onSuccess: (_d, v) => { message.success(`volume ${v.op} requested`); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const deregister = useMutation({
    mutationFn: ({ kind, id }: { kind: 'csi' | 'host'; id: string }) =>
      api.proxySend(clusterId!, `/volume/${kind}/${encodeURIComponent(id)}`, 'DELETE'),
    onSuccess: () => { message.success('volume deregistered'); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  const volColumns = (kind: 'csi' | 'host') => [
    { title: 'ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
    { title: 'Name', dataIndex: 'Name', render: (v?: string) => v || '-' },
    { title: 'Plugin', dataIndex: 'PluginID', render: (v?: string) => v || '-' },
    { title: 'Namespace', dataIndex: 'Namespace', render: (v?: string) => v || 'default' },
    { title: 'Min', render: (_: unknown, r: Volume) => fmtBytes(r.CapacityMinBytes) },
    { title: 'Max', render: (_: unknown, r: Volume) => fmtBytes(r.CapacityMaxBytes) },
    {
      title: '',
      render: (_: unknown, r: Volume) => (
        <span onClick={(e) => e.stopPropagation()}>
          {kind === 'csi' && (
            <>
              <Popconfirm title={`Create volume ${r.ID} on the CSI plugin?`} onConfirm={() => csiOp.mutate({ id: r.ID, op: 'create' })}>
                <Button size="small" style={{ marginRight: 4 }}>Create</Button>
              </Popconfirm>
              <Popconfirm title={`Delete volume ${r.ID} data? Irreversible.`} onConfirm={() => csiOp.mutate({ id: r.ID, op: 'delete' })}>
                <Button size="small" danger style={{ marginRight: 4 }}>Wipe</Button>
              </Popconfirm>
            </>
          )}
          <Popconfirm
            title={`Deregister volume ${r.ID}?`}
            onConfirm={() => deregister.mutate({ kind, id: r.ID })}
          >
            <Button size="small" danger>Delete</Button>
          </Popconfirm>
        </span>
      ),
    },
  ]

  return (
    <div className="page">
      <Card
        title="Storage"
        extra={
          <span>
            <Button size="small" icon={<PlusOutlined />} onClick={() => { setRegOpen('csi'); setRegJson('{\n  "ID": "",\n  "Name": "",\n  "Type": "csi",\n  "PluginID": "",\n  "CapacityMinBytes": 0,\n  "CapacityMaxBytes": 0,\n  "Constraints": null,\n  "Secrets": {}\n}\n') }}>Register CSI</Button>{' '}
            <Button size="small" icon={<PlusOutlined />} onClick={() => { setRegOpen('host'); setRegJson('{\n  "ID": "",\n  "Name": "",\n  "NodeID": "",\n  "Path": "",\n  "CapacityBytes": 0,\n  "Constraints": null\n}\n') }}>Register Host</Button>{' '}
            <Button icon={<ReloadOutlined />} onClick={refresh}>Refresh</Button>
          </span>
        }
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
                  columns={volColumns('csi')}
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
                  columns={volColumns('host')}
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

      <Modal
        title={regOpen === 'host' ? 'Register Host Volume' : 'Register CSI Volume'}
        open={regOpen !== ''}
        onCancel={() => setRegOpen('')}
        onOk={() => register.mutate()}
        confirmLoading={register.isPending}
        width={640}
      >
        <p>Volume JSON (see Nomad docs for schema):</p>
        <Input.TextArea rows={14} value={regJson} onChange={(e) => setRegJson(e.target.value)} style={{ fontFamily: 'monospace' }} />
      </Modal>
    </div>
  )
}
