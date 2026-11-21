import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import {
  Button, Card, Descriptions, Input, InputNumber, Modal, Popconfirm, Space, Tabs, Tag, Typography, message,
} from 'antd'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface JobDetail {
  ID: string
  Name?: string
  Type?: string
  Status?: string
  Namespace?: string
  Datacenters?: string[]
  TaskGroups?: { Name: string; Count: number }[]
  [k: string]: unknown
}

export default function JobDetailPage() {
  const { id = '' } = useParams()
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [scaleOpen, setScaleOpen] = useState(false)
  const [scaleCount, setScaleCount] = useState(1)
  const [dispatchOpen, setDispatchOpen] = useState(false)
  const [dispatchMeta, setDispatchMeta] = useState('{}')

  const job = useQuery({
    queryKey: ['job', clusterId, id],
    queryFn: () => api.proxy<JobDetail>(clusterId!, `/job/${encodeURIComponent(id)}`),
    enabled: !!clusterId && !!id,
  })

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['job', clusterId, id] })
    qc.invalidateQueries({ queryKey: ['jobs', clusterId] })
  }

  const deregister = useMutation({
    mutationFn: (purge: boolean) =>
      api.proxySend(clusterId!, `/job/${encodeURIComponent(id)}?purge=${purge}`, 'DELETE'),
    onSuccess: () => { message.success('job deregistered'); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const dispatch = useMutation({
    mutationFn: () => {
      let meta: Record<string, string> = {}
      try { meta = JSON.parse(dispatchMeta || '{}') } catch { throw new Error('meta must be a JSON object') }
      return api.proxySend(clusterId!, `/job/${encodeURIComponent(id)}/dispatch`, 'PUT', { JobID: id, Meta: meta })
    },
    onSuccess: () => { message.success('job dispatched'); setDispatchOpen(false); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const scale = useMutation({
    mutationFn: (count: number) =>
      api.proxySend(clusterId!, `/job/${encodeURIComponent(id)}/scale`, 'PUT', { Count: count }),
    onSuccess: () => { message.success('job scaled'); setScaleOpen(false); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>
  if (job.isLoading) return <Card loading />
  if (job.isError) return <Card><Typography.Text type="danger">{job.error.message}</Typography.Text></Card>
  const j = job.data!

  return (
    <div className="page">
      <Card
        title={
          <Space>
            <span>{j.ID}</span>
            <Tag color={j.Status === 'running' ? 'green' : 'default'}>{j.Status ?? '-'}</Tag>
          </Space>
        }
        extra={
          <Space>
            <Link to={`/jobs/${encodeURIComponent(id)}/edit`}><Button>Edit</Button></Link>
            <Button onClick={() => setScaleOpen(true)}>Scale</Button>
            <Button onClick={() => setDispatchOpen(true)}>Dispatch</Button>
            <Popconfirm
              title="Deregister this job? Running allocations will be stopped."
              onConfirm={() => deregister.mutate(false)}
            >
              <Button danger>Deregister</Button>
            </Popconfirm>
            <Popconfirm
              title="Purge this job? This removes it and its history."
              onConfirm={() => deregister.mutate(true)}
            >
              <Button danger type="primary">Purge</Button>
            </Popconfirm>
          </Space>
        }
      >
        <Descriptions size="small" column={3} bordered>
          <Descriptions.Item label="Name">{j.Name ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="Type">{j.Type ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="Namespace">{j.Namespace ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="Datacenters">{(j.Datacenters ?? []).join(', ') || '-'}</Descriptions.Item>
          <Descriptions.Item label="Task Groups">
            {(j.TaskGroups ?? []).map((g) => `${g.Name}×${g.Count}`).join(', ') || '-'}
          </Descriptions.Item>
        </Descriptions>
        <Tabs
          style={{ marginTop: 16 }}
          items={[
            {
              key: 'spec',
              label: 'Spec (JSON)',
              children: (
                <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto', maxHeight: 560 }}>
                  {JSON.stringify(j, null, 2)}
                </pre>
              ),
            },
            {
              key: 'allocations',
              label: 'Allocations',
              children: <JobAllocations clusterId={clusterId} jobId={id} />,
            },
          ]}
        />
      </Card>

      <Modal
        title={`Scale ${id}`}
        open={scaleOpen}
        onCancel={() => setScaleOpen(false)}
        onOk={() => scale.mutate(scaleCount)}
        confirmLoading={scale.isPending}
      >
        <p>New count for the job's task group(s):</p>
        <InputNumber min={0} value={scaleCount} onChange={(v) => setScaleCount(v ?? 0)} />
      </Modal>

      <Modal
        title={`Dispatch ${id}`}
        open={dispatchOpen}
        onCancel={() => setDispatchOpen(false)}
        onOk={() => dispatch.mutate()}
        confirmLoading={dispatch.isPending}
      >
        <p>Dispatch a new instance of this (parameterized) job. Optional meta JSON object:</p>
        <Input.TextArea rows={4} value={dispatchMeta} onChange={(e) => setDispatchMeta(e.target.value)} />
      </Modal>
    </div>
  )
}

function JobAllocations({ clusterId, jobId }: { clusterId: string; jobId: string }) {
  const allocs = useQuery({
    queryKey: ['job-allocs', clusterId, jobId],
    queryFn: () =>
      api.proxy<{ ID: string; NodeID: string; ClientStatus: string; TaskGroup: string }[]>(
        clusterId, `/job/${encodeURIComponent(jobId)}/allocations`,
      ),
    refetchInterval: 10_000,
  })
  return (
    <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto', maxHeight: 480 }}>
      {JSON.stringify(allocs.data ?? [], null, 2)}
    </pre>
  )
}
