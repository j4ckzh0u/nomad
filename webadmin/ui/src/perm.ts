import { useAppStore } from './store'

// can reports whether the current user holds resource:action.
// Mirrors backend UserHasPermission: exact key, resource:*, or admin:*.
export function can(perms: Record<string, boolean>, resource: string, action: string): boolean {
  return !!(
    perms[`${resource}:${action}`] ||
    perms[`${resource}:*`] ||
    perms['admin:*']
  )
}

export function useCan() {
  const perms = useAppStore((s) => s.perms)
  return (resource: string, action: string) => can(perms, resource, action)
}
