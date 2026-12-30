import type { CollectionConfig } from 'payload'
import { adminLabel, adminOption } from '../i18n/admin'
import { isAdmin } from '../access/isAdmin'
import { isAuthenticated } from '../access/isAuthenticated'
import { sameOriginCookieStrategy } from '../lib/payload/same-origin-cookie'

export const Users: CollectionConfig = {
  slug: 'users',
  labels: { singular: adminLabel('User', '用户'), plural: adminLabel('Users', '用户') },
  admin: {
    useAsTitle: 'email',
    components: {
      // The default button wipes edits made while the save flies (HIY-81); this one merges like autosave.
      edit: { SaveButton: '/components/admin/SaveKeepingChanges#SaveKeepingChanges' },
    },
  },
  auth: {
    maxLoginAttempts: 5,
    lockTime: 900_000,
    cookies: {
      sameSite: 'Lax',
      secure: process.env.APP_ENV === 'production' && (process.env.SITE_URL ?? '').startsWith('https:'),
    },
    strategies: [sameOriginCookieStrategy],
  },
  access: {
    admin: isAuthenticated,
    create: isAdmin,
    read: isAdmin,
    update: isAdmin,
    delete: isAdmin,
  },
  fields: [
    {
      name: 'role',
      label: adminLabel('Role', '角色'),
      type: 'select',
      options: [adminOption('admin', 'Admin', '管理员'), adminOption('editor', 'Editor', '编辑')],
      required: true,
      defaultValue: 'editor',
      saveToJWT: true,
    },
  ],
}
