import type { CollectionConfig } from 'payload'
import { isAdmin } from '../access/isAdmin'
import { isAuthenticated } from '../access/isAuthenticated'

export const Users: CollectionConfig = {
  slug: 'users',
  admin: { useAsTitle: 'email' },
  auth: {
    maxLoginAttempts: 5,
    lockTime: 900_000,
    cookies: { sameSite: 'Lax', secure: process.env.APP_ENV === 'production' },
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
      type: 'select',
      options: ['admin', 'editor'],
      required: true,
      defaultValue: 'editor',
      saveToJWT: true,
    },
  ],
}
