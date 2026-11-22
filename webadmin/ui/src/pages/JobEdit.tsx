import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { Alert, Button, Card, Col, Form, Input, InputNumber, Row, Select, Space, Tabs, Typography, message } from 'antd'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'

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

interface JobFormValues {
  job_id: string
  namespace?: string
  type: string
  datacenters: string
  node_pool?: string
  priority?: number
  group_name: string
  count: number
  task_name: string
  driver: string
  command: string
  args: string
  env: string
  cpu: number
  memory: number
  restart_mode: string
  restart_attempts: number
  restart_interval: string
  restart_delay: string
}

function hclList(items: string[]) {
  return `[${items.map((s) => `"${s.replace(/"/g, '\\"')}"`).join(', ')}]`
}

function buildJobHCL(v: JobFormValues): string {
  const lines: string[] = []
  lines.push(`job "${v.job_id}" {`)
  lines.push(`  namespace   = "${v.namespace || 'default'}"`)
  lines.push(`  type        = "${v.type}"`)
  const dcs = v.datacenters.split(',').map((s) => s.trim()).filter(Boolean)
  lines.push(`  datacenters = ${hclList(dcs.length ? dcs : ['dc1'])}`)
  if (v.node_pool) lines.push(`  node_pool   = "${v.node_pool}"`)
  if (v.priority != null && v.priority !== 50) lines.push(`  priority    = ${v.priority}`)
  lines.push('')
  lines.push(`  group "${v.group_name || 'group'}" {`)
  lines.push(`    count = ${v.count ?? 1}`)
  lines.push('')
  lines.push(`    task "${v.task_name || 'task'}" {`)
  lines.push(`      driver = "${v.driver}"`)
  lines.push('')
  lines.push('      config {')
  lines.push(`        command = "${(v.command || '').replace(/"/g, '\\"')}"`)
  const args = (v.args || '').split('\n').map((s) => s.trim()).filter(Boolean)
  if (args.length) lines.push(`        args    = ${hclList(args)}`)
  const envLines = (v.env || '').split('\n').map((s) => s.trim()).filter((s) => s.includes('='))
  if (envLines.length) {
    lines.push('        env {')
    for (const kv of envLines) {
      const i = kv.indexOf('=')
      lines.push(`          ${kv.slice(0, i).trim()} = "${kv.slice(i + 1).trim().replace(/"/g, '\\"')}"`)
    }
    lines.push('        }')
  }
  lines.push('      }')
  lines.push('')
  lines.push('      resources {')
  lines.push(`        cpu    = ${v.cpu ?? 100}`)
  lines.push(`        memory = ${v.memory ?? 256}`)
  lines.push('      }')
  lines.push('')
  lines.push('      restart {')
  lines.push(`        attempts = ${v.restart_attempts ?? 2}`)
  lines.push(`        interval = "${v.restart_interval || '30m'}"`)
  lines.push(`        delay    = "${v.restart_delay || '15s'}"`)
  if (v.restart_mode && v.restart_mode !== 'fail') lines.push(`        mode     = "${v.restart_mode}"`)
  lines.push('      }')
  lines.push('    }')
  lines.push('  }')
  lines.push('}')
  return lines.join('\n')
}

export default function JobEditPage() {
  const { id } = useParams()
  const isEdit = !!id
  const clusterId = useAppStore((s) => s.clusterId)
  const nav = useNavigate()
  const { t } = useI18n()
  const [form] = Form.useForm<JobFormValues>()

  const [hcl, setHcl] = useState(isEdit ? '' : SAMPLE_HCL)
  const [json, setJson] = useState('')
  const [tab, setTab] = useState<'form' | 'hcl' | 'json'>(isEdit ? 'json' : 'form')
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

  const generateHCL = () => {
    form.validateFields().then((v) => {
      const out = buildJobHCL(v)
      setHcl(out)
      setTab('hcl')
      message.success('HCL generated — review/edit it, then Parse HCL')
    }).catch(() => undefined)
  }

  if (!clusterId) return <Card>Select a cluster first.</Card>
  if (isEdit && existing.isLoading) return <Card loading />
  if (isEdit && existing.isError) {
    return <Card><Typography.Text type="danger">{existing.error.message}</Typography.Text></Card>
  }

  const tabItems = [
    ...(!isEdit ? [{
      key: 'form',
      label: t('jobEdit.form'),
      children: (
        <Form form={form} layout="vertical" initialValues={{
          type: 'service', datacenters: 'dc1', group_name: 'group', count: 1,
          task_name: 'task', driver: 'raw_exec', command: '', args: '',
          cpu: 100, memory: 256,
          restart_mode: 'fail', restart_attempts: 2, restart_interval: '30m', restart_delay: '15s',
        }}>
          <Typography.Title level={5}>Job</Typography.Title>
          <Row gutter={16}>
            <Col span={8}><Form.Item name="job_id" label="Job ID / Name" rules={[{ required: true }]} tooltip={t('jobEdit.tip.job_id')}><Input placeholder="my-job" /></Form.Item></Col>
            <Col span={8}><Form.Item name="namespace" label="Namespace" tooltip={t('jobEdit.tip.namespace')}><Input placeholder="default" /></Form.Item></Col>
            <Col span={8}>
              <Form.Item name="type" label="Type" rules={[{ required: true }]} tooltip={t('jobEdit.tip.type')}>
                <Select options={['service', 'batch', 'sysbatch', 'system'].map((v) => ({ value: v, label: v }))} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={8}><Form.Item name="datacenters" label="Datacenters (comma-separated)" rules={[{ required: true }]} tooltip={t('jobEdit.tip.datacenters')}><Input placeholder="dc1" /></Form.Item></Col>
            <Col span={8}><Form.Item name="node_pool" label="Node Pool" tooltip={t('jobEdit.tip.node_pool')}><Input placeholder="(default)" /></Form.Item></Col>
            <Col span={8}><Form.Item name="priority" label="Priority (50 = default)" tooltip={t('jobEdit.tip.priority')}><InputNumber min={1} max={100} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>

          <Typography.Title level={5}>Task Group</Typography.Title>
          <Row gutter={16}>
            <Col span={8}><Form.Item name="group_name" label="Group name" rules={[{ required: true }]} tooltip={t('jobEdit.tip.group_name')}><Input /></Form.Item></Col>
            <Col span={8}><Form.Item name="count" label="Count" rules={[{ required: true }]} tooltip={t('jobEdit.tip.count')}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>

          <Typography.Title level={5}>Task</Typography.Title>
          <Row gutter={16}>
            <Col span={8}><Form.Item name="task_name" label="Task name" rules={[{ required: true }]} tooltip={t('jobEdit.tip.task_name')}><Input /></Form.Item></Col>
            <Col span={8}>
              <Form.Item name="driver" label="Driver" rules={[{ required: true }]} tooltip={t('jobEdit.tip.driver')}>
                <Select options={['raw_exec', 'exec', 'docker', 'java', 'qemu'].map((v) => ({ value: v, label: v }))} />
              </Form.Item>
            </Col>
            <Col span={8}><Form.Item name="command" label="Command" rules={[{ required: true }]} tooltip={t('jobEdit.tip.command')}><Input placeholder="/bin/sh" /></Form.Item></Col>
          </Row>
          <Form.Item name="args" label="Args (one per line)" tooltip={t('jobEdit.tip.args')}>
            <Input.TextArea rows={3} placeholder={'-c\necho hello'} />
          </Form.Item>
          <Form.Item name="env" label="Environment (KEY=VALUE, one per line)" tooltip={t('jobEdit.tip.env')}>
            <Input.TextArea rows={3} placeholder={'FOO=bar\nBAZ=qux'} />
          </Form.Item>

          <Typography.Title level={5}>Resources & Restart</Typography.Title>
          <Row gutter={16}>
            <Col span={6}><Form.Item name="cpu" label="CPU (MHz)" tooltip={t('jobEdit.tip.cpu')}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={6}><Form.Item name="memory" label="Memory (MB)" tooltip={t('jobEdit.tip.memory')}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={6}>
              <Form.Item name="restart_mode" label="Restart mode" tooltip={t('jobEdit.tip.restart_mode')}>
                <Select options={['fail', 'delay', 'restart'].map((v) => ({ value: v, label: v }))} />
              </Form.Item>
            </Col>
            <Col span={6}><Form.Item name="restart_attempts" label="Attempts" tooltip={t('jobEdit.tip.restart_attempts')}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}><Form.Item name="restart_interval" label="Interval" tooltip={t('jobEdit.tip.restart_interval')}><Input placeholder="30m" /></Form.Item></Col>
            <Col span={12}><Form.Item name="restart_delay" label="Delay" tooltip={t('jobEdit.tip.restart_delay')}><Input placeholder="15s" /></Form.Item></Col>
          </Row>

          <Button type="primary" onClick={generateHCL}>{t('jobEdit.generate')}</Button>
          <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
            Generates a single-group, single-task HCL job. For multi-group jobs, networks,
            artifacts or templates, switch to the HCL tab and edit manually.
          </Typography.Paragraph>
        </Form>
      ),
    }] : []),
    {
      key: 'hcl',
      label: t('jobEdit.hcl'),
      disabled: isEdit,
      children: (
        <>
          <Space style={{ marginBottom: 8 }}>
            <Button size="small" onClick={() => parse.mutate(hcl)} loading={parse.isPending}>
              Parse HCL
            </Button>
            <Typography.Text type="secondary">Edit HCL, then Parse to preview JSON</Typography.Text>
          </Space>
          <Input.TextArea
            value={hcl}
            onChange={(e) => setHcl(e.target.value)}
            rows={22}
            style={{ fontFamily: 'monospace', fontSize: 13 }}
            placeholder='job "name" { ... }'
          />
        </>
      ),
    },
    {
      key: 'json',
      label: t('jobEdit.json'),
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
  ]

  return (
    <div className="page">
      <Card
        title={isEdit ? `Edit Job — ${id}` : 'Register Job'}
        extra={
          <Space>
            <Button onClick={() => nav('/jobs')}>Cancel</Button>
            <Button type="primary" onClick={submitJson} loading={register.isPending}>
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
          onChange={(k) => setTab(k as 'form' | 'hcl' | 'json')}
          items={tabItems}
        />
      </Card>
    </div>
  )
}
