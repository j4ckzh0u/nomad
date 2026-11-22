import { useQuery } from '@tanstack/react-query'
import { Button, Card, Drawer, Input, Table, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'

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
  const { t } = useI18n()
  const clusterId = useAppStore((s) => s.clusterId)
  const [filter, setFilter] = useState('')
  const [detail, setDetail] = useState<Service | null>(null)

  const svcs = useQuery({
    queryKey: ['services', clusterId, filter],
    queryFn: () => api.proxy<Service[]>(clusterId!, `/services?prefix=${encodeURIComponent(filter)}`),
    enabled: !!clusterId,
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  return (
    <div className="page">
      <Card
        title={t('services.title')}
        extra={
          <span style={{ display: 'flex', gap: 8 }}>
            <Input.Search placeholder={t('services.prefixPh')} allowClear style={{ width: 240 }} onSearch={setFilter} />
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
            { title: t('col.name'), dataIndex: 'Name' },
            { title: t('col.provider'), dataIndex: 'Provider', render: (v) => v || 'nomad' },
            { title: t('col.namespace'), dataIndex: 'Namespace', render: (v) => v || 'default' },
            { title: t('col.address'), dataIndex: 'Address', render: (v, s) => v || (s.Port ? `:${s.Port}` : '-') },
            { title: t('col.port'), dataIndex: 'Port', render: (v) => v ?? '-' },
            {
              title: t('col.tags'),
              dataIndex: 'Tags',
              render: (tags?: string[]) => (tags ?? []).map((t) => <Tag key={t}>{t}</Tag>),
            },
          ]}
        />
        {svcs.data?.length === 0 && <Typography.Text type="secondary">{t('services.none')}</Typography.Text>}
      </Card>

      <Drawer title={detail?.Name} open={!!detail} onClose={() => setDetail(null)} width={560}>
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
      </Drawer>
    </div>
  )
}
