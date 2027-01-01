import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// HIY-66 A26 简介设置（主线二）：
//   - about_page_rels 增加 quotes_id 列（aboutPage.quotes 多选已发布金句）
//   - about_page.quote 剥离署名后缀，拆入 Quotes.author；规范化正文匹配既有已发布 quotes（绝不匹配/修改/删除 id=1，
//     其 zh 已被污染，恢复另立 HIY-123），未命中则新建一条独立已发布 quotes 记录并挂入 about_page.quotes 首位，
//     随后清空旧 quote 栏（双语言）
//   - about_page.photos 按媒体文件名含 collection-study 或 alt 精确等于 collection 分流去重进 collectionPhotos
//     （绝不硬编码 media.id；已迁不重复；未识别留 photos），同步从 photos 移除防双显
//   - 旧 quoteBody / collections 保留原栏（retiredAdmin/NoField），前台继续兼容显示，本迁移不动其数据
//
// 本文件自包含（不引用 src/lib 运行时代码），单连接自行设 busy_timeout + BEGIN IMMEDIATE。
// up() 幂等：重复执行不重复建记录、不重复分流。down() 保护：任何迁移后的人为改动（重填 quote、增删金句引用、
// 收藏图被换/增/移回）都会让 down() 拒绝执行并提示恢复迁移前快照；干净状态下 down() 还原 quote 文本、
// 撤回引用、把 collectionPhotos 移回 photos，且绝不修改或删除任何 quotes 行。迁移快照经 payload migrate:create
// 自动接链：prevId = 当时 main 链尾 20270101_011923_artwork_body_merge 的 id；HIY-51/HIY-64 合入后 rebase 重新接链。

type Db = MigrateUpArgs['db']
type Row = Record<string, unknown>

const busyMilliseconds = 10_000

const pageId = 1
// 生产 quotes id=1 的 zh 已被污染（__menu_probe_…），恢复由 HIY-123 经主人授权处理；本迁移绝不触碰它。
const quarantinedQuoteId = 1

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

async function row(db: Db, statement: string): Promise<Row | undefined> {
  return (await rows(db, statement))[0]
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim())
}

// --- 署名剥离（冻结实现，勿引用运行时代码） ---

function splitAttribution(value: string): { text: string; author: string } {
  const trimmed = value.trim()
  // 双破折号优先整体作为分隔符；单破折号取最后一个（正文里的年份区间等不受影响）。
  const double = trimmed.lastIndexOf('——')
  const single = Math.max(trimmed.lastIndexOf('—'), trimmed.lastIndexOf('–'))
  const cut = double > 0 ? double : single > 0 ? single : -1
  if (cut < 0) return { text: trimmed, author: '' }
  const text = trimmed.slice(0, cut).trim()
  const author = trimmed.slice(cut).replace(/^[—–]+/, '').trim()
  if (!text || !author) return { text: trimmed, author: '' }
  return { text, author }
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

type QuoteLocale = { text: string; author: string }

type QuoteRow = { id: number; locales: Partial<Record<'en' | 'zh', QuoteLocale>> }

async function publishedQuotes(db: Db, excludeId?: number): Promise<QuoteRow[]> {
  const found = await rows(db, `SELECT q.id, l.text, l.author, l._locale FROM quotes q
    JOIN quotes_locales l ON l._parent_id = q.id
    WHERE q._status = 'published'${excludeId !== undefined ? ` AND q.id != ${excludeId}` : ''}
    ORDER BY q.id`)
  const byId = new Map<number, QuoteRow>()
  for (const item of found) {
    const id = Number(item.id)
    const locale = String(item._locale)
    if (locale !== 'en' && locale !== 'zh') continue
    const entry = byId.get(id) ?? { id, locales: {} }
    entry.locales[locale] = { text: String(item.text ?? ''), author: String(item.author ?? '') }
    byId.set(id, entry)
  }
  return [...byId.values()]
}

// 按剥离署名后的规范化正文匹配既有已发布金句（双语都命中优先，其次任一语言，取最小 id）。
function matchPublishedQuote(quotes: QuoteRow[], target: Partial<Record<'en' | 'zh', string>>): QuoteRow | undefined {
  const wanted = (Object.entries(target) as [('en' | 'zh'), string][]).map(([locale, text]) => ({
    locale, text: normalizeText(splitAttribution(text).text),
  })).filter(({ text }) => Boolean(text))
  if (!wanted.length) return undefined
  let partial: QuoteRow | undefined
  for (const quote of quotes) {
    if (quote.id === quarantinedQuoteId) continue
    const hits = wanted.filter(({ locale, text }) => {
      const stored = quote.locales[locale]?.text
      return isFilled(stored) && normalizeText(splitAttribution(stored).text) === text
    })
    if (hits.length === wanted.length) return quote
    if (hits.length && !partial) partial = quote
  }
  return partial
}

async function aboutPageExists(db: Db): Promise<boolean> {
  return Boolean(await row(db, `SELECT id FROM about_page WHERE id = ${pageId}`))
}

// 识别收藏图：文件名含 collection-study，或任一语言 alt 精确等于 collection。
async function isCollectionPhoto(db: Db, mediaId: number): Promise<boolean> {
  const media = await row(db, `SELECT filename FROM media WHERE id = ${mediaId}`)
  if (media && isFilled(media.filename) && media.filename.toLowerCase().includes('collection-study')) return true
  const alts = await rows(db, `SELECT alt FROM media_locales WHERE _parent_id = ${mediaId}`)
  return alts.some((item) => normalizeText(String(item.alt ?? '')).toLowerCase() === 'collection')
}

async function photosOf(db: Db, path: 'photos' | 'collectionPhotos'): Promise<Row[]> {
  return rows(db, `SELECT id, "order", media_id FROM about_page_rels WHERE parent_id = ${pageId} AND path = '${path}' ORDER BY "order"`)
}

async function moveToCollectionPhotos(db: Db, rel: Row): Promise<boolean> {
  const mediaId = Number(rel.media_id)
  if (!Number.isSafeInteger(mediaId) || mediaId <= 0) return false
  if (!(await isCollectionPhoto(db, mediaId))) return false
  const existing = await row(db, `SELECT id FROM about_page_rels WHERE parent_id = ${pageId} AND path = 'collectionPhotos' AND media_id = ${mediaId}`)
  if (existing) {
    // 已迁过：只清掉 photos 里的重复引用，不重复挂入。
    await db.run(sql.raw(`DELETE FROM about_page_rels WHERE id = ${Number(rel.id)}`))
    return true
  }
  await db.run(sql.raw(
    `INSERT INTO about_page_rels ("order", parent_id, path, media_id) VALUES (${Number(rel.order ?? 0)}, ${pageId}, 'collectionPhotos', ${mediaId})`,
  ))
  await db.run(sql.raw(`DELETE FROM about_page_rels WHERE id = ${Number(rel.id)}`))
  return true
}

async function hasColumn(db: Db, table: string, column: string): Promise<boolean> {
  const found = await rows(db, `SELECT COUNT(*) AS total FROM pragma_table_info('${table}') WHERE name = '${column}'`)
  return Number(found[0]?.total ?? 0) > 0
}

// --- up ---

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  if (!(await hasColumn(db, 'about_page_rels', 'quotes_id'))) {
    await db.run(sql`ALTER TABLE \`about_page_rels\` ADD \`quotes_id\` integer REFERENCES quotes(id);`)
    await db.run(sql`CREATE INDEX \`about_page_rels_quotes_id_idx\` ON \`about_page_rels\` (\`quotes_id\`);`)
  }

  await atomically(db, async () => {
    if (!(await aboutPageExists(db))) {
      payload.logger.info('hiy66 about sections: about_page row missing, data migration skipped.')
      return
    }

    // 1) quote 拆署名入 Quotes。
    const quoteLocales = await rows(db, `SELECT quote, _locale FROM about_page_locales WHERE _parent_id = ${pageId}`)
    const legacy: Partial<Record<'en' | 'zh', string>> = {}
    for (const item of quoteLocales) {
      const locale = String(item._locale)
      if ((locale === 'en' || locale === 'zh') && isFilled(item.quote)) legacy[locale] = item.quote
    }
    const linked = await rows(db, `SELECT quotes_id FROM about_page_rels WHERE parent_id = ${pageId} AND path = 'quotes'`)
    if (Object.keys(legacy).length && !linked.length) {
      const candidates = await publishedQuotes(db)
      const matched = matchPublishedQuote(candidates, legacy)
      let quoteId: number
      if (matched) {
        quoteId = matched.id
        payload.logger.info(`hiy66 about sections: reusing published quotes/${quoteId} for the about page quote.`)
      } else {
        const stamp = sqlString(new Date().toISOString())
        await db.run(sql.raw(`INSERT INTO quotes (source_article_id, source_url, updated_at, created_at, _status) VALUES (NULL, NULL, ${stamp}, ${stamp}, 'published')`))
        const created = await row(db, 'SELECT last_insert_rowid() AS id') as { id: number }
        quoteId = Number(created.id)
        const en = legacy.en ? splitAttribution(legacy.en) : undefined
        const zh = legacy.zh ? splitAttribution(legacy.zh) : undefined
        const authorOf = (own: string | undefined, fallback: string | undefined) => own || fallback || ''
        const localeRows: [string, QuoteLocale][] = []
        if (en) localeRows.push(['en', { text: en.text, author: authorOf(en.author, zh?.author) }])
        if (zh) localeRows.push(['zh', { text: zh.text, author: authorOf(zh.author, en?.author) }])
        for (const [locale, value] of localeRows) {
          await db.run(sql.raw(
            `INSERT INTO quotes_locales (text, author, _locale, _parent_id) VALUES (${sqlString(value.text)}, ${sqlString(value.author)}, '${locale}', ${quoteId})`,
          ))
        }
        payload.logger.info(`hiy66 about sections: created published quotes/${quoteId} from the about page quote.`)
      }
      await db.run(sql.raw(`INSERT INTO about_page_rels ("order", parent_id, path, quotes_id, media_id) VALUES (0, ${pageId}, 'quotes', ${quoteId}, NULL)`))
      await db.run(sql.raw(`UPDATE about_page_locales SET quote = NULL WHERE _parent_id = ${pageId}`))
    }

    // 2) photos 分流去重进 collectionPhotos。
    let moved = 0
    for (const rel of await photosOf(db, 'photos')) {
      if (await moveToCollectionPhotos(db, rel)) moved += 1
    }
    payload.logger.info(`hiy66 about sections: moved ${moved} collection photo(s) from photos to collectionPhotos.`)
  })
}

// --- down ---

export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  await atomically(db, async () => {
    if (!(await aboutPageExists(db))) {
      payload.logger.info('hiy66 about sections rollback: about_page row missing, nothing to restore.')
      return
    }

    // 保护 1：金句引用被改动（多于一条、或对应金句不再是已发布）→ 拒绝。
    const linked = await rows(db, `SELECT r.quotes_id, q._status FROM about_page_rels r JOIN quotes q ON q.id = r.quotes_id WHERE r.parent_id = ${pageId} AND r.path = 'quotes'`)
    if (linked.length > 1) {
      throw new Error('hiy66 about sections cannot be rolled back: about_page.quotes was edited after the migration; restore the pre-migration snapshot instead.')
    }

    // 保护 2：旧 quote 栏被重填 → 拒绝覆盖。
    const refilled = await rows(db, `SELECT _locale FROM about_page_locales WHERE _parent_id = ${pageId} AND quote IS NOT NULL AND TRIM(quote) != ''`)
    if (refilled.length && linked.length) {
      throw new Error('hiy66 about sections cannot be rolled back: the retired quote field was refilled after the migration; restore the pre-migration snapshot instead.')
    }

    let quoteRestored = false
    if (linked.length) {
      const quoteId = Number(linked[0].quotes_id)
      if (String(linked[0]._status) !== 'published') {
        throw new Error(`hiy66 about sections cannot be rolled back: quotes/${quoteId} is no longer published; restore the pre-migration snapshot instead.`)
      }
      const localeRows = await rows(db, `SELECT text, author, _locale FROM quotes_locales WHERE _parent_id = ${quoteId}`)
      for (const item of localeRows) {
        const locale = String(item._locale)
        if (locale !== 'en' && locale !== 'zh' || !isFilled(item.text)) continue
        const separator = locale === 'zh' ? '——' : ' — '
        const restored = `${splitAttribution(String(item.text)).text.trim()}${isFilled(item.author) ? `${separator}${String(item.author).trim()}` : ''}`
        await db.run(sql.raw(`UPDATE about_page_locales SET quote = ${sqlString(restored)} WHERE _parent_id = ${pageId} AND _locale = '${locale}'`))
        quoteRestored = true
      }
      await db.run(sql.raw(`DELETE FROM about_page_rels WHERE parent_id = ${pageId} AND path = 'quotes'`))
      payload.logger.info(`hiy66 about sections rollback: unlinked quotes/${quoteId}; the quotes record itself is never deleted by a migration (HIY-123 rules).`)
    }

    // 保护 3：收藏图被增/换/移回 → 拒绝。
    const collection = await photosOf(db, 'collectionPhotos')
    for (const rel of collection) {
      const mediaId = Number(rel.media_id)
      if (!(await isCollectionPhoto(db, mediaId))) {
        throw new Error(`hiy66 about sections cannot be rolled back: collectionPhotos now holds media ${mediaId}, which does not match the collection-study filename or alt rule (added or changed after the migration); restore the pre-migration snapshot instead.`)
      }
    }
    const leftInPhotos: number[] = []
    for (const rel of await photosOf(db, 'photos')) {
      if (await isCollectionPhoto(db, Number(rel.media_id))) leftInPhotos.push(Number(rel.media_id))
    }
    if (leftInPhotos.length) {
      throw new Error(`hiy66 about sections cannot be rolled back: collection media (${leftInPhotos.join(', ')}) was moved back into photos after the migration; restore the pre-migration snapshot instead.`)
    }
    for (const rel of collection) {
      await db.run(sql.raw(
        `INSERT INTO about_page_rels ("order", parent_id, path, media_id) VALUES (${Number(rel.order ?? 0)}, ${pageId}, 'photos', ${Number(rel.media_id)})`,
      ))
    }
    await db.run(sql.raw(`DELETE FROM about_page_rels WHERE parent_id = ${pageId} AND path = 'collectionPhotos'`))

    payload.logger.info(`hiy66 about sections rolled back: quote restored (${quoteRestored}), ${collection.length} photo(s) moved back to photos.`)
  })

  await db.run(sql`PRAGMA foreign_keys=OFF;`)
  await db.run(sql`CREATE TABLE \`__new_about_page_rels\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`order\` integer,
  	\`parent_id\` integer NOT NULL,
  	\`path\` text NOT NULL,
  	\`media_id\` integer,
  	FOREIGN KEY (\`parent_id\`) REFERENCES \`about_page\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`media_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`INSERT INTO \`__new_about_page_rels\`("id", "order", "parent_id", "path", "media_id") SELECT "id", "order", "parent_id", "path", "media_id" FROM \`about_page_rels\`;`)
  await db.run(sql`DROP TABLE \`about_page_rels\`;`)
  await db.run(sql`ALTER TABLE \`__new_about_page_rels\` RENAME TO \`about_page_rels\`;`)
  await db.run(sql`PRAGMA foreign_keys=ON;`)
  await db.run(sql`CREATE INDEX \`about_page_rels_order_idx\` ON \`about_page_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`about_page_rels_parent_idx\` ON \`about_page_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`about_page_rels_path_idx\` ON \`about_page_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`about_page_rels_media_id_idx\` ON \`about_page_rels\` (\`media_id\`);`)
}
