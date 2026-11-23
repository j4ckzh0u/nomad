import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button, Card, Form, Input, Modal, Popconfirm, Space, Table, message,
} from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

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
  const { t } = useI18n()
  const can = useCan()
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
    onSuccess: () => { message.success(t('vars.saved')); setEditing(null); invalidate() },
    onError: (e) => message.error(e.message),
  })
  const remove = useMutation({
    mutationFn: (path: string) => api.proxySend(clusterId!, `/var/${encodeURIComponent(path)}`, 'DELETE'),
    onSuccess: () => { message.success(t('vars.deleted')); invalidate() },
    onError: (e) => message.error(e.message),
  })

  const openEdit = async (path: string) => {
    try {
      const v = await api.proxy<Variable>(clusterId!, `/var/${encodeURIComponent(path)}`)
      setEditing(v)
      form.setFieldsValue({ path: v.Path, items: Object.entries(v.Items ?? {}).map(([key, value]) => ({ key, value })) })
    } catch (e) {
      message.error(e instanceof Error ? e.message : t('vars.loadFail'))
    }
  }

  const view = async (path: string) => {
    try {
      setViewing(await api.proxy<Variable>(clusterId!, `/var/${encodeURIComponent(path)}`))
    } catch (e) {
      message.error(e instanceof Error ? e.message : t('vars.loadFail'))
    }
  }

  if (!clusterId) return <Card>{t('common.selectCluster')}</Card>

  return (
    <div className="page">
      <Card
        title={t('vars.title')}
        extra={
          <Space>
            <Input.Search
              placeholder={t('vars.prefixPh')}
              allowClear
              style={{ width: 240 }}
              onSearch={setPrefix}
            />
            <Button icon={<ReloadOutlined />} onClick={invalidate}>{t('common.refresh')}</Button>
            {can('var', 'write') && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditing({ Path: prefix || 'app/config', Items: {} })
                form.setFieldsValue({ path: prefix || 'app/config', items: [] })
              }}
            >
              {t('common.new')}
            </Button>
            )}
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
            { title: t('col.path'), dataIndex: 'Path' },
            { title: t('col.namespace'), dataIndex: 'Namespace', render: (v) => v || 'default' },
            {
              title: t('col.actions'),
              render: (_, v) => (
                <Space>
                  <Button size="small" onClick={() => view(v.Path)}>{t('common.view')}</Button>
                  {can('var', 'write') && (<>
                  <Button size="small" onClick={() => openEdit(v.Path)}>{t('common.edit')}</Button>
                  <Popconfirm title={t('vars.deleteQ').replace('{path}', v.Path)} onConfirm={() => remove.mutate(v.Path)}>
                    <Button size="small" danger>{t('common.delete')}</Button>
                  </Popconfirm>
                  </>)}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={viewing ? t('vars.viewTitle').replace('{path}', viewing.Path) : ''}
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
            { title: t('col.key'), dataIndex: 'Key' },
            { title: t('col.value'), dataIndex: 'Value', render: (v: string) => <code>{v}</code> },
          ]}
        />
      </Modal>

      <Modal
        title={editing?.ModifyIndex ? t('vars.editTitle').replace('{path}', editing.Path) : t('vars.newTitle')}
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
          <Form.Item name="path" label={t('col.path')} rules={[{ required: true }]}>
            <Input placeholder="app/config" disabled={!!editing?.ModifyIndex} />
          </Form.Item>
          <Form.List name="items">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f) => (
                  <Space key={f.key} style={{ display: 'flex', marginBottom: 8 }} align="baseline">
                    <Form.Item name={[f.name, 'key']} rules={[{ required: true }]} noStyle>
                      <Input placeholder={t('col.key')} style={{ width: 200 }} />
                    </Form.Item>
                    <Form.Item name={[f.name, 'value']} noStyle>
                      <Input placeholder={t('col.value')} style={{ width: 280 }} />
                    </Form.Item>
                    <Button size="small" danger onClick={() => remove(f.name)}>×</Button>
                  </Space>
                ))}
                <Button size="small" onClick={() => add()}>{t('vars.addItem')}</Button>
              </>
            )}
          </Form.List>
        </Form>
      </Modal>
    </div>
  )
}
