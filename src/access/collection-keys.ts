// Safe to import from client components: no server dependencies.
export const contentKeys = ['artworks', 'exhibitions', 'articles', 'publications', 'biographyEvents', 'quotes'] as const
export const manageableKeys = [...contentKeys, 'homePage', 'aboutPage'] as const
export type ManageableKey = typeof manageableKeys[number]
export function canManage(user: unknown, key: string): boolean {
  if (!user || typeof user !== 'object') return false
  const role: unknown = Reflect.get(user, 'role')
  const assigned: unknown = Reflect.get(user, 'assignedCollections')
  return role === 'admin' || Boolean(role === 'editor' && manageableKeys.some((value) => value === key) && Array.isArray(assigned) && assigned.includes(key))
}
export function canManageAny(user: unknown): boolean {
  return manageableKeys.some((key) => canManage(user, key))
}
