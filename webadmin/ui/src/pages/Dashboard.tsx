import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Card, Col, Row, Statistic, Table, Tag, Typography } from 'antd'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'

interface NomadJob {
  ID: string
  Name?: string
  Type?: string
  Status?: string
  Namespace?: string
  JobSummary?: { Summary?: Record<string, Record<string, number>> }
}

interface AggRow {
  cluster: { id: string; name: string; nomad_addr: string }
  health: { status?: string; leader?: string; nodes?: number; jobs?: number }
}

interface NomadNode {
  ID: string
  Name: string
  Status: string
  Datacenter?: string
  SchedulingEligibility?: string
}

interface NomadEval {
  ID: string
  Type?: string
  TriggeredBy?: string
  JobID?: string
  Status?: string
  CreateTime?: number
  ModifyTime?: number
}

function fmtNs(ns?: number) {
  return ns && ns > 1e15 ? new Date(ns / 1e6).toLocaleTimeString() : '-'
}

export default function DashboardPage() {
  const { t } = useI18n()
  const clusterId = useAppStore((s) => s.clusterId)

  const clusters = useQuery({
    queryKey: ['clusters'],
    queryFn: () => api.listClusters(),
    refetchInterval: 30_000,
  })
  const allHealth = useQuery({
    queryKey: ['all-health', (clusters.data ?? []).map((c) => c.id).join(',')],
    enabled: (clusters.data?.length ?? 0) > 1,
    refetchInterval: 15_000,
    queryFn: async () => {
      const list = clusters.data ?? []
      return Promise.all(
        list.map(async (c) => {
          try {
            return { cluster: c, health: await api.clusterHealth(c.id) }
          } catch {
            return { cluster: c, health: { status: 'down', error: 'unreachable' } as const }
          }
        }),
      )
    },
  })

  const health = useQuery({
    queryKey: ['health', clusterId],
    queryFn: () => api.clusterHealth(clusterId!),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })
  const jobs = useQuery({
    queryKey: ['jobs', clusterId],
    queryFn: () => api.proxy<NomadJob[]>(clusterId!, '/jobs'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })
  const nodes = useQuery({
    queryKey: ['nodes', clusterId],
    queryFn: () => api.proxy<NomadNode[]>(clusterId!, '/nodes'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })
  // Nomad's /event/stream is an infinite stream; the evaluations list is the
  // pollable equivalent for a "recent scheduling activity" view.
  const evals = useQuery({
    queryKey: ['recent-evals', clusterId],
    queryFn: async () => {
      const list = await api.proxy<NomadEval[]>(clusterId!, '/evaluations')
      return (list ?? [])
        .slice()
        .sort((a, b) => (b.ModifyTime ?? b.CreateTime ?? 0) - (a.ModifyTime ?? a.CreateTime ?? 0))
        .slice(0, 10)
    },
    enabled: !!clusterId,
    refetchInterval: 15_000,
    retry: false,
  })

  const h = health.data
  const showAggregate = (clusters.data?.length ?? 0) > 1
  const nodeList = nodes.data ?? []
  const jobList = jobs.data ?? []

  const aggRows = (allHealth.data ?? []) as AggRow[]
  const up = aggRows.filter((r) => r.health.status === 'up').length
  const down = aggRows.length - up
  const totalNodes = aggRows.reduce((n, r) => n + (r.health.nodes ?? 0), 0)
  const totalJobs = aggRows.reduce((n, r) => n + (r.health.jobs ?? 0), 0)
  const aggCard = showAggregate && (
    <Card title={t('dash.allClusters')} size="small" style={{ marginBottom: 16 }} loading={allHealth.isLoading}>
      <Table
        rowKey={(r: AggRow) => r.cluster.id}
        size="small"
        dataSource={aggRows}
        pagination={false}
        onRow={(r) => ({
          onClick: () => useAppStore.getState().setClusterId(r.cluster.id),
          style: { cursor: 'pointer' },
        })}
        summary={() => (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0}>
              <Typography.Text strong>
                {t('dash.totals')} ({up} {t('dash.up')} / {down} {t('dash.down')})
              </Typography.Text>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={1}>-</Table.Summary.Cell>
            <Table.Summary.Cell index={2}>
              <Tag color={down === 0 ? 'green' : 'red'}>{up}/{aggRows.length}</Tag>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={3}>-</Table.Summary.Cell>
            <Table.Summary.Cell index={4}>{totalNodes}</Table.Summary.Cell>
            <Table.Summary.Cell index={5}>{totalJobs}</Table.Summary.Cell>
          </Table.Summary.Row>
        )}
        columns={[
          {
            title: t('dash.cluster'),
            render: (_: unknown, r: AggRow) => (
              <span>
                {r.cluster.name}
                {clusterId && r.cluster.id === clusterId && <Tag color="blue" style={{ marginLeft: 8 }}>{t('dash.current')}</Tag>}
              </span>
            ),
          },
          { title: t('dash.addr'), render: (_: unknown, r: AggRow) => r.cluster.nomad_addr },
          {
            title: t('col.status'),
            render: (_: unknown, r: AggRow) => (
              <Tag color={r.health.status === 'up' ? 'green' : 'red'}>{r.health.status ?? '-'}</Tag>
            ),
          },
          { title: t('dash.leader'), render: (_: unknown, r: AggRow) => r.health.leader ?? '-' },
          { title: t('dash.nodes'), render: (_: unknown, r: AggRow) => r.health.nodes ?? '-' },
          { title: t('dash.jobs'), render: (_: unknown, r: AggRow) => r.health.jobs ?? '-' },
        ]}
      />
    </Card>
  )

  if (!clusterId) {
    return (
      <div className="page">
        {aggCard}
        <Typography.Text type="secondary">{t('dash.selectCluster')}</Typography.Text>
      </div>
    )
  }

  return (
    <div className="page">
      {aggCard}
      <Row gutter={16}>
        <Col span={6}>
          <Card><Statistic title={t('dash.leader')} value={h?.leader ?? '-'} /></Card>
        </Col>
        <Col span={6}>
          <Card><Statistic title={t('dash.nodes')} value={h?.nodes ?? '-'} /></Card>
        </Col>
        <Col span={6}>
          <Card><Statistic title={t('dash.jobs')} value={h?.jobs ?? '-'} /></Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic
              title={t('dash.cluster')}
              value={h?.status ?? (health.isLoading ? 'checking' : 'unknown')}
              valueStyle={{ color: h?.status === 'up' ? '#3f8600' : '#cf1322' }}
            />
          </Card>
        </Col>
      </Row>

      <Card title={t('dash.nodes')} style={{ marginTop: 16 }} loading={nodes.isLoading}>
        <Table<NomadNode>
          rowKey="ID"
          size="small"
          dataSource={nodeList}
          pagination={false}
          columns={[
            { title: t('col.name'), dataIndex: 'Name' },
            { title: t('col.id'), dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            {
              title: t('col.status'),
              dataIndex: 'Status',
              render: (s: string) => <Tag color={s === 'ready' ? 'green' : 'orange'}>{s}</Tag>,
            },
            { title: 'Datacenter', dataIndex: 'Datacenter' },
            {
              title: t('dash.eligibility'),
              dataIndex: 'SchedulingEligibility',
              render: (v?: string) => <Tag color={(v ?? 'eligible') === 'eligible' ? 'green' : 'orange'}>{v ?? 'eligible'}</Tag>,
            },
          ]}
        />
      </Card>

      <Card
        title={t('dash.recentEvals')}
        style={{ marginTop: 16 }}
        loading={evals.isLoading}
        extra={<Link to="/evaluations">{t('dash.viewAll')}</Link>}
      >
        <Table<NomadEval>
          rowKey="ID"
          size="small"
          dataSource={evals.data ?? []}
          pagination={false}
          columns={[
            { title: t('col.id'), dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            { title: t('svc.job'), dataIndex: 'JobID', render: (v?: string) => v ?? '-' },
            { title: t('col.type'), dataIndex: 'Type', render: (v?: string) => v ?? '-' },
            { title: t('dash.trigger'), dataIndex: 'TriggeredBy', render: (v?: string) => v ?? '-' },
            {
              title: t('col.status'),
              dataIndex: 'Status',
              render: (s?: string) => (
                <Tag color={s === 'complete' ? 'green' : s === 'failed' ? 'red' : s === 'blocked' ? 'orange' : 'default'}>
                  {s ?? '-'}
                </Tag>
              ),
            },
            { title: t('dash.time'), render: (_: unknown, e: NomadEval) => fmtNs(e.ModifyTime ?? e.CreateTime) },
          ]}
        />
      </Card>

      <Card
        title={t('dash.jobs')}
        style={{ marginTop: 16 }}
        loading={jobs.isLoading}
        extra={<Link to="/jobs">{t('dash.viewAll')}</Link>}
      >
        <Table<NomadJob>
          rowKey="ID"
          size="small"
          dataSource={jobList}
          pagination={false}
          onRow={(j) => ({
            onClick: () => { window.location.href = `/jobs/${encodeURIComponent(j.ID)}` },
            style: { cursor: 'pointer' },
          })}
          columns={[
            { title: t('jobs.title').replace(/s$/,''), dataIndex: 'ID', render: (v: string, j) => (
              <Link to={`/jobs/${encodeURIComponent(j.ID)}`} onClick={(e) => e.stopPropagation()}>{v}</Link>
            ) },
            { title: t('col.type'), dataIndex: 'Type' },
            { title: t('col.namespace'), dataIndex: 'Namespace' },
            {
              title: t('col.status'),
              dataIndex: 'Status',
              render: (s?: string) => <Tag color={s === 'running' ? 'green' : 'default'}>{s ?? '-'}</Tag>,
            },
            {
              title: t('col.instances'),
              render: (_: unknown, j: NomadJob) => {
                const groups = Object.values(j.JobSummary?.Summary ?? {})
                const run = groups.reduce((n, g) => n + (g.Running ?? 0) + (g.Starting ?? 0), 0)
                return run || '-'
              },
            },
          ]}
        />
      </Card>
    </div>
  )
}
