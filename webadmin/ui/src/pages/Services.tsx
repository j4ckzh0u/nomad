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

interface HostNetworkInfo {
  Name: string
  CIDR?: string
  Interface?: string
  ReservedPorts?: string
}

interface NodeListEntry {
  ID: string
  Name: string
}

interface NodeDetail {
  ID: string
  Name: string
  NodeResources?: {
    Networks?: { Device?: string; CIDR?: string; IP?: string }[]
    MinDynamicPort?: number
    MaxDynamicPort?: number
  }
  HostNetworks?: Record<string, HostNetworkInfo>
}

interface HostNetworkRow {
  node: string
  name: string
  cidr: string
  iface: string
  reserved: string
  dynamic: string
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

  // Host networks live on each client node; aggregate them for a cluster view.
  const hostNets = useQuery({
    queryKey: ['host-networks', clusterId],
    queryFn: async () => {
      const nodes = await api.proxy<NodeListEntry[]>(clusterId!, '/nodes')
      const details = await Promise.all(
        (nodes ?? []).map((n) =>
          api.proxy<NodeDetail>(clusterId!, `/node/${n.ID}`).catch(() => null),
        ),
      )
      const rows: HostNetworkRow[] = []
      for (const d of details) {
        if (!d) continue
        const nets = d.NodeResources?.Networks ?? []
        const primary = nets[0]
        const dynamic =
          d.NodeResources?.MinDynamicPort && d.NodeResources?.MaxDynamicPort
            ? `${d.NodeResources.MinDynamicPort}-${d.NodeResources.MaxDynamicPort}`
            : '-'
        const host = Object.values(d.HostNetworks ?? {})
        if (host.length === 0 && primary) {
          rows.push({ node: d.Name, name: 'default', cidr: primary.CIDR || primary.IP || '-', iface: primary.Device ?? '-', reserved: '-', dynamic })
        }
        for (const h of host) {
          rows.push({ node: d.Name, name: h.Name, cidr: h.CIDR ?? '-', iface: h.Interface ?? '-', reserved: h.ReservedPorts || '-', dynamic })
        }
      }
      return rows
    },
    enabled: !!clusterId,
    refetchInterval: 60_000,
    retry: false,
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

      <Card title={t('services.hostNetworks')} style={{ marginTop: 16 }} loading={hostNets.isLoading}>
        <Table<HostNetworkRow>
          rowKey={(r) => `${r.node}/${r.name}`}
          size="small"
          dataSource={hostNets.data ?? []}
          pagination={false}
          columns={[
            { title: t('col.node'), dataIndex: 'node' },
            { title: t('col.name'), dataIndex: 'name', render: (v: string) => <Tag>{v}</Tag> },
            { title: 'CIDR', dataIndex: 'cidr' },
            { title: t('services.iface'), dataIndex: 'iface' },
            { title: t('services.reservedPorts'), dataIndex: 'reserved' },
            { title: t('services.dynamicPorts'), dataIndex: 'dynamic' },
          ]}
        />
        {(hostNets.data?.length ?? 0) === 0 && !hostNets.isLoading && (
          <Typography.Text type="secondary">{t('services.noHostNets')}</Typography.Text>
        )}
      </Card>

      <Drawer title={detail?.Name} open={!!detail} onClose={() => setDetail(null)} width={560}>
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
      </Drawer>
    </div>
  )
}
