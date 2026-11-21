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

export default function ClustersPage() {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm()
  const [editing, setEditing] = useState<Cluster | null>(null)

  const clusters = useQuery({ queryKey: ['clusters'], queryFn: api.listClusters })

  const invalidate = () => qc.invalidateQueries({ queryKey: ['clusters'] })

  const create = useMutation({
    mutationFn: (v: Record<string, unknown>) => api.createCluster(v as never),
    onSuccess: () => {
      message.success('cluster created')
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
      message.success('cluster updated')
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
      message.success('cluster deleted')
      invalidate()
    },
    onError: (e) => message.error(e.message),
  })

  const check = useMutation({
    mutationFn: (id: string) => api.clusterHealth(id),
    onSuccess: (h) => {
      message[h.status === 'up' ? 'success' : 'error'](
        h.status === 'up' ? `up — leader ${h.leader}` : `down — ${h.error ?? 'unreachable'}`,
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
        title="Clusters"
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={invalidate}>Refresh</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>Add Cluster</Button>
          </Space>
        }
      >
        <Table<Cluster>
          rowKey="id"
          loading={clusters.isLoading}
          dataSource={clusters.data ?? []}
          pagination={false}
          columns={[
            { title: 'Name', dataIndex: 'name' },
            { title: 'Address', dataIndex: 'nomad_addr' },
            { title: 'Region', dataIndex: 'region', render: (v) => v || '-' },
            {
              title: 'Status',
              dataIndex: 'status',
              render: (s) => (
                <Tag color={s === 'up' ? 'green' : s === 'down' ? 'red' : 'default'}>{s || 'unknown'}</Tag>
              ),
            },
            {
              title: 'Actions',
              render: (_, c) => (
                <Space>
                  <Button size="small" icon={<ApiOutlined />} onClick={() => check.mutate(c.id)}>
                    Health
                  </Button>
                  <Button size="small" onClick={() => openEdit(c)}>Edit</Button>
                  <Popconfirm title="Delete this cluster?" onConfirm={() => remove.mutate(c.id)}>
                    <Button size="small" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={editing ? 'Edit Cluster' : 'Add Cluster'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={create.isPending || update.isPending}
      >
        <Form form={form} layout="vertical" onFinish={onSubmit}>
          <Form.Item name="name" label="Name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label="Description">
            <Input />
          </Form.Item>
          <Form.Item
            name="nomad_addr"
            label="Nomad Address"
            rules={[{ required: true }]}
            extra="e.g. http://192.168.3.164:4646"
          >
            <Input placeholder="http://host:4646" />
          </Form.Item>
          <Form.Item name="region" label="Region">
            <Input placeholder="global (default)" />
          </Form.Item>
          <Form.Item name="token" label="ACL Token" extra={editing ? 'Leave empty to keep existing token' : undefined}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="ca_cert" label="CA Certificate (PEM)">
            <Input.TextArea rows={3} placeholder="-----BEGIN CERTIFICATE-----" />
          </Form.Item>
          <Form.Item name="verify_tls" label="Verify TLS" valuePropName="checked">
            <Switch />
          </Form.Item>
          {editing && (
            <Typography.Text type="secondary">
              Token configured: {editing.has_token ? 'yes' : 'no'}
            </Typography.Text>
          )}
        </Form>
      </Modal>
    </div>
  )
}
