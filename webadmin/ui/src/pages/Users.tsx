import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button, Card, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, Tag, Typography, message,
} from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api, type UserWithRoles } from '../api/client'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

export default function UsersPage() {
  const { t } = useI18n()
  const can = useCan()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [editingRoles, setEditingRoles] = useState<{ user: UserWithRoles; clusterId: string } | null>(null)
  const [form] = Form.useForm()
  const [roleForm] = Form.useForm()

  const users = useQuery({ queryKey: ['users'], queryFn: api.listUsers })
  const roles = useQuery({ queryKey: ['roles'], queryFn: api.listRoles })
  const clusters = useQuery({ queryKey: ['clusters'], queryFn: api.listClusters })
  const roleNames = (roles.data ?? []).map((r) => r.name)
  const clusterName = (id?: string) =>
    id ? (clusters.data?.find((c) => c.id === id)?.name ?? id.slice(0, 8)) : 'global'

  const invalidate = () => qc.invalidateQueries({ queryKey: ['users'] })

  const create = useMutation({
    mutationFn: (v: { username: string; password: string; display_name?: string; roles?: string[] }) =>
      api.createUser(v),
    onSuccess: () => { message.success(t('users.created')); setOpen(false); form.resetFields(); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const del = useMutation({
    mutationFn: (id: number) => api.deleteUser(id),
    onSuccess: () => { message.success(t('users.deleted')); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const status = useMutation({
    mutationFn: ({ id, s }: { id: number; s: 'active' | 'disabled' }) => api.setUserStatus(id, s),
    onSuccess: () => { message.success(t('users.statusUpdated')); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const saveRoles = useMutation({
    mutationFn: ({ id, roles, clusterId }: { id: number; roles: string[]; clusterId: string }) =>
      api.setUserRoles(id, roles, clusterId),
    onSuccess: () => { message.success(t('users.rolesUpdated')); setEditingRoles(null); invalidate() },
    onError: (e) => message.error(e.message),
  })

  return (
    <div className="page">
      <Card
        title={t('users.title')}
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={invalidate}>{t('common.refresh')}</Button>
            {can('admin', 'users') && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setOpen(true) }}>
              {t('users.add')}
            </Button>
            )}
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
            { title: t('users.username'), dataIndex: 'username' },
            { title: t('users.displayName'), dataIndex: 'display_name', render: (v) => v || '-' },
            {
              title: t('users.roles'),
              dataIndex: 'role_assignments',
              render: (rs: { role: string; cluster_id?: string }[]) =>
                rs.map((r) => (
                  <Tag key={r.role + (r.cluster_id ?? '')}>
                    {r.cluster_id ? `${r.role}@${clusterName(r.cluster_id)}` : r.role}
                  </Tag>
                )),
            },
            {
              title: t('col.status'),
              dataIndex: 'status',
              render: (s: string, u) => can('admin', 'users') ? (
                <Switch
                  checked={s === 'active'}
                  checkedChildren={t('users.active')}
                  unCheckedChildren={t('users.disabled')}
                  onChange={(c) => status.mutate({ id: u.id, s: c ? 'active' : 'disabled' })}
                />
              ) : <Tag>{s}</Tag>,
            },
            {
              title: t('col.actions'),
              render: (_, u) => can('admin', 'users') ? (
                <Space>
                  <Button
                    size="small"
                    onClick={() => {
                      setEditingRoles({ user: u, clusterId: '' })
                      const globalRoles = u.role_assignments.filter((a) => !a.cluster_id).map((a) => a.role)
                      roleForm.setFieldsValue({ cluster_id: '', roles: globalRoles })
                    }}
                  >
                    {t('users.roles')}
                  </Button>
                  <Popconfirm title={t('users.deleteQ')} onConfirm={() => del.mutate(u.id)}>
                    <Button size="small" danger>{t('common.delete')}</Button>
                  </Popconfirm>
                </Space>
              ) : null,
            },
          ]}
        />
      </Card>

      <Modal
        title={t('users.add')}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={create.isPending}
      >
        <Form form={form} layout="vertical" onFinish={(v) => create.mutate(v)}>
          <Form.Item name="username" label={t('users.username')} rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="display_name" label={t('users.displayName')}>
            <Input />
          </Form.Item>
          <Form.Item name="password" label={t('users.password')} rules={[{ required: true, min: 6 }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="roles" label={t('users.roles')}>
            <Select mode="multiple" options={roleNames.map((n) => ({ value: n, label: n }))} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t('users.rolesTitle').replace('{name}', editingRoles?.user.username ?? '')}
        open={!!editingRoles}
        onCancel={() => setEditingRoles(null)}
        onOk={() => roleForm.submit()}
        confirmLoading={saveRoles.isPending}
      >
        <Form
          form={roleForm}
          layout="vertical"
          onFinish={(v: { roles?: string[]; cluster_id?: string }) =>
            editingRoles &&
            saveRoles.mutate({
              id: editingRoles.user.id,
              roles: v.roles ?? [],
              clusterId: v.cluster_id ?? '',
            })
          }
        >
          <Form.Item name="cluster_id" label={t('users.scope')}>
            <Select
              options={[
                { value: '', label: t('users.globalScope') },
                ...(clusters.data ?? []).map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </Form.Item>
          <Form.Item name="roles" label={t('users.roles')}>
            <Select mode="multiple" options={roleNames.map((n) => ({ value: n, label: n }))} />
          </Form.Item>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('users.scopeHint')}
          </Typography.Text>
        </Form>
      </Modal>
    </div>
  )
}
