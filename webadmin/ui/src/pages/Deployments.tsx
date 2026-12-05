import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Drawer, Space, Table, Tag, Typography, message } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { api } from '../api/client'
import { ScalarDescriptions } from '../components/ScalarDescriptions'
import JsonBlock from '../components/JsonBlock'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

interface Deployment {
  ID: string
  JobID?: string
  Namespace?: string
  Status?: string
  JobVersion?: number
  JobModifyIndex?: number
  CreateIndex?: number
  ModifyIndex?: number
}

export default function DeploymentsPage() {
  const { t } = useI18n()
  const can = useCan()
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [detail, setDetail] = useState<Deployment | null>(null)

  const deps = useQuery({
    queryKey: ['deployments', clusterId],
    queryFn: () => api.proxy<Deployment[]>(clusterId!, '/deployments'),
    enabled: !!clusterId,
    refetchInterval: 15_000,
  })
  const invalidate = () => qc.invalidateQueries({ queryKey: ['deployments', clusterId] })

  const act = useMutation({
    // Agent handlers require DeploymentID in the body (matching the URL id);
    // promote defaults to all canaries, pause=true actually pauses.
    mutationFn: ({ id, op }: { id: string; op: string }) => {
      const body: Record<string, unknown> = { DeploymentID: id }
      if (op === 'promote') body.All = true
      if (op === 'pause') body.Pause = true
      return api.proxySend(clusterId!, `/deployment/${op}/${id}`, 'PUT', body)
    },
    onSuccess: (_, v) => { message.success(t('dep.ok').replace('{op}', v.op)); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  const statusColor = (s?: string) =>
    s === 'successful' ? 'green' : s === 'failed' ? 'red' : s === 'running' || s === 'pending' ? 'orange' : 'default'

  const opPerm: Record<string, [string, string]> = {
    promote: ['deploy', 'promote'], pause: ['deploy', 'pause'],
    unblock: ['deploy', 'write'], fail: ['deploy', 'fail'],
  }
  const actionBtn = (op: string, label: string, danger = false) => {
    const [res, actName] = opPerm[op] ?? ['deploy', 'write']
    if (!can(res, actName) || !detail) return null
    return (
      <Button key={op} size="small" danger={danger}
        onClick={() => act.mutate({ id: detail.ID, op })}>
        {label}
      </Button>
    )
  }

  return (
    <div className="page">
      <Card
        title={t('dep.title')}
        extra={<Button icon={<ReloadOutlined />} onClick={invalidate}>{t('common.refresh')}</Button>}
      >
        <Table<Deployment>
          rowKey="ID"
          size="small"
          loading={deps.isLoading}
          dataSource={deps.data ?? []}
          pagination={{ pageSize: 20 }}
          onRow={(d) => ({ onClick: () => setDetail(d), style: { cursor: 'pointer' } })}
          columns={[
            { title: t('dep.col'), dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            { title: t('col.job'), dataIndex: 'JobID' },
            { title: t('col.namespace'), dataIndex: 'Namespace', render: (v) => v || 'default' },
            { title: t('col.version'), dataIndex: 'JobVersion' },
            {
              title: t('col.status'),
              dataIndex: 'Status',
              render: (s?: string) => <Tag color={statusColor(s)}>{s ?? '-'}</Tag>,
            },
          ]}
        />
        {deps.data?.length === 0 && <Typography.Text type="secondary">{t('dep.none')}</Typography.Text>}
      </Card>

      <Drawer
        title={detail ? `${t('dep.drawer')} ${detail.ID.slice(0, 8)} — ${detail.JobID ?? ''}` : ''}
        open={!!detail}
        onClose={() => setDetail(null)}
        width={640}
        extra={
          detail && (
            <Space>
              {actionBtn('promote', t('dep.promote'))}
              {actionBtn('pause', t('dep.pause'), true)}
              {actionBtn('unblock', t('dep.unblock'))}
              {actionBtn('fail', t('dep.fail'), true)}
            </Space>
          )
        }
      >
        <ScalarDescriptions data={detail ?? {}} />
          <div style={{ marginTop: 12 }}><JsonBlock data={detail ?? {}} /></div>
      </Drawer>
    </div>
  )
}
