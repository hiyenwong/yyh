import type { CollectionConfig } from 'payload'
import { adminLabel, adminOption } from '../i18n/admin'
import { isAdmin } from '../access/isAdmin'
import { isAuthenticated } from '../access/isAuthenticated'
import { manageableKeys } from '../access/collections'
import { enrollBeginEndpoint, enrollVerifyEndpoint, loginEndpoint, logoutEndpoint, passwordResetEndpoint, resetMfaEndpoint, statusEndpoint, verifyEndpoint } from '../lib/mfa/endpoints'
import { mfaSessionStrategy } from '../lib/mfa/strategy'

const secretFieldAccess = {
  read: () => false,
  update: () => false,
  create: () => false,
}

const adminReadOnlyFieldAccess = {
  read: isAdmin,
  update: () => false,
  create: () => false,
}

export const Users: CollectionConfig = {
  slug: 'users',
  labels: { singular: adminLabel('User', '用户'), plural: adminLabel('Users', '用户') },
  admin: { useAsTitle: 'email', components: { edit: { SaveButton: '/components/admin/RetrySaveButton#RetrySaveButton' } } },
  auth: {
    // The email/password login operation and the stock JWT strategy are disabled: every
    // session goes through the MFA strategy and the custom endpoints below instead.
    // enableFields keeps the email/hash/salt columns managed by Payload's auth fields.
    disableLocalStrategy: { enableFields: true },
    maxLoginAttempts: 5,
    lockTime: 900_000,
    cookies: {
      sameSite: 'Lax',
      secure: process.env.APP_ENV === 'production' && (process.env.SITE_URL ?? '').startsWith('https:'),
    },
    strategies: [mfaSessionStrategy],
  },
  access: {
    admin: isAuthenticated,
    create: isAdmin,
    read: isAdmin,
    update: isAdmin,
    delete: isAdmin,
  },
  endpoints: [
    { method: 'post', path: '/mfa/login', handler: loginEndpoint },
    { method: 'post', path: '/mfa/verify', handler: verifyEndpoint },
    { method: 'get', path: '/mfa/enroll-begin', handler: enrollBeginEndpoint },
    { method: 'post', path: '/mfa/enroll-verify', handler: enrollVerifyEndpoint },
    { method: 'get', path: '/mfa/status', handler: statusEndpoint },
    { method: 'post', path: '/mfa/logout', handler: logoutEndpoint },
    { method: 'post', path: '/mfa/reset', handler: resetMfaEndpoint },
    { method: 'post', path: '/mfa/password-reset', handler: passwordResetEndpoint },
  ],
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
    {
      name: 'totpEnabled',
      label: adminLabel('TOTP enabled', '已启用 TOTP'),
      type: 'checkbox',
      defaultValue: false,
      access: adminReadOnlyFieldAccess,
    },
    {
      name: 'mfaEnrolledAt',
      label: adminLabel('MFA enrolled at', 'MFA 绑定时间'),
      type: 'date',
      access: adminReadOnlyFieldAccess,
    },
    {
      name: 'totpSecret',
      type: 'text',
      hidden: true,
      access: secretFieldAccess,
    },
    {
      name: 'totpPendingSecret',
      type: 'text',
      hidden: true,
      access: secretFieldAccess,
    },
    {
      name: 'totpLastStep',
      type: 'number',
      hidden: true,
      access: secretFieldAccess,
    },
    {
      name: 'recoveryCodes',
      type: 'text',
      hidden: true,
      access: secretFieldAccess,
    },
    {
      name: 'sessionEpoch',
      type: 'number',
      hidden: true,
      access: secretFieldAccess,
    },
  ],
}
