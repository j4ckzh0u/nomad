import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Form, Input, Modal, Popconfirm, Space, Table, message } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

interface Namespace {
  Name: string
  Description?: string
  Quota?: string
  CreateIndex?: number
}

export default function NamespacesPage() {
  const { t } = useI18n()
  const can = useCan()
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm()

  const nss = useQuery({
    queryKey: ['namespaces', clusterId],
    queryFn: () => api.proxy<Namespace[]>(clusterId!, '/namespaces'),
    enabled: !!clusterId,
  })
  const invalidate = () => qc.invalidateQueries({ queryKey: ['namespaces', clusterId] })

  const create = useMutation({
    mutationFn: (v: { Name: string; Description?: string }) =>
      api.proxySend(clusterId!, '/namespace', 'PUT', v),
    onSuccess: () => { message.success(t('namespaces.created')); setOpen(false); form.resetFields(); invalidate() },
    onError: (e) => message.error(e.message),
  })
  const remove = useMutation({
    mutationFn: (name: string) => api.proxySend(clusterId!, `/namespace/${encodeURIComponent(name)}`, 'DELETE'),
    onSuccess: () => { message.success(t('namespaces.deleted')); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  return (
    <div className="page">
      <Card
        title={t('namespaces.title')}
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={invalidate}>{t('common.refresh')}</Button>
            {can('ns', 'write') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>{t('common.create')}</Button>}
          </Space>
        }
      >
        <Table<Namespace>
          rowKey="Name"
          size="small"
          loading={nss.isLoading}
          dataSource={nss.data ?? []}
          pagination={false}
          columns={[
            { title: t('col.name'), dataIndex: 'Name' },
            { title: t('col.description'), dataIndex: 'Description', render: (v) => v || '-' },
            { title: t('col.quota'), dataIndex: 'Quota', render: (v) => v || '-' },
            {
              title: t('col.actions'),
              render: (_, n) =>
                n.Name === 'default' || n.Name === 'prod' ? null : can('ns', 'write') ? (
                  <Popconfirm title={t('namespaces.deleteQ').replace('{name}', n.Name)} onConfirm={() => remove.mutate(n.Name)}>
                    <Button size="small" danger>{t('common.delete')}</Button>
                  </Popconfirm>
                ) : null,
            },
          ]}
        />
      </Card>
      <Modal title={t('namespaces.createTitle')} open={open} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={create.isPending}>
        <Form form={form} layout="vertical" onFinish={(v) => create.mutate({ Name: v.Name, Description: v.Description })}>
          <Form.Item name="Name" label={t('col.name')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="Description" label={t('col.description')}><Input /></Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
