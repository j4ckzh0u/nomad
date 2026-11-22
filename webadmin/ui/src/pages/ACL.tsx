import { useQuery } from '@tanstack/react-query'
import { Button, Card, Drawer, Table, Tabs, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'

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
  const { t } = useI18n()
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
  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  const err = (q: { isError: boolean; error: unknown }) =>
    q.isError ? (
      <Typography.Text type="warning">
        {q.error instanceof Error ? q.error.message : t('sentinel.reqFail')} {t('acl.entHint')}
      </Typography.Text>
    ) : null

  return (
    <div className="page">
      <Card
        title={t('acl.title')}
        extra={<Button icon={<ReloadOutlined />} onClick={refresh}>{t('common.refresh')}</Button>}
      >
        <Tabs
          items={[
            {
              key: 'tokens',
              label: t('acl.tokens'),
              children: (
                <>
                  {err(tokens)}
                  <Table<ACLEntry>
                    rowKey={(t) => t.AccessorID ?? t.Name ?? ''}
                    size="small"
                    loading={tokens.isLoading}
                    dataSource={tokens.data ?? []}
                    pagination={{ pageSize: 20 }}
                    onRow={(r) => ({ onClick: () => setDetail({ title: t('acl.token'), data: r }), style: { cursor: 'pointer' } })}
                    columns={[
                      { title: t('col.name'), dataIndex: 'Name', render: (v) => v || '-' },
                      { title: t('col.type'), dataIndex: 'Type', render: (v) => v || '-' },
                      { title: t('acl.global'), dataIndex: 'Global', render: (v) => v ? <Tag color="blue">{t('acl.global')}</Tag> : '-' },
                      {
                        title: t('acl.expires'),
                        dataIndex: 'ExpirationTime',
                        render: (exp?: number) => (exp ? new Date(exp * 1000).toLocaleString() : t('acl.never')),
                      },
                    ]}
                  />
                </>
              ),
            },
            {
              key: 'policies',
              label: t('acl.policies'),
              children: (
                <>
                  {err(policies)}
                  <Table<ACLEntry>
                    rowKey={(t) => t.Name ?? ''}
                    size="small"
                    loading={policies.isLoading}
                    dataSource={policies.data ?? []}
                    pagination={{ pageSize: 20 }}
                    onRow={(r) => ({ onClick: () => setDetail({ title: t('acl.policy'), data: r }), style: { cursor: 'pointer' } })}
                    columns={[
                      { title: t('col.name'), dataIndex: 'Name' },
                      { title: t('col.description'), dataIndex: 'Description', render: (v) => v || '-' },
                      { title: t('acl.rules'), render: (_, t) => <MaskedCell v={t.Rules} /> },
                    ]}
                  />
                </>
              ),
            },
            {
              key: 'roles',
              label: t('acl.roles'),
              children: (
                <>
                  {err(roles)}
                  <Table<ACLEntry>
                    rowKey={(t) => t.Name ?? ''}
                    size="small"
                    loading={roles.isLoading}
                    dataSource={roles.data ?? []}
                    pagination={{ pageSize: 20 }}
                    onRow={(r) => ({ onClick: () => setDetail({ title: t('acl.role'), data: r }), style: { cursor: 'pointer' } })}
                    columns={[
                      { title: t('col.name'), dataIndex: 'Name' },
                      { title: t('col.description'), dataIndex: 'Description', render: (v) => v || '-' },
                      { title: t('acl.policiesCol'), render: (_, t) => <MaskedCell v={t.Policies} /> },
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
