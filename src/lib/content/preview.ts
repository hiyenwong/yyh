import { createHmac, timingSafeEqual } from 'node:crypto'
import type { GeneratePreviewURL } from 'payload'
import type { Locale } from '../../i18n/locale'

export const previewCollections = ['artworks', 'exhibitions', 'articles', 'publications', 'biographyEvents'] as const
export type PreviewCollection = (typeof previewCollections)[number]

export function isPreviewCollection(value: string): value is PreviewCollection {
  return previewCollections.some((collection) => collection === value)
}

function signature(secret: string, scope: string, expires: number): Buffer {
  return createHmac('sha256', secret).update(`${scope}:${expires}`).digest()
}

export function previewScope(locale: Locale, collection: PreviewCollection, id: number, userId: number): string {
  return `${locale}:${collection}:${id}:${userId}`
}

export function signPreview(secret: string, scope: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + 300
  return `${expires}.${signature(secret, scope, expires).toString('hex')}`
}

export function verifyPreview(secret: string, scope: string, token: string, now = Date.now()): boolean {
  const [seconds, hex] = token.split('.')
  if (!/^\d+\.[a-f0-9]{64}$/.test(token)) return false
  const expires = Number(seconds)
  if (expires <= Math.floor(now / 1000) || expires > Math.floor(now / 1000) + 300) return false
  return timingSafeEqual(signature(secret, scope, expires), Buffer.from(hex, 'hex'))
}

export function previewLink(collection: PreviewCollection): GeneratePreviewURL {
  return (doc, { locale, req }) => {
    const secret = process.env.PREVIEW_SECRET
    if (!secret || !req.user || typeof doc.id !== 'number') return null
    const language = locale === 'zh' ? 'zh' : 'en'
    const token = signPreview(secret, previewScope(language, collection, doc.id, req.user.id))
    return `/${language}/preview/${collection}/${doc.id}?token=${token}`
  }
}
