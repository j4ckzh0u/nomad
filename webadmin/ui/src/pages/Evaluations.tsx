import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Drawer, Popconfirm, Table, Tag, Typography, message } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

interface Evaluation {
  ID: string
  JobID?: string
  Namespace?: string
  Priority?: number
  Status?: string
  Type?: string
  TriggeredBy?: string
  CreateIndex?: number
  ModifyIndex?: number
}

export default function EvaluationsPage() {
  const { t } = useI18n()
  const can = useCan()
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [detail, setDetail] = useState<Evaluation | null>(null)
  const [selected, setSelected] = useState<string[]>([])

  const evals = useQuery({
    queryKey: ['evaluations', clusterId],
    queryFn: () => api.proxy<Evaluation[]>(clusterId!, '/evaluations'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })

  const del = useMutation({
    mutationFn: (ids: string[]) =>
      api.proxySend(clusterId!, '/evaluations', 'DELETE', { EvalIDs: ids }),
    onSuccess: () => {
      message.success(t('evals.deleted'))
      setSelected([])
      qc.invalidateQueries({ queryKey: ['evaluations', clusterId] })
    },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  return (
    <div className="page">
      <Card
        title={t('evals.title')}
        extra={
          <span>
            {can('cluster', 'write') && (
            <Popconfirm
              title={t('evals.deleteQ').replace('{n}', String(selected.length))}
              onConfirm={() => del.mutate(selected)}
              disabled={selected.length === 0}
            >
              <Button size="small" danger disabled={selected.length === 0} loading={del.isPending} style={{ marginRight: 8 }}>
                {t('common.delete')} ({selected.length})
              </Button>
            </Popconfirm>
            )}
            <Button icon={<ReloadOutlined />} onClick={() => evals.refetch()}>{t('common.refresh')}</Button>
          </span>
        }
      >
        <Table<Evaluation>
          rowKey="ID"
          size="small"
          loading={evals.isLoading}
          dataSource={evals.data ?? []}
          pagination={{ pageSize: 30 }}
          rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) }}
          onRow={(e) => ({ onClick: () => setDetail(e), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'ID', dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            { title: t('col.job'), dataIndex: 'JobID', render: (v) => v || '-' },
            { title: t('col.type'), dataIndex: 'Type', render: (v) => v || '-' },
            { title: t('evals.triggeredBy'), dataIndex: 'TriggeredBy', render: (v) => v || '-' },
            { title: t('col.priority'), dataIndex: 'Priority' },
            { title: t('col.namespace'), dataIndex: 'Namespace', render: (v) => v || 'default' },
            {
              title: t('col.status'),
              dataIndex: 'Status',
              render: (s?: string) => <Tag color={s === 'complete' ? 'green' : s === 'failed' ? 'red' : 'orange'}>{s ?? '-'}</Tag>,
            },
          ]}
        />
        {evals.data?.length === 0 && <Typography.Text type="secondary">{t('evals.none')}</Typography.Text>}
      </Card>

      <Drawer title={detail ? `${t('evals.drawer')} ${detail.ID.slice(0, 8)}` : ''} open={!!detail} onClose={() => setDetail(null)} width={600}>
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
      </Drawer>
    </div>
  )
}
