import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Form, Input, Modal, Popconfirm, Space, Table, Typography, message } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

interface NodePool {
  Name: string
  Description?: string
  Meta?: Record<string, string>
}

export default function NodePoolsPage() {
  const { t } = useI18n()
  const can = useCan()
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm()

  const pools = useQuery({
    queryKey: ['nodepools', clusterId],
    queryFn: () => api.proxy<NodePool[]>(clusterId!, '/node/pools'),
    enabled: !!clusterId,
  })
  const invalidate = () => qc.invalidateQueries({ queryKey: ['nodepools', clusterId] })

  const create = useMutation({
    mutationFn: (v: { Name: string; Description?: string }) =>
      api.proxySend(clusterId!, '/node/pools', 'PUT', v),
    onSuccess: () => { message.success(t('nodepools.created')); setOpen(false); form.resetFields(); invalidate() },
    onError: (e) => message.error(e.message),
  })
  const remove = useMutation({
    mutationFn: (name: string) => api.proxySend(clusterId!, `/node/pool/${encodeURIComponent(name)}`, 'DELETE'),
    onSuccess: () => { message.success(t('nodepools.deleted')); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  return (
    <div className="page">
      <Card
        title={t('nodepools.title')}
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={invalidate}>{t('common.refresh')}</Button>
            {can('node', 'write') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>{t('common.create')}</Button>}
          </Space>
        }
      >
        <Table<NodePool>
          rowKey="Name"
          size="small"
          loading={pools.isLoading}
          dataSource={pools.data ?? []}
          pagination={false}
          columns={[
            { title: t('col.name'), dataIndex: 'Name' },
            { title: t('col.description'), dataIndex: 'Description', render: (v) => v || '-' },
            {
              title: t('col.actions'),
              render: (_, p) =>
                p.Name === 'default' || p.Name === 'all' ? null : can('node', 'write') ? (
                  <Popconfirm title={t('nodepools.deleteQ').replace('{name}', p.Name)} onConfirm={() => remove.mutate(p.Name)}>
                    <Button size="small" danger>{t('common.delete')}</Button>
                  </Popconfirm>
                ) : null,
            },
          ]}
        />
        {pools.data?.length === 0 && <Typography.Text type="secondary">{t('nodepools.none')}</Typography.Text>}
      </Card>
      <Modal title={t('nodepools.createTitle')} open={open} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={create.isPending}>
        <Form form={form} layout="vertical" onFinish={(v) => create.mutate({ Name: v.Name, Description: v.Description })}>
          <Form.Item name="Name" label={t('col.name')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="Description" label={t('col.description')}><Input /></Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
