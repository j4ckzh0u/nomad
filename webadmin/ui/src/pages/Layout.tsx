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
  CloudDownloadOutlined,
  GlobalOutlined,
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
import { useI18n, Lang } from '../i18n'

const { Sider, Header, Content } = AntLayout

export default function Layout() {
  const nav = useNavigate()
  const loc = useLocation()
  const { user, setUser, clusterId, setClusterId } = useAppStore()
  const { lang, setLang, t } = useI18n()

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

  const mi = (key: string, icon: React.ReactNode, labelKey: Parameters<typeof t>[0]) => ({
    key, icon, label: t(labelKey),
  })

  const items = [
    {
      key: 'g-overview', type: 'group' as const, label: t('menu.group.overview'),
      children: [mi('/', <DashboardOutlined />, 'menu.dashboard')],
    },
    {
      key: 'g-workloads', type: 'group' as const, label: t('menu.group.workloads'),
      children: [
        mi('/jobs', <DeploymentUnitOutlined />, 'menu.jobs'),
        mi('/deployments', <RetweetOutlined />, 'menu.deployments'),
        mi('/allocations', <FileTextOutlined />, 'menu.allocations'),
        mi('/evaluations', <ScheduleOutlined />, 'menu.evaluations'),
      ],
    },
    {
      key: 'g-infra', type: 'group' as const, label: t('menu.group.infrastructure'),
      children: [
        mi('/nodes', <ClusterOutlined />, 'menu.nodes'),
        mi('/namespaces', <ApartmentOutlined />, 'menu.namespaces'),
        mi('/node-pools', <ClusterOutlined />, 'menu.nodePools'),
        mi('/quotas', <SafetyOutlined />, 'menu.quotas'),
        mi('/variables', <DatabaseOutlined />, 'menu.variables'),
        mi('/storage', <SwapOutlined />, 'menu.storage'),
        mi('/services', <RetweetOutlined />, 'menu.services'),
      ],
    },
    {
      key: 'g-ops', type: 'group' as const, label: t('menu.group.operations'),
      children: [
        mi('/operator', <SafetyOutlined />, 'menu.operator'),
        mi('/metrics', <BarChartOutlined />, 'menu.metrics'),
      ],
    },
    {
      key: 'g-access', type: 'group' as const, label: t('menu.group.access'),
      children: [
        mi('/users', <TeamOutlined />, 'menu.users'),
        mi('/sso', <SafetyCertificateOutlined />, 'menu.sso'),
        mi('/acl', <SafetyOutlined />, 'menu.acl'),
        mi('/sentinel', <ScheduleOutlined />, 'menu.sentinel'),
      ],
    },
    {
      key: 'g-system', type: 'group' as const, label: t('menu.group.system'),
      children: [
        mi('/clusters', <DashboardOutlined />, 'menu.clusters'),
        mi('/backups', <CloudDownloadOutlined />, 'menu.backups'),
        mi('/audit', <AuditOutlined />, 'menu.audit'),
      ],
    },
  ]

  return (
    <AntLayout style={{ height: '100vh', overflow: 'hidden' }}>
      <Sider
        theme="dark"
        width={200}
        style={{ height: '100vh', overflowY: 'auto', overflowX: 'hidden' }}
      >
        <div style={{ color: '#fff', padding: '16px', fontWeight: 600 }}>Nomad Webadmin</div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[loc.pathname]}
          items={items}
          onClick={({ key }) => nav(key)}
        />
      </Sider>
      <AntLayout style={{ overflow: 'hidden' }}>
        <Header style={{ background: '#fff', padding: '0 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <Space>
            <span>{t('header.cluster')}</span>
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
              placeholder={t('header.selectCluster')}
            />
          </Space>
          <Space>
            <Select
              size="small"
              variant="borderless"
              value={lang}
              onChange={(v: Lang) => setLang(v)}
              style={{ width: 90 }}
              suffixIcon={<GlobalOutlined />}
              options={[
                { value: 'en', label: 'English' },
                { value: 'zh', label: '中文' },
              ]}
            />
            <Avatar size="small" icon={<UserOutlined />} />
            <span>{user?.display_name || user?.username}</span>
            <Dropdown
              menu={{
                items: [{ key: 'logout', icon: <LogoutOutlined />, label: t('header.signOut'), onClick: logout }],
              }}
            >
              <Button type="text" icon={<LogoutOutlined />} />
            </Dropdown>
          </Space>
        </Header>
        <Content style={{ margin: 16, flex: 1, overflowY: 'auto' }}>
          <Outlet />
        </Content>
      </AntLayout>
    </AntLayout>
  )
}
