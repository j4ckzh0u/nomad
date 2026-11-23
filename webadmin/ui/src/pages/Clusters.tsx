import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd'
import { ApiOutlined, DeleteOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api, type Cluster } from '../api/client'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

export default function ClustersPage() {
  const { t } = useI18n()
  const can = useCan()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm()
  const [editing, setEditing] = useState<Cluster | null>(null)

  const clusters = useQuery({ queryKey: ['clusters'], queryFn: api.listClusters })

  const invalidate = () => qc.invalidateQueries({ queryKey: ['clusters'] })

  const create = useMutation({
    mutationFn: (v: Record<string, unknown>) => api.createCluster(v as never),
    onSuccess: () => {
      message.success(t('clusters.created'))
      setOpen(false)
      form.resetFields()
      invalidate()
    },
    onError: (e) => message.error(e.message),
  })

  const update = useMutation({
    mutationFn: ({ id, v }: { id: string; v: Record<string, unknown> }) =>
      api.updateCluster(id, v as never),
    onSuccess: () => {
      message.success(t('clusters.updated'))
      setOpen(false)
      setEditing(null)
      form.resetFields()
      invalidate()
    },
    onError: (e) => message.error(e.message),
  })

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteCluster(id),
    onSuccess: () => {
      message.success(t('clusters.deleted'))
      invalidate()
    },
    onError: (e) => message.error(e.message),
  })

  const check = useMutation({
    mutationFn: (id: string) => api.clusterHealth(id),
    onSuccess: (h) => {
      message[h.status === 'up' ? 'success' : 'error'](
        h.status === 'up' ? t('clusters.upMsg').replace('{leader}', h.leader ?? '') : t('clusters.downMsg').replace('{err}', h.error ?? t('clusters.unreachable')),
      )
      invalidate()
    },
    onError: (e) => message.error(e.message),
  })

  const openCreate = () => {
    setEditing(null)
    form.resetFields()
    form.setFieldsValue({ verify_tls: true })
    setOpen(true)
  }
  const openEdit = (c: Cluster) => {
    setEditing(c)
    form.setFieldsValue({ ...c, token: '' })
    setOpen(true)
  }

  const onSubmit = (v: Record<string, unknown>) => {
    // Don't send empty token on edit — backend keeps existing.
    if (editing && !v.token) delete v.token
    if (editing) update.mutate({ id: editing.id, v })
    else create.mutate(v)
  }

  return (
    <div className="page">
      <Card
        title={t('clusters.title')}
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={invalidate}>{t('common.refresh')}</Button>
            {can('cluster', 'write') && <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>{t('clusters.add')}</Button>}
          </Space>
        }
      >
        <Table<Cluster>
          rowKey="id"
          loading={clusters.isLoading}
          dataSource={clusters.data ?? []}
          pagination={false}
          columns={[
            { title: t('col.name'), dataIndex: 'name' },
            { title: t('col.address'), dataIndex: 'nomad_addr' },
            { title: t('clusters.region'), dataIndex: 'region', render: (v) => v || '-' },
            {
              title: t('col.status'),
              dataIndex: 'status',
              render: (s) => (
                <Tag color={s === 'up' ? 'green' : s === 'down' ? 'red' : 'default'}>{s || 'unknown'}</Tag>
              ),
            },
            {
              title: t('col.actions'),
              render: (_, c) => (
                <Space>
                  <Button size="small" icon={<ApiOutlined />} onClick={() => check.mutate(c.id)}>
                    {t('clusters.health')}
                  </Button>
                  {can('cluster', 'write') && <Button size="small" onClick={() => openEdit(c)}>{t('common.edit')}</Button>}
                  {can('cluster', 'delete') && (
                  <Popconfirm title={t('clusters.deleteQ')} onConfirm={() => remove.mutate(c.id)}>
                    <Button size="small" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={editing ? t('clusters.edit') : t('clusters.add')}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={create.isPending || update.isPending}
      >
        <Form form={form} layout="vertical" onFinish={onSubmit}>
          <Form.Item name="name" label={t('col.name')} rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label={t('col.description')}>
            <Input />
          </Form.Item>
          <Form.Item
            name="nomad_addr"
            label={t('clusters.nomadAddr')}
            rules={[{ required: true }]}
            extra={t('clusters.addrExtra')}
          >
            <Input placeholder={t('clusters.addrPh')} />
          </Form.Item>
          <Form.Item name="region" label={t('clusters.region')}>
            <Input placeholder={t('clusters.regionPh')} />
          </Form.Item>
          <Form.Item name="token" label={t('clusters.token')} extra={editing ? t('clusters.tokenKeep') : undefined}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="ca_cert" label={t('clusters.caCert')}>
            <Input.TextArea rows={3} placeholder="-----BEGIN CERTIFICATE-----" />
          </Form.Item>
          <Form.Item name="verify_tls" label={t('clusters.verifyTls')} valuePropName="checked">
            <Switch />
          </Form.Item>
          {editing && (
            <Typography.Text type="secondary">
              {t('clusters.tokenCfg').replace('{v}', editing.has_token ? t('clusters.yes') : t('clusters.no'))}
            </Typography.Text>
          )}
        </Form>
      </Modal>
    </div>
  )
}
