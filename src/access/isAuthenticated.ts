import type { PayloadRequest } from 'payload'

export function isAuthenticated({ req }: { req: PayloadRequest }): boolean {
  return Boolean(req.user)
}
