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

export interface AuditEntry {
  id: number
  user_id: number
  username: string
  cluster_id: string
  action: string
  method: string
  path: string
  status_code: number
  detail: string
  ip: string
  created_at: number
}

export interface Role {
  id: number
  name: string
  description: string
}

export interface RoleAssignment {
  role: string
  cluster_id?: string
}

export interface UserWithRoles extends User {
  role_assignments: RoleAssignment[]
}

export const api = {
  login: (username: string, password: string) =>
    request<{ user: User }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request('/api/v1/auth/logout', { method: 'POST' }),
  me: (clusterId?: string) =>
    request<{ user: User | null; permissions: Record<string, boolean> }>(
      `/api/v1/auth/me${clusterId ? `?cluster_id=${encodeURIComponent(clusterId)}` : ''}`),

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
  // Raw fetch through the proxy — for streaming endpoints like alloc logs.
  proxyFetch: (clusterId: string, path: string) =>
    fetch(`/api/v1/clusters/${clusterId}/proxy/v1${path}`, { credentials: 'same-origin' }),
  proxySend: <T = unknown>(clusterId: string, path: string, method: string, body?: unknown) =>
    request<T>(`/api/v1/clusters/${clusterId}/proxy/v1${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  // Binary upload through the proxy (e.g. snapshot restore).
  proxyUpload: async (clusterId: string, path: string, method: string, blob: Blob) => {
    const res = await fetch(`/api/v1/clusters/${clusterId}/proxy/v1${path}`, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: blob,
    })
    const text = await res.text()
    if (!res.ok) throw new ApiError(res.status, text || `HTTP ${res.status}`)
    return text
  },

  listUsers: () => request<UserWithRoles[]>('/api/v1/users'),
  createUser: (u: { username: string; password: string; display_name?: string; roles?: string[] }) =>
    request<User>('/api/v1/users', { method: 'POST', body: JSON.stringify(u) }),
  deleteUser: (id: number) => request(`/api/v1/users/${id}`, { method: 'DELETE' }),
  setUserStatus: (id: number, status: 'active' | 'disabled') =>
    request(`/api/v1/users/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) }),
  setUserRoles: (id: number, roles: string[], clusterId = '') =>
    request(`/api/v1/users/${id}/roles`, {
      method: 'PUT',
      body: JSON.stringify({ roles, cluster_id: clusterId }),
    }),
  listRoles: () => request<Role[]>('/api/v1/roles'),
  listAudit: () => request<AuditEntry[]>('/api/v1/audit'),

  listBackups: () => request<Backup[]>('/api/v1/backups'),
  createBackup: (note: string) =>
    request<Backup>('/api/v1/backups', { method: 'POST', body: JSON.stringify({ note }) }),
  downloadBackupUrl: (id: string) => `/api/v1/backups/${id}/download`,
  restoreBackup: (id: string) =>
    request<{ status: string; backup: Backup }>(`/api/v1/backups/${id}/restore`, { method: 'POST' }),
  deleteBackup: (id: string) => request(`/api/v1/backups/${id}`, { method: 'DELETE' }),

  oidcEnabled: () => request<{ enabled: boolean }>('/api/v1/auth/oidc/enabled'),
  getOIDCConfig: () => request<OIDCConfigView>('/api/v1/sso/oidc'),
  putOIDCConfig: (c: OIDCConfigInput) =>
    request<OIDCConfigView>('/api/v1/sso/oidc', { method: 'PUT', body: JSON.stringify(c) }),
  testOIDC: (issuer?: string) =>
    request<OIDCTestResult>('/api/v1/sso/oidc/test', {
      method: 'POST',
      body: JSON.stringify(issuer ? { issuer } : {}),
    }),
}

export interface OIDCConfigView {
  enabled: boolean
  issuer: string
  client_id: string
  has_client_secret: boolean
  redirect_url: string
  scopes: string
  username_claim: string
  groups_claim: string
  auto_provision: boolean
  default_role: string
  allowed_domains: string
  admin_groups: string
  updated_at: number
  computed_redirect_url?: string
}

export type OIDCConfigInput = Omit<OIDCConfigView, 'has_client_secret' | 'updated_at' | 'computed_redirect_url'> & {
  client_secret?: string
}

export interface OIDCTestResult {
  ok: boolean
  error?: string
  authorization_endpoint?: string
  token_endpoint?: string
  jwks_uri?: string
}

export interface Backup {
  id: string
  filename: string
  note: string
  size: number
  checksum: string
  created_by: string
  created_at: number
  restored_at: number
  restored_by: string
}
