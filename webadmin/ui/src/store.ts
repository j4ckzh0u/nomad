import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { User } from './api/client'

interface AppState {
  user: User | null
  setUser: (u: User | null) => void
  perms: Record<string, boolean>
  setPerms: (p: Record<string, boolean>) => void
  clusterId: string | null
  setClusterId: (id: string | null) => void
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      user: null,
      setUser: (user) => set(user ? { user } : { user, perms: {} }),
      perms: {},
      setPerms: (perms) => set({ perms }),
      clusterId: null,
      setClusterId: (clusterId) => set({ clusterId }),
    }),
    { name: 'webadmin' },
  ),
)
