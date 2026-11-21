import { useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Spin } from 'antd'
import { api, ApiError } from './api/client'
import { useAppStore } from './store'
import LoginPage from './pages/Login'
import Layout from './pages/Layout'
import DashboardPage from './pages/Dashboard'
import ClustersPage from './pages/Clusters'
import JobsPage from './pages/Jobs'
import JobDetailPage from './pages/JobDetail'
import JobEditPage from './pages/JobEdit'
import EvaluationsPage from './pages/Evaluations'
import AllocationsPage from './pages/Allocations'
import NodesPage from './pages/Nodes'
import UsersPage from './pages/Users'
import AuditPage from './pages/Audit'
import NamespacesPage from './pages/Namespaces'
import NodePoolsPage from './pages/NodePools'
import QuotasPage from './pages/Quotas'
import VariablesPage from './pages/Variables'
import ACLPage from './pages/ACL'
import SentinelPage from './pages/Sentinel'
import StoragePage from './pages/Storage'
import ServicesPage from './pages/Services'
import DeploymentsPage from './pages/Deployments'
import OperatorPage from './pages/Operator'
import MetricsPage from './pages/Metrics'

export default function App() {
  const user = useAppStore((s) => s.user)
  const setUser = useAppStore((s) => s.setUser)

  // Resolve the session once on load; 401 means logged out.
  const boot = useQuery({
    queryKey: ['me'],
    queryFn: api.me,
    retry: false,
    staleTime: Infinity,
  })
  const loggedOut = boot.isError && boot.error instanceof ApiError && boot.error.status === 401

  useEffect(() => {
    if (boot.data) setUser(boot.data.user)
    if (loggedOut) setUser(null)
  }, [boot.data, loggedOut, setUser])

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
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
