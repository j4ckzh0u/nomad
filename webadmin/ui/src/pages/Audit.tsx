import { useQuery } from '@tanstack/react-query'
import { Card, Table, Tag, Typography } from 'antd'
import { api, type AuditEntry } from '../api/client'
import { useI18n } from '../i18n'

export default function AuditPage() {
  const { t } = useI18n()
  const audit = useQuery({ queryKey: ['audit'], queryFn: api.listAudit, refetchInterval: 30_000 })

  return (
    <div className="page">
      <Card title={t('audit.title')}>
        <Table<AuditEntry>
          rowKey="id"
          size="small"
          loading={audit.isLoading}
          dataSource={audit.data ?? []}
          pagination={{ pageSize: 50 }}
          columns={[
            {
              title: t('audit.time'),
              dataIndex: 'created_at',
              render: (t: number) => new Date(t * 1000).toLocaleString(),
            },
            { title: t('audit.user'), dataIndex: 'username' },
            { title: t('audit.action'), dataIndex: 'action', render: (a: string) => <Tag>{a}</Tag> },
            { title: t('audit.method'), dataIndex: 'method', width: 80 },
            { title: t('audit.path'), dataIndex: 'path', ellipsis: true },
            {
              title: t('audit.status'),
              dataIndex: 'status_code',
              width: 80,
              render: (c: number) => (
                <Tag color={c >= 400 ? 'red' : 'green'}>{c}</Tag>
              ),
            },
            { title: t('audit.detail'), dataIndex: 'detail', ellipsis: true },
            { title: t('audit.ip'), dataIndex: 'ip', width: 120 },
          ]}
        />
        {audit.data?.length === 0 && (
          <Typography.Text type="secondary">{t('audit.none')}</Typography.Text>
        )}
      </Card>
    </div>
  )
}
