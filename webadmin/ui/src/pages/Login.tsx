import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Card, Form, Input, message } from 'antd'
import { LockOutlined, UserOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { useAppStore } from '../store'

export default function LoginPage() {
  const [loading, setLoading] = useState(false)
  const setUser = useAppStore((s) => s.setUser)
  const qc = useQueryClient()
  const nav = useNavigate()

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
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f0f2f5' }}>
      <Card style={{ width: 380 }}>
        <h2 style={{ textAlign: 'center', marginTop: 0 }}>Nomad Webadmin</h2>
        <Form onFinish={onFinish} size="large">
          <Form.Item name="username" rules={[{ required: true, message: 'username required' }]}>
            <Input prefix={<UserOutlined />} placeholder="Username" autoFocus />
          </Form.Item>
          <Form.Item name="password" rules={[{ required: true, message: 'password required' }]}>
            <Input.Password prefix={<LockOutlined />} placeholder="Password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            Sign in
          </Button>
        </Form>
      </Card>
    </div>
  )
}
