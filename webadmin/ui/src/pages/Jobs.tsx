import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Card, Table, Tag, Typography } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface NomadJob {
  ID: string
  Name?: string
  Type?: string
  Status?: string
  Namespace?: string
  NodePool?: string
  Priority?: number
  SubmitTime?: number // ns
  JobSummary?: {
    Summary?: Record<string, {
      Running?: number; Queued?: number; Starting?: number
      Complete?: number; Failed?: number; Lost?: number; Unknown?: number
    }>
  }
}

const statusColor = (s?: string) =>
  s === 'running' ? 'green' : s === 'pending' ? 'orange' : s === 'dead' ? 'red' : 'default'

export default function JobsPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const nav = useNavigate()
  const jobs = useQuery({
    queryKey: ['jobs', clusterId],
    queryFn: () => api.proxy<NomadJob[]>(clusterId!, '/jobs'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  const data = jobs.data ?? []
  return (
    <div className="page">
      <Card
        title="Jobs"
        extra={
          <Link to="/jobs/new">
            <Button type="primary" icon={<PlusOutlined />}>New Job</Button>
          </Link>
        }
      >
        <Table<NomadJob>
          rowKey="ID"
          size="small"
          loading={jobs.isLoading}
          dataSource={data}
          pagination={{ pageSize: 20 }}
          onRow={(j) => ({
            onClick: () => nav(`/jobs/${encodeURIComponent(j.ID)}`),
            style: { cursor: 'pointer' },
          })}
          columns={[
            { title: 'Job', dataIndex: 'ID', render: (v: string, j) => (
              <span>
                <Typography.Text strong>{v}</Typography.Text>
                {j.Name && j.Name !== v && <Typography.Text type="secondary"> ({j.Name})</Typography.Text>}
              </span>
            ) },
            { title: 'Type', dataIndex: 'Type', width: 90 },
            { title: 'Namespace', dataIndex: 'Namespace', width: 110 },
            { title: 'Pool', dataIndex: 'NodePool', width: 90, render: (v?: string) => v || 'default' },
            {
              title: 'Status',
              dataIndex: 'Status',
              width: 100,
              render: (s?: string) => <Tag color={statusColor(s)}>{s ?? '-'}</Tag>,
            },
            {
              title: 'Instances',
              width: 160,
              render: (_, j) => {
                const groups = Object.values(j.JobSummary?.Summary ?? {})
                const run = groups.reduce((n, g) => n + (g.Running ?? 0) + (g.Starting ?? 0), 0)
                const bad = groups.reduce((n, g) => n + (g.Failed ?? 0) + (g.Lost ?? 0), 0)
                const queued = groups.reduce((n, g) => n + (g.Queued ?? 0), 0)
                return (
                  <span>
                    <Typography.Text type={bad ? 'danger' : undefined}>{run} running</Typography.Text>
                    {queued > 0 && <Typography.Text type="warning"> · {queued} queued</Typography.Text>}
                    {bad > 0 && <Typography.Text type="danger"> · {bad} failed</Typography.Text>}
                  </span>
                )
              },
            },
            {
              title: 'Submitted',
              dataIndex: 'SubmitTime',
              width: 170,
              render: (t?: number) => (t ? new Date(t / 1e6).toLocaleString() : '-'),
            },
            {
              title: '',
              width: 80,
              render: (_, j) => (
                <Link to={`/jobs/${encodeURIComponent(j.ID)}`} onClick={(e) => e.stopPropagation()}>
                  <Button size="small" type="link">Detail</Button>
                </Link>
              ),
            },
          ]}
        />
        {data.length === 0 && !jobs.isLoading && (
          <Typography.Text type="secondary">
            No jobs yet. Click "New Job" to create one from the form or HCL.
          </Typography.Text>
        )}
      </Card>
    </div>
  )
}
