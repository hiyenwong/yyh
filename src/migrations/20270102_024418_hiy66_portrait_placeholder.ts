import { access, mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'
import sharp from 'sharp'

// HIY-66 A25 首页肖像占位（DC-015）。首页肖像改为“人物”题材按展示顺序的第 5 件已发布作品；本迁移补一件明示
// “资料待补”的占位作品顶上第 5 位。纯数据迁移：表结构零变化，home_page.featured_portrait_id 原值保留一个周期。
//
// up() 仅在“已发布人物作品恰好 4 件且都有展示顺序”时创建（线上 2027-01-02 只读核对：4 件，顺序 5/6/7/13）。
// 少于或多于 4 件时占位记录落不到第 5 位，跳过并记日志；空库（开发、CI）因此不会生成任何记录。
// 年份、尺寸、媒介、基底一律留空，不编造。
// down() 只删除与创建时内容指纹一致、且未被首页或其他内容引用的记录（含未发布草稿、图片说明与富文本引用）；否则原样保留。
//
// 本文件自包含（不引用 src/lib 运行时代码）。图片是预先渲染好的 #E5E5E5 中性底＋中英待补字样（内嵌，避免依赖
// 服务器中文字体）。迁移快照的 prevId 接在第 23 号 20270101_203132_hiy66_about_sections。

type Db = MigrateUpArgs['db']
type Row = Record<string, unknown>
type Payload = MigrateUpArgs['payload']

const busyMilliseconds = 10_000
const slug = 'details-pending-portrait-5'
const markerKey = 'hiy66:portrait-placeholder'
const fileStem = 'details-pending-portrait'
const imageSide = 960
const thumbnailSide = 480

const content = {
  zh: { title: '资料待补（第 5 件肖像）', alt: '资料待补', caption: '资料待补，等待工作室提供真实档案。' },
  en: { title: 'Details Pending (5th Portrait)', alt: 'Details pending', caption: 'Details pending — awaiting the studio archive.' },
} as const
const languages = ['zh', 'en'] as const

// prettier-ignore
const image = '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'

type Marker = { artworkId: number; mediaId: number; files: string[]; fingerprint: string }

async function atomically(db: Db, work: () => Promise<void>): Promise<void> {
  await db.run(sql.raw(`PRAGMA busy_timeout = ${busyMilliseconds}`))
  await db.run(sql.raw('BEGIN IMMEDIATE'))
  try {
    await work()
    await db.run(sql.raw('COMMIT'))
  } catch (error) {
    await db.run(sql.raw('ROLLBACK')).catch(() => undefined)
    throw error
  }
}

async function rows(db: Db, statement: string): Promise<Row[]> {
  return (await db.all(sql.raw(statement))) as Row[]
}

function literal(value: string | number | null): string {
  if (value === null) return 'NULL'
  return typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "''")}'`
}

async function insert(db: Db, table: string, values: Record<string, string | number | null>): Promise<number> {
  const columns = Object.keys(values).map((column) => `"${column}"`).join(', ')
  await db.run(sql.raw(`INSERT INTO "${table}" (${columns}) VALUES (${Object.values(values).map(literal).join(', ')})`))
  const [created] = await rows(db, 'SELECT last_insert_rowid() AS id')
  return Number(created.id)
}

function mediaDirectory(payload: Payload): string {
  const { upload } = payload.collections.media.config
  return resolve(typeof upload === 'object' && upload.staticDir ? upload.staticDir : 'media')
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(() => true, () => false)
}

// A file of this name that is already there belongs to someone else and is never overwritten.
async function freeStem(db: Db, directory: string): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    const stem = attempt ? `${fileStem}-${attempt}` : fileStem
    const taken = await rows(db, `SELECT id FROM media WHERE filename = '${stem}.webp'`)
    const onDisk = await Promise.all([`${stem}.webp`, `${stem}-${thumbnailSide}x${thumbnailSide}.webp`].map((name) => exists(join(directory, name))))
    if (!taken.length && !onDisk.includes(true)) return stem
  }
}

// --- up ---

// Where the placeholder goes, or why there is none to make.
async function placement(db: Db): Promise<{ genreId: number; displayOrder: number } | string> {
  const [genre] = await rows(db, `SELECT id FROM taxonomy_terms WHERE kind = 'genre' AND slug = 'figure'`)
  if (!genre) return 'there is no figure genre'
  const genreId = Number(genre.id)
  if ((await rows(db, `SELECT id FROM artworks WHERE slug = '${slug}'`)).length) return `artworks "${slug}" already exists`
  const figures = await rows(db, `SELECT DISTINCT a.id, a.display_order FROM artworks a
    JOIN artworks_rels r ON r.parent_id = a.id AND r.path = 'genre' AND r.taxonomy_terms_id = ${genreId}
    JOIN artworks_locales l ON l._parent_id = a.id AND l._status = 'published'`)
  if (figures.length !== 4) return `${figures.length} published figure works (the placeholder would not be the 5th)`
  if (figures.some((figure) => figure.display_order === null)) return 'a published figure work has no display order, so the 5th place is not defined'
  const [last] = await rows(db, 'SELECT MAX(display_order) AS value FROM artworks')
  return { genreId, displayOrder: Math.floor(Number(last.value)) + 1 }
}

async function createMedia(db: Db, directory: string, stem: string, stamp: string, files: string[]): Promise<number> {
  const original = Buffer.from(image, 'base64')
  const thumbnail = await sharp(original).resize(thumbnailSide, thumbnailSide).webp({ lossless: true }).toBuffer()
  const filename = `${stem}.webp`
  const thumbnailName = `${stem}-${thumbnailSide}x${thumbnailSide}.webp`
  for (const [name, data] of [[filename, original], [thumbnailName, thumbnail]] as const) {
    await writeFile(join(directory, name), data, { flag: 'wx' })
    files.push(name)
  }
  const mediaId = await insert(db, 'media', {
    url: `/api/media/file/${filename}`, filename, mime_type: 'image/webp', filesize: original.length,
    width: imageSide, height: imageSide, focal_x: 50, focal_y: 50,
    sizes_thumbnail_url: `/api/media/file/${thumbnailName}`, sizes_thumbnail_filename: thumbnailName,
    sizes_thumbnail_width: thumbnailSide, sizes_thumbnail_height: thumbnailSide,
    sizes_thumbnail_mime_type: 'image/webp', sizes_thumbnail_filesize: thumbnail.length,
    created_at: stamp, updated_at: stamp,
  })
  for (const language of languages) {
    const { alt, caption } = content[language]
    await insert(db, 'media_locales', { alt, caption, _locale: language, _parent_id: mediaId })
  }
  return mediaId
}

// The admin reads drafts from the versions tables, so the record needs its version row as well.
async function createArtwork(db: Db, place: { genreId: number; displayOrder: number }, mediaId: number, stamp: string): Promise<number> {
  const shared = { slug, unit: 'cm', size_bucket: 'unknown', display_order: place.displayOrder, base_locale: 'zh' }
  const artworkId = await insert(db, 'artworks', { ...shared, published_once: 'en,zh', created_at: stamp, updated_at: stamp })
  const versionId = await insert(db, '_artworks_v', {
    parent_id: artworkId,
    ...Object.fromEntries(Object.entries(shared).map(([column, value]) => [`version_${column}`, value])),
    version_published_once: 'en,zh', version_created_at: stamp, version_updated_at: stamp,
    created_at: stamp, updated_at: stamp, latest: 1,
  })
  for (const language of languages) {
    const { title } = content[language]
    await insert(db, 'artworks_locales', { title, _status: 'published', _locale: language, _parent_id: artworkId })
    await insert(db, '_artworks_v_locales', { version_title: title, version__status: 'published', _locale: language, _parent_id: versionId })
  }
  for (const [table, parent, prefix] of [['artworks_rels', artworkId, ''], ['_artworks_v_rels', versionId, 'version.']] as const) {
    await insert(db, table, { order: 1, parent_id: parent, path: `${prefix}genre`, taxonomy_terms_id: place.genreId })
    await insert(db, table, { order: 1, parent_id: parent, path: `${prefix}images`, media_id: mediaId })
  }
  return artworkId
}

// --- fingerprint ---

// Everything an editor can fill in, read from the published record, its latest draft and its image. Empty and
// missing are the same, so saving the untouched placeholder again does not make it look edited.
async function fingerprint(db: Db, artworkId: number, mediaId: number): Promise<string> {
  const fields = ['slug', 'catalogue_number', 'date_value', 'date_precision', 'height', 'width', 'depth', 'unit', 'seo_image_id']
  const texts = ['title', 'summary', 'body', 'seo_title', 'seo_description']
  const links = 'taxonomy_terms_id, media_id, exhibitions_id, publications_id'
  const clean = (found: Row[]) => found.map((item) => Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null && value !== '')))
  const [latest] = await rows(db, `SELECT id FROM _artworks_v WHERE parent_id = ${artworkId} AND latest = 1 ORDER BY id DESC LIMIT 1`)
  const versionId = Number(latest?.id ?? 0)
  const read = async (statement: string) => clean(await rows(db, statement))
  return JSON.stringify([
    await read(`SELECT ${fields.join(', ')} FROM artworks WHERE id = ${artworkId}`),
    await read(`SELECT _locale, ${texts.join(', ')} FROM artworks_locales WHERE _parent_id = ${artworkId} ORDER BY _locale`),
    await read(`SELECT path, ${links} FROM artworks_rels WHERE parent_id = ${artworkId} ORDER BY path, "order"`),
    await read(`SELECT ${fields.map((field) => `version_${field} AS ${field}`).join(', ')} FROM _artworks_v WHERE id = ${versionId}`),
    await read(`SELECT _locale, ${texts.map((field) => `version_${field} AS ${field}`).join(', ')} FROM _artworks_v_locales WHERE _parent_id = ${versionId} ORDER BY _locale`),
    await read(`SELECT REPLACE(path, 'version.', '') AS path, ${links} FROM _artworks_v_rels WHERE parent_id = ${versionId} ORDER BY path, "order"`),
    await read(`SELECT filename, filesize, credit, copyright FROM media WHERE id = ${mediaId}`),
    await read(`SELECT _locale, alt, caption, gallery_section FROM media_locales WHERE _parent_id = ${mediaId} ORDER BY _locale`),
  ])
}

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  const directory = mediaDirectory(payload)
  const files: string[] = []
  try {
    await atomically(db, async () => {
      const place = await placement(db)
      if (typeof place === 'string') {
        payload.logger.info(`hiy66 portrait placeholder: not created, ${place}.`)
        return
      }
      const stamp = new Date().toISOString()
      await mkdir(directory, { recursive: true })
      const mediaId = await createMedia(db, directory, await freeStem(db, directory), stamp, files)
      const artworkId = await createArtwork(db, place, mediaId, stamp)
      const marker: Marker = { artworkId, mediaId, files, fingerprint: await fingerprint(db, artworkId, mediaId) }
      await insert(db, 'payload_kv', { key: markerKey, data: JSON.stringify(marker) })
      payload.logger.info(`hiy66 portrait placeholder: created artworks/${artworkId} (display order ${place.displayOrder}) with media/${mediaId}.`)
    })
  } catch (error) {
    await Promise.all(files.map((name) => rm(join(directory, name), { force: true })))
    throw error
  }
}

// --- down ---

// Whether a value from a JSON column names this record, as rich text uploads and internal links do.
function names(value: unknown, collection: string, id: number): boolean {
  if (typeof value !== 'object' || value === null) return false
  const node = value as { relationTo?: unknown; value?: unknown }
  if (node.relationTo === collection) {
    const linked = typeof node.value === 'object' && node.value !== null ? (node.value as { id?: unknown }).id : node.value
    if (Number(linked) === id) return true
  }
  return Object.values(value).some((inner) => names(inner, collection, id))
}

async function inRichText(db: Db, collection: string, id: number): Promise<boolean> {
  const columns = await rows(db, `SELECT m.name AS "table", c.name AS "column" FROM sqlite_master m
    JOIN pragma_table_info(m.name) c ON lower(c.type) = 'text' WHERE m.type = 'table'`)
  for (const { table, column } of columns) {
    const found = await rows(db, `SELECT "${column}" AS value FROM "${table}" WHERE "${column}" LIKE '{%"relationTo":"${collection}"%'`)
    if (found.some((item) => names(JSON.parse(String(item.value)), collection, id))) return true
  }
  return false
}

async function foreignKeys(db: Db, target: string): Promise<{ table: string; column: string }[]> {
  return (await rows(db, `SELECT m.name AS "table", f."from" AS "column" FROM sqlite_master m
    JOIN pragma_foreign_key_list(m.name) f ON f."table" = '${target}'
    WHERE m.type = 'table' AND m.name != 'payload_locked_documents_rels'`)) as { table: string; column: string }[]
}

// Whether a page or another record has taken the artwork up. In version tables only the latest draft counts,
// as a use that was since removed stays in the history.
async function artworkIsUsed(db: Db, artworkId: number): Promise<boolean> {
  const own = new Set(['artworks_locales', 'artworks_rels', '_artworks_v'])
  for (const { table, column } of await foreignKeys(db, 'artworks')) {
    if (own.has(table)) continue
    const versionRows = table.startsWith('_') && table.endsWith('_rels')
    const latest = versionRows ? ` AND parent_id IN (SELECT id FROM "${table.slice(0, -'_rels'.length)}" WHERE latest = 1)`
      : table.startsWith('_') ? ' AND latest = 1' : ''
    if ((await rows(db, `SELECT 1 FROM "${table}" WHERE "${column}" = ${artworkId}${latest} LIMIT 1`)).length) return true
  }
  return inRichText(db, 'artworks', artworkId)
}

// Whether any column or text body still points at this image, apart from its own captions.
async function mediaIsUsed(db: Db, mediaId: number): Promise<boolean> {
  for (const { table, column } of await foreignKeys(db, 'media')) {
    if (table === 'media_locales') continue
    if ((await rows(db, `SELECT 1 FROM "${table}" WHERE "${column}" = ${mediaId} LIMIT 1`)).length) return true
  }
  return inRichText(db, 'media', mediaId)
}

// An edit lock left behind by a closed tab would otherwise hold the row.
async function releaseLocks(db: Db, column: 'artworks_id' | 'media_id', id: number): Promise<void> {
  const locks = (await rows(db, `SELECT parent_id FROM payload_locked_documents_rels WHERE ${column} = ${id}`)).map((lock) => Number(lock.parent_id))
  if (!locks.length) return
  await db.run(sql.raw(`DELETE FROM payload_locked_documents_rels WHERE parent_id IN (${locks.join(', ')})`))
  await db.run(sql.raw(`DELETE FROM payload_locked_documents WHERE id IN (${locks.join(', ')})`))
}

export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  const removable: string[] = []
  await atomically(db, async () => {
    const [found] = await rows(db, `SELECT data FROM payload_kv WHERE key = '${markerKey}'`)
    if (!found) return
    const { artworkId, mediaId, files, fingerprint: created } = JSON.parse(String(found.data)) as Marker
    await db.run(sql.raw(`DELETE FROM payload_kv WHERE key = '${markerKey}'`))
    if (!(await rows(db, `SELECT id FROM artworks WHERE id = ${artworkId}`)).length) return
    if (await fingerprint(db, artworkId, mediaId) !== created) {
      payload.logger.warn(`hiy66 portrait placeholder rollback: artworks/${artworkId} has been edited since it was created; it is kept.`)
      return
    }
    if (await artworkIsUsed(db, artworkId)) {
      payload.logger.warn(`hiy66 portrait placeholder rollback: artworks/${artworkId} is used elsewhere; it is kept.`)
      return
    }
    await releaseLocks(db, 'artworks_id', artworkId)
    const versions = `SELECT id FROM _artworks_v WHERE parent_id = ${artworkId}`
    for (const statement of [
      `DELETE FROM _artworks_v_rels WHERE parent_id IN (${versions})`,
      `DELETE FROM _artworks_v_locales WHERE _parent_id IN (${versions})`,
      `DELETE FROM _artworks_v WHERE parent_id = ${artworkId}`,
      `DELETE FROM artworks_rels WHERE parent_id = ${artworkId}`,
      `DELETE FROM artworks_locales WHERE _parent_id = ${artworkId}`,
      `DELETE FROM artworks WHERE id = ${artworkId}`,
    ]) await db.run(sql.raw(statement))
    if (await mediaIsUsed(db, mediaId)) {
      payload.logger.info(`hiy66 portrait placeholder rollback: media/${mediaId} is used elsewhere; it is kept.`)
      return
    }
    await releaseLocks(db, 'media_id', mediaId)
    await db.run(sql.raw(`DELETE FROM media_locales WHERE _parent_id = ${mediaId}`))
    await db.run(sql.raw(`DELETE FROM media WHERE id = ${mediaId}`))
    removable.push(...files)
  })
  const directory = mediaDirectory(payload)
  await Promise.all(removable.map((name) => rm(join(directory, name), { force: true })))
}
