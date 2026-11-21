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
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
