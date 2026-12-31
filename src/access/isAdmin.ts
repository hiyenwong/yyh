import type { PayloadRequest } from 'payload'

export function isAdmin({ req }: { req: PayloadRequest }): boolean {
  return req.user?.role === 'admin'
}
