import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Card, Table, Tag, Typography } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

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
  const { t } = useI18n()
  const can = useCan()
  const clusterId = useAppStore((s) => s.clusterId)
  const nav = useNavigate()
  const jobs = useQuery({
    queryKey: ['jobs', clusterId],
    queryFn: () => api.proxy<NomadJob[]>(clusterId!, '/jobs'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })

  if (!clusterId) return <Card>{t('dash.selectCluster')}</Card>

  const data = jobs.data ?? []
  return (
    <div className="page">
      <Card
        title={t('jobs.title')}
        extra={
          can('job', 'write') && (
            <Link to="/jobs/new">
              <Button type="primary" icon={<PlusOutlined />}>{t('jobs.newJob')}</Button>
            </Link>
          )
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
            { title: t('col.type'), dataIndex: 'Type', width: 90 },
            { title: t('col.namespace'), dataIndex: 'Namespace', width: 110 },
            { title: t('jobs.pool'), dataIndex: 'NodePool', width: 90, render: (v?: string) => v || 'default' },
            {
              title: t('col.status'),
              dataIndex: 'Status',
              width: 100,
              render: (s?: string) => <Tag color={statusColor(s)}>{s ?? '-'}</Tag>,
            },
            {
              title: t('col.instances'),
              width: 160,
              render: (_, j) => {
                const groups = Object.values(j.JobSummary?.Summary ?? {})
                const run = groups.reduce((n, g) => n + (g.Running ?? 0) + (g.Starting ?? 0), 0)
                const bad = groups.reduce((n, g) => n + (g.Failed ?? 0) + (g.Lost ?? 0), 0)
                const queued = groups.reduce((n, g) => n + (g.Queued ?? 0), 0)
                return (
                  <span>
                    <Typography.Text type={bad ? 'danger' : undefined}>{run} {t('jobs.running')}</Typography.Text>
                    {queued > 0 && <Typography.Text type="warning"> · {queued} {t('jobs.queued')}</Typography.Text>}
                    {bad > 0 && <Typography.Text type="danger"> · {bad} {t('jobs.failed')}</Typography.Text>}
                  </span>
                )
              },
            },
            {
              title: t('col.submitted'),
              dataIndex: 'SubmitTime',
              width: 170,
              render: (t?: number) => (t ? new Date(t / 1e6).toLocaleString() : '-'),
            },
            {
              title: '',
              width: 80,
              render: (_, j) => (
                <Link to={`/jobs/${encodeURIComponent(j.ID)}`} onClick={(e) => e.stopPropagation()}>
                  <Button size="small" type="link">{t('jobs.detail')}</Button>
                </Link>
              ),
            },
          ]}
        />
        {data.length === 0 && !jobs.isLoading && (
          <Typography.Text type="secondary">
            {t('jobs.empty')}
          </Typography.Text>
        )}
      </Card>
    </div>
  )
}
