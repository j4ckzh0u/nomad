import { useQuery } from '@tanstack/react-query'
import { Card, Col, Row, Statistic, Table, Tag, Typography } from 'antd'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface NomadJob {
  ID: string
  Name?: string
  Type?: string
  Status?: string
  Namespace?: string
  JobSummary?: { Summary?: Record<string, Record<string, number>> }
}

interface NomadNode {
  ID: string
  Name: string
  Status: string
  Datacenter?: string
  NodeResources?: { Processors?: { topology?: { Cores?: number } } }
}

export default function DashboardPage() {
  const clusterId = useAppStore((s) => s.clusterId)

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

  if (!clusterId) {
    return <Typography.Text type="secondary">Select a cluster first.</Typography.Text>
  }

  const h = health.data
  const nodeList = nodes.data ?? []
  const jobList = jobs.data ?? []

  return (
    <div className="page">
      <Row gutter={16}>
        <Col span={6}>
          <Card><Statistic title="Leader" value={h?.leader ?? '-'} /></Card>
        </Col>
        <Col span={6}>
          <Card><Statistic title="Nodes" value={h?.nodes ?? '-'} /></Card>
        </Col>
        <Col span={6}>
          <Card><Statistic title="Jobs" value={h?.jobs ?? '-'} /></Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic
              title="Cluster"
              value={h?.status ?? (health.isLoading ? 'checking' : 'unknown')}
              valueStyle={{ color: h?.status === 'up' ? '#3f8600' : '#cf1322' }}
            />
          </Card>
        </Col>
      </Row>

      <Card title="Nodes" style={{ marginTop: 16 }} loading={nodes.isLoading}>
        <Table<NomadNode>
          rowKey="ID"
          size="small"
          dataSource={nodeList}
          pagination={false}
          columns={[
            { title: 'Name', dataIndex: 'Name' },
            { title: 'ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            {
              title: 'Status',
              dataIndex: 'Status',
              render: (s: string) => <Tag color={s === 'ready' ? 'green' : 'orange'}>{s}</Tag>,
            },
            { title: 'Datacenter', dataIndex: 'Datacenter' },
          ]}
        />
      </Card>

      <Card title="Jobs" style={{ marginTop: 16 }} loading={jobs.isLoading}>
        <Table<NomadJob>
          rowKey="ID"
          size="small"
          dataSource={jobList}
          pagination={false}
          columns={[
            { title: 'ID', dataIndex: 'ID' },
            { title: 'Type', dataIndex: 'Type' },
            { title: 'Namespace', dataIndex: 'Namespace' },
            {
              title: 'Status',
              dataIndex: 'Status',
              render: (s?: string) => <Tag>{s ?? '-'}</Tag>,
            },
          ]}
        />
      </Card>
    </div>
  )
}
