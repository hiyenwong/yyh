import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'

type Identity = 'anonymous' | 'admin' | 'editor' | 'invalid session'

let cms: Payload
let POST: (request: Request, context: { params: Promise<{ slug?: string[] }> }) => Promise<Response>
let articleId: number
let articleVersionId: number
const tokens: Partial<Record<Identity, string>> = {}
const identities: Identity[] = ['anonymous', 'admin', 'editor', 'invalid session']

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  ;({ POST } = await import('../../../src/app/(payload)/api/[...slug]/route'))
  const password = randomUUID()
  for (const role of ['admin', 'editor'] as const) {
    const email = `${role}@example.test`
    await cms.create({ collection: 'users', data: { email, password, role } })
    tokens[role] = (await cms.login({ collection: 'users', data: { email, password } })).token ?? ''
  }
  tokens['invalid session'] = 'not.a.valid.token'
  const article = await cms.create({ collection: 'articles', draft: true, data: { title: 'Versioned', type: 'news' } })
  articleId = article.id
  await cms.update({ collection: 'articles', id: articleId, draft: true, data: { title: 'Versioned again' } })
  articleVersionId = Number((await cms.findVersions({ collection: 'articles', limit: 1, sort: 'createdAt' })).docs[0].id)
})
afterAll(async () => { await cms?.destroy() })

async function restore(who: Identity, path: string): Promise<Response> {
  const token = tokens[who]
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (token) headers.set('Authorization', `JWT ${token}`)
  return POST(new Request(`http://localhost:3000/api/${path}`, { method: 'POST', headers, body: '{}' }), {
    params: Promise.resolve({ slug: path.split('/') }),
  })
}

async function snapshot() {
  const all = (collection: 'users' | 'media' | 'translationReviews' | 'articles') =>
    cms.find({ collection, depth: 0, limit: 100, overrideAccess: true, draft: true, showHiddenFields: true, pagination: false })
  return JSON.stringify({
    users: (await all('users')).docs,
    media: (await all('media')).docs,
    reviews: (await all('translationReviews')).docs,
    articles: (await all('articles')).docs,
    versions: (await cms.findVersions({ collection: 'articles', limit: 100, pagination: false })).docs,
  })
}

describe('restoring a version of something that has no versions', () => {
  const unversioned = ['users', 'media', 'taxonomyTerms', 'translationReviews', 'payload-preferences']

  it.each(unversioned.flatMap((slug) => identities.map((who) => [slug, who] as const)))(
    'refuses restore for %s as %s before looking up versions and changes nothing',
    async (slug, who) => {
      const before = await snapshot()
      for (const id of [4, articleVersionId, 'abc']) {
        const response = await restore(who, `${slug}/versions/${id}`)
        expect(response.status).toBe(who === 'admin' ? 404 : 403)
      }
      expect(await snapshot()).toBe(before)
    },
  )

  it('does not let a version id of another collection reach the users', async () => {
    const before = await snapshot()
    for (const who of identities) expect((await restore(who, `users/versions/${articleVersionId}`)).status).toBe(who === 'admin' ? 404 : 403)
    expect(await snapshot()).toBe(before)
  })

  it.each(identities)('refuses restore of globals without versions as %s', async (who) => {
    for (const global of ['aboutPage', 'siteSettings']) {
      expect((await restore(who, `globals/${global}/versions/1`)).status).toBe(who === 'admin' ? 404 : 403)
    }
  })

  it('does not enable versions on users', () => {
    expect(cms.config.collections.find(({ slug }) => slug === 'users')?.versions).toBeFalsy()
  })
})

describe('restoring a version of a collection that has versions', () => {
  it('still works for an admin and is refused to anonymous visitors', async () => {
    expect((await restore('anonymous', `articles/versions/${articleVersionId}`)).status).toBeGreaterThanOrEqual(400)
    expect((await restore('admin', `articles/versions/${articleVersionId}`)).status).toBe(200)
  })
})
