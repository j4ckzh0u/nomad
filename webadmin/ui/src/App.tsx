import { Suspense, lazy, useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Spin } from 'antd'
import { api, ApiError } from './api/client'
import { useAppStore } from './store'
import LoginPage from './pages/Login'
import Layout from './pages/Layout'
import DashboardPage from './pages/Dashboard'

const ClustersPage = lazy(() => import('./pages/Clusters'))
const JobsPage = lazy(() => import('./pages/Jobs'))
const JobDetailPage = lazy(() => import('./pages/JobDetail'))
const JobEditPage = lazy(() => import('./pages/JobEdit'))
const EvaluationsPage = lazy(() => import('./pages/Evaluations'))
const AllocationsPage = lazy(() => import('./pages/Allocations'))
const NodesPage = lazy(() => import('./pages/Nodes'))
const UsersPage = lazy(() => import('./pages/Users'))
const AuditPage = lazy(() => import('./pages/Audit'))
const NamespacesPage = lazy(() => import('./pages/Namespaces'))
const NodePoolsPage = lazy(() => import('./pages/NodePools'))
const QuotasPage = lazy(() => import('./pages/Quotas'))
const VariablesPage = lazy(() => import('./pages/Variables'))
const ACLPage = lazy(() => import('./pages/ACL'))
const SentinelPage = lazy(() => import('./pages/Sentinel'))
const StoragePage = lazy(() => import('./pages/Storage'))
const ServicesPage = lazy(() => import('./pages/Services'))
const DeploymentsPage = lazy(() => import('./pages/Deployments'))
const OperatorPage = lazy(() => import('./pages/Operator'))
const MetricsPage = lazy(() => import('./pages/Metrics'))
const SSOPage = lazy(() => import('./pages/SSO'))
const BackupPage = lazy(() => import('./pages/Backup'))

export default function App() {
  const user = useAppStore((s) => s.user)
  const clusterId = useAppStore((s) => s.clusterId)
  const setUser = useAppStore((s) => s.setUser)
  const setPerms = useAppStore((s) => s.setPerms)

  // Resolve the session once on load; 401 means logged out.
  const boot = useQuery({
    queryKey: ['me'],
    queryFn: () => api.me(),
    retry: false,
    staleTime: Infinity,
  })
  const loggedOut = boot.isError && boot.error instanceof ApiError && boot.error.status === 401

  // Effective permissions follow the selected cluster (global + cluster-scoped roles).
  const perms = useQuery({
    queryKey: ['me-perms', clusterId],
    queryFn: () => api.me(clusterId ?? undefined),
    enabled: !!user,
    staleTime: 30_000,
  })

  useEffect(() => {
    if (boot.data) {
      setUser(boot.data.user)
      setPerms(boot.data.permissions ?? {})
    }
    if (loggedOut) setUser(null)
  }, [boot.data, loggedOut, setUser, setPerms])

  useEffect(() => {
    if (perms.data) setPerms(perms.data.permissions ?? {})
  }, [perms.data, setPerms])

  if (boot.isLoading && user === null) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 120 }}>
        <Spin size="large" />
      </div>
    )
  }
  if (user === null || loggedOut) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    )
  }

  return (
    <Suspense fallback={<div style={{ padding: 48, textAlign: 'center' }}><Spin size="large" /></div>}>
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/clusters" element={<ClustersPage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/jobs/new" element={<JobEditPage />} />
        <Route path="/jobs/:id" element={<JobDetailPage />} />
        <Route path="/jobs/:id/edit" element={<JobEditPage />} />
        <Route path="/evaluations" element={<EvaluationsPage />} />
        <Route path="/allocations" element={<AllocationsPage />} />
        <Route path="/nodes" element={<NodesPage />} />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/namespaces" element={<NamespacesPage />} />
        <Route path="/node-pools" element={<NodePoolsPage />} />
        <Route path="/quotas" element={<QuotasPage />} />
        <Route path="/variables" element={<VariablesPage />} />
        <Route path="/acl" element={<ACLPage />} />
        <Route path="/sentinel" element={<SentinelPage />} />
        <Route path="/storage" element={<StoragePage />} />
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/deployments" element={<DeploymentsPage />} />
        <Route path="/operator" element={<OperatorPage />} />
        <Route path="/metrics" element={<MetricsPage />} />
        <Route path="/sso" element={<SSOPage />} />
        <Route path="/backups" element={<BackupPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}
