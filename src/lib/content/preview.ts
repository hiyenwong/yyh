import { createHmac, timingSafeEqual } from 'node:crypto'
import type { GeneratePreviewURL, PayloadRequest } from 'payload'
import type { Locale } from '../../i18n/locale'
import { siteBasePath } from './metadata'
import { canManage } from '../../access/collections'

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
    if (!secret || !req.user || !canManage(req.user, collection) || typeof doc.id !== 'number') return null
    // The page is edited in Chinese, so the link is Chinese. It carries the English token as "other".
    const token = (language: Locale) => signPreview(secret, previewScope(language, collection, doc.id as number, req.user!.id))
    const shown = locale === 'en' ? 'en' : 'zh'
    return `${siteBasePath()}/${shown}/preview/${collection}/${doc.id}?token=${token(shown)}&other=${token(shown === 'zh' ? 'en' : 'zh')}`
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

// The first link is Chinese. It also carries the English link's token, so the admin can switch language
// without asking again: the token of the language shown is "token", the other one is "other".
export function homePreviewLink(_locale: string | undefined, req: PayloadRequest): string | null {
  const secret = process.env.PREVIEW_SECRET
  if (!secret || !req.user || !canManage(req.user, 'homePage')) return null
  return `${siteBasePath()}/zh/preview/home?token=${signHomePreview(secret, 'zh', req.user.id)}&other=${signHomePreview(secret, 'en', req.user.id)}`
}
