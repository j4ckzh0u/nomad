import { useQuery } from '@tanstack/react-query'
import { Card, Table, Tag, Typography } from 'antd'
import { api, type AuditEntry } from '../api/client'

export default function AuditPage() {
  const audit = useQuery({ queryKey: ['audit'], queryFn: api.listAudit, refetchInterval: 30_000 })

  return (
    <div className="page">
      <Card title="Audit Log">
        <Table<AuditEntry>
          rowKey="id"
          size="small"
          loading={audit.isLoading}
          dataSource={audit.data ?? []}
          pagination={{ pageSize: 50 }}
          columns={[
            {
              title: 'Time',
              dataIndex: 'created_at',
              render: (t: number) => new Date(t * 1000).toLocaleString(),
            },
            { title: 'User', dataIndex: 'username' },
            { title: 'Action', dataIndex: 'action', render: (a: string) => <Tag>{a}</Tag> },
            { title: 'Method', dataIndex: 'method', width: 80 },
            { title: 'Path', dataIndex: 'path', ellipsis: true },
            {
              title: 'Status',
              dataIndex: 'status_code',
              width: 80,
              render: (c: number) => (
                <Tag color={c >= 400 ? 'red' : 'green'}>{c}</Tag>
              ),
            },
            { title: 'Detail', dataIndex: 'detail', ellipsis: true },
            { title: 'IP', dataIndex: 'ip', width: 120 },
          ]}
        />
        {audit.data?.length === 0 && (
          <Typography.Text type="secondary">No audit entries yet.</Typography.Text>
        )}
      </Card>
    </div>
  )
}
