import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button, Card, Form, Input, Modal, Popconfirm, Space, Table, message,
} from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'

interface VariableStub {
  Path: string
  Namespace?: string
  CreateIndex?: number
  ModifyIndex?: number
}

interface Variable {
  Namespace?: string
  Path: string
  CreateIndex?: number
  ModifyIndex?: number
  Items?: Record<string, string>
}

export default function VariablesPage() {
  const clusterId = useAppStore((s) => s.clusterId)
  const qc = useQueryClient()
  const [prefix, setPrefix] = useState('')
  const [editing, setEditing] = useState<Variable | null>(null)
  const [viewing, setViewing] = useState<Variable | null>(null)
  const [form] = Form.useForm()

  const vars = useQuery({
    queryKey: ['vars', clusterId, prefix],
    queryFn: () => api.proxy<VariableStub[]>(clusterId!, `/vars?prefix=${encodeURIComponent(prefix)}`),
    enabled: !!clusterId,
  })
  const invalidate = () => qc.invalidateQueries({ queryKey: ['vars', clusterId] })

  const save = useMutation({
    mutationFn: (v: Variable) => api.proxySend(clusterId!, `/var/${encodeURIComponent(v.Path)}`, 'PUT', v),
    onSuccess: () => { message.success('variable saved'); setEditing(null); invalidate() },
    onError: (e) => message.error(e.message),
  })
  const remove = useMutation({
    mutationFn: (path: string) => api.proxySend(clusterId!, `/var/${encodeURIComponent(path)}`, 'DELETE'),
    onSuccess: () => { message.success('variable deleted'); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const openEdit = async (path: string) => {
    try {
      const v = await api.proxy<Variable>(clusterId!, `/var/${encodeURIComponent(path)}`)
      setEditing(v)
      form.setFieldsValue({ path: v.Path, items: Object.entries(v.Items ?? {}).map(([key, value]) => ({ key, value })) })
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'load failed')
    }
  }

  const view = async (path: string) => {
    try {
      setViewing(await api.proxy<Variable>(clusterId!, `/var/${encodeURIComponent(path)}`))
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'load failed')
    }
  }

  if (!clusterId) return <Card>Select a cluster first.</Card>

  return (
    <div className="page">
      <Card
        title="Variables"
        extra={
          <Space>
            <Input.Search
              placeholder="prefix filter"
              allowClear
              style={{ width: 240 }}
              onSearch={setPrefix}
            />
            <Button icon={<ReloadOutlined />} onClick={invalidate}>Refresh</Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditing({ Path: prefix || 'app/config', Items: {} })
                form.setFieldsValue({ path: prefix || 'app/config', items: [] })
              }}
            >
              New
            </Button>
          </Space>
        }
      >
        <Table<VariableStub>
          rowKey="Path"
          size="small"
          loading={vars.isLoading}
          dataSource={vars.data ?? []}
          pagination={{ pageSize: 30 }}
          columns={[
            { title: 'Path', dataIndex: 'Path' },
            { title: 'Namespace', dataIndex: 'Namespace', render: (v) => v || 'default' },
            {
              title: 'Actions',
              render: (_, v) => (
                <Space>
                  <Button size="small" onClick={() => view(v.Path)}>View</Button>
                  <Button size="small" onClick={() => openEdit(v.Path)}>Edit</Button>
                  <Popconfirm title={`Delete ${v.Path}?`} onConfirm={() => remove.mutate(v.Path)}>
                    <Button size="small" danger>Delete</Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={viewing ? `Variable — ${viewing.Path}` : ''}
        open={!!viewing}
        footer={null}
        onCancel={() => setViewing(null)}
        width={640}
      >
        <Table
          rowKey="Key"
          size="small"
          dataSource={Object.entries(viewing?.Items ?? {}).map(([Key, Value]) => ({ Key, Value }))}
          pagination={false}
          columns={[
            { title: 'Key', dataIndex: 'Key' },
            { title: 'Value', dataIndex: 'Value', render: (v: string) => <code>{v}</code> },
          ]}
        />
      </Modal>

      <Modal
        title={editing?.ModifyIndex ? `Edit Variable — ${editing.Path}` : "New Variable"}
        open={!!editing}
        onCancel={() => setEditing(null)}
        onOk={() => form.submit()}
        confirmLoading={save.isPending}
        width={640}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(v: { path: string; items: { key: string; value: string }[] }) =>
            save.mutate({
              Path: v.path,
              Namespace: 'default',
              Items: Object.fromEntries((v.items ?? []).filter((i) => i.key).map((i) => [i.key, i.value])),
            })
          }
        >
          <Form.Item name="path" label="Path" rules={[{ required: true }]}>
            <Input placeholder="app/config" disabled={!!editing?.ModifyIndex} />
          </Form.Item>
          <Form.List name="items">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f) => (
                  <Space key={f.key} style={{ display: 'flex', marginBottom: 8 }} align="baseline">
                    <Form.Item name={[f.name, 'key']} rules={[{ required: true }]} noStyle>
                      <Input placeholder="key" style={{ width: 200 }} />
                    </Form.Item>
                    <Form.Item name={[f.name, 'value']} noStyle>
                      <Input placeholder="value" style={{ width: 280 }} />
                    </Form.Item>
                    <Button size="small" danger onClick={() => remove(f.name)}>×</Button>
                  </Space>
                ))}
                <Button size="small" onClick={() => add()}>+ Add item</Button>
              </>
            )}
          </Form.List>
        </Form>
      </Modal>
    </div>
  )
}
