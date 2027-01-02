import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// HIY-66 A26 简介设置（主线二）：
//   - about_page_rels 增加 quotes_id 列（aboutPage.quotes 多选已发布金句）
//   - about_page.quote 剥离署名后缀，拆入 Quotes.author；复用既有已发布金句须双语言正文与署名各自精确匹配
//     （P1 收紧，绝不匹配/修改/删除 id=1，其 zh 已被污染，恢复另立 HIY-123），否则新建一条独立已发布双语
//     quotes 记录（同一事务写版本行，否则后台草稿读取看不到它）；清空 legacy 前先回读校验新记录完整承接两语
//     与署名，随后挂入 about_page.quotes 首位并写入迁移哨兵（P2），最后清空旧 quote 栏（双语言）
//   - about_page.photos 按媒体文件名含 collection-study 或 alt 精确等于 collection 分流去重进 collectionPhotos
//     （绝不硬编码 media.id；已迁不重复；未识别留 photos），同步从 photos 移除防双显
//   - 旧 quoteBody / collections 保留原栏（retiredAdmin/NoField），前台继续兼容显示，本迁移不动其数据
//
// 本文件自包含（不引用 src/lib 运行时代码），单连接自行设 busy_timeout + BEGIN IMMEDIATE。
// up() 幂等：重复执行不重复建记录、不重复分流。down() 保护（P2 收紧）：先汇总全部守卫违例清单——金句引用
// 条数、迁移哨兵（所链 quote id + 双语规范化正文指纹，换绑或改文即违例）、旧栏重填、收藏图被增/换/移回——
// 任一不符 fail-closed 拒绝并提示恢复迁移前快照；干净状态下 down() 还原 quote 文本、撤引用与哨兵、
// 把 collectionPhotos 移回 photos，且绝不修改或删除任何 quotes 行。迁移快照经 payload migrate:create
// 自动接链：prevId = 当时 main 链尾 20270101_084858_publication_gallery_body_merge（第 22 号，HIY-64 #49）的 id。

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

// --- 署名剥离（冻结实现，勿引用运行时代码；评审 L236：已剥过署名的文本绝不二次剥离） ---

// 只认旧栏位实际用过的两种写法：` — `（英文）与 `——`（中文），取最后一处；且分隔符须接在完整句子
// 之后、尾部短于正文、不超过 40 字符、不以句读终止。漏剥只是保留原文，误剥会改坏语录，所以宁可不剥
// （"1943–2023"、"my whole life — nothing else" 都整体视为正文）。
export function splitAttribution(value: string): { text: string; author: string } {
  const trimmed = value.trim()
  const separator = [...trimmed.matchAll(/——|\s—\s/g)].at(-1)
  if (!separator) return { text: trimmed, author: '' }
  const text = trimmed.slice(0, separator.index).trim()
  const author = trimmed.slice(separator.index + separator[0].length).trim()
  if (!/[.。!！?？…”’"』」]$/.test(text) || !author || author.length > 40 || /[.。!！?？]$/.test(author) || text.length <= author.length) {
    return { text: trimmed, author: '' }
  }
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

// P1（评审 L111）：复用既有已发布金句的充要条件——legacy 双语言齐全，且候选（排除隔离的 id=1）两种语言的
// 剥离署名规范化正文各自相等、署名也各自相等；任一不满足即新建独立双语金句，不做部分匹配复用。
function findReusableQuote(quotes: QuoteRow[], legacy: Partial<Record<'en' | 'zh', string>>): QuoteRow | undefined {
  if (!isFilled(legacy.en) || !isFilled(legacy.zh)) return undefined
  const wanted = (['en', 'zh'] as const).map((locale) => {
    const split = splitAttribution(legacy[locale] as string)
    return { locale, text: normalizeText(split.text), author: normalizeText(split.author) }
  })
  for (const quote of quotes) {
    if (quote.id === quarantinedQuoteId) continue
    const matches = wanted.every(({ locale, text, author }) => {
      const stored = quote.locales[locale]
      if (!stored || !isFilled(stored.text)) return false
      // L236：候选已存文本直接比对（不再二次剥离）；带内嵌署名的候选不算干净记录，不参与复用。
      return normalizeText(stored.text) === text && normalizeText(stored.author) === author
    })
    if (matches) return quote
  }
  return undefined
}

// P2（评审 L225）：up() 写入迁移哨兵（所链金句 id + 双语规范化正文的 FNV-1a 指纹）；down() 据此校验所链记录
// 未被换绑或改文，任一不符 fail-closed 拒绝并报清单。L236：指纹只规范化空白，不二次剥离。
// 哨兵存 payload_kv：它不能带 quotes 外键，否则金句从简介页移除后仍删不掉（或随删除消失、让 down() 静默放行）。
const linkageKey = 'hiy66:about-quote'

type Linkage = { quoteId: number; fingerprint: number }

async function readLinkage(db: Db): Promise<Linkage | undefined> {
  const found = await row(db, `SELECT data FROM payload_kv WHERE key = '${linkageKey}'`)
  return found ? JSON.parse(String(found.data)) as Linkage : undefined
}

async function writeLinkage(db: Db, linkage: Linkage): Promise<void> {
  await db.run(sql.raw(
    `INSERT INTO payload_kv (key, data) VALUES ('${linkageKey}', ${sqlString(JSON.stringify(linkage))}) ON CONFLICT (key) DO UPDATE SET data = excluded.data`,
  ))
}

function quoteFingerprint(locales: Partial<Record<'en' | 'zh', QuoteLocale>>): number {
  const en = normalizeText(locales.en?.text ?? '')
  const zh = normalizeText(locales.zh?.text ?? '')
  const value = `${en} ${zh}`
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

function quoteLocalesOf(fetched: Row[]): Partial<Record<'en' | 'zh', QuoteLocale>> {
  const locales: Partial<Record<'en' | 'zh', QuoteLocale>> = {}
  for (const item of fetched) {
    const locale = String(item._locale)
    if (locale === 'en' || locale === 'zh') locales[locale] = { text: String(item.text ?? ''), author: String(item.author ?? '') }
  }
  return locales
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
    await db.run(sql`ALTER TABLE \`about_page_rels\` ADD \`quotes_id\` integer REFERENCES quotes(id) ON UPDATE no action ON DELETE cascade;`)
  }
  await db.run(sql`CREATE INDEX IF NOT EXISTS \`about_page_rels_quotes_id_idx\` ON \`about_page_rels\` (\`quotes_id\`);`)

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
      const matched = findReusableQuote(candidates, legacy)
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
        // P1（评审 L219）：各语只保留自己的署名（空就空），绝不把一语署名复制到另一语——
        // 否则回读承接校验必然失败使迁移中止。
        const localeRows: [string, QuoteLocale][] = []
        if (en) localeRows.push(['en', { text: en.text, author: en.author }])
        if (zh) localeRows.push(['zh', { text: zh.text, author: zh.author }])
        for (const [locale, value] of localeRows) {
          await db.run(sql.raw(
            `INSERT INTO quotes_locales (text, author, _locale, _parent_id) VALUES (${sqlString(value.text)}, ${sqlString(value.author)}, '${locale}', ${quoteId})`,
          ))
        }
        // Quotes keeps drafts: the admin list and relationship fields read the versions table only.
        await db.run(sql.raw(
          `INSERT INTO _quotes_v (parent_id, version_updated_at, version_created_at, version__status, created_at, updated_at, latest) VALUES (${quoteId}, ${stamp}, ${stamp}, 'published', ${stamp}, ${stamp}, 1)`,
        ))
        const version = await row(db, 'SELECT last_insert_rowid() AS id') as { id: number }
        await db.run(sql.raw(
          `INSERT INTO _quotes_v_locales (version_text, version_author, _locale, _parent_id)
           SELECT text, author, _locale, ${Number(version.id)} FROM quotes_locales WHERE _parent_id = ${quoteId}`,
        ))
        payload.logger.info(`hiy66 about sections: created published quotes/${quoteId} from the about page quote.`)
      }
      // P1：清空 legacy 前回读校验——新记录（复用或新建）必须完整承接 legacy 各语言的正文与署名，任一不符即中止回滚。
      const handoverFailures: string[] = []
      const handover = quoteLocalesOf(await rows(db, `SELECT text, author, _locale FROM quotes_locales WHERE _parent_id = ${quoteId}`))
      for (const locale of ['en', 'zh'] as const) {
        const legacyValue = legacy[locale]
        if (!isFilled(legacyValue)) continue
        const expected = splitAttribution(legacyValue)
        const actual = handover[locale]
        // L236：已存文本是已剥一次署名的结果，直接规范化比对，绝不二次剥离。
        if (!actual || normalizeText(actual.text) !== normalizeText(expected.text)) {
          handoverFailures.push(`${locale} text`)
        } else if (normalizeText(actual.author) !== normalizeText(expected.author)) {
          handoverFailures.push(`${locale} author`)
        }
      }
      if (handoverFailures.length) {
        throw new Error(`hiy66 about sections: quotes/${quoteId} does not fully take over the legacy quote (${handoverFailures.join(', ')}); the legacy field was not cleared.`)
      }
      await db.run(sql.raw(`INSERT INTO about_page_rels ("order", parent_id, path, quotes_id, media_id) VALUES (0, ${pageId}, 'quotes', ${quoteId}, NULL)`))
      await writeLinkage(db, { quoteId, fingerprint: quoteFingerprint(handover) })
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

    // P2：先汇总全部守卫违例（清单），任一不符即 fail-closed 拒绝，不做部分回滚。
    const violations: string[] = []

    // 守卫 1：金句引用与迁移哨兵（quote id + 双语规范化正文指纹）。
    // P2（评审 L277）：区分「本无语录」状态——legacy 本就空的库 up() 不写引用与哨兵，
    // 0 引用 + 0 哨兵即跳过 quote 链校验；其余任何组合（外部新增引用、引用被删、哨兵缺失）一律违例。
    const linked = await rows(db, `SELECT r.quotes_id, q._status FROM about_page_rels r JOIN quotes q ON q.id = r.quotes_id WHERE r.parent_id = ${pageId} AND r.path = 'quotes'`)
    const linkage = await readLinkage(db)
    if (linked.length > 1) violations.push(`about_page.quotes was edited after the migration (${linked.length} references, expected 1)`)
    if (linked.length === 1 && !linkage) {
      violations.push('about_page.quotes holds a reference without the migration linkage record (added or replaced after the migration)')
    }
    if (linked.length === 0 && linkage) {
      violations.push('the migration linkage record remains but the about page quote reference was removed after the migration')
    }
    let quoteId = 0
    let quoteLocales: Partial<Record<'en' | 'zh', QuoteLocale>> = {}
    if (linked.length === 1 && linkage) {
      quoteId = Number(linked[0].quotes_id)
      if (String(linked[0]._status) !== 'published') violations.push(`quotes/${quoteId} is no longer published`)
      quoteLocales = quoteLocalesOf(await rows(db, `SELECT text, author, _locale FROM quotes_locales WHERE _parent_id = ${quoteId}`))
      if (!isFilled(quoteLocales.en?.text) && !isFilled(quoteLocales.zh?.text)) {
        violations.push(`quotes/${quoteId} no longer holds any language text`)
      }
      if (linkage.quoteId !== quoteId) {
        violations.push(`about page quote was re-linked to quotes/${quoteId}, but the migration wrote quotes/${linkage.quoteId}`)
      }
      if ((isFilled(quoteLocales.en?.text) || isFilled(quoteLocales.zh?.text)) && quoteFingerprint(quoteLocales) !== linkage.fingerprint) {
        violations.push(`quotes/${quoteId} text was edited after the migration (bilingual normalized text fingerprint mismatch)`)
      }
    }

    // 守卫 2：旧 quote 栏被重填 → 拒绝覆盖。
    const refilled = await rows(db, `SELECT _locale FROM about_page_locales WHERE _parent_id = ${pageId} AND quote IS NOT NULL AND TRIM(quote) != ''`)
    if (refilled.length && linked.length) {
      violations.push('the retired quote field was refilled after the migration')
    }

    // 守卫 3：收藏图被增/换/移回 → 拒绝。
    const collection = await photosOf(db, 'collectionPhotos')
    for (const rel of collection) {
      const mediaId = Number(rel.media_id)
      if (!(await isCollectionPhoto(db, mediaId))) {
        violations.push(`collectionPhotos now holds media ${mediaId}, which does not match the collection-study filename or alt rule (added or changed after the migration)`)
      }
    }
    const leftInPhotos: number[] = []
    for (const rel of await photosOf(db, 'photos')) {
      if (await isCollectionPhoto(db, Number(rel.media_id))) leftInPhotos.push(Number(rel.media_id))
    }
    if (leftInPhotos.length) {
      violations.push(`collection media (${leftInPhotos.join(', ')}) was moved back into photos after the migration`)
    }

    if (violations.length) {
      throw new Error(`hiy66 about sections cannot be rolled back: ${violations.join('; ')}; restore the pre-migration snapshot instead.`)
    }

    // 干净状态：还原 quote 文本、撤引用与哨兵、收藏图移回 photos。
    let quoteRestored = false
    if (linked.length) {
      for (const locale of ['en', 'zh'] as const) {
        const item = quoteLocales[locale]
        if (!item || !isFilled(item.text)) continue
        const separator = locale === 'zh' ? '——' : ' — '
        // L236：已存文本不再二次剥离，原样接回署名后缀。
        const restored = `${item.text.trim()}${isFilled(item.author) ? `${separator}${item.author.trim()}` : ''}`
        await db.run(sql.raw(`UPDATE about_page_locales SET quote = ${sqlString(restored)} WHERE _parent_id = ${pageId} AND _locale = '${locale}'`))
        quoteRestored = true
      }
      await db.run(sql.raw(`DELETE FROM about_page_rels WHERE parent_id = ${pageId} AND path = 'quotes'`))
      await db.run(sql.raw(`DELETE FROM payload_kv WHERE key = '${linkageKey}'`))
      payload.logger.info(`hiy66 about sections rollback: unlinked quotes/${quoteId}; the quotes record itself is never deleted by a migration (HIY-123 rules).`)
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
