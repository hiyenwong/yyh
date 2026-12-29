import type { CollectionConfig } from 'payload'
import { canManage, contentKeys } from '../access/collections'

const nobody = () => false

// One record for each published translation whose original has changed since. It is kept apart
// from the content so that marking or clearing it never touches a draft or the public API.
export const TranslationReviews: CollectionConfig = {
  slug: 'translationReviews',
  admin: { hidden: true },
  access: { read: ({ req }) => {
    if (req.user?.role === 'admin') return true
    const keys = contentKeys.filter((key) => canManage(req.user, key))
    return keys.length ? { or: keys.map((key) => ({ entry: { like: `${key}:%` } })) } : false
  }, create: nobody, update: nobody, delete: nobody },
  fields: [{ name: 'entry', type: 'text', required: true, unique: true, index: true }],
}
