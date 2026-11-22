import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Divider, Form, Input, Select, message } from 'antd'
import { LockOutlined, SafetyCertificateOutlined, UserOutlined } from '@ant-design/icons'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { useAppStore } from '../store'
import { useI18n, Lang } from '../i18n'

export default function LoginPage() {
  const [loading, setLoading] = useState(false)
  const setUser = useAppStore((s) => s.setUser)
  const qc = useQueryClient()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const ssoError = params.get('sso_error')
  const { t, lang, setLang } = useI18n()

  const oidc = useQuery({
    queryKey: ['oidc-enabled'],
    queryFn: () => api.oidcEnabled(),
    staleTime: 60_000,
    retry: false,
  })

  // After a successful SSO redirect the session cookie is already set;
  // boot the 'me' query so App routes into the app.
  useEffect(() => {
    qc.invalidateQueries({ queryKey: ['me'] })
  }, [qc])

  const onFinish = async (values: { username: string; password: string }) => {
    setLoading(true)
    try {
      const res = await api.login(values.username, values.password)
      setUser(res.user)
      // Refresh the boot 'me' query so App exits the logged-out branch.
      await qc.invalidateQueries({ queryKey: ['me'] })
      nav('/')
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'login failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f0f2f5', position: 'relative' }}>
      <div style={{ position: 'absolute', top: 16, right: 16 }}>
        <Select
          size="small"
          variant="borderless"
          value={lang}
          onChange={(v: Lang) => setLang(v)}
          options={[{ value: 'en', label: 'English' }, { value: 'zh', label: '中文' }]}
        />
      </div>
      <Card style={{ width: 380 }}>
        <h2 style={{ textAlign: 'center', marginTop: 0 }}>{t('login.title')}</h2>
        {ssoError && (
          <Alert type="error" showIcon message={t('login.ssoFailed')} description={ssoError} style={{ marginBottom: 16 }} />
        )}
        <Form onFinish={onFinish} size="large">
          <Form.Item name="username" rules={[{ required: true, message: t('login.username') }]}>
            <Input prefix={<UserOutlined />} placeholder={t('login.username')} autoFocus />
          </Form.Item>
          <Form.Item name="password" rules={[{ required: true, message: t('login.password') }]}>
            <Input.Password prefix={<LockOutlined />} placeholder={t('login.password')} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            {t('login.signIn')}
          </Button>
        </Form>
        {oidc.data?.enabled && (
          <>
            <Divider plain>{t('login.or')}</Divider>
            <Button
              block
              size="large"
              icon={<SafetyCertificateOutlined />}
              onClick={() => { window.location.href = '/api/v1/auth/oidc/login' }}
            >
              {t('login.sso')}
            </Button>
          </>
        )}
      </Card>
    </div>
  )
}
