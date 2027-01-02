import { expect, test as base, type APIRequestContext, type APIResponse } from '@playwright/test'
import sharp from 'sharp'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { ensureMfaSessionToken, sessionStorageState } from './mfa-helpers'

async function savedId(response: APIResponse): Promise<number> {
  const body = await response.text()
  expect(response.ok(), body).toBeTruthy()
  const { doc } = JSON.parse(body)
  if (typeof doc?.id !== 'number') throw new Error('Payload did not return a saved record ID')
  return doc.id
}

export const test = base.extend<{ cms: {
  request: APIRequestContext
  headers: { Origin: string }
  create: (collection: string, data: Record<string, unknown>, query?: string) => Promise<number>
  upload: (name: string, alt: string) => Promise<number>
  update: (path: string, data: Record<string, unknown>) => Promise<void>
  publish: (collection: string, data: Record<string, unknown>, titleZh: string, extraZh?: Record<string, unknown>) => Promise<number>
} }>({
  cms: async ({ playwright, baseURL }, provide) => {
    if (!baseURL) throw new Error('Missing test server URL')
    const token = await ensureMfaSessionToken(baseURL, 'editor')
    const headers = { Origin: baseURL }
    const request = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: headers,
      storageState: sessionStorageState(baseURL, token),
    })
    const create = async (collection: string, data: Record<string, unknown>, query = '') =>
      savedId(await request.post(`/api/${collection}${query}`, { headers, data }))
    const update = async (path: string, data: Record<string, unknown>) => {
      const response = await request.patch(path, { headers, data })
      expect(response.ok(), await response.text()).toBeTruthy()
    }
    try {
      await provide({
        request, headers, create, update,
        async upload(name, alt) {
          const buffer = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#7a6d58' } }).webp().toBuffer()
          return savedId(await request.post('/api/media', {
            headers,
            multipart: {
              file: { name, mimeType: 'image/webp', buffer },
              // `_other_alt` fills the Chinese alt next to the English one, so a later update of one
              // language alone does not trip the bilingual required check on alt.
              _payload: JSON.stringify({ alt, _other_alt: alt, credit: 'Test studio', copyright: 'Test studio' }),
            },
          }))
        },
        async publish(collection, data, titleZh, extraZh = {}) {
          // An article needs a body in each language before it can be published (A16); a biography event too (HIY-65).
          const isArticle = collection === 'articles'
          const isExhibition = collection === 'exhibitions'
          const isBiography = collection === 'biographyEvents'
          const id = await create(collection, { ...(isArticle && { body: textBody('Body.') }), ...(isExhibition && { body: plainTextBody(['Preface.']) }), ...(isBiography && { body: textBody('Body.') }), ...data }, '?draft=true&locale=en')
          const path = `/api/${collection}/${id}`
          await update(`${path}?draft=true&locale=zh`, { title: titleZh, ...(isArticle && { body: textBody('正文。') }), ...(isExhibition && { body: plainTextBody(['展览前言。']) }), ...(isBiography && { body: textBody('正文。') }), ...extraZh })
          await update(`${path}?locale=en&publishAllLocales=true`, { _status: 'published' })
          return id
        },
      })
    } finally {
      await request.dispose()
    }
  },
})

// A one-paragraph rich text body for API fixtures.
export const textBody = (text: string) => ({
  root: {
    type: 'root', version: 1, direction: null, format: '', indent: 0,
    children: [{
      type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
      children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
    }],
  },
})
