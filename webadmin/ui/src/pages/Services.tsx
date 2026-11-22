import { useQuery } from '@tanstack/react-query'
import { Button, Card, Drawer, Input, Table, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'

interface Service {
  Name: string
  Provider?: string
  Tags?: string[]
  Port?: number
  Address?: string
  AddressMode?: string
  Namespace?: string
  CreateIndex?: number
}

export default function ServicesPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const [filter, setFilter] = useState('')
  const [detail, setDetail] = useState<Service | null>(null)

  const svcs = useQuery({
    queryKey: ['services', clusterId, filter],
    queryFn: () => api.proxy<Service[]>(clusterId!, `/services?prefix=${encodeURIComponent(filter)}`),
    enabled: !!clusterId,
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  return (
    <div className="page">
      <Card
        title="Services"
        extra={
          <span style={{ display: 'flex', gap: 8 }}>
            <Input.Search placeholder="name prefix" allowClear style={{ width: 240 }} onSearch={setFilter} />
            <Button icon={<ReloadOutlined />} onClick={() => svcs.refetch()} />
          </span>
        }
      >
        <Table<Service>
          rowKey={(s) => `${s.Namespace ?? ''}/${s.Name}`}
          size="small"
          loading={svcs.isLoading}
          dataSource={svcs.data ?? []}
          pagination={{ pageSize: 30 }}
          onRow={(s) => ({ onClick: () => setDetail(s), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'Name', dataIndex: 'Name' },
            { title: 'Provider', dataIndex: 'Provider', render: (v) => v || 'nomad' },
            { title: 'Namespace', dataIndex: 'Namespace', render: (v) => v || 'default' },
            { title: 'Address', dataIndex: 'Address', render: (v, s) => v || (s.Port ? `:${s.Port}` : '-') },
            { title: 'Port', dataIndex: 'Port', render: (v) => v ?? '-' },
            {
              title: 'Tags',
              dataIndex: 'Tags',
              render: (tags?: string[]) => (tags ?? []).map((t) => <Tag key={t}>{t}</Tag>),
            },
          ]}
        />
        {svcs.data?.length === 0 && <Typography.Text type="secondary">No services registered.</Typography.Text>}
      </Card>

      <Drawer title={detail?.Name} open={!!detail} onClose={() => setDetail(null)} width={560}>
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
      </Drawer>
    </div>
  )
}
