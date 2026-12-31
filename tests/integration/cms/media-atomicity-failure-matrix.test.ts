import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { APIError, type CollectionAfterChangeHook, type CollectionBeforeChangeHook } from 'payload'
import { DELETE, GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

// HIY-73 phase 2B full failure-injection matrix (F01-F14).
// All test accounts use `role: 'admin'` to stay compatible with PR #21 (HIY-48) once merged.
// Every failure case asserts the 4 hard invariants:
//   1. Raw SQLite `media` and `media_locales` rows are identical before and after;
//   2. All foreign-key rows referencing `media` across the entire database are unchanged;
//   3. `MEDIA_DIR` file listing and per-file SHA-256 digests are identical (zero orphans, zero overwrites);
//   4. Every existing original and derived size still returns HTTP 200 via `GET /api/media/file/:filename`.

let cms: Awaited<ReturnType<typeof getPayloadClient>>
let adminToken: string
let adminUser: unknown
const origin = 'http://localhost:3000'

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'hiy73-phase2b-admin@example.test', password: 'temporary-local-test-password' }
  const enrolled = await createAndLoginMfaUser(cms, { ...account, role: 'admin' })
  adminToken = enrolled.token
  adminUser = enrolled.user
})

afterAll(async () => {
  await cms?.destroy()
})

const drizzle = () => (cms.db as unknown as SQLiteAdapter).drizzle
const mediaDir = () => String((cms.collections.media.config.upload as { staticDir: string }).staticDir)

async function plate(name: string, color = '#686868', accent = '#2e8b9a') {
  const data = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: color } })
    .composite([{ input: await sharp({ create: { width: 900, height: 900, channels: 3, background: accent } }).png().toBuffer(), top: 200, left: 100 }])
    .png()
    .toBuffer()
  return { name, data, size: data.length, mimetype: 'image/png' }
}

async function diskHashes(): Promise<Record<string, string>> {
  const names = (await readdir(mediaDir())).sort()
  return Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, createHash('sha256').update(await readFile(join(mediaDir(), name))).digest('hex')])),
  )
}

type MediaWithFiles = { filename?: unknown; sizes?: unknown; width?: unknown; height?: unknown; alt?: unknown }
function fileNamesOf(doc: unknown): string[] {
  const sizes = typeof (doc as MediaWithFiles).sizes === 'object' && (doc as MediaWithFiles).sizes !== null
    ? Object.values((doc as MediaWithFiles).sizes as Record<string, unknown>)
    : []
  return [
    (doc as MediaWithFiles).filename,
    ...sizes.map((size) => (typeof size === 'object' && size !== null ? (size as { filename?: unknown }).filename : undefined)),
  ].filter((name): name is string => typeof name === 'string')
}

async function fetchFileStatus(filename: string): Promise<number> {
  const url = new URL(`/api/media/file/${filename}`, origin)
  const res = await GET(new Request(url, { headers: { Origin: origin } }), { params: Promise.resolve({ slug: ['media', 'file', filename] }) })
  return res.status
}

async function snapshot(id: number, refId?: number) {
  const db = drizzle()
  const tables = await db.all(
    sql.raw('SELECT m.name AS tbl, f."from" AS col FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = \'table\' AND f."table" = \'media\' ORDER BY 1, 2'),
  ) as { tbl: string; col: string }[]
  const raw = {
    media: await db.all(sql.raw(`SELECT * FROM media WHERE id = ${Number(id)}`)),
    locales: await db.all(sql.raw(`SELECT * FROM media_locales WHERE _parent_id = ${Number(id)} ORDER BY id`)),
    references: Object.fromEntries(
      await Promise.all(
        tables
          .filter((t) => t.tbl !== 'media_locales')
          .map(async (t) => [`${t.tbl}.${t.col}`, await db.all(sql.raw(`SELECT * FROM "${t.tbl}" WHERE "${t.col}" = ${Number(id)} ORDER BY rowid`))]),
      ),
    ),
  }
  const doc = await cms.findByID({ collection: 'media', id, locale: 'all', depth: 0, fallbackLocale: false })
  const ref = refId === undefined ? undefined : await cms.findByID({ collection: 'artworks', id: refId, draft: true, depth: 0 })
  return { raw, doc, ref, hashes: await diskHashes() }
}

async function seedMedia(slug: string, withReference = true) {
  const created = await cms.create({
    collection: 'media',
    locale: 'zh',
    user: adminUser as never,
    overrideAccess: false,
    file: await plate(`${slug}.png`),
    data: { alt: `原中文-${slug}`, _other_alt: `Orig EN ${slug}`, credit: 'hiy73-phase2b' } as never,
  })
  const artwork = withReference
    ? await cms.create({ collection: 'artworks', draft: true, data: { title: `art-${slug}`, images: [created.id] } })
    : undefined
  return { id: Number(created.id), refId: artwork ? Number(artwork.id) : undefined }
}

const cropQuery = 'uploadEdits[crop][x]=0&uploadEdits[crop][y]=0&uploadEdits[crop][width]=50&uploadEdits[crop][height]=50&uploadEdits[heightInPixels]=800&uploadEdits[widthInPixels]=1200&uploadEdits[focalPoint][x]=50&uploadEdits[focalPoint][y]=50'

async function restPatchMedia(
  id: number,
  options: { locale?: string; query?: string; data: Record<string, unknown>; file?: Awaited<ReturnType<typeof plate>> },
) {
  const headers: Record<string, string> = { Origin: origin, Authorization: `JWT ${adminToken}` }
  let body: BodyInit
  if (options.file) {
    const form = new FormData()
    form.set('_payload', JSON.stringify(options.data))
    form.set('file', new Blob([new Uint8Array(options.file.data)], { type: 'image/png' }), options.file.name)
    body = form
  } else {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.data)
  }
  const params = [options.locale ? `locale=${options.locale}` : '', options.query ?? ''].filter(Boolean).join('&')
  const url = new URL(`/api/media/${id}${params ? `?${params}` : ''}`, origin)
  return PATCH(new Request(url, { method: 'PATCH', body, headers }), { params: Promise.resolve({ slug: ['media', String(id)] }) })
}

async function restPostMedia(options: { locale?: string; data: Record<string, unknown>; file: Awaited<ReturnType<typeof plate>> }) {
  const headers: Record<string, string> = { Origin: origin, Authorization: `JWT ${adminToken}` }
  const form = new FormData()
  form.set('_payload', JSON.stringify(options.data))
  form.set('file', new Blob([new Uint8Array(options.file.data)], { type: 'image/png' }), options.file.name)
  const url = new URL(`/api/media${options.locale ? `?locale=${options.locale}` : ''}`, origin)
  return POST(new Request(url, { method: 'POST', body: form, headers }), { params: Promise.resolve({ slug: ['media'] }) })
}

async function restDeleteMedia(id: number) {
  const headers: Record<string, string> = { Origin: origin, Authorization: `JWT ${adminToken}` }
  const url = new URL(`/api/media/${id}`, origin)
  return DELETE(new Request(url, { method: 'DELETE', headers }), { params: Promise.resolve({ slug: ['media', String(id)] }) })
}

async function assertFullIntegrityUnchanged(id: number, before: Awaited<ReturnType<typeof snapshot>>, refId?: number) {
  const after = await snapshot(id, refId)
  expect(after.raw, 'SQLite media, media_locales, and FK reference rows must remain unchanged').toEqual(before.raw)
  expect(after.doc, 'Payload media document must remain unchanged').toEqual(before.doc)
  if (refId !== undefined) expect(after.ref, 'Referencing artwork must remain unchanged').toEqual(before.ref)
  expect(after.hashes, 'MEDIA_DIR listing and every file SHA-256 must remain identical').toEqual(before.hashes)
  const oldFiles = fileNamesOf(before.doc)
  expect(oldFiles.length).toBeGreaterThanOrEqual(4)
  for (const name of oldFiles) {
    expect(await fetchFileStatus(name), `old file ${name} must still return 200`).toBe(200)
  }
}

async function withTrigger<T>(name: string, ddl: string, run: () => Promise<T>): Promise<T> {
  await drizzle().run(sql.raw(ddl))
  try {
    return await run()
  } finally {
    await drizzle().run(sql.raw(`DROP TRIGGER IF EXISTS ${name}`))
  }
}

async function withBilingualEnBlock<T>(prefix: string, rejectedEnAlt: string, run: () => Promise<T>): Promise<T> {
  const ins = `${prefix}_ins_en`
  const upd = `${prefix}_upd_en`
  const escaped = rejectedEnAlt.replaceAll("'", "''")
  await drizzle().run(sql.raw(`CREATE TRIGGER ${ins} BEFORE INSERT ON media_locales WHEN NEW._locale = 'en' AND NEW.alt = '${escaped}' BEGIN SELECT RAISE(ABORT, '${ins}'); END;`))
  await drizzle().run(sql.raw(`CREATE TRIGGER ${upd} BEFORE UPDATE ON media_locales WHEN NEW._locale = 'en' AND NEW.alt = '${escaped}' BEGIN SELECT RAISE(ABORT, '${upd}'); END;`))
  try {
    return await run()
  } finally {
    await drizzle().run(sql.raw(`DROP TRIGGER IF EXISTS ${ins}`))
    await drizzle().run(sql.raw(`DROP TRIGGER IF EXISTS ${upd}`))
  }
}

describe('HIY-73 phase 2B failure-injection matrix (F01-F14)', () => {
  it('F01: late beforeChange failure on replacement leaves zero orphans and preserves old files', async () => {
    const { id, refId } = await seedMedia('f01-replace')
    const before = await snapshot(id, refId)
    const hooks = cms.collections.media.config.hooks!.beforeChange!
    const failingHook: CollectionBeforeChangeHook = () => {
      throw new APIError('F01 injected late beforeChange failure', 500)
    }
    hooks.push(failingHook)
    try {
      const res = await restPatchMedia(id, { locale: 'zh', data: { alt: '新替代文字' }, file: await plate('f01-new.png', '#a22') })
      expect(res.status).toBe(500)
    } finally {
      hooks.splice(hooks.indexOf(failingHook), 1)
    }
    await assertFullIntegrityUnchanged(id, before, refId)
  })

  it('F02: late beforeChange failure on crop preserves original and all derived sizes', async () => {
    const { id, refId } = await seedMedia('f02-crop')
    const before = await snapshot(id, refId)
    const hooks = cms.collections.media.config.hooks!.beforeChange!
    const failingHook: CollectionBeforeChangeHook = () => {
      throw new APIError('F02 injected late beforeChange failure', 500)
    }
    hooks.push(failingHook)
    try {
      const res = await restPatchMedia(id, { locale: 'zh', query: cropQuery, data: { alt: '裁剪后文字' } })
      expect(res.status).toBe(500)
    } finally {
      hooks.splice(hooks.indexOf(failingHook), 1)
    }
    await assertFullIntegrityUnchanged(id, before, refId)
  })

  it('F03: field-level validation bypassing phase-1 beforeOperation runs before uploadFiles', async () => {
    const { id, refId } = await seedMedia('f03-field-validate')
    const before = await snapshot(id, refId)
    // Local API with overrideAccess: true & no req.user bypasses phase-1 beforeOperation checks,
    // exercising Payload's own field validation in updateDocument.
    await expect(
      cms.update({
        collection: 'media',
        id,
        locale: 'zh',
        overrideAccess: true,
        data: { alt: '' } as never,
        file: await plate('f03-new.png', '#a22'),
      }),
    ).rejects.toMatchObject({ status: 400 })
    await assertFullIntegrityUnchanged(id, before, refId)

    // Also verify crop bypassing phase-1 beforeOperation preserves every byte.
    await expect(
      cms.update({
        collection: 'media',
        id,
        locale: 'zh',
        overrideAccess: true,
        data: { alt: '' } as never,
        req: {
          query: {
            uploadEdits: { crop: { x: 0, y: 0, width: 50, height: 50 }, widthInPixels: 1200, heightInPixels: 800, focalPoint: { x: 50, y: 50 } },
          },
        } as never,
      }),
    ).rejects.toMatchObject({ status: 400 })
    await assertFullIntegrityUnchanged(id, before, refId)
  })

  it('F04: SQLite BEFORE UPDATE trigger abort on replacement cleans all new files and preserves old files', async () => {
    const { id, refId } = await seedMedia('f04-trigger-replace')
    const before = await snapshot(id, refId)
    await withTrigger(
      'hiy73_f04_abort',
      `CREATE TRIGGER hiy73_f04_abort BEFORE UPDATE ON media WHEN NEW.id = ${id} BEGIN SELECT RAISE(ABORT, 'hiy73-f04-trigger'); END;`,
      async () => {
        const res = await restPatchMedia(id, { locale: 'zh', data: { alt: '触发器失败' }, file: await plate('f04-new.png', '#b22') })
        expect(res.status).toBe(500)
      },
    )
    await assertFullIntegrityUnchanged(id, before, refId)
  })

  it('F05: SQLite BEFORE UPDATE trigger abort on crop leaves zero 1200x800 orphans and preserves all 4 old files', async () => {
    const { id, refId } = await seedMedia('f05-trigger-crop')
    const before = await snapshot(id, refId)
    await withTrigger(
      'hiy73_f05_abort',
      `CREATE TRIGGER hiy73_f05_abort BEFORE UPDATE ON media WHEN NEW.id = ${id} BEGIN SELECT RAISE(ABORT, 'hiy73-f05-trigger'); END;`,
      async () => {
        const res = await restPatchMedia(id, { locale: 'zh', query: cropQuery, data: { alt: '裁剪触发器失败' } })
        expect(res.status).toBe(500)
      },
    )
    await assertFullIntegrityUnchanged(id, before, refId)
  })

  it('F06: SQLite BEFORE INSERT trigger abort on create cleans createdPaths with zero orphans', async () => {
    const beforeHashes = await diskHashes()
    const countBefore = (await drizzle().all(sql.raw('SELECT COUNT(*) AS c FROM media')) as { c: number }[])[0].c
    await withTrigger(
      'hiy73_f06_abort',
      "CREATE TRIGGER hiy73_f06_abort BEFORE INSERT ON media BEGIN SELECT RAISE(ABORT, 'hiy73-f06-trigger'); END;",
      async () => {
        const res = await restPostMedia({ locale: 'zh', data: { alt: '新建失败' }, file: await plate('f06-create.png', '#b22') })
        expect(res.status).toBe(500)
      },
    )
    const countAfter = (await drizzle().all(sql.raw('SELECT COUNT(*) AS c FROM media')) as { c: number }[])[0].c
    expect(countAfter).toBe(countBefore)
    expect(await diskHashes()).toEqual(beforeHashes)
  })

  it('F07: bilingual second write failure on replacement compensates SQLite rows and preserves old files', async () => {
    const { id, refId } = await seedMedia('f07-bilingual-replace')
    const before = await snapshot(id, refId)
    await withBilingualEnBlock('hiy73_f07', 'New English Alt', async () => {
      const res = await restPatchMedia(id, {
        locale: 'zh',
        data: { alt: '新中文替代', _other_alt: 'New English Alt' },
        file: await plate('f07-new.png', '#c22'),
      })
      expect(res.status).toBe(500)
    })
    await assertFullIntegrityUnchanged(id, before, refId)
  })

  it('F08: bilingual second write failure on crop compensates SQLite rows without double-cropping', async () => {
    const { id, refId } = await seedMedia('f08-bilingual-crop')
    const before = await snapshot(id, refId)
    await withBilingualEnBlock('hiy73_f08', 'Cropped New EN', async () => {
      const res = await restPatchMedia(id, {
        locale: 'zh',
        query: cropQuery,
        data: { alt: '裁剪新中文', _other_alt: 'Cropped New EN' },
      })
      expect(res.status).toBe(500)
    })
    await assertFullIntegrityUnchanged(id, before, refId)
  })

  it('F09: bilingual second write failure on create deletes auto-committed row and leaves zero orphans', async () => {
    const beforeHashes = await diskHashes()
    const countBefore = (await drizzle().all(sql.raw('SELECT COUNT(*) AS c FROM media')) as { c: number }[])[0].c
    const localeCountBefore = (await drizzle().all(sql.raw('SELECT COUNT(*) AS c FROM media_locales')) as { c: number }[])[0].c
    await withBilingualEnBlock('hiy73_f09', 'Bilingual Create EN', async () => {
      const res = await restPostMedia({
        locale: 'zh',
        data: { alt: '双语新建中文', _other_alt: 'Bilingual Create EN' },
        file: await plate('f09-create.png', '#c22'),
      })
      expect(res.status).toBe(500)
    })
    const countAfter = (await drizzle().all(sql.raw('SELECT COUNT(*) AS c FROM media')) as { c: number }[])[0].c
    const localeCountAfter = (await drizzle().all(sql.raw('SELECT COUNT(*) AS c FROM media_locales')) as { c: number }[])[0].c
    expect(countAfter).toBe(countBefore)
    expect(localeCountAfter).toBe(localeCountBefore)
    expect(await diskHashes()).toEqual(beforeHashes)
  })

  it('F10: arbitrary afterChange throw via REST and Local API cleans orphans, compensates DB, and releases lock', async () => {
    const { id, refId } = await seedMedia('f10-afterchange')
    const before = await snapshot(id, refId)
    const hooks = cms.collections.media.config.hooks!.afterChange!
    const failingHook: CollectionAfterChangeHook = () => {
      throw new Error('F10 injected afterChange error')
    }
    hooks.push(failingHook)
    try {
      // REST path
      const res = await restPatchMedia(id, { locale: 'zh', data: { alt: 'REST afterChange fail' }, file: await plate('f10-rest.png', '#c33') })
      expect(res.status).toBe(500)
      await assertFullIntegrityUnchanged(id, before, refId)

      // Local API path (never invokes afterError!)
      await expect(
        cms.update({
          collection: 'media',
          id,
          locale: 'zh',
          user: adminUser as never,
          overrideAccess: false,
          data: { alt: 'Local afterChange fail' } as never,
          file: await plate('f10-local.png', '#c44'),
        }),
      ).rejects.toThrow('F10 injected afterChange error')
      await assertFullIntegrityUnchanged(id, before, refId)
    } finally {
      hooks.splice(hooks.indexOf(failingHook), 1)
    }

    // Confirm the per-media.id write lock was released synchronously after the failed Local API call.
    const followUp = await cms.update({
      collection: 'media',
      id,
      locale: 'zh',
      user: adminUser as never,
      overrideAccess: false,
      data: { alt: 'Lock released ok' } as never,
    })
    expect(followUp.alt).toBe('Lock released ok')
  })

  it('F11: commitTransaction failure preserves old files and cleans orphans across replace, crop, create, and delete', async () => {
    const replaceSeed = await seedMedia('f11-replace', false)
    const cropSeed = await seedMedia('f11-crop', false)
    const deleteSeed = await seedMedia('f11-delete', false)

    const replaceBefore = await snapshot(replaceSeed.id)
    const cropBefore = await snapshot(cropSeed.id)
    const deleteBefore = await snapshot(deleteSeed.id)

    const dbObj = cms.db as unknown as {
      beginTransaction: (...args: unknown[]) => Promise<string | number | null>
      commitTransaction: (id: string | number) => Promise<void>
      rollbackTransaction: (id: string | number) => Promise<void>
    }
    let txSeq = 0
    const rollbackSpy = vi.fn(async () => {})
    const beginSpy = vi.spyOn(dbObj, 'beginTransaction').mockImplementation(async () => `hiy73-mock-tx-${++txSeq}`)
    const commitSpy = vi.spyOn(dbObj, 'commitTransaction').mockImplementation(async () => {
      throw new Error('F11 injected commitTransaction failure')
    })
    const origRollbackSpy = vi.spyOn(dbObj, 'rollbackTransaction').mockImplementation(rollbackSpy)

    try {
      // 1) Replace: old files must NOT be deleted; newly uploaded files must be cleaned up.
      const beforeReplaceHashes = await diskHashes()
      const replaceRes = await restPatchMedia(replaceSeed.id, {
        locale: 'zh',
        data: { alt: 'F11 replace commit fail' },
        file: await plate('f11-replace-new.png', '#d22'),
      })
      expect(replaceRes.status).toBe(500)
      expect(await diskHashes()).toEqual(beforeReplaceHashes)
      for (const name of fileNamesOf(replaceBefore.doc)) {
        expect(await fetchFileStatus(name)).toBe(200)
      }

      // 2) Crop: old files must NOT be deleted; cropped files must be cleaned up.
      const beforeCropHashes = await diskHashes()
      const cropRes = await restPatchMedia(cropSeed.id, {
        locale: 'zh',
        query: cropQuery,
        data: { alt: 'F11 crop commit fail' },
      })
      expect(cropRes.status).toBe(500)
      expect(await diskHashes()).toEqual(beforeCropHashes)
      for (const name of fileNamesOf(cropBefore.doc)) {
        expect(await fetchFileStatus(name)).toBe(200)
      }

      // 3) Create: newly uploaded files must be cleaned up.
      const beforeCreateHashes = await diskHashes()
      const createRes = await restPostMedia({
        locale: 'zh',
        data: { alt: 'F11 create commit fail' },
        file: await plate('f11-create-new.png', '#d33'),
      })
      expect(createRes.status).toBe(500)
      expect(await diskHashes()).toEqual(beforeCreateHashes)

      // 4) Delete: old files must NOT be deleted when commitTransaction fails.
      const beforeDeleteHashes = await diskHashes()
      const deleteRes = await restDeleteMedia(deleteSeed.id)
      expect(deleteRes.status).toBe(500)
      expect(await diskHashes()).toEqual(beforeDeleteHashes)
      for (const name of fileNamesOf(deleteBefore.doc)) {
        expect(await fetchFileStatus(name)).toBe(200)
      }

      expect(rollbackSpy).toHaveBeenCalledTimes(4)
    } finally {
      beginSpy.mockRestore()
      commitSpy.mockRestore()
      origRollbackSpy.mockRestore()
    }
  })

  it('F12: deleteByID DB failure (BEFORE DELETE trigger) preserves all files on disk', async () => {
    const { id } = await seedMedia('f12-delete-trigger', false)
    const before = await snapshot(id)
    await withTrigger(
      'hiy73_f12_abort',
      `CREATE TRIGGER hiy73_f12_abort BEFORE DELETE ON media WHEN OLD.id = ${id} BEGIN SELECT RAISE(ABORT, 'hiy73-f12-delete'); END;`,
      async () => {
        const res = await restDeleteMedia(id)
        expect(res.status).toBe(500)
      },
    )
    await assertFullIntegrityUnchanged(id, before)
  })

  it('F13: normal replacement, bilingual crop (cropped once with new filename), and delete succeed cleanly', async () => {
    // (a) Replacement + bilingual edit
    const { id: repId } = await seedMedia('f13-replace', false)
    const repBefore = await snapshot(repId)
    const repRes = await restPatchMedia(repId, {
      locale: 'zh',
      data: { alt: '替换后中文', _other_alt: 'Replaced EN' },
      file: await plate('f13-replaced.png', '#2a8'),
    })
    expect(repRes.status).toBe(200)
    const repAfter = await snapshot(repId)
    expect(repAfter.doc.filename).not.toBe(repBefore.doc.filename)
    expect(repAfter.doc.alt).toEqual({ zh: '替换后中文', en: 'Replaced EN' })
    for (const oldName of fileNamesOf(repBefore.doc)) {
      expect(repAfter.hashes[oldName], `old replacement file ${oldName} removed`).toBeUndefined()
      expect(await fetchFileStatus(oldName), `old replacement file ${oldName} returns 404 via PR #34 handler`).toBe(404)
    }
    for (const newName of fileNamesOf(repAfter.doc)) {
      expect(repAfter.hashes[newName], `new replacement file ${newName} exists`).toBeDefined()
      expect(await fetchFileStatus(newName)).toBe(200)
    }

    // (b) Crop 1200x800 + bilingual edit in one request: must crop ONCE (not twice via nestedPairRequest)
    // and assign a brand-new immutable filename while removing all 4 old files.
    const { id: cropId } = await seedMedia('f13-crop', false)
    const cropBefore = await snapshot(cropId)
    const cropRes = await restPatchMedia(cropId, {
      locale: 'zh',
      query: cropQuery,
      data: { alt: '裁剪后中文', _other_alt: 'Cropped EN' },
    })
    expect(cropRes.status).toBe(200)
    const cropAfter = await snapshot(cropId)
    expect(cropAfter.doc.filename).not.toBe(cropBefore.doc.filename)
    expect([cropAfter.doc.width, cropAfter.doc.height]).toEqual([1200, 800])
    expect(cropAfter.doc.alt).toEqual({ zh: '裁剪后中文', en: 'Cropped EN' })
    for (const oldName of fileNamesOf(cropBefore.doc)) {
      expect(cropAfter.hashes[oldName], `old cropped file ${oldName} removed`).toBeUndefined()
      expect(await fetchFileStatus(oldName), `old cropped file ${oldName} returns 404 via PR #34 handler`).toBe(404)
    }
    for (const newName of fileNamesOf(cropAfter.doc)) {
      expect(cropAfter.hashes[newName], `new cropped file ${newName} exists`).toBeDefined()
      expect(await fetchFileStatus(newName)).toBe(200)
    }

    // (c) Normal delete removes all files from disk after commit
    const delRes = await restDeleteMedia(cropId)
    expect(delRes.status).toBe(200)
    const afterDeleteHashes = await diskHashes()
    for (const removedName of fileNamesOf(cropAfter.doc)) {
      expect(afterDeleteHashes[removedName], `deleted file ${removedName} removed`).toBeUndefined()
    }
  })

  it('F14: concurrent same-media.id replacements and crop serialize cleanly with zero orphans or cross-deletes', async () => {
    const { id } = await seedMedia('f14-concurrent', false)
    const before = await snapshot(id)
    const beforeDiskFiles = new Set(Object.keys(before.hashes))
    const seedFiles = new Set(fileNamesOf(before.doc))

    // Two concurrent file replacements on the same media.id
    const [fileA, fileB] = await Promise.all([
      plate('f14-concurrent-a.png', '#228833'),
      plate('f14-concurrent-b.png', '#223388'),
    ])
    const [resA, resB] = await Promise.all([
      restPatchMedia(id, { locale: 'zh', data: { alt: '并发A', _other_alt: 'Concurrent A' }, file: fileA }),
      restPatchMedia(id, { locale: 'zh', data: { alt: '并发B', _other_alt: 'Concurrent B' }, file: fileB }),
    ])
    expect([resA.status, resB.status]).toEqual([200, 200])

    const afterReplace = await snapshot(id)
    const activeFiles = new Set(fileNamesOf(afterReplace.doc))
    expect(activeFiles.size).toBeGreaterThanOrEqual(4)
    for (const name of activeFiles) {
      expect(afterReplace.hashes[name], `final file ${name} must exist on disk`).toBeDefined()
      expect(await fetchFileStatus(name), `final file ${name} must return 200`).toBe(200)
    }
    // Every file added since before (excluding unrelated seeds from earlier tests) must be an active file of this record.
    for (const name of Object.keys(afterReplace.hashes)) {
      if (!beforeDiskFiles.has(name)) {
        expect(activeFiles.has(name), `unexpected orphan file ${name} left by concurrent writes`).toBe(true)
      }
    }
    for (const oldName of seedFiles) {
      expect(afterReplace.hashes[oldName], `superseded seed file ${oldName} should be deleted`).toBeUndefined()
    }

    // Concurrent replacement + crop on the same media.id
    const fileC = await plate('f14-concurrent-c.png', '#884422')
    const [resC, resCrop] = await Promise.all([
      restPatchMedia(id, { locale: 'zh', data: { alt: '并发C' }, file: fileC }),
      restPatchMedia(id, { locale: 'zh', query: cropQuery, data: { alt: '并发裁剪' } }),
    ])
    expect([resC.status, resCrop.status]).toEqual([200, 200])

    const finalSnap = await snapshot(id)
    const finalActive = new Set(fileNamesOf(finalSnap.doc))
    for (const name of finalActive) {
      expect(finalSnap.hashes[name], `final file ${name} must exist on disk`).toBeDefined()
      expect(await fetchFileStatus(name), `final file ${name} must return 200`).toBe(200)
    }
    for (const name of Object.keys(finalSnap.hashes)) {
      if (!beforeDiskFiles.has(name)) {
        expect(finalActive.has(name), `unexpected orphan file ${name} after concurrent replace+crop`).toBe(true)
      }
    }
  })
})
