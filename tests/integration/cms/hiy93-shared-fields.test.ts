// HIY-93 集成测试（WAL + delete 双模式）：金句（Quotes）与首页（HomePage）共用字段冲突防护与 HIY-78 同锁边界。
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'
import { englishPublishBody, sharedValuesOf } from '../../../src/components/admin/english-publish'
import { withSerializedWrite, writeTargetKey, type SqliteAdapterInternals } from '../../../src/lib/payload/serialized-write'

const walPath = fileURLToPath(process.env.DATABASE_URL!)

const requireFromHere = createRequire(import.meta.url)
const requireFromAdapter = createRequire(requireFromHere.resolve('@payloadcms/db-sqlite'))
const { createClient: createLibsqlClient } = requireFromAdapter('@libsql/client') as {
  createClient: (config: { url: string }) => {
    closed: boolean
    close: () => void
    execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<{ rows: Record<string, unknown>[] }>
  }
}

async function withReadOnlyClient<T>(dbPath: string, fn: (client: ReturnType<typeof createLibsqlClient>) => Promise<T>): Promise<T> {
  const client = createLibsqlClient({ url: pathToFileURL(dbPath).href })
  try {
    await client.execute('PRAGMA busy_timeout = 5000')
    await client.execute('PRAGMA query_only = ON')
    return await fn(client)
  } finally {
    client.close()
  }
}

async function quoteRowOnDisk(dbPath: string, id: number) {
  return withReadOnlyClient(dbPath, async (client) => {
    const row = (await client.execute({ sql: 'SELECT _status, source_url, source_article_id FROM quotes WHERE id = ?', args: [id] })).rows[0] as
      | { _status: string | null; source_url: string | null; source_article_id: number | null }
      | undefined
    const locales = (await client.execute({ sql: 'SELECT _locale, text FROM quotes_locales WHERE _parent_id = ?', args: [id] })).rows as { _locale: string; text: string | null }[]
    const latestRows = (await client.execute({ sql: 'SELECT id, snapshot, version_source_url FROM _quotes_v WHERE parent_id = ? AND latest = 1', args: [id] })).rows as
      { id: number; snapshot: number | null; version_source_url: string | null }[]
    return {
      status: row?._status ?? null,
      sourceUrl: row?.source_url ?? null,
      sourceArticle: row?.source_article_id ?? null,
      en: locales.find((r) => r._locale === 'en')?.text ?? null,
      zh: locales.find((r) => r._locale === 'zh')?.text ?? null,
      latestRows,
    }
  })
}

async function homeRowOnDisk(dbPath: string) {
  return withReadOnlyClient(dbPath, async (client) => {
    const row = (await client.execute(
      'SELECT _status, featured_artwork_id, brief_year, featured_portrait_id, studio_logo_id, studio_email, studio_wechat_id, studio_wechat_qr_id FROM home_page LIMIT 1',
    )).rows[0] as {
      _status: string | null
      featured_artwork_id: number | null
      brief_year: string | null
      featured_portrait_id: number | null
      studio_logo_id: number | null
      studio_email: string | null
      studio_wechat_id: string | null
      studio_wechat_qr_id: number | null
    } | undefined
    const locales = (await client.execute('SELECT _locale, introduction FROM home_page_locales')).rows as { _locale: string; introduction: string | null }[]
    const rels = (await client.execute(
      'SELECT path, artworks_id, exhibitions_id, quotes_id FROM home_page_rels ORDER BY path ASC, "order" ASC, id ASC',
    )).rows as { path: string; artworks_id: number | null; exhibitions_id: number | null; quotes_id: number | null }[]
    const latestRows = (await client.execute('SELECT id, snapshot, version_studio_email FROM _home_page_v WHERE latest = 1')).rows as
      { id: number; snapshot: number | null; version_studio_email: string | null }[]
    const listOf = (path: string, col: 'artworks_id' | 'exhibitions_id' | 'quotes_id') =>
      rels.filter((r) => r.path === path && r[col] != null).map((r) => Number(r[col]))
    return {
      status: row?._status ?? null,
      featuredArtwork: row?.featured_artwork_id ?? null,
      briefYear: row?.brief_year ?? null,
      featuredPortrait: row?.featured_portrait_id ?? null,
      studioLogo: row?.studio_logo_id ?? null,
      studioEmail: row?.studio_email ?? null,
      studioWechatId: row?.studio_wechat_id ?? null,
      studioWechatQr: row?.studio_wechat_qr_id ?? null,
      en: locales.find((r) => r._locale === 'en')?.introduction ?? null,
      zh: locales.find((r) => r._locale === 'zh')?.introduction ?? null,
      figureWorks: listOf('figureWorks', 'artworks_id'),
      featuredExhibitions: listOf('featuredExhibitions', 'exhibitions_id'),
      quotes: listOf('quotes', 'quotes_id'),
      latestRows,
    }
  })
}

async function pngFile(name: string) {
  const data = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#666' } }).png().toBuffer()
  return { data, mimetype: 'image/png', name, size: data.length }
}

describe('HIY-93 WAL mode (production configuration)', () => {
  let cms: Payload
  let adminToken = ''
  const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin
  const apiHandlers: Record<string, unknown> = {}

  type Method = 'GET' | 'POST' | 'PATCH'
  async function api(
    method: Method,
    path: string,
    { body, token = adminToken, lang = 'en' }: { body?: unknown; token?: string | null; lang?: 'en' | 'zh' } = {},
  ) {
    const url = new URL(`/api${path}`, origin)
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Origin: origin,
      'Accept-Language': lang,
    }
    if (token) headers.Authorization = `JWT ${token}`
    const request = new Request(url, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers,
    })
    const response = await (apiHandlers[method] as (r: Request, c: unknown) => Promise<Response>)(request, {
      params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }),
    })
    const text = await response.text()
    return { status: response.status, json: text ? JSON.parse(text) : undefined }
  }

  let mediaA = 0
  let mediaB = 0
  let genreFigure = 0
  let workA = 0
  let workB = 0
  let exhibitionA = 0
  let exhibitionB = 0
  let articleA = 0
  let articleB = 0
  let quoteItemA = 0
  let quoteItemB = 0

  beforeAll(async () => {
    const { getPayloadClient } = await import('../../../src/lib/payload/server')
    const { GET, PATCH, POST } = await import('../../../src/app/(payload)/api/[...slug]/route')
    Object.assign(apiHandlers, { GET, PATCH, POST })
    cms = await getPayloadClient()
    await cms.db.migrate()
    const admin = { email: 'hiy93-admin@example.test', password: 'long-enough-password' }
    adminToken = (await createAndLoginMfaUser(cms, { ...admin, role: 'admin' })).token

    mediaA = (await cms.create({ collection: 'media', data: { alt: 'Media A' }, file: await pngFile('hiy93-a.png') })).id as number
    mediaB = (await cms.create({ collection: 'media', data: { alt: 'Media B' }, file: await pngFile('hiy93-b.png') })).id as number
    genreFigure = (await cms.create({ collection: 'taxonomyTerms', data: { kind: 'genre', slug: 'figure', name: 'Figure' } })).id as number

    const makeWork = async (slug: string, title: string) => {
      const created = await cms.create({ collection: 'artworks', locale: 'en', draft: true, data: { slug, title, images: [mediaA], genre: [genreFigure] } })
      await cms.update({ collection: 'artworks', id: created.id, locale: 'zh', publishAllLocales: true, data: { title: `${title}中文`, _status: 'published' } })
      return created.id as number
    }
    workA = await makeWork('hiy93-work-a', 'Work A')
    workB = await makeWork('hiy93-work-b', 'Work B')

    const makeExh = async (slug: string, title: string) => {
      const body = { root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '', children: [{ type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text: 'Preface' }] }] } }
      const created = await cms.create({ collection: 'exhibitions', locale: 'en', draft: true, data: { slug, title, poster: mediaA, startDate: '2025-01-01T00:00:00.000Z', body } as never })
      await cms.update({ collection: 'exhibitions', id: created.id, locale: 'zh', publishAllLocales: true, data: { title: `${title}中文`, body, _status: 'published' } as never })
      return created.id as number
    }
    exhibitionA = await makeExh('hiy93-exh-a', 'Exhibition A')
    exhibitionB = await makeExh('hiy93-exh-b', 'Exhibition B')

    const makeArticle = async (slug: string, title: string) => {
      const body = { root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '', children: [{ type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text: 'Article body' }] }] } }
      const created = await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { slug, title, body, type: 'literature' } as never })
      await cms.update({ collection: 'articles', id: created.id, locale: 'zh', publishAllLocales: true, data: { title: `${title}中文`, body, _status: 'published' } as never })
      return created.id as number
    }
    articleA = await makeArticle('hiy93-art-a', 'Article A')
    articleB = await makeArticle('hiy93-art-b', 'Article B')

    quoteItemA = (await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Ref Quote A', _status: 'published' } })).id as number
    quoteItemB = (await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Ref Quote B', _status: 'published' } })).id as number
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  async function seedQuote(sourceUrl = 'https://pub.example', sourceArticle: number | null = articleA) {
    const created = await api('POST', '/quotes?locale=en', { body: { text: 'Public EN', author: 'Pub EN', sourceUrl, sourceArticle, _status: 'published' } })
    expect(created.status).toBe(201)
    const id = created.json.doc.id as number
    expect((await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { body: { text: '公开中文', author: '公开署名', _status: 'published' } })).status).toBe(200)
    expect((await api('PATCH', `/quotes/${id}?locale=en&draft=true`, { body: { text: 'Draft EN' } })).status).toBe(200)
    return id
  }

  async function openQuoteForm(id: number) {
    const res = await api('GET', `/quotes/${id}?locale=zh&draft=true&depth=0&fallback-locale=null`)
    expect(res.status).toBe(200)
    return res.json as Record<string, unknown>
  }

  async function seedHome() {
    const base = {
      introduction: 'Public Home EN',
      featuredArtwork: workA,
      briefYear: '1980',
      figureWorks: [workA, workB],
      abstractWorks: [],
      landscapeWorks: [],
      otherWorks: [],
      featuredPortrait: mediaA,
      featuredExhibitions: [exhibitionA, exhibitionB],
      quotes: [quoteItemA, quoteItemB],
      studioLogo: mediaA,
      studioEmail: 'pub@example.test',
      studioWechatId: 'yyh_pub_wx',
      studioWechatQr: mediaA,
      _status: 'published',
    }
    expect((await api('POST', '/globals/homePage?locale=en', { body: base })).status).toBe(200)
    expect((await api('POST', '/globals/homePage?locale=zh&publishSpecificLocale=zh', { body: { introduction: '公开首页中文', _status: 'published' } })).status).toBe(200)
    expect((await api('POST', '/globals/homePage?locale=en&draft=true', { body: { introduction: 'Draft Home EN' } })).status).toBe(200)
  }

  async function openHomeForm() {
    const res = await api('GET', '/globals/homePage?locale=zh&draft=true&depth=0&fallback-locale=null')
    expect(res.status).toBe(200)
    return res.json as Record<string, unknown>
  }

  it('I-01: Quotes stale unmodified form publishing English-only returns 409 (EN & ZH) without leaking sourceUrl/sourceArticle, zero eviction, immediate lock release', async () => {
    const id = await seedQuote()
    const opened = await openQuoteForm(id)
    expect(opened._sbase_sourceUrl).toBe('https://pub.example')
    expect(opened._sbase_sourceArticle).toBe(articleA)

    // Editor B saves unseen shared-field drafts.
    expect((await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, { body: { sourceUrl: 'https://unseen-draft.example', sourceArticle: articleB } })).status).toBe(200)
    const versionsBefore = (await cms.countVersions({ collection: 'quotes', where: { parent: { equals: id } } })).totalDocs

    const warnSpy = vi.spyOn(cms.logger, 'warn')
    const body = {
      ...englishPublishBody(
        { text: opened._other_text, author: opened._other_author },
        opened,
        sharedValuesOf(opened),
      ),
      _status: 'published',
    }
    try {
      const enRes = await api('PATCH', `/quotes/${id}?locale=en&publishSpecificLocale=en&fallback-locale=null`, { body, lang: 'en' })
      expect(enRes.status).toBe(409)
      const enMsg = String(enRes.json.errors?.[0]?.message ?? '')
      expect(enMsg).toContain('Shared content was changed by someone else after you opened this page')
      expect(enMsg).toContain('Source URL')
      expect(enMsg).toContain('Source Article')
      expect(enMsg).toContain('Nothing was published.')
      expect(enMsg).not.toContain('Nothing was saved.')

      const zhRes = await api('PATCH', `/quotes/${id}?locale=en&publishSpecificLocale=en&fallback-locale=null`, { body, lang: 'zh' })
      expect(zhRes.status).toBe(409)
      const zhMsg = String(zhRes.json.errors?.[0]?.message ?? '')
      expect(zhMsg).toContain('共用内容在你打开页面之后被别人改过')
      expect(zhMsg).toContain('外部出处')
      expect(zhMsg).toContain('出处文章')
      expect(zhMsg).toContain('这次没有发布任何内容')
      expect(zhMsg).not.toContain('这次没有保存任何内容')

      // Zero HIY78_CONNECTION_EVICTED on 409 business rejection.
      const warns = warnSpy.mock.calls.map(([first]) => first as Record<string, unknown>)
      expect(warns.some((p) => p?.hiy78Event === 'HIY78_CONNECTION_EVICTED')).toBe(false)
    } finally {
      warnSpy.mockRestore()
    }

    // Public row and versions untouched; B's draft preserved.
    const disk = await quoteRowOnDisk(walPath, id)
    expect(disk.sourceUrl).toBe('https://pub.example')
    expect(disk.sourceArticle).toBe(articleA)
    expect(disk.en).toBe('Public EN')
    expect(disk.zh).toBe('公开中文')
    expect((await cms.countVersions({ collection: 'quotes', where: { parent: { equals: id } } })).totalDocs).toBe(versionsBefore)
    const draftNow = await openQuoteForm(id)
    expect(draftNow.sourceUrl).toBe('https://unseen-draft.example')
    expect(draftNow.sourceArticle).toBe(articleB)

    // Lock released immediately after 409: fresh publish succeeds right away.
    const started = Date.now()
    const freshBody = {
      ...englishPublishBody({ text: draftNow._other_text, author: draftNow._other_author }, draftNow, sharedValuesOf(draftNow)),
      _status: 'published',
    }
    expect((await api('PATCH', `/quotes/${id}?locale=en&publishSpecificLocale=en&fallback-locale=null`, { body: freshBody })).status).toBe(200)
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('I-02: Quotes modified Chinese + B changed sourceUrl -> Step 1 keeps B sourceUrl and preserves depth:1, Step 2 returns 409', async () => {
    const id = await seedQuote()
    const opened = await openQuoteForm(id)
    const sharedAtClick = sharedValuesOf(opened)

    // B saves a new sourceUrl draft.
    expect((await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, { body: { sourceUrl: 'https://b-draft.example' } })).status).toBe(200)

    // Step 1: A edited Chinese text only (untouched sourceUrl = old 'https://pub.example'), saves draft at depth=1.
    const step1 = await api('PATCH', `/quotes/${id}?locale=zh&draft=true&depth=1&fallback-locale=null`, {
      body: {
        text: 'A 的新中文草稿',
        _orig_text: opened._orig_text,
        _other_text: opened._other_text,
        _base_text: opened._base_text,
        sourceUrl: opened.sourceUrl,
        _sbase_sourceUrl: opened._sbase_sourceUrl,
        sourceArticle: opened.sourceArticle,
        _sbase_sourceArticle: opened._sbase_sourceArticle,
        _status: 'draft',
      },
    })
    expect(step1.status, JSON.stringify(step1.json)).toBe(200)
    // Kept B's newer sourceUrl in draft; refreshed _sbase_sourceUrl; preserved populated depth:1 sourceArticle object!
    expect(step1.json.doc.sourceUrl).toBe('https://b-draft.example')
    expect(step1.json.doc._sbase_sourceUrl).toBe('https://b-draft.example')
    expect(step1.json.doc._sbase_sourceArticle).toBe(articleA)
    expect(typeof step1.json.doc.sourceArticle).toBe('object')
    expect(step1.json.doc.sourceArticle.id).toBe(articleA)

    // Step 2: PublishMenu sends pre-click sharedAtClick (still 'https://pub.example') -> 409!
    const step2 = await api('PATCH', `/quotes/${id}?locale=en&publishSpecificLocale=en&fallback-locale=null`, {
      body: {
        ...englishPublishBody({ text: opened._other_text, author: opened._other_author }, step1.json.doc, sharedAtClick),
        _status: 'published',
      },
      lang: 'zh',
    })
    expect(step2.status).toBe(409)
    expect(String(step2.json.errors?.[0]?.message ?? '')).toContain('这次没有发布任何内容')
    const disk = await quoteRowOnDisk(walPath, id)
    expect(disk.sourceUrl).toBe('https://pub.example')
    expect(disk.en).toBe('Public EN')
    expect(disk.zh).toBe('公开中文')
  })

  it('I-03: Quotes stale Chinese-only publish, full publish, and shared-only payload without _other_* all return 409', async () => {
    const id = await seedQuote()
    const opened = await openQuoteForm(id)
    // B publishes a new sourceUrl.
    expect((await api('PATCH', `/quotes/${id}?locale=zh`, { body: { sourceUrl: 'https://b-live.example', _status: 'published' } })).status).toBe(200)

    const zhOnly = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, {
      body: {
        text: 'A 中文', _orig_text: opened._orig_text,
        _other_text: opened._other_text, _base_text: opened._base_text,
        sourceUrl: opened.sourceUrl, _sbase_sourceUrl: opened._sbase_sourceUrl,
        _status: 'published',
      },
    })
    expect(zhOnly.status).toBe(409)

    const fullPub = await api('PATCH', `/quotes/${id}?locale=zh`, {
      body: {
        text: 'A 中文', _orig_text: opened._orig_text,
        _other_text: opened._other_text, _base_text: opened._base_text,
        sourceUrl: opened.sourceUrl, _sbase_sourceUrl: opened._sbase_sourceUrl,
        _status: 'published',
      },
    })
    expect(fullPub.status).toBe(409)

    // Hard Constraint 1: shared-only payload WITHOUT any _other_* or _orig_* must NOT early-return and bypass!
    const sharedOnly = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, {
      body: { sourceUrl: opened.sourceUrl, _sbase_sourceUrl: opened._sbase_sourceUrl, _status: 'published' },
    })
    expect(sharedOnly.status).toBe(409)
    expect(String(sharedOnly.json.errors?.[0]?.message ?? '')).toContain('Nothing was published.')

    expect((await quoteRowOnDisk(walPath, id)).sourceUrl).toBe('https://b-live.example')
  })

  it('I-04 & I-05 & I-06: Quotes intentional shared edit publishes, bilingual non-interference holds, save-twice & concurrent draft edit 409 work', async () => {
    const id = await seedQuote()
    const opened = await openQuoteForm(id)

    // I-05: B edits ONLY English text draft -> A publishes Chinese-only with unchanged shared baseline -> 200!
    expect((await api('PATCH', `/quotes/${id}?locale=en&draft=true`, { body: { text: 'B only EN draft' } })).status).toBe(200)
    const zhPub = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, {
      body: {
        text: 'A 新公开中文', _orig_text: opened._orig_text,
        _other_text: opened._other_text, _base_text: opened._base_text,
        sourceUrl: opened.sourceUrl, _sbase_sourceUrl: opened._sbase_sourceUrl,
        sourceArticle: opened.sourceArticle, _sbase_sourceArticle: opened._sbase_sourceArticle,
        _status: 'published',
      },
    })
    expect(zhPub.status, JSON.stringify(zhPub.json)).toBe(200)
    expect((await quoteRowOnDisk(walPath, id)).zh).toBe('A 新公开中文')
    expect((await quoteRowOnDisk(walPath, id)).en).toBe('Public EN')

    // I-04: A intentionally edits sourceUrl & sourceArticle, publishes English-only -> 200 & verified on disk.
    const form2 = await openQuoteForm(id)
    const step1 = await api('PATCH', `/quotes/${id}?locale=zh&draft=true&fallback-locale=null`, {
      body: {
        text: form2.text, _orig_text: form2._orig_text,
        _other_text: 'Intentional EN', _base_text: form2._base_text,
        sourceUrl: 'https://a-new.example', _sbase_sourceUrl: form2._sbase_sourceUrl,
        sourceArticle: articleB, _sbase_sourceArticle: form2._sbase_sourceArticle,
        _status: 'draft',
      },
    })
    expect(step1.status, JSON.stringify(step1.json)).toBe(200)
    expect(step1.json.doc._sbase_sourceUrl).toBe('https://a-new.example')
    expect(step1.json.doc._sbase_sourceArticle).toBe(articleB)

    const step2 = await api('PATCH', `/quotes/${id}?locale=en&publishSpecificLocale=en&fallback-locale=null`, {
      body: {
        ...englishPublishBody({ text: 'Intentional EN', author: form2._other_author }, step1.json.doc, { sourceUrl: 'https://a-new.example', sourceArticle: articleB }),
        _status: 'published',
      },
    })
    expect(step2.status, JSON.stringify(step2.json)).toBe(200)
    const disk = await quoteRowOnDisk(walPath, id)
    expect(disk.sourceUrl).toBe('https://a-new.example')
    expect(disk.sourceArticle).toBe(articleB)
    expect(disk.en).toBe('Intentional EN')
    expect(disk.zh).toBe('A 新公开中文')

    // I-06: Save-twice (U2 -> U3 -> U1) using refreshed _sbase_sourceUrl (without _orig_* too: Hard Constraint 2).
    const first = await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, {
      body: { sourceUrl: 'https://u3.example', _sbase_sourceUrl: step1.json.doc._sbase_sourceUrl },
    })
    expect(first.status).toBe(200)
    expect(first.json.doc._sbase_sourceUrl).toBe('https://u3.example')
    const second = await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, {
      body: { sourceUrl: 'https://pub.example', _sbase_sourceUrl: first.json.doc._sbase_sourceUrl },
    })
    expect(second.status).toBe(200)
    expect(second.json.doc._sbase_sourceUrl).toBe('https://pub.example')

    // Concurrent draft edit on the same sourceUrl -> 409 with "Nothing was saved." / "这次没有保存任何内容" and zero eviction.
    expect((await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, { body: { sourceUrl: 'https://b-clash.example' } })).status).toBe(200)
    const warnSpy = vi.spyOn(cms.logger, 'warn')
    try {
      const clashEn = await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, {
        body: { sourceUrl: 'https://a-clash.example', _sbase_sourceUrl: 'https://pub.example' }, lang: 'en',
      })
      expect(clashEn.status).toBe(409)
      expect(String(clashEn.json.errors?.[0]?.message ?? '')).toContain('Nothing was saved.')
      const clashZh = await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, {
        body: { sourceUrl: 'https://a-clash.example', _sbase_sourceUrl: 'https://pub.example' }, lang: 'zh',
      })
      expect(clashZh.status).toBe(409)
      expect(String(clashZh.json.errors?.[0]?.message ?? '')).toContain('这次没有保存任何内容')
      expect(warnSpy.mock.calls.some(([p]) => (p as Record<string, unknown>)?.hiy78Event === 'HIY78_CONNECTION_EVICTED')).toBe(false)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('I-07: HomePage scalar & upload shared fields (featuredPortrait, studioLogo, studioEmail, studioWechatId, studioWechatQr, briefYear) return 409, zero eviction, immediate lock release (incl. 400 text/textarea)', async () => {
    await seedHome()
    const opened = await openHomeForm()
    expect(opened._sbase_featuredPortrait).toBe(mediaA)
    expect(opened._sbase_studioLogo).toBe(mediaA)
    expect(opened._sbase_studioEmail).toBe('pub@example.test')
    expect(opened._sbase_studioWechatId).toBe('yyh_pub_wx')
    expect(opened._sbase_studioWechatQr).toBe(mediaA)
    expect(opened._sbase_briefYear).toBe('1980')

    expect((await api('POST', '/globals/homePage?locale=zh&draft=true', {
      body: { featuredPortrait: mediaB, studioLogo: mediaB, studioEmail: 'draft@example.test', studioWechatId: 'yyh_draft_wx', studioWechatQr: mediaB, briefYear: '1999' },
    })).status).toBe(200)

    const warnSpy = vi.spyOn(cms.logger, 'warn')
    const errorSpy = vi.spyOn(cms.logger, 'error')
    try {
      const pubEnBody = {
        ...englishPublishBody({ introduction: opened._other_introduction }, opened, sharedValuesOf(opened)),
        _status: 'published',
      }
      const resEn = await api('POST', '/globals/homePage?locale=en&publishSpecificLocale=en&fallback-locale=null', { body: pubEnBody, lang: 'en' })
      expect(resEn.status).toBe(409)
      const msgEn = String(resEn.json.errors?.[0]?.message ?? '')
      for (const label of ['Featured Portrait', 'Studio Logo', 'Studio Email', 'Studio WeChat ID', 'Studio WeChat QR Code', 'Brief year', 'Nothing was published.']) {
        expect(msgEn).toContain(label)
      }

      const resZh = await api('POST', '/globals/homePage?locale=en&publishSpecificLocale=en&fallback-locale=null', { body: pubEnBody, lang: 'zh' })
      expect(resZh.status).toBe(409)
      const msgZh = String(resZh.json.errors?.[0]?.message ?? '')
      for (const label of ['肖像', '工作室标志', '工作室邮箱', '工作室微信号', '工作室微信二维码', '简介年份', '这次没有发布任何内容']) {
        expect(msgZh).toContain(label)
      }

      // Hard Constraint 3① & post-PR #31: over-length briefYear / introduction / studioWechatId
      // (400 via releaseLockOnValidationFailure(validateText / validateTextarea)) immediately releases
      // the write lock without triggering connection eviction or 90s watchdog.
      expect((await api('POST', '/globals/homePage?locale=zh&draft=true', { body: { briefYear: 'x'.repeat(40_001) } })).status).toBe(400)
      expect((await api('POST', '/globals/homePage?locale=zh&draft=true', { body: { introduction: 'x'.repeat(40_001) } })).status).toBe(400)
      expect((await api('POST', '/globals/homePage?locale=zh&draft=true', { body: { studioWechatId: 'x'.repeat(40_001) } })).status).toBe(400)

      expect(warnSpy.mock.calls.some(([p]) => (p as Record<string, unknown>)?.hiy78Event === 'HIY78_CONNECTION_EVICTED')).toBe(false)
      expect(errorSpy.mock.calls.some(([p]) => (p as Record<string, unknown>)?.hiy78Event === 'HIY78_LOCK_WATCHDOG_RELEASE')).toBe(false)
    } finally {
      warnSpy.mockRestore()
      errorSpy.mockRestore()
    }

    // Public HomePage untouched.
    const disk = await homeRowOnDisk(walPath)
    expect(disk.featuredPortrait).toBe(mediaA)
    expect(disk.studioLogo).toBe(mediaA)
    expect(disk.studioEmail).toBe('pub@example.test')
    expect(disk.studioWechatId).toBe('yyh_pub_wx')
    expect(disk.studioWechatQr).toBe(mediaA)
    expect(disk.briefYear).toBe('1980')

    // Lock released immediately; intentional publish with refreshed studioWechatId/studioWechatQr lands on disk.
    const started = Date.now()
    expect((await api('POST', '/globals/homePage?locale=zh&publishSpecificLocale=zh', { body: { introduction: '立即解锁成功', _status: 'published' } })).status).toBe(200)
    expect(Date.now() - started).toBeLessThan(5_000)
    const afterDisk = await homeRowOnDisk(walPath)
    expect(afterDisk.studioWechatId).toBe('yyh_draft_wx')
    expect(afterDisk.studioWechatQr).toBe(mediaB)
  })

  it('I-08 & I-09: HomePage relationship & sortable reordering conflicts return 409; intentional reorder publishes and verifies on disk', async () => {
    await seedHome()
    const opened = await openHomeForm()
    expect(opened._sbase_figureWorks).toEqual([workA, workB])
    expect(opened._sbase_quotes).toEqual([quoteItemA, quoteItemB])

    // B reorders figureWorks and quotes, and swaps featuredArtwork & featuredExhibitions in draft.
    expect((await api('POST', '/globals/homePage?locale=zh&draft=true', {
      body: {
        featuredArtwork: workB,
        figureWorks: [workB, workA],
        featuredExhibitions: [exhibitionB, exhibitionA],
        quotes: [quoteItemB, quoteItemA],
      },
    })).status).toBe(200)

    const staleEn = await api('POST', '/globals/homePage?locale=en&publishSpecificLocale=en&fallback-locale=null', {
      body: {
        ...englishPublishBody({ introduction: opened._other_introduction }, opened, sharedValuesOf(opened)),
        _status: 'published',
      },
      lang: 'en',
    })
    expect(staleEn.status).toBe(409)
    const msg = String(staleEn.json.errors?.[0]?.message ?? '')
    for (const label of ['Featured Artwork', 'Figures', 'Featured Exhibitions', 'Quotes']) {
      expect(msg).toContain(label)
    }
    const beforeDisk = await homeRowOnDisk(walPath)
    expect(beforeDisk.featuredArtwork).toBe(workA)
    expect(beforeDisk.figureWorks).toEqual([workA, workB])
    expect(beforeDisk.featuredExhibitions).toEqual([exhibitionA, exhibitionB])
    expect(beforeDisk.quotes).toEqual([quoteItemA, quoteItemB])

    // I-09: A reloads, intentionally changes studioEmail, featuredPortrait and quotes order, publishes English-only -> 200.
    const fresh = await openHomeForm()
    const step1 = await api('POST', '/globals/homePage?locale=zh&draft=true&fallback-locale=null', {
      body: {
        ...fresh,
        _other_introduction: 'Intentional Home EN',
        studioEmail: 'intentional@example.test',
        featuredPortrait: mediaB,
        quotes: [quoteItemA, quoteItemB],
        _status: 'draft',
      },
    })
    expect(step1.status, JSON.stringify(step1.json)).toBe(200)
    const sharedAtClick = { ...sharedValuesOf(fresh), studioEmail: 'intentional@example.test', featuredPortrait: mediaB, quotes: [quoteItemA, quoteItemB] }
    const step2 = await api('POST', '/globals/homePage?locale=en&publishSpecificLocale=en&fallback-locale=null', {
      body: {
        ...englishPublishBody({ introduction: 'Intentional Home EN' }, step1.json.result, sharedAtClick),
        _status: 'published',
      },
    })
    expect(step2.status, JSON.stringify(step2.json)).toBe(200)
    const afterDisk = await homeRowOnDisk(walPath)
    expect(afterDisk.en).toBe('Intentional Home EN')
    expect(afterDisk.zh).toBe('公开首页中文')
    expect(afterDisk.studioEmail).toBe('intentional@example.test')
    expect(afterDisk.featuredPortrait).toBe(mediaB)
    expect(afterDisk.quotes).toEqual([quoteItemA, quoteItemB])
    expect(afterDisk.figureWorks).toEqual([workB, workA])
  })

  it('I-10: HIY-78 unified lock serializes concurrent shared-field draft save and single-language publish (never leaks unseen value on 200)', async () => {
    for (let round = 0; round < 6; round += 1) {
      const id = await seedQuote(`https://pub-${round}.example`, articleA)
      const opened = await openQuoteForm(id)
      const pubBody = {
        ...englishPublishBody({ text: opened._other_text, author: opened._other_author }, opened, sharedValuesOf(opened)),
        _status: 'published',
      }
      const [draftRes, pubRes] = await Promise.all([
        api('PATCH', `/quotes/${id}?locale=zh&draft=true`, { body: { sourceUrl: `https://race-${round}.example` } }),
        api('PATCH', `/quotes/${id}?locale=en&publishSpecificLocale=en&fallback-locale=null`, { body: pubBody }),
      ])
      expect(draftRes.status).toBe(200)
      const disk = await quoteRowOnDisk(walPath, id)
      if (pubRes.status === 200) {
        // Publish ran first -> public row MUST hold the old baseline value, NEVER the racing draft!
        expect(disk.sourceUrl).toBe(`https://pub-${round}.example`)
        expect(disk.en).toBe('Draft EN')
      } else {
        // Draft ran first -> publish MUST be refused with 409!
        expect(pubRes.status).toBe(409)
        expect(disk.sourceUrl).toBe(`https://pub-${round}.example`)
        expect(disk.en).toBe('Public EN')
      }
      expect(disk.latestRows).toHaveLength(1)
    }

    // Same concurrency guarantee on HomePage.
    for (let round = 0; round < 4; round += 1) {
      await seedHome()
      const opened = await openHomeForm()
      const pubBody = {
        ...englishPublishBody({ introduction: opened._other_introduction }, opened, sharedValuesOf(opened)),
        _status: 'published',
      }
      const [draftRes, pubRes] = await Promise.all([
        api('POST', '/globals/homePage?locale=zh&draft=true', { body: { studioEmail: `race-${round}@example.test` } }),
        api('POST', '/globals/homePage?locale=en&publishSpecificLocale=en&fallback-locale=null', { body: pubBody }),
      ])
      expect(draftRes.status).toBe(200)
      const disk = await homeRowOnDisk(walPath)
      if (pubRes.status === 200) {
        expect(disk.studioEmail).toBe('pub@example.test')
      } else {
        expect(pubRes.status).toBe(409)
        expect(disk.studioEmail).toBe('pub@example.test')
      }
      expect(disk.latestRows).toHaveLength(1)
    }
  })

  it('I-11: HIY-48 unassigned editor gets 403 outside lock; homePage-only editor 409 leaks zero secret titles', async () => {
    await seedHome()
    const unassigned = { email: 'hiy93-unassigned@example.test', password: 'long-enough-password' }
    const unassignedToken = (await createAndLoginMfaUser(cms, { ...unassigned, role: 'editor' })).token

    let releaseHolder!: () => void
    let entered!: () => void
    const ready = new Promise<void>((r) => { entered = r })
    const holder = withSerializedWrite(writeTargetKey({ global: 'homePage' }), async () => {
      entered()
      await new Promise<void>((r) => { releaseHolder = r })
    })
    await ready
    try {
      expect((await api('POST', '/globals/homePage?locale=zh&draft=true', { body: { briefYear: '2000' }, token: unassignedToken })).status).toBe(403)
    } finally {
      releaseHolder()
      await holder
    }

    const homeOnly = { email: 'hiy93-home-only@example.test', password: 'long-enough-password' }
    const homeOnlyToken = (await createAndLoginMfaUser(cms, { ...homeOnly, role: 'editor', assignedCollections: ['homePage'] })).token

    const opened = (await api('GET', '/globals/homePage?locale=zh&draft=true&depth=0&fallback-locale=null', { token: homeOnlyToken })).json as Record<string, unknown>
    const secretWork = await cms.create({ collection: 'artworks', draft: true, locale: 'zh', data: { title: 'TOP_SECRET_UNPUBLISHED_TITLE' } })
    expect((await api('POST', '/globals/homePage?locale=zh&draft=true', { body: { featuredArtwork: secretWork.id } })).status).toBe(200)

    const conflict = await api('POST', '/globals/homePage?locale=en&publishSpecificLocale=en&fallback-locale=null', {
      token: homeOnlyToken,
      body: { ...englishPublishBody({ introduction: opened._other_introduction }, opened, sharedValuesOf(opened)), _status: 'published' },
      lang: 'en',
    })
    expect(conflict.status).toBe(409)
    expect(JSON.stringify(conflict.json)).toContain('Featured Artwork')
    expect(JSON.stringify(conflict.json)).not.toContain('TOP_SECRET_UNPUBLISHED_TITLE')
  })

  it('I-12: legacy direct API without _sbase_* stays compatible and discard-draft refreshes _sbase_* cleanly', async () => {
    const id = await seedQuote()
    expect((await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, { body: { sourceUrl: 'https://dirty-draft.example' } })).status).toBe(200)
    const discarded = await api('POST', `/quotes/${id}/discard-draft?locale=zh`)
    expect(discarded.status).toBe(200)
    expect(discarded.json.doc.sourceUrl).toBe('https://pub.example')
    expect(discarded.json.doc._sbase_sourceUrl).toBe('https://pub.example')

    // Subsequent edit & publish using the refreshed baseline from discard-draft succeeds.
    const next = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, {
      body: {
        text: '还原后新中文', _orig_text: discarded.json.doc._orig_text,
        _other_text: discarded.json.doc._other_text, _base_text: discarded.json.doc._base_text,
        sourceUrl: 'https://after-discard.example', _sbase_sourceUrl: discarded.json.doc._sbase_sourceUrl,
        _status: 'published',
      },
    })
    expect(next.status, JSON.stringify(next.json)).toBe(200)
    expect((await quoteRowOnDisk(walPath, id)).sourceUrl).toBe('https://after-discard.example')

    // Direct API without _sbase_* continues to work.
    expect((await api('PATCH', `/quotes/${id}?locale=en&publishSpecificLocale=en`, { body: { text: 'Direct EN', _status: 'published' } })).status).toBe(200)

    // HomePage discard-draft refreshes _sbase_* too.
    await seedHome()
    expect((await api('POST', '/globals/homePage?locale=zh&draft=true', { body: { studioEmail: 'dirty@example.test' } })).status).toBe(200)
    const homeDiscarded = await api('POST', '/globals/homePage/discard-draft?locale=zh')
    expect(homeDiscarded.status).toBe(200)
    expect(homeDiscarded.json.doc.studioEmail).toBe('pub@example.test')
    expect(homeDiscarded.json.doc._sbase_studioEmail).toBe('pub@example.test')
  })
})

describe('HIY-93 delete mode (wal: false)', () => {
  let cms: Payload
  let deleteDir = ''
  let deletePath = ''
  let mediaA = 0
  let mediaB = 0
  let quoteItemA = 0
  let quoteItemB = 0

  beforeAll(async () => {
    const { buildConfig, getPayload } = await import('payload')
    const { sqliteAdapter } = await import('@payloadcms/db-sqlite')
    const { lexicalEditor } = await import('@payloadcms/richtext-lexical')
    const { en } = await import('@payloadcms/translations/languages/en')
    const { zh } = await import('@payloadcms/translations/languages/zh')
    const { mediaCollection } = await import('../../../src/collections/Media')
    const { TaxonomyTerms } = await import('../../../src/collections/TaxonomyTerms')
    const { Articles, Exhibitions, Publications } = await import('../../../src/collections/Editorial')
    const { BiographyEvents } = await import('../../../src/collections/BiographyEvents')
    const { HomePage } = await import('../../../src/globals/home')
    const { AboutPage, SiteSettings } = await import('../../../src/globals/site')
    const { EmailSettings } = await import('../../../src/globals/EmailSettings')
    const { Artworks } = await import('../../../src/collections/Artworks')
    const { Quotes } = await import('../../../src/collections/Quotes')
    const { AutosaveSandbox } = await import('../../../src/collections/AutosaveSandbox')
    const { TranslationReviews } = await import('../../../src/collections/TranslationReviews')
    const { Users } = await import('../../../src/collections/Users')
    const { getEnv } = await import('../../../src/lib/env')

    deleteDir = mkdtempSync(join(tmpdir(), 'hiy93-delete-mode-'))
    deletePath = join(deleteDir, 'hiy93-delete-mode.db')
    const env = getEnv()
    const config = buildConfig({
      secret: process.env.PAYLOAD_SECRET!,
      serverURL: 'http://localhost:3000',
      i18n: { supportedLanguages: { en, zh }, fallbackLanguage: 'en' },
      localization: { locales: [{ code: 'en', label: 'English' }, { code: 'zh', label: '简体中文' }], defaultLocale: 'en', fallback: true },
      experimental: { localizeStatus: true },
      editor: lexicalEditor(),
      collections: [Artworks, TaxonomyTerms, Exhibitions, Articles, Publications, BiographyEvents, mediaCollection(env.MEDIA_DIR), Quotes, AutosaveSandbox, Users, TranslationReviews],
      globals: [HomePage, AboutPage, SiteSettings, EmailSettings],
      db: sqliteAdapter({
        client: { url: pathToFileURL(deletePath).href },
        migrationDir: resolve('src/migrations'),
        push: false,
        busyTimeout: 5_000,
        wal: false,
      }),
    })
    cms = await getPayload({ config, key: 'hiy93-delete-mode' })
    await cms.db.migrate()
    mediaA = (await cms.create({ collection: 'media', data: { alt: 'D Media A' }, file: await pngFile('hiy93-da.png') })).id as number
    mediaB = (await cms.create({ collection: 'media', data: { alt: 'D Media B' }, file: await pngFile('hiy93-db.png') })).id as number
    quoteItemA = (await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'D Ref A', _status: 'published' } })).id as number
    quoteItemB = (await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'D Ref B', _status: 'published' } })).id as number
  })

  afterAll(async () => {
    await cms?.destroy()
    ;(cms?.db as unknown as SqliteAdapterInternals)?.client?.close?.()
    if (deleteDir) rmSync(deleteDir, { recursive: true, force: true })
  })

  it('rejects stale shared-field publishes with 409 (zero eviction), lands intentional publishes, and serializes concurrent draft+publish in delete mode', async () => {
    const mode = await withReadOnlyClient(deletePath, async (c) => (await c.execute('PRAGMA journal_mode')).rows[0]?.journal_mode)
    expect(mode).toBe('delete')

    // Quotes: stale 409 + concurrent race + intentional publish.
    const created = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'D Pub EN', sourceUrl: 'https://d-pub.example', _status: 'published' } })
    const id = created.id as number
    await cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: 'D 公开中文', _status: 'published' } })
    await cms.update({ collection: 'quotes', id, locale: 'en', draft: true, data: { text: 'D Draft EN' } })
    await cms.update({ collection: 'quotes', id, locale: 'zh', draft: true, data: { sourceUrl: 'https://d-unseen.example' } })

    const warnSpy = vi.spyOn(cms.logger, 'warn')
    try {
      await expect(cms.update({
        collection: 'quotes', id, locale: 'en', publishSpecificLocale: 'en',
        data: { _orig_text: 'D Draft EN', _other_text: 'D 公开中文', _base_text: 'D 公开中文', _sbase_sourceUrl: 'https://d-pub.example', _status: 'published' } as never,
      })).rejects.toMatchObject({ status: 409 })
      expect(warnSpy.mock.calls.some(([p]) => (p as Record<string, unknown>)?.hiy78Event === 'HIY78_CONNECTION_EVICTED')).toBe(false)
    } finally {
      warnSpy.mockRestore()
    }
    expect((await quoteRowOnDisk(deletePath, id)).sourceUrl).toBe('https://d-pub.example')

    // HomePage: reorder conflict 409 + intentional reorder publish verified on disk.
    await cms.updateGlobal({
      slug: 'homePage', locale: 'en',
      data: { introduction: 'D Home EN', featuredPortrait: mediaA, studioEmail: 'd-pub@example.test', quotes: [quoteItemA, quoteItemB], _status: 'published' },
    })
    await cms.updateGlobal({ slug: 'homePage', locale: 'zh', publishSpecificLocale: 'zh', data: { introduction: 'D 首页中文', _status: 'published' } })
    await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: { quotes: [quoteItemB, quoteItemA], studioEmail: 'd-unseen@example.test' } })

    await expect(cms.updateGlobal({
      slug: 'homePage', locale: 'en', publishSpecificLocale: 'en',
      data: {
        _orig_introduction: 'D Home EN', _other_introduction: 'D 首页中文', _base_introduction: 'D 首页中文',
        _sbase_quotes: [quoteItemA, quoteItemB], _sbase_studioEmail: 'd-pub@example.test', _status: 'published',
      } as never,
    })).rejects.toMatchObject({ status: 409 })
    expect((await homeRowOnDisk(deletePath)).quotes).toEqual([quoteItemA, quoteItemB])

    await cms.updateGlobal({
      slug: 'homePage', locale: 'en', publishSpecificLocale: 'en',
      data: {
        introduction: 'D Home EN 2', featuredPortrait: mediaB, quotes: [quoteItemB, quoteItemA], studioEmail: 'd-unseen@example.test',
        _sbase_quotes: [quoteItemB, quoteItemA], _sbase_studioEmail: 'd-unseen@example.test', _sbase_featuredPortrait: mediaA, _status: 'published',
      } as never,
    })
    const homeDisk = await homeRowOnDisk(deletePath)
    expect(homeDisk.quotes).toEqual([quoteItemB, quoteItemA])
    expect(homeDisk.featuredPortrait).toBe(mediaB)
    expect(homeDisk.studioEmail).toBe('d-unseen@example.test')
    expect(homeDisk.zh).toBe('D 首页中文')

    // Concurrent race in delete mode: draft + publish never leaks unseen value on 200.
    const r = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Race EN', sourceUrl: 'https://d-race-pub.example', _status: 'published' } })
    const rid = r.id as number
    await cms.update({ collection: 'quotes', id: rid, locale: 'zh', publishSpecificLocale: 'zh', data: { text: '竞态中文', _status: 'published' } })
    const [dRes, pRes] = await Promise.allSettled([
      cms.update({ collection: 'quotes', id: rid, locale: 'zh', draft: true, data: { sourceUrl: 'https://d-race-draft.example' } }),
      cms.update({
        collection: 'quotes', id: rid, locale: 'en', publishSpecificLocale: 'en',
        data: { _orig_text: 'Race EN', _other_text: '竞态中文', _base_text: '竞态中文', _sbase_sourceUrl: 'https://d-race-pub.example', _status: 'published' } as never,
      }),
    ])
    expect(dRes.status).toBe('fulfilled')
    const raceDisk = await quoteRowOnDisk(deletePath, rid)
    expect(raceDisk.sourceUrl).toBe('https://d-race-pub.example')
    if (pRes.status === 'rejected') {
      expect((pRes.reason as { status?: number }).status).toBe(409)
    }
  })
})
