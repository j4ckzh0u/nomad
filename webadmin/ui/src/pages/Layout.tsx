import { useEffect } from 'react'
import { Layout as AntLayout, Menu, Select, Avatar, Dropdown, Button, Space, Tag } from 'antd'
import {
  ApartmentOutlined,
  AuditOutlined,
  BarChartOutlined,
  ClusterOutlined,
  DashboardOutlined,
  DeploymentUnitOutlined,
  FileTextOutlined,
  LogoutOutlined,
  RetweetOutlined,
  SafetyCertificateOutlined,
  SafetyOutlined,
  ScheduleOutlined,
  SwapOutlined,
  TeamOutlined,
  UserOutlined,
  DatabaseOutlined,
} from '@ant-design/icons'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useAppStore } from '../store'

const { Sider, Header, Content } = AntLayout

const items = [
  { key: '/', icon: <DashboardOutlined />, label: 'Dashboard' },
  { key: '/jobs', icon: <DeploymentUnitOutlined />, label: 'Jobs' },
  { key: '/evaluations', icon: <ScheduleOutlined />, label: 'Evaluations' },
  { key: '/deployments', icon: <RetweetOutlined />, label: 'Deployments' },
  { key: '/allocations', icon: <FileTextOutlined />, label: 'Allocations' },
  { key: '/nodes', icon: <ClusterOutlined />, label: 'Nodes' },
  { key: '/namespaces', icon: <ApartmentOutlined />, label: 'Namespaces' },
  { key: '/node-pools', icon: <ClusterOutlined />, label: 'Node Pools' },
  { key: '/quotas', icon: <SafetyOutlined />, label: 'Quotas' },
  { key: '/variables', icon: <DatabaseOutlined />, label: 'Variables' },
  { key: '/storage', icon: <SwapOutlined />, label: 'Storage' },
  { key: '/services', icon: <RetweetOutlined />, label: 'Services' },
  { key: '/acl', icon: <SafetyOutlined />, label: 'ACL' },
  { key: '/sentinel', icon: <ScheduleOutlined />, label: 'Sentinel' },
  { key: '/operator', icon: <SafetyOutlined />, label: 'Operator' },
  { key: '/metrics', icon: <BarChartOutlined />, label: 'Metrics' },
  { key: '/clusters', icon: <DashboardOutlined />, label: 'Clusters' },
  { key: '/users', icon: <TeamOutlined />, label: 'Users' },
  { key: '/sso', icon: <SafetyCertificateOutlined />, label: 'SSO' },
  { key: '/audit', icon: <AuditOutlined />, label: 'Audit' },
]

export default function Layout() {
  const nav = useNavigate()
  const loc = useLocation()
  const { user, setUser, clusterId, setClusterId } = useAppStore()

  const clusters = useQuery({ queryKey: ['clusters'], queryFn: api.listClusters, refetchInterval: 30_000 })
  const list = clusters.data ?? []

  useEffect(() => {
    if (!clusterId && list.length > 0) setClusterId(list[0].id)
    if (clusterId && list.length > 0 && !list.some((c) => c.id === clusterId)) {
      setClusterId(list[0].id)
    }
  }, [list, clusterId, setClusterId])

  const logout = async () => {
    await api.logout().catch(() => undefined)
    setUser(null)
    nav('/login')
  }

  return (
    <AntLayout style={{ minHeight: '100vh' }}>
      <Sider theme="dark" width={200}>
        <div style={{ color: '#fff', padding: '16px', fontWeight: 600 }}>Nomad Webadmin</div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[loc.pathname]}
          items={items}
          onClick={({ key }) => nav(key)}
        />
      </Sider>
      <AntLayout>
        <Header style={{ background: '#fff', padding: '0 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Space>
            <span>Cluster:</span>
            <Select
              style={{ minWidth: 220 }}
              value={clusterId ?? undefined}
              onChange={setClusterId}
              loading={clusters.isLoading}
              options={list.map((c) => ({
                value: c.id,
                label: (
                  <span>
                    {c.name}{' '}
                    <Tag color={c.status === 'up' ? 'green' : c.status === 'down' ? 'red' : 'default'}>
                      {c.status || 'unknown'}
                    </Tag>
                  </span>
                ),
              }))}
              placeholder="Select cluster"
            />
          </Space>
          <Space>
            <Avatar size="small" icon={<UserOutlined />} />
            <span>{user?.display_name || user?.username}</span>
            <Dropdown
              menu={{
                items: [{ key: 'logout', icon: <LogoutOutlined />, label: 'Sign out', onClick: logout }],
              }}
            >
              <Button type="text" icon={<LogoutOutlined />} />
            </Dropdown>
          </Space>
        </Header>
        <Content style={{ margin: 16 }}>
          <Outlet />
        </Content>
      </AntLayout>
    </AntLayout>
  )
}
