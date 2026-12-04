import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert, Button, Card, Input, Popconfirm, Space, Table, Tag, Typography, message,
} from 'antd'
import { CloudDownloadOutlined, DeleteOutlined, DownloadOutlined, UndoOutlined } from '@ant-design/icons'
import { api, Backup } from '../api/client'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export default function BackupPage() {
  const { t } = useI18n()
  const can = useCan()
  const qc = useQueryClient()
  const [note, setNote] = useState('')

  const backups = useQuery({ queryKey: ['backups'], queryFn: api.listBackups })

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['backups'] })
    qc.invalidateQueries({ queryKey: ['audit'] })
  }

  const create = useMutation({
    mutationFn: () => api.createBackup(note.trim()),
    onSuccess: () => {
      message.success(t('backup.created'))
      setNote('')
      invalidate()
    },
    onError: (e) => message.error(e.message),
  })

  const restore = useMutation({
    mutationFn: (id: string) => api.restoreBackup(id),
    onSuccess: () => {
      message.success(t('backup.restored'))
      invalidate()
      // Sessions (including ours) were cleared server-side; force re-login.
      setTimeout(() => { window.location.href = '/login' }, 800)
    },
    onError: (e) => message.error(e.message),
  })

  const del = useMutation({
    mutationFn: (id: string) => api.deleteBackup(id),
    onSuccess: () => {
      message.success(t('backup.deleted'))
      invalidate()
    },
    onError: (e) => message.error(e.message),
  })

  const columns = [
    {
      title: t('backup.col.created'),
      dataIndex: 'created_at',
      width: 170,
      render: (v: number) => new Date(v * 1000).toLocaleString(),
    },
    { title: t('backup.col.by'), dataIndex: 'created_by', width: 120 },
    { title: t('backup.col.note'), dataIndex: 'note', ellipsis: true },
    { title: t('backup.col.size'), dataIndex: 'size', width: 100, render: (v: number) => fmtSize(v) },
    {
      title: t('backup.col.checksum'),
      dataIndex: 'checksum',
      width: 120,
      render: (v: string) => (
        <Typography.Text code copyable={{ text: v }} style={{ fontSize: 12 }}>
          {v.slice(0, 8)}
        </Typography.Text>
      ),
    },
    {
      title: t('backup.col.actions'),
      width: 260,
      render: (_: unknown, b: Backup) => (
        <Space>
          {can('backup', 'read') && (
            <a href={api.downloadBackupUrl(b.id)}>
              <Button size="small" icon={<DownloadOutlined />}>{t('backup.download')}</Button>
            </a>
          )}
          {can('backup', 'write') && (
            <>
              <Popconfirm title={t('backup.restoreQ')} okButtonProps={{ danger: true }} onConfirm={() => restore.mutate(b.id)}>
                <Button size="small" icon={<UndoOutlined />} loading={restore.isPending && restore.variables === b.id}>
                  {t('backup.restore')}
                </Button>
              </Popconfirm>
              <Popconfirm title={t('backup.deleteQ')} okButtonProps={{ danger: true }} onConfirm={() => del.mutate(b.id)}>
                <Button size="small" danger icon={<DeleteOutlined />}>{t('backup.delete')}</Button>
              </Popconfirm>
            </>
          )}
        </Space>
      ),
    },
  ]

  return (
    <Card title={t('backup.title')}>
      <Typography.Paragraph type="secondary">{t('backup.desc')}</Typography.Paragraph>

      {can('backup', 'write') && (
        <Space style={{ marginBottom: 16 }}>
          <Input
            style={{ width: 320 }}
            placeholder={t('backup.notePh')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onPressEnter={() => create.mutate()}
          />
          <Button type="primary" icon={<CloudDownloadOutlined />} loading={create.isPending} onClick={() => create.mutate()}>
            {t('backup.create')}
          </Button>
        </Space>
      )}

      {backups.isError && <Alert type="error" message={t('backup.loadFail')} description={backups.error.message} style={{ marginBottom: 16 }} />}

      <Table
        rowKey="id"
        size="small"
        loading={backups.isLoading}
        dataSource={backups.data ?? []}
        columns={columns}
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: t('backup.empty') }}
        expandable={{
          rowExpandable: (b) => b.restored_at > 0,
          expandedRowRender: (b) => (
            <Tag color="orange">{t('backup.restoredBy').replace('{time}', new Date(b.restored_at * 1000).toLocaleString()).replace('{by}', b.restored_by)}</Tag>
          ),
        }}
      />
    </Card>
  )
}
