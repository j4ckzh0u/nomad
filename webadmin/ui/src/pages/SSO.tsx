import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert, Button, Card, Col, Form, Input, Row, Select, Switch, Tag, Typography, message,
} from 'antd'
import { ApiOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons'
import { useEffect, useState } from 'react'
import { api, OIDCConfigInput } from '../api/client'

const PRESETS = [
  { name: 'Keycloak', issuer: 'https://<host>/realms/<realm>', hint: 'e.g. https://sso.example.com/realms/master' },
  { name: 'Auth0', issuer: 'https://<tenant>.<region>.auth0.com/', hint: 'e.g. https://mytenant.us.auth0.com/' },
  { name: 'Dex', issuer: 'https://<host>/dex', hint: 'self-hosted, e.g. https://sso.example.com/dex' },
  { name: 'Authentik', issuer: 'https://<host>/application/o/<slug>/', hint: 'e.g. https://sso.example.com/application/o/webadmin/' },
  { name: 'Generic OIDC', issuer: 'https://<host>', hint: 'any provider exposing .well-known/openid-configuration' },
]

export default function SSOPage() {
  const qc = useQueryClient()
  const [form] = Form.useForm<OIDCConfigInput & { client_secret?: string }>()
  const [testResult, setTestResult] = useState<{ ok: boolean; error?: string; authorization_endpoint?: string; token_endpoint?: string; jwks_uri?: string } | null>(null)

  const cfg = useQuery({ queryKey: ['sso-oidc'], queryFn: () => api.getOIDCConfig() })
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.listRoles() })

  useEffect(() => {
    if (cfg.data) {
      const { has_client_secret, updated_at, computed_redirect_url, ...rest } = cfg.data
      form.setFieldsValue({ ...rest, client_secret: '' })
      void has_client_secret; void updated_at; void computed_redirect_url
    }
  }, [cfg.data, form])

  const save = useMutation({
    mutationFn: (v: OIDCConfigInput) => api.putOIDCConfig(v),
    onSuccess: () => {
      message.success('SSO configuration saved')
      qc.invalidateQueries({ queryKey: ['sso-oidc'] })
      qc.invalidateQueries({ queryKey: ['oidc-enabled'] })
    },
    onError: (e) => message.error(e.message),
  })

  const test = useMutation({
    mutationFn: (issuer?: string) => api.testOIDC(issuer),
    onSuccess: (d) => {
      setTestResult(d)
      if (!d.ok) message.error(`discovery failed: ${d.error}`)
    },
    onError: (e) => {
      setTestResult({ ok: false, error: e.message })
      message.error(e.message)
    },
  })

  if (cfg.isError) {
    return <Card><Alert type="error" message="Failed to load SSO config" description={cfg.error.message} /></Card>
  }

  return (
    <div className="page">
      <Card
        title="Single Sign-On (OIDC)"
        extra={<Button icon={<ReloadOutlined />} onClick={() => cfg.refetch()}>Refresh</Button>}
      >
        <Typography.Paragraph type="secondary">
          Standard OpenID Connect — works with Keycloak, Auth0, Dex, Authentik, Okta, Azure AD,
          Google Workspace, or any self-hosted OIDC provider. Users are matched by
          <Typography.Text code> sub</Typography.Text> identity, then username, or auto-provisioned.
        </Typography.Paragraph>

        <Row gutter={16}>
          <Col span={14}>
            <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)} disabled={cfg.isLoading}>
              <Form.Item name="enabled" label="Enabled" valuePropName="checked">
                <Switch />
              </Form.Item>

              <Typography.Title level={5}>Provider</Typography.Title>
              <Form.Item name="issuer" label="Issuer URL" rules={[{ required: true, message: 'issuer required' }]}
                extra="Must be the exact issuer — the base URL serving /.well-known/openid-configuration">
                <Input placeholder="https://sso.example.com/realms/master" />
              </Form.Item>
              <Form.Item label="Common providers">
                <Select
                  placeholder="Pick a preset to see the issuer format"
                  onChange={(name) => {
                    const p = PRESETS.find((x) => x.name === name)
                    if (p) message.info(`${p.name}: ${p.hint}`)
                  }}
                  options={PRESETS.map((p) => ({ value: p.name, label: p.name }))}
                />
              </Form.Item>
              <Form.Item name="client_id" label="Client ID" rules={[{ required: true, message: 'client_id required' }]}>
                <Input />
              </Form.Item>
              <Form.Item
                name="client_secret"
                label="Client Secret"
                extra={cfg.data?.has_client_secret ? 'A secret is stored — leave blank to keep it.' : 'Required for confidential clients.'}
              >
                <Input.Password placeholder={cfg.data?.has_client_secret ? '•••••••• (unchanged)' : 'Client secret'} autoComplete="new-password" />
              </Form.Item>
              <Form.Item name="redirect_url" label="Redirect URL (optional override)"
                extra={cfg.data?.computed_redirect_url
                  ? `Auto-detected: ${cfg.data.computed_redirect_url} — set WEBADMIN_BASE_URL if behind a proxy.`
                  : 'Leave empty to auto-detect from the request.'}>
                <Input placeholder="https://webadmin.example.com/api/v1/auth/oidc/callback" />
              </Form.Item>
              <Form.Item name="scopes" label="Scopes">
                <Input placeholder="openid email profile" />
              </Form.Item>

              <Typography.Title level={5}>Claims & Provisioning</Typography.Title>
              <Form.Item name="username_claim" label="Username claim">
                <Input placeholder="preferred_username" />
              </Form.Item>
              <Form.Item name="groups_claim" label="Groups claim">
                <Input placeholder="groups" />
              </Form.Item>
              <Form.Item name="auto_provision" label="Auto-provision unknown users" valuePropName="checked">
                <Switch />
              </Form.Item>
              <Form.Item name="default_role" label="Default role for provisioned users">
                <Select
                  allowClear
                  placeholder="viewer"
                  options={(roles.data ?? []).map((r) => ({ value: r.name, label: r.name }))}
                />
              </Form.Item>
              <Form.Item name="allowed_domains" label="Allowed email domains"
                extra="Comma-separated, e.g. example.com,corp.io. Empty = any authenticated user.">
                <Input placeholder="example.com" />
              </Form.Item>
              <Form.Item name="admin_groups" label="Admin groups"
                extra="IdP group names that grant the platform admin role, comma-separated.">
                <Input placeholder="platform-admins,nomad-admins" />
              </Form.Item>

              <Form.Item>
                <Button type="primary" htmlType="submit" icon={<SaveOutlined />} loading={save.isPending}>
                  Save configuration
                </Button>
                <Button
                  style={{ marginLeft: 8 }}
                  icon={<ApiOutlined />}
                  loading={test.isPending}
                  onClick={() => test.mutate(form.getFieldValue('issuer') || undefined)}
                >
                  Test connection
                </Button>
              </Form.Item>
            </Form>
          </Col>
          <Col span={10}>
            <Card size="small" title="Status">
              {cfg.data?.enabled ? <Tag color="green">SSO enabled</Tag> : <Tag>SSO disabled</Tag>}
              {cfg.data?.updated_at ? (
                <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                  Last updated: {new Date(cfg.data.updated_at * 1000).toLocaleString()}
                </Typography.Paragraph>
              ) : null}
              {cfg.data?.has_client_secret && <Tag color="blue">secret stored</Tag>}
            </Card>
            {testResult && (
              <Card size="small" title="Discovery result" style={{ marginTop: 12 }}>
                {testResult.ok ? (
                  <pre style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
                    {JSON.stringify({
                      authorization_endpoint: testResult.authorization_endpoint,
                      token_endpoint: testResult.token_endpoint,
                      jwks_uri: testResult.jwks_uri,
                    }, null, 2)}
                  </pre>
                ) : (
                  <Typography.Text type="danger">{testResult.error}</Typography.Text>
                )}
              </Card>
            )}
            <Card size="small" title="Setup checklist" style={{ marginTop: 12 }}>
              <ol style={{ paddingLeft: 20, margin: 0 }}>
                <li>Create an OIDC client in your provider</li>
                <li>Set redirect URI to the auto-detected URL above</li>
                <li>Enable this config and save</li>
                <li>Users sign in via the SSO button on the login page</li>
              </ol>
            </Card>
          </Col>
        </Row>
      </Card>
    </div>
  )
}
