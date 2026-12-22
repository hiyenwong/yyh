import { createHmac, timingSafeEqual } from 'node:crypto'
import type { GeneratePreviewURL, PayloadRequest } from 'payload'
import type { Locale } from '../../i18n/locale'
import { siteBasePath } from './metadata'

export const previewCollections = ['artworks', 'exhibitions', 'articles', 'publications', 'biographyEvents'] as const
export type PreviewCollection = (typeof previewCollections)[number]

export function isPreviewCollection(value: string): value is PreviewCollection {
  return previewCollections.some((collection) => collection === value)
}

const previewSeconds = 300
const homePreviewSeconds = 8 * 3600

function signature(secret: string, scope: string, expires: number): Buffer {
  return createHmac('sha256', secret).update(`${scope}:${expires}`).digest()
}

export function previewScope(locale: Locale, collection: PreviewCollection, id: number, userId: number): string {
  return `${locale}:${collection}:${id}:${userId}`
}

export function signPreview(secret: string, scope: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + previewSeconds
  return `${expires}.${signature(secret, scope, expires).toString('hex')}`
}

export function verifyPreview(secret: string, scope: string, token: string, now = Date.now(), lifetime = previewSeconds): boolean {
  const [seconds, hex] = token.split('.')
  if (!/^\d+\.[a-f0-9]{64}$/.test(token)) return false
  const expires = Number(seconds)
  if (expires <= Math.floor(now / 1000) || expires > Math.floor(now / 1000) + lifetime) return false
  return timingSafeEqual(signature(secret, scope, expires), Buffer.from(hex, 'hex'))
}

export function previewLink(collection: PreviewCollection): GeneratePreviewURL {
  return (doc, { locale, req }) => {
    const secret = process.env.PREVIEW_SECRET
    if (!secret || !req.user || typeof doc.id !== 'number') return null
    const language = locale === 'zh' ? 'zh' : 'en'
    const token = signPreview(secret, previewScope(language, collection, doc.id, req.user.id))
    return `${siteBasePath()}/${language}/preview/${collection}/${doc.id}?token=${token}`
  }
}

export function homePreviewScope(locale: Locale, userId: number): string {
  return `${locale}:homePage:${userId}`
}

// The live preview reloads whenever its address changes, and saving builds a new address.
// Expiry is rounded so that the link stays the same for hours. It works only for the user it
// was made for, while signed in.
export function signHomePreview(secret: string, locale: Locale, userId: number, now = Date.now()): string {
  const step = homePreviewSeconds / 2
  const expires = (Math.floor(now / 1000 / step) + 2) * step
  return `${expires}.${signature(secret, homePreviewScope(locale, userId), expires).toString('hex')}`
}

export function verifyHomePreview(secret: string, locale: Locale, userId: number, token: string, now = Date.now()): boolean {
  return verifyPreview(secret, homePreviewScope(locale, userId), token, now, homePreviewSeconds)
}

export function homePreviewLink(locale: string | undefined, req: PayloadRequest): string | null {
  const secret = process.env.PREVIEW_SECRET
  if (!secret || !req.user) return null
  const language = locale === 'zh' ? 'zh' : 'en'
  return `${siteBasePath()}/${language}/preview/home?token=${signHomePreview(secret, language, req.user.id)}`
}
