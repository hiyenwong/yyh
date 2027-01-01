import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// 出版物摘要并入正文 + 旧图集映射六个固定小标题（后台反馈 A18/A19，HIY-64）：
//   - publications_locales: body_backup, search_text
//   - _publications_v_locales: version_body_backup, version_search_text
//   - publications_rels / _publications_v_rels: path='gallery' 按 Media.gallerySection 白名单映射为
//     unfoldImages / contentsImages / insidePagesImages / publicationInfoImages / backCover
//   - publications.back_cover_id / _publications_v.version_back_cover_id：封底唯一 1 张且为空时迁入
//
// 本文件自包含（不引用 src/lib 运行时代码），单连接自行设 busy_timeout + BEGIN IMMEDIATE。
// 双态（live + draft）逐语言行预检 + 全量 gallery 白名单预检，遇任何冲突、损坏 JSON、未知/空
// gallerySection、封底多于 1 张或封底列已占用，在 ALTER TABLE / UPDATE / INSERT 之前即抛错回滚（fail-closed，
// DC-003：绝不猜、不丢图，列清单人工裁决）。旧 gallery 关系行保留不动（字段退役保留数据一周期）。
// gallerySection 白名单（trim + 忽略大小写）：
//   展开/展开状态/Unfold/Spread -> unfoldImages；目录/Contents -> contentsImages；
//   内页/Inside pages/Inside page -> insidePagesImages；
//   末页/Closing Pages/Closing Page/出版信息/Publication Information -> publicationInfoImages；
//   封底/Back Cover -> 仅当 backCover 列为空且该出版物 gallery 中恰 1 张时迁入，否则冲突。
// 不修改 summary、_status、version__status 或任何其他列。
// 回退保护：任一表存在非空 backup、任一新图集路径存在关系行、或任一封底列非空时，down() 拒绝执行
// 并提示恢复迁移前快照。

type Db = MigrateUpArgs['db']
type Row = Record<string, unknown>

const busyMilliseconds = 10_000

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

async function hasColumn(db: Db, table: string, name: string): Promise<boolean> {
  const found = (await db.all(sql.raw(
    `SELECT COUNT(*) AS total FROM pragma_table_info('${table}') WHERE name = '${name}'`,
  ))) as { total: number }[]
  return Number(found[0]?.total ?? 0) > 0
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

// --- 冻结的富文本纯文字 / 判空 / 转换实现（与 src/lib/content/body-merge.ts 和 languages.ts 一致） ---

type LexicalNode = Record<string, unknown>

function nodeKey(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}

function isNode(value: unknown): value is LexicalNode {
  return typeof nodeKey(value, 'type') === 'string'
}

const containerTypes = new Set(['root', 'quote', 'list'])

function plainTextOfRichText(value: unknown): string {
  const root = nodeKey(value, 'root')
  if (!isNode(root)) return ''
  const lineOf = (node: unknown): string => {
    if (!isNode(node)) return ''
    if (node.type === 'linebreak') return '\n'
    if (typeof node.text === 'string') return node.text
    const children = nodeKey(node, 'children')
    return Array.isArray(children) ? children.map(lineOf).join('') : ''
  }
  const lines = (node: unknown): string[] => {
    if (!isNode(node)) return []
    const children = nodeKey(node, 'children')
    if (!Array.isArray(children)) return []
    return containerTypes.has(String(node.type)) ? children.flatMap(lines) : [children.map(lineOf).join('')]
  }
  return (lines(root) as string[]).join('\n').replace(/\n+$/, '')
}

// 与 src/lib/content/languages.ts 的 isBlank / isEmptyNode 一致：
// upload / relationship / horizontalrule 等非文字节点不算空白，避免误覆盖含图无文的出版物简介。
function isEmptyLexicalNode(node: unknown): boolean {
  const children = nodeKey(node, 'children')
  if (Array.isArray(children)) return children.every(isEmptyLexicalNode)
  const type = String(nodeKey(node, 'type'))
  const text = nodeKey(node, 'text') ?? ''
  return ['text', 'linebreak', 'tab'].includes(type) && (typeof text !== 'string' || !text.trim())
}

function isBlankRichText(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return !value.trim()
  const root = nodeKey(value, 'root')
  if (root) return isEmptyLexicalNode(root)
  return false
}

function paragraph(text: string): LexicalNode {
  return {
    type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
    children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
  }
}

function plainTextToRichText(text: string): unknown {
  const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim())
  return {
    root: {
      type: 'root', direction: null, format: '', indent: 0, version: 1,
      children: lines.map(paragraph),
    },
  }
}

const normalizeWhitespace = (text: string): string => text.replace(/\s+/g, '')

// --- A19：Media.gallerySection 白名单（trim + 忽略大小写） ---

const multiImageTargets = ['unfoldImages', 'contentsImages', 'insidePagesImages', 'publicationInfoImages'] as const
type GalleryTarget = (typeof multiImageTargets)[number] | 'backCover'

const gallerySectionMap = new Map<string, GalleryTarget>()
for (const [target, keys] of [
  ['unfoldImages', ['展开', '展开状态', 'unfold', 'spread']],
  ['contentsImages', ['目录', 'contents']],
  ['insidePagesImages', ['内页', 'inside pages', 'inside page']],
  ['publicationInfoImages', ['末页', 'closing pages', 'closing page', '出版信息', 'publication information']],
  ['backCover', ['封底', 'back cover']],
] as const) {
  for (const key of keys) gallerySectionMap.set(key.trim().toLowerCase(), target)
}

function classifyGallerySection(value: unknown): GalleryTarget | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return normalized ? gallerySectionMap.get(normalized) ?? null : null
}

// --- A18 正文合并：live publications_locales + draft _publications_v_locales 逐语言行 ---

interface Shape {
  label: string
  table: string
  bodyColumn: string
  summaryColumn: string
  backupColumn: string
  searchColumn: string
}

const shapes: readonly Shape[] = [
  { label: 'publications_locales', table: 'publications_locales', bodyColumn: 'body', summaryColumn: 'summary', backupColumn: 'body_backup', searchColumn: 'search_text' },
  { label: '_publications_v_locales', table: '_publications_v_locales', bodyColumn: 'version_body', summaryColumn: 'version_summary', backupColumn: 'version_body_backup', searchColumn: 'version_search_text' },
]

// --- A19 gallery 映射：live publications_rels + draft _publications_v_rels ---

interface RelsShape {
  label: string
  relsTable: string
  docTable: string
  docBackCoverColumn: string
  draft: boolean
}

const relsShapes: readonly RelsShape[] = [
  { label: 'publications_rels', relsTable: 'publications_rels', docTable: 'publications', docBackCoverColumn: 'back_cover_id', draft: false },
  { label: '_publications_v_rels', relsTable: '_publications_v_rels', docTable: '_publications_v', docBackCoverColumn: 'version_back_cover_id', draft: true },
]

interface PendingUpdate {
  table: string
  id: number
  sets: string[]
}

interface GalleryRow {
  relId: number
  parentId: number
  mediaId: number
  order: number | null
}

interface PendingInsert {
  table: string
  parentId: number
  target: GalleryTarget
  mediaId: number
  order: number
}

interface PendingBackCover {
  table: string
  docId: number
  mediaId: number
}

interface GalleryPrecheck {
  mapped: number
  conflicts: string[]
  inserts: PendingInsert[]
  backCovers: PendingBackCover[]
  skipped: number
}

// 每个 parent（live 为出版物 id，draft 为版本行 id）的 gallery 行按白名单分类；
// 封底要求恰 1 张。幂等判定为「核齐」口径：仅当该 parent 的全部应有 section 关系行
// （四条多图路径的有序 media 序列）与封底列都跟 gallery 推导的计划完全一致时才整组跳过；
// 完全无任何迁移痕迹视为未迁移正常写入；其余任何部分迁移/发散状态（含封底列已占用、
// 或封底列恰为 gallery 中那张封底图但 section 关系行未建）一律 fail-closed 写前停止并列清单
// （评审 P1：旧口径会把「封底列已指向 gallery 内封底图」误判为已迁移而整本跳过，导致其余
// 展开图/目录/内页/出版信息图上线后从前台消失）。
async function precheckGallery(
  db: Db,
  shape: RelsShape,
  rows: GalleryRow[],
  sectionsByMedia: Map<number, { en?: string; zh?: string }>,
  backCoverByDoc: Map<number, unknown>,
): Promise<GalleryPrecheck> {
  const byParent = new Map<number, GalleryRow[]>()
  for (const row of rows) {
    const list = byParent.get(row.parentId) ?? []
    list.push(row)
    byParent.set(row.parentId, list)
  }

  // 已存在的新区块关系行（path → 按 order 排列的 media 序列），供核齐比对。
  const existingTargets = new Map<number, Map<string, number[]>>()
  if (byParent.size) {
    const ids = [...byParent.keys()].join(', ')
    const found = (await db.all(sql.raw(
      `SELECT parent_id, path, media_id, "order" FROM "${shape.relsTable}" WHERE path IN (${[...multiImageTargets, 'backCover'].map((target) => sqlString(target)).join(', ')}) AND parent_id IN (${ids}) ORDER BY parent_id, path, "order", id`,
    ))) as { parent_id: number; path: string; media_id: number }[]
    for (const row of found) {
      const paths = existingTargets.get(Number(row.parent_id)) ?? new Map<string, number[]>()
      const list = paths.get(row.path) ?? []
      list.push(Number(row.media_id))
      paths.set(row.path, list)
      existingTargets.set(Number(row.parent_id), paths)
    }
  }

  const result: GalleryPrecheck = { mapped: 0, conflicts: [], inserts: [], backCovers: [], skipped: 0 }
  for (const [parentId, gallery] of byParent) {
    const docLabel = shape.draft ? `${shape.label} version id=${parentId}` : `${shape.label} publication id=${parentId}`

    const groups = new Map<GalleryTarget, number[]>()
    for (const row of gallery) {
      const sections = sectionsByMedia.get(row.mediaId)
      const target = classifyGallerySection(sections?.zh) ?? classifyGallerySection(sections?.en)
      if (!target) {
        result.conflicts.push(
          `${docLabel} media #${row.mediaId}: gallerySection (zh=${JSON.stringify(sections?.zh ?? null)}, en=${JSON.stringify(sections?.en ?? null)}) is empty or unrecognized; manual review required.`,
        )
        continue
      }
      const list = groups.get(target) ?? []
      list.push(row.mediaId)
      groups.set(target, list)
    }
    if ([...groups.keys()].length === 0 && gallery.length > 0) continue

    const backCover = groups.get('backCover')
    const backCoverValue = backCoverByDoc.get(parentId)
    if (backCover && backCover.length > 1) {
      result.conflicts.push(`${docLabel}: ${backCover.length} back-cover images (${backCover.map((id) => `#${id}`).join(', ')}); exactly one expected.`)
      continue
    }

    // gallery 推导的计划：四条多图路径的有序 media 序列 + 期望封底（gallery 无封底图则为 null）。
    const expected = new Map<string, number[]>()
    for (const target of multiImageTargets) expected.set(target, groups.get(target) ?? [])
    const expectedBackCover = backCover ? backCover[0] : null
    const existingPaths = existingTargets.get(parentId) ?? new Map<string, number[]>()
    const sameList = (left: number[], right: number[]) => left.length === right.length && left.every((value, index) => value === right[index])
    const fullyMigrated = [...expected.entries()].every(([path, mediaIds]) => sameList(existingPaths.get(path) ?? [], mediaIds))
      && (expectedBackCover === null
        ? backCoverValue === null || backCoverValue === undefined
        : Number(backCoverValue) === expectedBackCover)
    if (fullyMigrated) {
      result.skipped++
      continue
    }
    const untouched = existingPaths.size === 0 && (backCoverValue === null || backCoverValue === undefined)
    if (!untouched) {
      // 部分迁移或发散状态（含封底列已占用、或封底列恰为 gallery 中封底图但 section 未建）：写前停止。
      result.conflicts.push(
        `${docLabel}: divergent migration state; existing sections ${JSON.stringify(Object.fromEntries(existingPaths))} with back cover #${String(backCoverValue ?? null)}, but the gallery-derived plan expects ${JSON.stringify(Object.fromEntries(expected))} with back cover #${expectedBackCover}; manual review required.`,
      )
      continue
    }
    for (const target of multiImageTargets) {
      const mediaIds = groups.get(target) ?? []
      mediaIds.forEach((mediaId, index) => {
        result.inserts.push({ table: shape.relsTable, parentId, target, mediaId, order: index })
      })
      result.mapped += mediaIds.length
    }
    if (backCover) {
      result.backCovers.push({ table: shape.docTable, docId: parentId, mediaId: backCover[0] })
      result.mapped += 1
    }
  }
  return result
}

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  await atomically(db, async () => {
    const conflicts: string[] = []
    const updates: PendingUpdate[] = []
    const schemaOps: string[] = []
    const summaries: string[] = []

    // A18 preflight: every row of both live and draft locale tables before any ALTER TABLE or UPDATE.
    for (const shape of shapes) {
      const hasBackup = await hasColumn(db, shape.table, shape.backupColumn)
      const hasSearch = await hasColumn(db, shape.table, shape.searchColumn)
      if (!hasBackup) schemaOps.push(`ALTER TABLE "${shape.table}" ADD "${shape.backupColumn}" text;`)
      if (!hasSearch) schemaOps.push(`ALTER TABLE "${shape.table}" ADD "${shape.searchColumn}" text;`)

      const selectExtra = [
        hasBackup ? `"${shape.backupColumn}" AS backup` : 'NULL AS backup',
        hasSearch ? `"${shape.searchColumn}" AS search` : 'NULL AS search',
      ].join(', ')
      const rows = (await db.all(sql.raw(
        `SELECT id, _parent_id, _locale, "${shape.bodyColumn}" AS body, "${shape.summaryColumn}" AS summary, ${selectExtra} FROM "${shape.table}" ORDER BY id`,
      ))) as Row[]

      let summaryOnly = 0
      let containsSummary = 0
      let alreadyMarked = 0

      for (const row of rows) {
        const rowId = Number(row.id)
        const parentId = String(row._parent_id)
        const locale = String(row._locale)
        // 逐语种行处理：实际存在哪些语言行就处理哪些（生产 v1 草稿仅有 EN 行）。
        if (locale !== 'en' && locale !== 'zh') {
          conflicts.push(`${shape.label} row id=${rowId} parent=${parentId} locale=${locale}: unrecognized locale.`)
          continue
        }

        let originalBody: unknown = null
        if (row.body !== null && row.body !== undefined) {
          if (typeof row.body === 'string') {
            try {
              originalBody = JSON.parse(row.body)
            } catch {
              conflicts.push(`${shape.label} row id=${rowId} parent=${parentId} locale=${locale}: ${shape.bodyColumn} is not valid JSON.`)
              continue
            }
          } else {
            originalBody = row.body
          }
        }

        // Idempotent marker: rows carrying a backup were already migrated.
        if (row.backup !== null && row.backup !== undefined) {
          alreadyMarked++
          if (row.search === null || row.search === undefined) {
            updates.push({
              table: shape.table,
              id: rowId,
              sets: [`"${shape.searchColumn}" = ${sqlString(plainTextOfRichText(originalBody).trim())}`],
            })
          }
          continue
        }

        const summaryRaw = typeof row.summary === 'string' ? row.summary : ''
        if (!summaryRaw.trim()) {
          if (row.search === null || row.search === undefined) {
            updates.push({
              table: shape.table,
              id: rowId,
              sets: [`"${shape.searchColumn}" = ${sqlString(plainTextOfRichText(originalBody).trim())}`],
            })
          }
          continue
        }

        if (isBlankRichText(originalBody)) {
          summaryOnly++
          const nextBody = plainTextToRichText(summaryRaw)
          const backup = JSON.stringify({ originalBody: originalBody ?? null, rule: 'summary-only' })
          const search = plainTextOfRichText(nextBody).trim()
          updates.push({
            table: shape.table,
            id: rowId,
            sets: [
              `"${shape.bodyColumn}" = ${sqlString(JSON.stringify(nextBody))}`,
              `"${shape.backupColumn}" = ${sqlString(backup)}`,
              `"${shape.searchColumn}" = ${sqlString(search)}`,
            ],
          })
          continue
        }

        const bodyPlain = plainTextOfRichText(originalBody)
        if (normalizeWhitespace(bodyPlain).includes(normalizeWhitespace(summaryRaw))) {
          containsSummary++
          const backup = JSON.stringify({ originalBody, rule: 'body-contains-summary' })
          const search = bodyPlain.trim()
          updates.push({
            table: shape.table,
            id: rowId,
            sets: [
              `"${shape.backupColumn}" = ${sqlString(backup)}`,
              `"${shape.searchColumn}" = ${sqlString(search)}`,
            ],
          })
          continue
        }

        conflicts.push(`${shape.label} row id=${rowId} parent=${parentId} locale=${locale}: summary is not contained in existing body; manual review required.`)
      }

      summaries.push(
        `publication body merge precheck: ${rows.length} ${shape.label} rows, ${summaryOnly} summary-only, ${containsSummary} body-contains-summary, ${alreadyMarked} already marked.`,
      )
    }

    // A19 preflight: every gallery row of both live and draft rels tables before any INSERT.
    const mediaLocaleRows = (await db.all(sql.raw(
      'SELECT _parent_id AS media_id, _locale, gallery_section FROM media_locales',
    ))) as { media_id: number; _locale: string; gallery_section: unknown }[]
    const sectionsByMedia = new Map<number, { en?: string; zh?: string }>()
    for (const row of mediaLocaleRows) {
      const entry = sectionsByMedia.get(Number(row.media_id)) ?? {}
      if (row._locale === 'en' || row._locale === 'zh') {
        entry[row._locale] = typeof row.gallery_section === 'string' ? row.gallery_section : undefined
      }
      sectionsByMedia.set(Number(row.media_id), entry)
    }

    const galleryInserts: PendingInsert[] = []
    const galleryBackCovers: PendingBackCover[] = []
    for (const shape of relsShapes) {
      const rows = (await db.all(sql.raw(
        `SELECT id, parent_id, media_id, "order" FROM "${shape.relsTable}" WHERE path = 'gallery' AND media_id IS NOT NULL ORDER BY parent_id, "order", id`,
      ))) as { id: number; parent_id: number; media_id: number; order: number | null }[]
      const backCoverByDoc = new Map<number, unknown>()
      const docIds = [...new Set(rows.map((row) => Number(row.parent_id)))].join(', ')
      if (docIds) {
        const docs = (await db.all(sql.raw(
          `SELECT id, "${shape.docBackCoverColumn}" AS back_cover FROM "${shape.docTable}" WHERE id IN (${docIds})`,
        ))) as { id: number; back_cover: unknown }[]
        for (const doc of docs) backCoverByDoc.set(Number(doc.id), doc.back_cover)
      }
      const precheck = await precheckGallery(db, shape, rows.map((row) => ({
        relId: Number(row.id),
        parentId: Number(row.parent_id),
        mediaId: Number(row.media_id),
        order: row.order === null || row.order === undefined ? null : Number(row.order),
      })), sectionsByMedia, backCoverByDoc)
      conflicts.push(...precheck.conflicts)
      galleryInserts.push(...precheck.inserts)
      galleryBackCovers.push(...precheck.backCovers)
      summaries.push(
        `publication gallery precheck: ${rows.length} ${shape.label} rows across ${new Set(rows.map((row) => Number(row.parent_id))).size} parent(s), ${precheck.mapped} mapped, ${precheck.skipped} already migrated parent(s).`,
      )
    }

    if (conflicts.length > 0) {
      throw new Error(`publication gallery/body merge preflight stopped before any write (${conflicts.length} conflict(s)):\n${conflicts.join('\n')}`)
    }

    for (const line of summaries) payload.logger.info(line)
    for (const statement of schemaOps) await db.run(sql.raw(statement))
    for (const update of updates) {
      await db.run(sql.raw(`UPDATE "${update.table}" SET ${update.sets.join(', ')} WHERE id = ${update.id}`))
    }
    // 旧 gallery 关系行保留不动；新小标题区块为新增关系行，丢图风险为零。
    const insertsByStatement = new Map<string, { table: string; values: string[] }>()
    for (const insert of galleryInserts) {
      const key = `${insert.table}|${insert.parentId}|${insert.target}`
      const entry = insertsByStatement.get(key) ?? { table: insert.table, values: [] }
      entry.values.push(`(${insert.parentId}, ${sqlString(insert.target)}, ${insert.mediaId}, ${insert.order})`)
      insertsByStatement.set(key, entry)
    }
    for (const { table, values } of insertsByStatement.values()) {
      await db.run(sql.raw(
        `INSERT INTO "${table}" (parent_id, path, media_id, "order") VALUES ${values.join(', ')}`,
      ))
    }
    for (const backCover of galleryBackCovers) {
      const column = backCover.table === '_publications_v' ? 'version_back_cover_id' : 'back_cover_id'
      await db.run(sql.raw(`UPDATE "${backCover.table}" SET "${column}" = ${backCover.mediaId} WHERE id = ${backCover.docId}`))
    }
  })
}

export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  await atomically(db, async () => {
    for (const shape of shapes) {
      if (!(await hasColumn(db, shape.table, shape.backupColumn))) continue
      const found = (await db.all(sql.raw(
        `SELECT COUNT(*) AS total FROM "${shape.table}" WHERE "${shape.backupColumn}" IS NOT NULL`,
      ))) as { total: number }[]
      const total = Number(found[0]?.total ?? 0)
      if (total > 0) {
        throw new Error(
          `publication gallery/body merge cannot be rolled back by migrate:down (${total} ${shape.label} rows hold a body backup); restore the pre-migration snapshot instead.`,
        )
      }
    }
    // gallery 映射产生的新关系行与封底列同样是数据迁移：拒绝回滚，提示恢复迁移前快照。
    for (const shape of relsShapes) {
      const found = (await db.all(sql.raw(
        `SELECT COUNT(*) AS total FROM "${shape.relsTable}" WHERE path IN (${[...multiImageTargets, 'backCover'].map((target) => sqlString(target)).join(', ')})`,
      ))) as { total: number }[]
      const total = Number(found[0]?.total ?? 0)
      if (total > 0) {
        throw new Error(
          `publication gallery merge cannot be rolled back by migrate:down (${total} ${shape.label} rows hold migrated section images); restore the pre-migration snapshot instead.`,
        )
      }
      const covers = (await db.all(sql.raw(
        `SELECT COUNT(*) AS total FROM "${shape.docTable}" WHERE "${shape.docBackCoverColumn}" IS NOT NULL`,
      ))) as { total: number }[]
      const coverTotal = Number(covers[0]?.total ?? 0)
      if (coverTotal > 0) {
        throw new Error(
          `publication gallery merge cannot be rolled back by migrate:down (${coverTotal} ${shape.docTable} rows hold a migrated back cover); restore the pre-migration snapshot instead.`,
        )
      }
    }
    for (const shape of shapes) {
      if (await hasColumn(db, shape.table, shape.searchColumn)) {
        await db.run(sql.raw(`ALTER TABLE "${shape.table}" DROP COLUMN "${shape.searchColumn}";`))
      }
      if (await hasColumn(db, shape.table, shape.backupColumn)) {
        await db.run(sql.raw(`ALTER TABLE "${shape.table}" DROP COLUMN "${shape.backupColumn}";`))
      }
    }
    payload.logger.info('publication gallery/body merge rolled back: no row held a body backup, migrated section image, or back cover; the added columns were dropped.')
  })
}
