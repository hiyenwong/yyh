import type { CollectionConfig } from 'payload'
import { adminLabel, adminOption } from '../i18n/admin'
import { isAdmin } from '../access/isAdmin'
import { isAuthenticated } from '../access/isAuthenticated'
import { sameOriginCookieStrategy } from '../lib/payload/same-origin-cookie'
import { manageableKeys } from '../access/collections'

export const Users: CollectionConfig = {
  slug: 'users',
  labels: { singular: adminLabel('User', '用户'), plural: adminLabel('Users', '用户') },
  admin: { useAsTitle: 'email', components: { edit: { SaveButton: '/components/admin/RetrySaveButton#RetrySaveButton' } } },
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
      name: 'assignedCollections', label: adminLabel('Content this editor manages', '可管理的内容'),
      type: 'select', hasMany: true,
      options: manageableKeys.map((value) => ({ label: value, value })),
      access: { create: ({ req }) => req.user?.role === 'admin', update: ({ req }) => req.user?.role === 'admin' },
      admin: { condition: (_, siblingData) => siblingData.role === 'editor', components: { Field: '/components/admin/AssignedContent#AssignedContent' } },
    },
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
