import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert, Button, Card, Col, Form, Input, Row, Select, Switch, Tag, Typography, message,
} from 'antd'
import { ApiOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons'
import { useEffect, useState } from 'react'
import { api, OIDCConfigInput } from '../api/client'
import { useI18n } from '../i18n'
import { useCan } from '../perm'

const PRESETS = [
  { name: 'Keycloak', issuer: 'https://<host>/realms/<realm>', hint: 'e.g. https://sso.example.com/realms/master' },
  { name: 'Auth0', issuer: 'https://<tenant>.<region>.auth0.com/', hint: 'e.g. https://mytenant.us.auth0.com/' },
  { name: 'Dex', issuer: 'https://<host>/dex', hint: 'self-hosted, e.g. https://sso.example.com/dex' },
  { name: 'Authentik', issuer: 'https://<host>/application/o/<slug>/', hint: 'e.g. https://sso.example.com/application/o/webadmin/' },
  { name: 'Generic OIDC', issuer: 'https://<host>', hint: 'any provider exposing .well-known/openid-configuration' },
]

export default function SSOPage() {
  const { t } = useI18n()
  const can = useCan()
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
      message.success(t('sso.saved'))
      qc.invalidateQueries({ queryKey: ['sso-oidc'] })
      qc.invalidateQueries({ queryKey: ['oidc-enabled'] })
    },
    onError: (e) => message.error(e.message),
  })

  const test = useMutation({
    mutationFn: (issuer?: string) => api.testOIDC(issuer),
    onSuccess: (d) => {
      setTestResult(d)
      if (!d.ok) message.error(t('sso.discoveryFail').replace('{err}', d.error ?? ''))
    },
    onError: (e) => {
      setTestResult({ ok: false, error: e.message })
      message.error(e.message)
    },
  })

  if (cfg.isError) {
    return <Card><Alert type="error" message={t('sso.loadFail')} description={cfg.error.message} /></Card>
  }

  return (
    <div className="page">
      <Card
        title={t('sso.title')}
        extra={<Button icon={<ReloadOutlined />} onClick={() => cfg.refetch()}>{t('common.refresh')}</Button>}
      >
        <Typography.Paragraph type="secondary">
          {t('sso.desc')}
        </Typography.Paragraph>

        <Row gutter={16}>
          <Col span={14}>
            <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)} disabled={cfg.isLoading}>
              <Form.Item name="enabled" label={t('sso.enabled')} valuePropName="checked">
                <Switch />
              </Form.Item>

              <Typography.Title level={5}>{t('sso.provider')}</Typography.Title>
              <Form.Item name="issuer" label={t('sso.issuer')} rules={[{ required: true, message: t('sso.issuerReq') }]}
                extra={t('sso.issuerExtra')}>
                <Input placeholder="https://sso.example.com/realms/master" />
              </Form.Item>
              <Form.Item label={t('sso.presets')}>
                <Select
                  placeholder={t('sso.presetPh')}
                  onChange={(name) => {
                    const p = PRESETS.find((x) => x.name === name)
                    if (p) message.info(`${p.name}: ${p.hint}`)
                  }}
                  options={PRESETS.map((p) => ({ value: p.name, label: p.name }))}
                />
              </Form.Item>
              <Form.Item name="client_id" label="Client ID" rules={[{ required: true, message: t('sso.cidReq') }]}>
                <Input />
              </Form.Item>
              <Form.Item
                name="client_secret"
                label="Client Secret"
                extra={cfg.data?.has_client_secret ? t('sso.secretKeep') : t('sso.secretReq')}
              >
                <Input.Password placeholder={cfg.data?.has_client_secret ? `•••••••• ${t('sso.secretUnchanged')}` : t('sso.secretReq')} autoComplete="new-password" />
              </Form.Item>
              <Form.Item name="redirect_url" label={t('sso.redirect')}
                extra={cfg.data?.computed_redirect_url
                  ? t('sso.redirectAuto').replace('{url}', cfg.data.computed_redirect_url)
                  : t('sso.redirectAuto2')}>
                <Input placeholder="https://webadmin.example.com/api/v1/auth/oidc/callback" />
              </Form.Item>
              <Form.Item name="scopes" label="Scopes">
                <Input placeholder="openid email profile" />
              </Form.Item>

              <Typography.Title level={5}>{t('sso.claimsTitle')}</Typography.Title>
              <Form.Item name="username_claim" label={t('sso.userClaim')}>
                <Input placeholder="preferred_username" />
              </Form.Item>
              <Form.Item name="groups_claim" label={t('sso.groupsClaim')}>
                <Input placeholder="groups" />
              </Form.Item>
              <Form.Item name="auto_provision" label={t('sso.autoProv')} valuePropName="checked">
                <Switch />
              </Form.Item>
              <Form.Item name="default_role" label={t('sso.defRole')}>
                <Select
                  allowClear
                  placeholder="viewer"
                  options={(roles.data ?? []).map((r) => ({ value: r.name, label: r.name }))}
                />
              </Form.Item>
              <Form.Item name="allowed_domains" label={t('sso.domains')}
                extra={t('sso.domainsExtra')}>
                <Input placeholder="example.com" />
              </Form.Item>
              <Form.Item name="admin_groups" label={t('sso.adminGroups')}
                extra={t('sso.adminGroupsExtra')}>
                <Input placeholder="platform-admins,nomad-admins" />
              </Form.Item>

              <Form.Item>
                {can('sso', 'write') && (
                <>
                <Button type="primary" htmlType="submit" icon={<SaveOutlined />} loading={save.isPending}>
                  {t('sso.save')}
                </Button>
                <Button
                  style={{ marginLeft: 8 }}
                  icon={<ApiOutlined />}
                  loading={test.isPending}
                  onClick={() => test.mutate(form.getFieldValue('issuer') || undefined)}
                >
                  {t('sso.test')}
                </Button>
                </>
                )}
              </Form.Item>
            </Form>
          </Col>
          <Col span={10}>
            <Card size="small" title={t('sso.status')}>
              {cfg.data?.enabled ? <Tag color="green">{t('sso.on')}</Tag> : <Tag>{t('sso.off')}</Tag>}
              {cfg.data?.updated_at ? (
                <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                  {t('sso.updated')} {new Date(cfg.data.updated_at * 1000).toLocaleString()}
                </Typography.Paragraph>
              ) : null}
              {cfg.data?.has_client_secret && <Tag color="blue">{t('sso.secretStored')}</Tag>}
            </Card>
            {testResult && (
              <Card size="small" title={t('sso.discovery')} style={{ marginTop: 12 }}>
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
            <Card size="small" title={t('sso.checklist')} style={{ marginTop: 12 }}>
              <ol style={{ paddingLeft: 20, margin: 0 }}>
                <li>{t('sso.step1')}</li>
                <li>{t('sso.step2')}</li>
                <li>{t('sso.step3')}</li>
                <li>{t('sso.step4')}</li>
              </ol>
            </Card>
          </Col>
        </Row>
      </Card>
    </div>
  )
}
