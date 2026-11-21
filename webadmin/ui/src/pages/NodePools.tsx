import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Form, Input, Modal, Popconfirm, Space, Table, Typography, message } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface NodePool {
  Name: string
  Description?: string
  Meta?: Record<string, string>
}

export default function NodePoolsPage() {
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
    onSuccess: () => { message.success('pool created'); setOpen(false); form.resetFields(); invalidate() },
    onError: (e) => message.error(e.message),
  })
  const remove = useMutation({
    mutationFn: (name: string) => api.proxySend(clusterId!, `/node/pool/${encodeURIComponent(name)}`, 'DELETE'),
    onSuccess: () => { message.success('pool deleted'); invalidate() },
    onError: (e) => message.error(e.message),
  })

  if (!clusterId) return <Card>Select a cluster first.</Card>

  return (
    <div className="page">
      <Card
        title="Node Pools"
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={invalidate}>Refresh</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>Create</Button>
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
            { title: 'Name', dataIndex: 'Name' },
            { title: 'Description', dataIndex: 'Description', render: (v) => v || '-' },
            {
              title: 'Actions',
              render: (_, p) =>
                p.Name === 'default' || p.Name === 'all' ? null : (
                  <Popconfirm title={`Delete pool ${p.Name}?`} onConfirm={() => remove.mutate(p.Name)}>
                    <Button size="small" danger>Delete</Button>
                  </Popconfirm>
                ),
            },
          ]}
        />
        {pools.data?.length === 0 && <Typography.Text type="secondary">No node pools.</Typography.Text>}
      </Card>
      <Modal title="Create Node Pool" open={open} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={create.isPending}>
        <Form form={form} layout="vertical" onFinish={(v) => create.mutate({ Name: v.Name, Description: v.Description })}>
          <Form.Item name="Name" label="Name" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="Description" label="Description"><Input /></Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
