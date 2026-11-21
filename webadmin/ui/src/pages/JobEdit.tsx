import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { Alert, Button, Card, Input, Space, Tabs, Typography, message } from 'antd'
import { api } from '../api/client'
import { useAppStore } from '../store'

const SAMPLE_HCL = `job "example" {
  datacenters = ["dc1"]
  type        = "service"

  group "cache" {
    count = 1

    task "redis" {
      driver = "raw_exec"

      config {
        command = "redis-server"
        args    = ["--port", "6379"]
      }

      resources {
        cpu    = 100
        memory = 256
      }
    }
  }
}`

export default function JobEditPage() {
  const { id } = useParams()
  const isEdit = !!id
  const clusterId = useAppStore((s) => s.clusterId)
  const nav = useNavigate()

  const [hcl, setHcl] = useState(isEdit ? '' : SAMPLE_HCL)
  const [json, setJson] = useState('')
  const [tab, setTab] = useState<'hcl' | 'json'>(isEdit ? 'json' : 'hcl')
  const [parseResult, setParseResult] = useState<unknown>(null)

  const existing = useQuery({
    queryKey: ['job-edit', clusterId, id],
    queryFn: () => api.proxy<Record<string, unknown>>(clusterId!, `/job/${encodeURIComponent(id!)}`),
    enabled: isEdit && !!clusterId,
  })

  useEffect(() => {
    if (existing.data) setJson(JSON.stringify(existing.data, null, 2))
  }, [existing.data])

  const parse = useMutation({
    mutationFn: (src: string) =>
      api.proxySend<unknown>(clusterId!, '/jobs/parse', 'PUT', { JobHCL: src, Canonicalize: true }),
    onSuccess: (job) => {
      setParseResult(job)
      setJson(JSON.stringify(job, null, 2))
      setTab('json')
      message.success('HCL parsed — review JSON then Register')
    },
    onError: (e) => message.error(e.message),
  })

  const register = useMutation({
    mutationFn: (spec: unknown) => api.proxySend(clusterId!, '/jobs', 'PUT', spec),
    onSuccess: () => {
      message.success('job registered')
      nav('/jobs')
    },
    onError: (e) => message.error(e.message),
  })

  const submitJson = () => {
    try {
      const spec = JSON.parse(json) as Record<string, unknown>
      if (isEdit) {
        // Strip server-managed fields before re-registering.
        for (const k of [
          'CreateIndex', 'ModifyIndex', 'JobModifyIndex', 'SubmitTime',
          'Status', 'Summary', 'Payload', 'Dispatched', 'Version',
        ]) {
          delete spec[k]
        }
      }
      register.mutate(spec)
    } catch {
      message.error('invalid JSON')
    }
  }

  if (!clusterId) return <Card>Select a cluster first.</Card>
  if (isEdit && existing.isLoading) return <Card loading />
  if (isEdit && existing.isError) {
    return <Card><Typography.Text type="danger">{existing.error.message}</Typography.Text></Card>
  }

  return (
    <div className="page">
      <Card
        title={isEdit ? `Edit Job — ${id}` : 'Register Job'}
        extra={
          <Space>
            <Button onClick={() => nav('/jobs')}>Cancel</Button>
            {tab === 'hcl' && !isEdit && (
              <Button type="primary" onClick={() => parse.mutate(hcl)} loading={parse.isPending}>
                Parse HCL
              </Button>
            )}
            <Button type="primary" danger={false} onClick={submitJson} loading={register.isPending}>
              {isEdit ? 'Update Job' : 'Register'}
            </Button>
          </Space>
        }
      >
        {parseResult != null && (
          <Alert
            type="success"
            showIcon
            style={{ marginBottom: 12 }}
            message="HCL parsed successfully — the JSON spec is shown below. Review and click Register."
          />
        )}
        <Tabs
          activeKey={tab}
          onChange={(k) => setTab(k as 'hcl' | 'json')}
          items={[
            {
              key: 'hcl',
              label: 'HCL',
              disabled: isEdit,
              children: (
                <Input.TextArea
                  value={hcl}
                  onChange={(e) => setHcl(e.target.value)}
                  rows={22}
                  style={{ fontFamily: 'monospace', fontSize: 13 }}
                  placeholder='job "name" { ... }'
                />
              ),
            },
            {
              key: 'json',
              label: 'JSON Spec',
              children: (
                <Input.TextArea
                  value={json}
                  onChange={(e) => setJson(e.target.value)}
                  rows={22}
                  style={{ fontFamily: 'monospace', fontSize: 13 }}
                  placeholder={isEdit ? '' : 'Parse HCL first, or paste a job JSON spec'}
                />
              ),
            },
          ]}
        />
      </Card>
    </div>
  )
}
