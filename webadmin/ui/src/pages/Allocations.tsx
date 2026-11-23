import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Input, message, Modal, Popconfirm, Space, Table, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'
import AllocServiceView from '../components/AllocServiceView'

function fmtTime(nsOrSec: number) {
  // Nomad returns timestamps in nanoseconds; tolerate seconds too.
  const ms = nsOrSec > 1e15 ? nsOrSec / 1e6 : nsOrSec * 1000
  return new Date(ms).toLocaleString()
}

interface Allocation {
  ID: string
  JobID: string
  Namespace: string
  NodeID: string
  NodeName?: string
  TaskGroup: string
  ClientStatus: string
  DesiredStatus: string
  CreateTime: number
  ModifyTime: number
  TaskStates?: Record<string, { State: string; Failed?: boolean }>
}

export default function AllocationsPage() {
  const { t } = useI18n()
  const can = useCan()
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [jobFilter, setJobFilter] = useState('')
  const [openAlloc, setOpenAlloc] = useState<Allocation | null>(null)

  const allocs = useQuery({
    queryKey: ['allocs', clusterId, jobFilter],
    queryFn: () =>
      api.proxy<Allocation[]>(
        clusterId!,
        `/allocations?namespace=default${jobFilter ? `&job=${encodeURIComponent(jobFilter)}` : ''}`,
      ),
    enabled: !!clusterId,
    refetchInterval: 10_000,
  })

  const act = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'stop' | 'restart' }) =>
      op === 'stop'
        ? api.proxySend(clusterId!, `/allocation/${id}/stop`, 'PUT')
        : api.proxySend(clusterId!, `/client/allocation/${id}/restart`, 'PUT'),
    onSuccess: (_d, v) => { message.success(`alloc ${v.op} requested`); qc.invalidateQueries({ queryKey: ['allocs'] }) },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>{t('dash.selectCluster')}</Card>

  const statusColor = (s: string) =>
    s === 'running' ? 'green' : s === 'pending' || s === 'starting' ? 'orange' : s === 'complete' ? 'blue' : 'red'

  return (
    <div className="page">
      <Card
        title={t('alloc.title')}
        extra={
          <Space>
            <Input
              placeholder={t('alloc.filterJob')}
              allowClear
              style={{ width: 220 }}
              onChange={(e) => setJobFilter(e.target.value)}
            />
            <Button icon={<ReloadOutlined />} onClick={() => allocs.refetch()}>{t('files.refresh')}</Button>
          </Space>
        }
      >
        <Table<Allocation>
          rowKey="ID"
          size="small"
          loading={allocs.isLoading}
          dataSource={allocs.data ?? []}
          pagination={{ pageSize: 20 }}
          onRow={(a) => ({ onClick: () => setOpenAlloc(a), style: { cursor: 'pointer' } })}
          columns={[
            { title: t('col.id'), dataIndex: 'ID', render: (v: string) => v.slice(0, 8) },
            { title: t('svc.job'), dataIndex: 'JobID' },
            { title: t('svc.taskGroup'), dataIndex: 'TaskGroup' },
            { title: t('col.node'), render: (_, a) => a.NodeName || a.NodeID.slice(0, 8) },
            {
              title: t('svc.status'),
              dataIndex: 'ClientStatus',
              render: (s: string) => <Tag color={statusColor(s)}>{s}</Tag>,
            },
            { title: t('svc.desired'), dataIndex: 'DesiredStatus' },
            {
              title: t('col.created'),
              dataIndex: 'CreateTime',
              render: (t: number) => fmtTime(t),
            },
          ]}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('alloc.hint')}
        </Typography.Text>
      </Card>

      <Modal
        title={openAlloc ? `${t('alloc.instance')} ${openAlloc.JobID} / ${openAlloc.ID.slice(0, 8)}` : ''}
        open={!!openAlloc}
        onCancel={() => setOpenAlloc(null)}
        footer={null}
        width={920}
        destroyOnHidden
      >
        {openAlloc && clusterId && (
          <>
            <Space style={{ marginBottom: 8 }}>
              <Tag>{openAlloc.ClientStatus}</Tag>
              {can('alloc', 'stop') && (
                <Popconfirm title={t('alloc.stopQ')} onConfirm={() => act.mutate({ id: openAlloc.ID, op: 'stop' })}>
                  <Button size="small" danger disabled={openAlloc.ClientStatus !== 'running'}>{t('alloc.stop')}</Button>
                </Popconfirm>
              )}
              {can('alloc', 'restart') && (
                <Popconfirm title={t('alloc.restartQ')} onConfirm={() => act.mutate({ id: openAlloc.ID, op: 'restart' })}>
                  <Button size="small" disabled={openAlloc.ClientStatus !== 'running'}>{t('alloc.restart')}</Button>
                </Popconfirm>
              )}
            </Space>
            <AllocServiceView clusterId={clusterId} allocId={openAlloc.ID} />
          </>
        )}
      </Modal>
    </div>
  )
}

