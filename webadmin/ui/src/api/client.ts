export interface User {
  id: number
  username: string
  display_name: string
  status: string
  created_at: number
}

export interface Cluster {
  id: string
  name: string
  description: string
  nomad_addr: string
  region: string
  verify_tls: boolean
  has_token: boolean
  status: string
  last_check_at: number
}

export interface ClusterHealth {
  status: string
  addr?: string
  leader?: string
  reachable?: boolean
  nodes?: number
  jobs?: number
  raft_peers?: string[]
  error?: string
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  if (!res.ok) {
    const msg =
      body && typeof body === 'object' && 'error' in body
        ? String((body as { error: unknown }).error)
        : `HTTP ${res.status}`
    throw new ApiError(res.status, msg)
  }
  return body as T
}

export const api = {
  login: (username: string, password: string) =>
    request<{ user: User }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request('/api/v1/auth/logout', { method: 'POST' }),
  me: () => request<{ user: User | null; permissions: Record<string, boolean> }>('/api/v1/auth/me'),

  listClusters: () => request<Cluster[]>('/api/v1/clusters'),
  createCluster: (c: Partial<Cluster> & { token?: string }) =>
    request<Cluster>('/api/v1/clusters', { method: 'POST', body: JSON.stringify(c) }),
  updateCluster: (id: string, c: Partial<Cluster> & { token?: string }) =>
    request<Cluster>(`/api/v1/clusters/${id}`, { method: 'PUT', body: JSON.stringify(c) }),
  deleteCluster: (id: string) =>
    request(`/api/v1/clusters/${id}`, { method: 'DELETE' }),
  clusterHealth: (id: string) => request<ClusterHealth>(`/api/v1/clusters/${id}/health`),

  // Generic proxy to a cluster's Nomad API.
  proxy: <T = unknown>(clusterId: string, path: string) =>
    request<T>(`/api/v1/clusters/${clusterId}/proxy/v1${path}`),
  proxySend: <T = unknown>(clusterId: string, path: string, method: string, body?: unknown) =>
    request<T>(`/api/v1/clusters/${clusterId}/proxy/v1${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),

  listAudit: () => request<unknown[]>('/api/v1/audit'),
}
