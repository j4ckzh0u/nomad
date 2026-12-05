import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Drawer, Input, message, Modal, Popconfirm, Select, Table, Tabs } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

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
  const { t } = useI18n()
  const can = useCan()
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
      try { body = JSON.parse(regJson) } catch { throw new Error(t('stor.badJson')) }
      // Nomad expects wrappers: {Volumes:[...]} for CSI, {Volume:{...}} for host.
      const path = regOpen === 'host' ? '/volume/host/register' : '/volumes'
      const payload = regOpen === 'host'
        ? { Volume: body }
        : { Volumes: Array.isArray(body) ? body : [body] }
      return api.proxySend(clusterId!, path, 'POST', payload)
    },
    onSuccess: () => { message.success(t('stor.regDone')); setRegOpen(''); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const csiOp = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'create' | 'delete' | 'detach' }) =>
      api.proxySend(
        clusterId!,
        `/volume/csi/${encodeURIComponent(id)}/${op}`,
        op === 'create' ? 'PUT' : 'DELETE',
        // create requires a body (CSIVolumeCreateRequest); delete/detach take none.
        op === 'create' ? { Volumes: [{ ID: id }] } : undefined,
      ),
    onSuccess: (_d, v) => { message.success(t('stor.volOp').replace('{op}', v.op)); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const snapshotCreate = useMutation({
    mutationFn: () => {
      let parameters: Record<string, string> | undefined
      if (snapForm.parameters.trim()) {
        try {
          parameters = JSON.parse(snapForm.parameters)
        } catch {
          throw new Error(t('stor.badParams'))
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
      message.success(t('stor.snapCreateReq'))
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
    onSuccess: () => { message.success(t('stor.snapDelReq')); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const deregister = useMutation({
    mutationFn: ({ kind, id }: { kind: 'csi' | 'host'; id: string }) =>
      api.proxySend(clusterId!, `/volume/${kind}/${encodeURIComponent(id)}`, 'DELETE'),
    onSuccess: () => { message.success(t('stor.deregDone')); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  const volColumns = (kind: 'csi' | 'host') => [
    { title: t('col.id'), dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
    { title: t('col.name'), dataIndex: 'Name', render: (v?: string) => v || '-' },
    { title: t('stor.plugin'), dataIndex: 'PluginID', render: (v?: string) => v || '-' },
    { title: t('col.namespace'), dataIndex: 'Namespace', render: (v?: string) => v || 'default' },
    { title: t('stor.min'), render: (_: unknown, r: Volume) => fmtBytes(r.CapacityMinBytes) },
    { title: t('stor.max'), render: (_: unknown, r: Volume) => fmtBytes(r.CapacityMaxBytes) },
    {
      title: '',
      render: (_: unknown, r: Volume) => can('storage', 'write') ? (
        <span onClick={(e) => e.stopPropagation()}>
          {kind === 'csi' && (
            <>
              <Popconfirm title={t('stor.createQ').replace('{id}', r.ID)} onConfirm={() => csiOp.mutate({ id: r.ID, op: 'create' })}>
                <Button size="small" style={{ marginRight: 4 }}>{t('common.create')}</Button>
              </Popconfirm>
              <Popconfirm title={t('stor.wipeQ').replace('{id}', r.ID)} onConfirm={() => csiOp.mutate({ id: r.ID, op: 'delete' })}>
                <Button size="small" danger style={{ marginRight: 4 }}>{t('stor.wipe')}</Button>
              </Popconfirm>
            </>
          )}
          <Popconfirm
            title={t('stor.deregQ').replace('{id}', r.ID)}
            onConfirm={() => deregister.mutate({ kind, id: r.ID })}
          >
            <Button size="small" danger>{t('common.delete')}</Button>
          </Popconfirm>
        </span>
      ) : null,
    },
  ]

  return (
    <div className="page">
      <Card
        title={t('stor.title')}
        extra={
          <span>
            {can('storage', 'write') && <Button size="small" icon={<PlusOutlined />} onClick={() => { setRegOpen('csi'); setRegJson('{\n  "ID": "",\n  "Name": "",\n  "Type": "csi",\n  "PluginID": "",\n  "CapacityMinBytes": 0,\n  "CapacityMaxBytes": 0,\n  "Constraints": null,\n  "Secrets": {}\n}\n') }}>{t('stor.regCsi')}</Button>}{' '}
            {can('storage', 'write') && <Button size="small" icon={<PlusOutlined />} onClick={() => { setRegOpen('host'); setRegJson('{\n  "ID": "",\n  "Name": "",\n  "NodeID": "",\n  "Path": "",\n  "CapacityBytes": 0,\n  "Constraints": null\n}\n') }}>{t('stor.regHost')}</Button>}{' '}
            <Button icon={<ReloadOutlined />} onClick={refresh}>{t('common.refresh')}</Button>
          </span>
        }
      >
        <Tabs
          items={[
            {
              key: 'csi',
              label: `${t('stor.csi')}${csi.data ? ` (${csi.data.length})` : ''}`,
              children: (
                <Table<Volume>
                  rowKey="ID"
                  size="small"
                  loading={csi.isLoading}
                  dataSource={csi.data ?? []}
                  pagination={{ pageSize: 20 }}
                  onRow={(v) => ({ onClick: () => { setDetail(v); setDetailTitle(t('stor.csiTitle')) }, style: { cursor: 'pointer' } })}
                  columns={volColumns('csi')}
                />
              ),
            },
            {
              key: 'host',
              label: `${t('stor.host')}${host.data ? ` (${host.data.length})` : ''}`,
              children: (
                <Table<Volume>
                  rowKey="ID"
                  size="small"
                  loading={host.isLoading}
                  dataSource={host.data ?? []}
                  pagination={{ pageSize: 20 }}
                  onRow={(v) => ({ onClick: () => { setDetail(v); setDetailTitle(t('stor.hostTitle')) }, style: { cursor: 'pointer' } })}
                  columns={volColumns('host')}
                />
              ),
            },
            {
              key: 'claims',
              label: `${t('stor.claims')}${claims.data ? ` (${claims.data.length})` : ''}`,
              children: (
                <Table<VolumeClaim>
                  rowKey="ID"
                  size="small"
                  loading={claims.isLoading}
                  dataSource={claims.data ?? []}
                  pagination={{ pageSize: 20 }}
                  columns={[
                    { title: t('stor.claimId'), dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
                    { title: t('stor.volume'), dataIndex: 'VolumeID', render: (v?: string) => (v ?? '-').slice(0, 8) },
                    { title: t('col.job'), dataIndex: 'JobID', render: (v?: string) => v || '-' },
                    { title: t('stor.alloc'), dataIndex: 'AllocID', render: (v?: string) => (v ?? '-').slice(0, 8) },
                  ]}
                />
              ),
            },
            {
              key: 'snapshots',
              label: `${t('stor.snapshots')}${snapshots.data?.Snapshots ? ` (${snapshots.data.Snapshots.length})` : ''}`,
              children: (
                <>
                  <div style={{ marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
                    <Select
                      allowClear
                      showSearch
                      placeholder={t('stor.pluginPh')}
                      style={{ width: 280 }}
                      value={snapPlugin || undefined}
                      onChange={(v) => setSnapPlugin(v ?? '')}
                      options={[...new Set((csi.data ?? []).map((v) => v.PluginID).filter(Boolean) as string[])]
                        .map((p) => ({ value: p, label: p }))}
                    />
                    {can('storage', 'write') && <Button size="small" icon={<PlusOutlined />} onClick={() => setSnapCreateOpen(true)}>
                      {t('stor.createSnap')}
                    </Button>}
                  </div>
                  <Table<Snapshot>
                    rowKey="ID"
                    size="small"
                    loading={snapshots.isLoading}
                    dataSource={snapshots.data?.Snapshots ?? []}
                    pagination={{ pageSize: 20 }}
                    onRow={(s) => ({ onClick: () => { setDetail(s); setDetailTitle(t('stor.snapTitle2')) }, style: { cursor: 'pointer' } })}
                    columns={[
                      { title: t('col.id'), dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
                      { title: t('stor.plugin'), dataIndex: 'PluginID', render: (v?: string) => v || '-' },
                      { title: t('stor.volume'), dataIndex: 'SourceVolumeID', render: (v?: string) => (v ?? '-').slice(0, 8) },
                      { title: t('col.name'), dataIndex: 'Name', render: (v?: string) => v || '-' },
                      { title: t('stor.size'), dataIndex: 'SizeBytes', render: fmtBytes },
                      {
                        title: t('stor.ready'),
                        dataIndex: 'IsReady',
                        render: (v?: boolean) => (v ? t('clusters.yes') : t('clusters.no')),
                      },
                      {
                        title: '',
                        render: (_, s) => can('storage', 'write') ? (
                          <Popconfirm title={t('stor.snapDelQ').replace('{id}', s.ID.slice(0, 8))} onConfirm={() => snapshotDelete.mutate(s)}>
                            <Button size="small" danger onClick={(e) => e.stopPropagation()}>{t('common.delete')}</Button>
                          </Popconfirm>
                        ) : null,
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
        title={regOpen === 'host' ? t('stor.regHostTitle') : t('stor.regCsiTitle')}
        open={regOpen !== ''}
        onCancel={() => setRegOpen('')}
        onOk={() => register.mutate()}
        confirmLoading={register.isPending}
        width={640}
      >
        <p>{t('stor.regHint')}</p>
        <Input.TextArea rows={14} value={regJson} onChange={(e) => setRegJson(e.target.value)} style={{ fontFamily: 'monospace' }} />
      </Modal>

      <Modal
        title={t('stor.snapCreateTitle')}
        open={snapCreateOpen}
        onCancel={() => setSnapCreateOpen(false)}
        onOk={() => snapshotCreate.mutate()}
        confirmLoading={snapshotCreate.isPending}
        okButtonProps={{ disabled: !snapForm.plugin_id || !snapForm.volume_id }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div style={{ marginBottom: 4 }}>{t('stor.plugin')} ID</div>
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
            <div style={{ marginBottom: 4 }}>{t('stor.srcVol')}</div>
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
            <div style={{ marginBottom: 4 }}>{t('stor.snapName')}</div>
            <Input value={snapForm.name} onChange={(e) => setSnapForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>{t('stor.params')}</div>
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
