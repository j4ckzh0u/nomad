import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Select, Space, Table, Typography } from 'antd'
import { api } from '../api/client'
import { useI18n } from '../i18n'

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

export function FilesPanel({ clusterId, allocId }: { clusterId: string; allocId: string }) {
  const { t } = useI18n()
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
          {t('files.up')}
        </Button>
        <Typography.Text code>{path}</Typography.Text>
        <Button size="small" onClick={() => listing.refetch()}>{t('files.refresh')}</Button>
      </Space>
      {file ? (
        <div>
          <Space style={{ marginBottom: 8 }}>
            <Button size="small" onClick={() => setFile(null)}>← {t('files.back')}</Button>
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
            { title: t('files.name'), dataIndex: 'Name', render: (v: string, f) => (f.IsDir ? `📁 ${v}/` : v) },
            { title: t('files.size'), dataIndex: 'Size', render: (v: number, f) => (f.IsDir ? '-' : v) },
            { title: t('files.mode'), dataIndex: 'FileMode', render: (v?: string) => v || '-' },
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

export function LogsPanel({ clusterId, allocId }: { clusterId: string; allocId: string }) {
  const { t } = useI18n()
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
  // Nomad's ?task= expects the bare task name (alloc TaskStates are keyed by
  // task name only); qualify the display label instead.
  const tasks = (job.data?.TaskGroups ?? []).flatMap((g) =>
    (g.Tasks ?? []).map((t) => `${g.Name}.${t.Name}`),
  )
  const taskNames = (job.data?.TaskGroups ?? []).flatMap((g) =>
    (g.Tasks ?? []).map((x) => x.Name),
  )
  const [task, setTask] = useState('')
  const effectiveTask = task || taskNames[0] || ''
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
          options={taskNames.map((name, i) => ({ value: name, label: tasks[i] ?? name }))}
          placeholder={t('logs.task')}
        />
        <Select
          style={{ width: 110 }}
          value={logType}
          onChange={(v) => setLogType(v)}
          options={[{ value: 'stdout', label: t('logs.stdout') }, { value: 'stderr', label: t('logs.stderr') }]}
        />
        <Button type="primary" onClick={load} loading={loading} disabled={!effectiveTask}>
          {t('logs.load')}
        </Button>
      </Space>
      <pre
        style={{
          background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6,
          maxHeight: 420, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap',
          margin: 0, minHeight: 80,
        }}
      >
        {lines.join('') || t('logs.clickLoad')}
      </pre>
    </Space>
  )
}

