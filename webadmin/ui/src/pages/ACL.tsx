import { useQuery } from '@tanstack/react-query'
import { Button, Card, Drawer, Table, Tabs, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'

interface ACLEntry {
  Name?: string
  Description?: string
  Type?: string
  Policies?: unknown
  Rules?: unknown
  Global?: boolean
  CreateTime?: number
  ExpirationTime?: number
  AccessorID?: string
}

function MaskedCell({ v }: { v: unknown }) {
  if (v == null) return <>-</>
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return <code style={{ fontSize: 11 }}>{s.length > 120 ? s.slice(0, 120) + '…' : s}</code>
}

export default function ACLPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const [detail, setDetail] = useState<{ title: string; data: unknown } | null>(null)

  const tokens = useQuery({
    queryKey: ['acl-tokens', clusterId],
    queryFn: () => api.proxy<ACLEntry[]>(clusterId!, '/acl/tokens'),
    enabled: !!clusterId,
  })
  const policies = useQuery({
    queryKey: ['acl-policies', clusterId],
    queryFn: () => api.proxy<ACLEntry[]>(clusterId!, '/acl/policies'),
    enabled: !!clusterId,
  })
  const roles = useQuery({
    queryKey: ['acl-roles', clusterId],
    queryFn: () => api.proxy<ACLEntry[]>(clusterId!, '/acl/roles'),
    enabled: !!clusterId,
  })

  const refresh = () => { tokens.refetch(); policies.refetch(); roles.refetch() }
  if (!clusterId) return <Card>Select a cluster first.</Card>

  const err = (q: { isError: boolean; error: unknown }) =>
    q.isError ? (
      <Typography.Text type="warning">
        {q.error instanceof Error ? q.error.message : 'request failed'} (may require ACL enabled / Enterprise)
      </Typography.Text>
    ) : null

  return (
    <div className="page">
      <Card
        title="ACL"
        extra={<Button icon={<ReloadOutlined />} onClick={refresh}>Refresh</Button>}
      >
        <Tabs
          items={[
            {
              key: 'tokens',
              label: 'Tokens',
              children: (
                <>
                  {err(tokens)}
                  <Table<ACLEntry>
                    rowKey={(t) => t.AccessorID ?? t.Name ?? ''}
                    size="small"
                    loading={tokens.isLoading}
                    dataSource={tokens.data ?? []}
                    pagination={{ pageSize: 20 }}
                    onRow={(t) => ({ onClick: () => setDetail({ title: 'Token', data: t }), style: { cursor: 'pointer' } })}
                    columns={[
                      { title: 'Name', dataIndex: 'Name', render: (v) => v || '-' },
                      { title: 'Type', dataIndex: 'Type', render: (v) => v || '-' },
                      { title: 'Global', dataIndex: 'Global', render: (v) => v ? <Tag color="blue">global</Tag> : '-' },
                      {
                        title: 'Expires',
                        dataIndex: 'ExpirationTime',
                        render: (t?: number) => (t ? new Date(t * 1000).toLocaleString() : 'never'),
                      },
                    ]}
                  />
                </>
              ),
            },
            {
              key: 'policies',
              label: 'Policies',
              children: (
                <>
                  {err(policies)}
                  <Table<ACLEntry>
                    rowKey={(t) => t.Name ?? ''}
                    size="small"
                    loading={policies.isLoading}
                    dataSource={policies.data ?? []}
                    pagination={{ pageSize: 20 }}
                    onRow={(t) => ({ onClick: () => setDetail({ title: 'Policy', data: t }), style: { cursor: 'pointer' } })}
                    columns={[
                      { title: 'Name', dataIndex: 'Name' },
                      { title: 'Description', dataIndex: 'Description', render: (v) => v || '-' },
                      { title: 'Rules', render: (_, t) => <MaskedCell v={t.Rules} /> },
                    ]}
                  />
                </>
              ),
            },
            {
              key: 'roles',
              label: 'Roles',
              children: (
                <>
                  {err(roles)}
                  <Table<ACLEntry>
                    rowKey={(t) => t.Name ?? ''}
                    size="small"
                    loading={roles.isLoading}
                    dataSource={roles.data ?? []}
                    pagination={{ pageSize: 20 }}
                    onRow={(t) => ({ onClick: () => setDetail({ title: 'Role', data: t }), style: { cursor: 'pointer' } })}
                    columns={[
                      { title: 'Name', dataIndex: 'Name' },
                      { title: 'Description', dataIndex: 'Description', render: (v) => v || '-' },
                      { title: 'Policies', render: (_, t) => <MaskedCell v={t.Policies} /> },
                    ]}
                  />
                </>
              ),
            },
          ]}
        />
      </Card>

      <Drawer title={detail?.title} open={!!detail} onClose={() => setDetail(null)} width={640}>
        <ScalarDescriptions data={detail?.data ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail?.data ?? {}} /></div>
      </Drawer>
    </div>
  )
}
