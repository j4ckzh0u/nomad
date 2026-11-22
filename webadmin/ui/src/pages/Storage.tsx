import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Drawer, Input, message, Modal, Popconfirm, Select, Table, Tabs } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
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

interface Snapshot {
  ID: string
  PluginID?: string
  SourceVolumeID?: string
  Name?: string
  SizeBytes?: number
  CreateTime?: number
  IsReady?: boolean
  ExternalSourceVolumeID?: string
}

interface SnapshotListResponse {
  Snapshots?: Snapshot[]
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
  const [snapPlugin, setSnapPlugin] = useState('')
  const [snapCreateOpen, setSnapCreateOpen] = useState(false)
  const [snapForm, setSnapForm] = useState({ plugin_id: '', volume_id: '', name: '', parameters: '' })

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
    queryKey: ['volumes-snapshots', clusterId, snapPlugin],
    queryFn: () =>
      api.proxy<SnapshotListResponse>(
        clusterId!,
        `/volumes/snapshot${snapPlugin ? `?plugin_id=${encodeURIComponent(snapPlugin)}` : ''}`,
      ),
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

  const snapshotCreate = useMutation({
    mutationFn: () => {
      let parameters: Record<string, string> | undefined
      if (snapForm.parameters.trim()) {
        try {
          parameters = JSON.parse(snapForm.parameters)
        } catch {
          throw new Error('parameters must be a JSON object')
        }
      }
      return api.proxySend(clusterId!, '/volumes/snapshot', 'POST', {
        Snapshots: [{
          PluginID: snapForm.plugin_id,
          SourceVolumeID: snapForm.volume_id,
          Name: snapForm.name,
          Parameters: parameters,
        }],
      })
    },
    onSuccess: () => {
      message.success('snapshot create requested')
      setSnapCreateOpen(false)
      setSnapForm({ plugin_id: '', volume_id: '', name: '', parameters: '' })
      invalidate()
    },
    onError: (e) => message.error(e.message),
  })

  const snapshotDelete = useMutation({
    mutationFn: (s: Snapshot) =>
      api.proxySend(
        clusterId!,
        `/volumes/snapshot?plugin_id=${encodeURIComponent(s.PluginID ?? '')}&snapshot_id=${encodeURIComponent(s.ID)}`,
        'DELETE',
      ),
    onSuccess: () => { message.success('snapshot delete requested'); invalidate() },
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
              label: `Snapshots${snapshots.data?.Snapshots ? ` (${snapshots.data.Snapshots.length})` : ''}`,
              children: (
                <>
                  <div style={{ marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
                    <Select
                      allowClear
                      showSearch
                      placeholder="Filter by plugin ID"
                      style={{ width: 280 }}
                      value={snapPlugin || undefined}
                      onChange={(v) => setSnapPlugin(v ?? '')}
                      options={[...new Set((csi.data ?? []).map((v) => v.PluginID).filter(Boolean) as string[])]
                        .map((p) => ({ value: p, label: p }))}
                    />
                    <Button size="small" icon={<PlusOutlined />} onClick={() => setSnapCreateOpen(true)}>
                      Create Snapshot
                    </Button>
                  </div>
                  <Table<Snapshot>
                    rowKey="ID"
                    size="small"
                    loading={snapshots.isLoading}
                    dataSource={snapshots.data?.Snapshots ?? []}
                    pagination={{ pageSize: 20 }}
                    onRow={(s) => ({ onClick: () => { setDetail(s); setDetailTitle('Snapshot') }, style: { cursor: 'pointer' } })}
                    columns={[
                      { title: 'ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
                      { title: 'Plugin', dataIndex: 'PluginID', render: (v?: string) => v || '-' },
                      { title: 'Volume', dataIndex: 'SourceVolumeID', render: (v?: string) => (v ?? '-').slice(0, 8) },
                      { title: 'Name', dataIndex: 'Name', render: (v?: string) => v || '-' },
                      { title: 'Size', dataIndex: 'SizeBytes', render: fmtBytes },
                      {
                        title: 'Ready',
                        dataIndex: 'IsReady',
                        render: (v?: boolean) => (v ? 'yes' : 'no'),
                      },
                      {
                        title: '',
                        render: (_, s) => (
                          <Popconfirm title={`Delete snapshot ${s.ID.slice(0, 8)}?`} onConfirm={() => snapshotDelete.mutate(s)}>
                            <Button size="small" danger onClick={(e) => e.stopPropagation()}>Delete</Button>
                          </Popconfirm>
                        ),
                      },
                    ]}
                  />
                </>
              ),
            },
          ]}
        />
      </Card>

      <Drawer title={detailTitle} open={!!detail} onClose={() => setDetail(null)} width={600}>
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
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

      <Modal
        title="Create CSI Snapshot"
        open={snapCreateOpen}
        onCancel={() => setSnapCreateOpen(false)}
        onOk={() => snapshotCreate.mutate()}
        confirmLoading={snapshotCreate.isPending}
        okButtonProps={{ disabled: !snapForm.plugin_id || !snapForm.volume_id }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div style={{ marginBottom: 4 }}>Plugin ID</div>
            <Select
              showSearch
              style={{ width: '100%' }}
              placeholder="CSI plugin ID"
              value={snapForm.plugin_id || undefined}
              onChange={(v) => setSnapForm((f) => ({ ...f, plugin_id: v }))}
              options={[...new Set((csi.data ?? []).map((v) => v.PluginID).filter(Boolean) as string[])]
                .map((p) => ({ value: p, label: p }))}
            />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>Source Volume</div>
            <Select
              showSearch
              style={{ width: '100%' }}
              placeholder="Nomad volume ID"
              value={snapForm.volume_id || undefined}
              onChange={(v) => setSnapForm((f) => ({ ...f, volume_id: v }))}
              options={(csi.data ?? [])
                .filter((v) => !snapForm.plugin_id || v.PluginID === snapForm.plugin_id)
                .map((v) => ({ value: v.ID, label: `${v.Name || v.ID} (${v.ID.slice(0, 8)})` }))}
            />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>Snapshot name (optional hint to plugin)</div>
            <Input value={snapForm.name} onChange={(e) => setSnapForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>Parameters (JSON object, optional)</div>
            <Input.TextArea
              rows={3}
              value={snapForm.parameters}
              onChange={(e) => setSnapForm((f) => ({ ...f, parameters: e.target.value }))}
              placeholder='{"key": "value"}'
              style={{ fontFamily: 'monospace' }}
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
