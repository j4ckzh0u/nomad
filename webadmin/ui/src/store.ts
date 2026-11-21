import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { User } from './api/client'

interface AppState {
  user: User | null
  setUser: (u: User | null) => void
  clusterId: string | null
  setClusterId: (id: string | null) => void
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      user: null,
      setUser: (user) => set({ user }),
      clusterId: null,
      setClusterId: (clusterId) => set({ clusterId }),
    }),
    { name: 'webadmin' },
  ),
)
