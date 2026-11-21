import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Button, Card, Table, Tag } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface NomadJob {
  ID: string
  Name?: string
  Type?: string
  Status?: string
  Namespace?: string
  CreateIndex?: number
  ModifyIndex?: number
  JobSummary?: { Summary?: Record<string, Record<string, number>> }
}

export default function JobsPage() {
  const clusterId = useAppStore((s) => s.clusterId)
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
          columns={[
            { title: 'Job ID', dataIndex: 'ID' },
            { title: 'Name', dataIndex: 'Name', render: (v) => v || '-' },
            { title: 'Type', dataIndex: 'Type' },
            { title: 'Namespace', dataIndex: 'Namespace' },
            {
              title: 'Status',
              dataIndex: 'Status',
              render: (s?: string) => <Tag color={s === 'running' ? 'green' : 'default'}>{s ?? '-'}</Tag>,
            },
            {
              title: '',
              render: (_, j) => (
                <Link to={`/jobs/${encodeURIComponent(j.ID)}`}>
                  <Button size="small" type="link">Detail</Button>
                </Link>
              ),
            },
          ]}
        />
      </Card>
    </div>
  )
}
