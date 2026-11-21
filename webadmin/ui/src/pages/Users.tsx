import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button, Card, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, Tag, Typography, message,
} from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api, type UserWithRoles } from '../api/client'

export default function UsersPage() {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [editingRoles, setEditingRoles] = useState<UserWithRoles | null>(null)
  const [form] = Form.useForm()
  const [roleForm] = Form.useForm()

  const users = useQuery({ queryKey: ['users'], queryFn: api.listUsers })
  const roles = useQuery({ queryKey: ['roles'], queryFn: api.listRoles })
  const roleNames = (roles.data ?? []).map((r) => r.name)

  const invalidate = () => qc.invalidateQueries({ queryKey: ['users'] })

  const create = useMutation({
    mutationFn: (v: { username: string; password: string; display_name?: string; roles?: string[] }) =>
      api.createUser(v),
    onSuccess: () => { message.success('user created'); setOpen(false); form.resetFields(); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const del = useMutation({
    mutationFn: (id: number) => api.deleteUser(id),
    onSuccess: () => { message.success('user deleted'); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const status = useMutation({
    mutationFn: ({ id, s }: { id: number; s: 'active' | 'disabled' }) => api.setUserStatus(id, s),
    onSuccess: () => { message.success('status updated'); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const saveRoles = useMutation({
    mutationFn: ({ id, roles }: { id: number; roles: string[] }) => api.setUserRoles(id, roles),
    onSuccess: () => { message.success('roles updated'); setEditingRoles(null); invalidate() },
    onError: (e) => message.error(e.message),
  })

  return (
    <div className="page">
      <Card
        title="Users"
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={invalidate}>Refresh</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setOpen(true) }}>
              Add User
            </Button>
          </Space>
        }
      >
        <Table<UserWithRoles>
          rowKey="id"
          size="small"
          loading={users.isLoading}
          dataSource={users.data ?? []}
          pagination={false}
          columns={[
            { title: 'Username', dataIndex: 'username' },
            { title: 'Display Name', dataIndex: 'display_name', render: (v) => v || '-' },
            {
              title: 'Roles',
              dataIndex: 'roles',
              render: (rs: string[]) => rs.map((r) => <Tag key={r}>{r}</Tag>),
            },
            {
              title: 'Status',
              dataIndex: 'status',
              render: (s: string, u) => (
                <Switch
                  checked={s === 'active'}
                  checkedChildren="active"
                  unCheckedChildren="disabled"
                  onChange={(c) => status.mutate({ id: u.id, s: c ? 'active' : 'disabled' })}
                />
              ),
            },
            {
              title: 'Actions',
              render: (_, u) => (
                <Space>
                  <Button size="small" onClick={() => { setEditingRoles(u); roleForm.setFieldsValue({ roles: u.roles }) }}>
                    Roles
                  </Button>
                  <Popconfirm title="Delete this user?" onConfirm={() => del.mutate(u.id)}>
                    <Button size="small" danger>Delete</Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="Add User"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={create.isPending}
      >
        <Form form={form} layout="vertical" onFinish={(v) => create.mutate(v)}>
          <Form.Item name="username" label="Username" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="display_name" label="Display Name">
            <Input />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true, min: 6 }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="roles" label="Roles">
            <Select mode="multiple" options={roleNames.map((n) => ({ value: n, label: n }))} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`Roles — ${editingRoles?.username ?? ''}`}
        open={!!editingRoles}
        onCancel={() => setEditingRoles(null)}
        onOk={() => roleForm.submit()}
        confirmLoading={saveRoles.isPending}
      >
        <Form
          form={roleForm}
          layout="vertical"
          onFinish={(v: { roles?: string[] }) =>
            editingRoles && saveRoles.mutate({ id: editingRoles.id, roles: v.roles ?? [] })
          }
        >
          <Form.Item name="roles" label="Global roles">
            <Select mode="multiple" options={roleNames.map((n) => ({ value: n, label: n }))} />
          </Form.Item>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Cluster-scoped grants are managed via the API for now.
          </Typography.Text>
        </Form>
      </Modal>
    </div>
  )
}
