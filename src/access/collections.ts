import { Forbidden, type Access, type CollectionBeforeOperationHook, type GlobalBeforeOperationHook, type PayloadRequest } from 'payload'

import { canManage } from './collection-keys'
export { canManage, canManageAny, contentKeys, manageableKeys, type ManageableKey } from './collection-keys'
import { canManageAny } from './collection-keys'

export function assertCanManage(req: PayloadRequest, key: string): void {
  if (!canManage(req.user, key)) throw new Forbidden(req.t)
}
export const manageAccess = (key: string): Access => ({ req }) => canManage(req.user, key)
export const manageAnyAccess: Access = ({ req }) => canManageAny(req.user)

// beforeOperation runs before Payload's normal access checks. Gate early so
// nested paired reads, version snapshots and upload processing cannot run first.
export const guardManagedOperations = (key: string): CollectionBeforeOperationHook & GlobalBeforeOperationHook => ({ args, operation, overrideAccess, req }) => {
  if (!overrideAccess && ['create', 'update', 'delete', 'restoreVersion'].includes(operation)) assertCanManage(req, key)
  return args
}
