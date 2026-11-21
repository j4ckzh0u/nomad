import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Input, message, Modal, Popconfirm, Select, Space, Table, Tabs, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'
import ExecTerminal from './ExecTerminal'

interface Allocation {
  ID: string
  JobID: string
  Namespace: string
  NodeID: string
  TaskGroup: string
  ClientStatus: string
  DesiredStatus: string
  CreateTime: number
  ModifyTime: number
  TaskStates?: Record<string, { State: string; Failed?: boolean }>
}

interface StreamFrame {
  Data?: string // base64
  File?: string
}

interface FileInfo {
  Name: string
  IsDir: boolean
  Size: number
  FileMode?: string
  ModTime?: string
}

function FilesPanel({ clusterId, allocId }: { clusterId: string; allocId: string }) {
  const [path, setPath] = useState('/alloc')
  const [file, setFile] = useState<{ path: string; content: string } | null>(null)

  const listing = useQuery({
    queryKey: ['fs-ls', clusterId, allocId, path],
    queryFn: () =>
      api.proxy<FileInfo[]>(clusterId, `/client/fs/ls/${allocId}?path=${encodeURIComponent(path)}`),
    retry: false,
  })

  const openFile = async (name: string) => {
    const p = path === '/' ? `/${name}` : `${path}/${name}`
    try {
      const res = await api.proxyFetch(clusterId, `/client/fs/cat/${allocId}?path=${encodeURIComponent(p)}`)
      const text = await res.text()
      setFile({ path: p, content: res.ok ? text.slice(0, 200_000) : `error ${res.status}: ${text.slice(0, 300)}` })
    } catch (e) {
      setFile({ path: p, content: `fetch failed: ${e instanceof Error ? e.message : e}` })
    }
  }

  const parent = path === '/' ? '/' : path.replace(/\/[^/]+$/, '') || '/'

  return (
    <div>
      <Space style={{ marginBottom: 8 }}>
        <Button size="small" onClick={() => { setPath(parent); setFile(null) }} disabled={path === '/'}>
          Up
        </Button>
        <Typography.Text code>{path}</Typography.Text>
        <Button size="small" onClick={() => listing.refetch()}>Refresh</Button>
      </Space>
      {file ? (
        <div>
          <Space style={{ marginBottom: 8 }}>
            <Button size="small" onClick={() => setFile(null)}>← Back</Button>
            <Typography.Text code>{file.path}</Typography.Text>
          </Space>
          <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto', maxHeight: 380, fontSize: 12, whiteSpace: 'pre-wrap' }}>
            {file.content}
          </pre>
        </div>
      ) : (
        <Table<FileInfo>
          rowKey="Name"
          size="small"
          loading={listing.isLoading}
          dataSource={listing.data ?? []}
          pagination={false}
          onRow={(f) => ({
            onClick: () => (f.IsDir ? (setPath(path === '/' ? `/${f.Name}` : `${path}/${f.Name}`), setFile(null)) : openFile(f.Name)),
            style: { cursor: 'pointer' },
          })}
          columns={[
            { title: 'Name', dataIndex: 'Name', render: (v: string, f) => (f.IsDir ? `📁 ${v}/` : v) },
            { title: 'Size', dataIndex: 'Size', render: (v: number, f) => (f.IsDir ? '-' : v) },
            { title: 'Mode', dataIndex: 'FileMode', render: (v?: string) => v || '-' },
          ]}
        />
      )}
      {listing.isError && (
        <Typography.Text type="warning">
          {listing.error instanceof Error ? listing.error.message : 'failed to list'}
        </Typography.Text>
      )}
    </div>
  )
}

function LogsPanel({ clusterId, allocId }: { clusterId: string; allocId: string }) {
  const alloc = useQuery({
    queryKey: ['alloc', clusterId, allocId],
    queryFn: () => api.proxy<{ JobID: string }>(clusterId, `/allocation/${allocId}`),
  })
  const jobId = alloc.data?.JobID ?? ''
  const job = useQuery({
    queryKey: ['job', clusterId, jobId],
    queryFn: () => api.proxy<{ TaskGroups?: { Name: string; Tasks?: { Name: string }[] }[] }>(
      clusterId, `/jobs/${encodeURIComponent(jobId)}`,
    ),
    enabled: !!jobId,
  })
  const tasks = (job.data?.TaskGroups ?? []).flatMap((g) =>
    (g.Tasks ?? []).map((t) => `${g.Name}.${t.Name}`),
  )
  const [task, setTask] = useState('')
  const effectiveTask = task || tasks[0] || ''
  const [logType, setLogType] = useState<'stdout' | 'stderr'>('stdout')
  const [lines, setLines] = useState<string[]>([])
  const [loading, setLoading] = useState(false)

  const load = async () => {
    if (!effectiveTask) return
    setLoading(true)
    setLines([])
    try {
      const res = await api.proxyFetch(
        clusterId,
        `/client/fs/logs/${allocId}?task=${encodeURIComponent(effectiveTask)}&type=${logType}&origin=end&follow=false`,
      )
      if (!res.ok || !res.body) {
        const t = await res.text()
        setLines([`error ${res.status}: ${t.slice(0, 300)}`])
        return
      }
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      const out: string[] = []
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        let idx
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim()
          buf = buf.slice(idx + 1)
          if (!line) continue
          try {
            const frame = JSON.parse(line) as StreamFrame
            if (frame.Data) out.push(atob(frame.Data))
          } catch {
            out.push(line)
          }
        }
      }
      setLines(out)
      if (out.length === 0) setLines(['(no logs)'])
    } catch (e) {
      setLines([`fetch failed: ${e instanceof Error ? e.message : e}`])
    } finally {
      setLoading(false)
    }
  }

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space>
        <Select
          style={{ minWidth: 220 }}
          value={effectiveTask || undefined}
          onChange={setTask}
          loading={job.isLoading}
          options={tasks.map((t) => ({ value: t, label: t }))}
          placeholder="task"
        />
        <Select
          style={{ width: 110 }}
          value={logType}
          onChange={(v) => setLogType(v)}
          options={[{ value: 'stdout', label: 'stdout' }, { value: 'stderr', label: 'stderr' }]}
        />
        <Button type="primary" onClick={load} loading={loading} disabled={!effectiveTask}>
          Load logs
        </Button>
      </Space>
      <pre
        style={{
          background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6,
          maxHeight: 420, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap',
          margin: 0, minHeight: 80,
        }}
      >
        {lines.join('') || 'Click "Load logs" to fetch (last portion).'}
      </pre>
    </Space>
  )
}

export default function AllocationsPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [jobFilter, setJobFilter] = useState('')
  const [openAlloc, setOpenAlloc] = useState<Allocation | null>(null)

  const allocs = useQuery({
    queryKey: ['allocs', clusterId, jobFilter],
    queryFn: () =>
      api.proxy<Allocation[]>(
        clusterId!,
        `/allocations?namespace=default${jobFilter ? `&job=${encodeURIComponent(jobFilter)}` : ''}`,
      ),
    enabled: !!clusterId,
    refetchInterval: 10_000,
  })

  const act = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'stop' | 'restart' }) =>
      op === 'stop'
        ? api.proxySend(clusterId!, `/allocation/${id}/stop`, 'PUT')
        : api.proxySend(clusterId!, `/client/allocation/${id}/restart`, 'PUT'),
    onSuccess: (_d, v) => { message.success(`alloc ${v.op} requested`); qc.invalidateQueries({ queryKey: ['allocs'] }) },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  const statusColor = (s: string) =>
    s === 'running' ? 'green' : s === 'pending' || s === 'starting' ? 'orange' : s === 'complete' ? 'blue' : 'red'

  return (
    <div className="page">
      <Card
        title="Allocations"
        extra={
          <Space>
            <Input
              placeholder="filter by job ID"
              allowClear
              style={{ width: 220 }}
              onChange={(e) => setJobFilter(e.target.value)}
            />
            <Button icon={<ReloadOutlined />} onClick={() => allocs.refetch()} />
          </Space>
        }
      >
        <Table<Allocation>
          rowKey="ID"
          size="small"
          loading={allocs.isLoading}
          dataSource={allocs.data ?? []}
          pagination={{ pageSize: 20 }}
          onRow={(a) => ({ onClick: () => setOpenAlloc(a), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'Alloc ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            { title: 'Job', dataIndex: 'JobID' },
            { title: 'Task Group', dataIndex: 'TaskGroup' },
            { title: 'Node', dataIndex: 'NodeID', render: (v: string) => v.slice(0, 8) },
            {
              title: 'Client',
              dataIndex: 'ClientStatus',
              render: (s: string) => <Tag color={statusColor(s)}>{s}</Tag>,
            },
            { title: 'Desired', dataIndex: 'DesiredStatus' },
            {
              title: 'Created',
              dataIndex: 'CreateTime',
              render: (t: number) => new Date(t * 1000).toLocaleString(),
            },
          ]}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Click a row to view task logs.
        </Typography.Text>
      </Card>

      <Modal
        title={openAlloc ? `Alloc ${openAlloc.JobID} / ${openAlloc.ID.slice(0, 8)}` : ''}
        open={!!openAlloc}
        onCancel={() => setOpenAlloc(null)}
        footer={null}
        width={920}
        destroyOnHidden
      >
        {openAlloc && clusterId && (
          <>
            <Space style={{ marginBottom: 8 }}>
              <Tag>{openAlloc.ClientStatus}</Tag>
              <Popconfirm title="Stop this allocation?" onConfirm={() => act.mutate({ id: openAlloc.ID, op: 'stop' })}>
                <Button size="small" danger disabled={openAlloc.ClientStatus !== 'running'}>Stop</Button>
              </Popconfirm>
              <Popconfirm title="Restart tasks in this allocation?" onConfirm={() => act.mutate({ id: openAlloc.ID, op: 'restart' })}>
                <Button size="small" disabled={openAlloc.ClientStatus !== 'running'}>Restart</Button>
              </Popconfirm>
            </Space>
            <Tabs
              items={[
                { key: 'logs', label: 'Logs', children: <LogsPanel clusterId={clusterId} allocId={openAlloc.ID} /> },
                { key: 'files', label: 'Files', children: <FilesPanel clusterId={clusterId} allocId={openAlloc.ID} /> },
                { key: 'exec', label: 'Exec', children: <ExecTerminal clusterId={clusterId} allocId={openAlloc.ID} /> },
              ]}
            />
          </>
        )}
      </Modal>
    </div>
  )
}

