import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// 文章摘要并入正文（后台反馈 A16；HIY-62 DC-003 补充裁决 2 同款规则）。摘要段在前接原正文，
// 摘要与正文开头段落去空白后一致的不重复放入。纪律：只增列、单事务、先全记录与历史草稿预检、
// 原正文写入 body_backup、原 summary 原样保留、search_text 由正文纯文字回填供搜索。
// 回退＝整体快照恢复：有数据时 migrate:down 拒绝；从历史回退批次排除（down 只清空空库的新列）。
//
// 本文件自包含，不引用 src/lib 的合并 helper——迁移是冻结的历史，应用代码的后续修改不能改变它
// （src/lib/content/body-merge.ts 是同规则的实现版本，两处行为一致）。
//
// 与媒体署名迁移同款执行环境：Payload 不包事务、单连接，故自行 BEGIN IMMEDIATE 并设 busy_timeout，
// 整批语句成为一个原子单元，崩溃即整体回滚，可整体重跑（已处理的记录带 body_backup 标记）。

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
  const found = (await db.all(sql.raw(`SELECT COUNT(*) AS total FROM pragma_table_info('${table}') WHERE name = '${name}'`))) as { total: number }[]
  return found[0]?.total > 0
}

// --- 摘要并入正文的规则实现（与 src/lib/content/body-merge.ts 一致，冻结于此） ---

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

function isBlankRichText(value: unknown): boolean {
  const root = nodeKey(value, 'root')
  if (!root) return true
  const emptyNode = (node: unknown): boolean => {
    if (!isNode(node)) return true
    if (typeof node.text === 'string') return !node.text.trim()
    const children = nodeKey(node, 'children')
    return Array.isArray(children) ? children.every(emptyNode) : true
  }
  return emptyNode(root)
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

const stripped = (text: string): string => text.replace(/\s+/g, '')

// 返回原 body 引用即“无需合并”；新对象即“已并入摘要”。
function mergeSummaryIntoBody(summary: unknown, body: unknown): unknown {
  const summaryText = typeof summary === 'string' ? summary : ''
  if (!summaryText.trim()) return body
  if (isBlankRichText(body)) return plainTextToRichText(summaryText)
  const summaryLines = summaryText.split(/\r\n|\r|\n/).filter((line) => line.trim())
  const bodyLines = plainTextOfRichText(body).split('\n')
  const sameOpening = summaryLines.length > 0 && summaryLines.length <= bodyLines.length
    && summaryLines.every((line, index) => stripped(line) === stripped(bodyLines[index]))
  if (sameOpening) return body
  const summaryRoot = plainTextToRichText(summaryText) as { root: LexicalNode }
  const bodyRoot = body as { root: LexicalNode }
  return {
    ...bodyRoot,
    root: { ...bodyRoot.root, children: [...(summaryRoot.root.children as unknown[]), ...(bodyRoot.root.children as unknown[])] },
  }
}

// --- 迁移主体 ---

// 一张内容表 + 它的 locales 表与 versions 表：列名带 prefix（'' 或 'version_'）。
interface Shape {
  label: string
  table: string
  locales: string
  searchColumn: string
  backupColumn: string
  bodyColumn: string
  summaryColumn: string
  statusColumn: string
}

const shapes: Shape[] = [
  { label: 'articles', table: 'articles', locales: 'articles_locales', searchColumn: 'search_text', backupColumn: 'body_backup', bodyColumn: 'body', summaryColumn: 'summary', statusColumn: '_status' },
  { label: 'article versions', table: '_articles_v', locales: '_articles_v_locales', searchColumn: 'version_search_text', backupColumn: 'version_body_backup', bodyColumn: 'version_body', summaryColumn: 'version_summary', statusColumn: 'version__status' },
]

function parseJsonColumn(value: unknown, shape: Shape, id: unknown, locale: unknown): unknown {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${shape.label} ${String(id)} (${String(locale)}): ${shape.bodyColumn} is not valid JSON; nothing was changed, restore from backup instead.`)
  }
}

// 一条记录（内容行或历史草稿行）的合并结果与落库语句。
async function mergeRecord(db: Db, shape: Shape, record: Row): Promise<{ merged: boolean; summaryRows: number }> {
  const locales = await db.all(sql.raw(
    `SELECT _locale, ${shape.bodyColumn} AS body, ${shape.summaryColumn} AS summary, ${shape.statusColumn} AS status FROM ${shape.locales} WHERE _parent_id = ${Number(record.id)}`,
  )) as Row[]
  let merged = false
  let summaryRows = 0
  const backup: Record<string, unknown> = {}
  const hasPublished = shape.table === 'articles' && locales.some((locale) => locale.status === 'published')
  const plains: string[] = []
  for (const locale of locales) {
    const language = String(locale._locale)
    const original = parseJsonColumn(locale.body, shape, record.id, language)
    const summary = typeof locale.summary === 'string' ? locale.summary : ''
    if (summary.trim()) summaryRows++
    backup[language] = original ?? null
    const result = mergeSummaryIntoBody(summary, original)
    if (!hasPublished || locale.status === 'published') plains.push(plainTextOfRichText(result).trim())
    if (result !== original) {
      await db.run(sql.raw(`UPDATE ${shape.locales} SET ${shape.bodyColumn} = ${sqlString(JSON.stringify(result))} WHERE _parent_id = ${Number(record.id)} AND _locale = ${sqlString(language)}`))
      merged = true
    }
  }
  if (merged) {
    await db.run(sql.raw(`UPDATE ${shape.table} SET ${shape.backupColumn} = ${sqlString(JSON.stringify(backup))} WHERE id = ${Number(record.id)}`))
  }
  // 搜索文字回填：只补 NULL，hook 维护的新值不覆盖。
  if (record[shape.searchColumn] === null || record[shape.searchColumn] === undefined) {
    await db.run(sql.raw(`UPDATE ${shape.table} SET ${shape.searchColumn} = ${sqlString(plains.filter(Boolean).join('\n'))} WHERE id = ${Number(record.id)}`))
  }
  return { merged, summaryRows }
}

// SQLite 字符串字面量（值来自库内 JSON，按单引号转义）。
function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  await atomically(db, async () => {
    for (const shape of shapes) {
      if (!(await hasColumn(db, shape.table, shape.searchColumn))) await db.run(sql.raw(`ALTER TABLE ${shape.table} ADD ${shape.searchColumn} text;`))
      if (!(await hasColumn(db, shape.table, shape.backupColumn))) await db.run(sql.raw(`ALTER TABLE ${shape.table} ADD ${shape.backupColumn} text;`))
    }

    // 预检：全记录与历史草稿各有多少、多少会真正合并，先报数再动手。
    for (const shape of shapes) {
      const records = await db.all(sql.raw(`SELECT id, ${shape.searchColumn}, ${shape.backupColumn} FROM ${shape.table}`)) as Row[]
      let withSummary = 0
      let wouldMerge = 0
      for (const record of records) {
        if (record[shape.backupColumn] !== null && record[shape.backupColumn] !== undefined) continue
        const locales = await db.all(sql.raw(
          `SELECT _locale, ${shape.bodyColumn} AS body, ${shape.summaryColumn} AS summary FROM ${shape.locales} WHERE _parent_id = ${Number(record.id)}`,
        )) as Row[]
        const summaryRows = locales.filter((locale) => typeof locale.summary === 'string' && locale.summary.trim()).length
        if (!summaryRows) continue
        withSummary++
        if (locales.some((locale) => {
          const original = parseJsonColumn(locale.body, shape, record.id, locale._locale)
          return mergeSummaryIntoBody(typeof locale.summary === 'string' ? locale.summary : '', original) !== original
        })) wouldMerge++
      }
      payload.logger.info(`article body merge precheck: ${records.length} ${shape.label} rows, ${withSummary} with a summary, ${wouldMerge} would change.`)
    }

    for (const shape of shapes) {
      const records = await db.all(sql.raw(`SELECT id, ${shape.searchColumn}, ${shape.backupColumn} FROM ${shape.table}`)) as Row[]
      for (const record of records) {
        // 已处理的记录（中断前成功提交过）整体跳过：摘要列保留，重复并入会翻倍。
        if (record[shape.backupColumn] !== null && record[shape.backupColumn] !== undefined) continue
        await mergeRecord(db, shape, record)
      }
    }
  })
}

export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  await atomically(db, async () => {
    // 回退＝整体快照恢复。任何记录并过摘要，down 就拒绝，不猜怎么拆。
    for (const shape of shapes) {
      if (!(await hasColumn(db, shape.table, shape.backupColumn))) continue
      const merged = (await db.all(sql.raw(`SELECT COUNT(*) AS total FROM ${shape.table} WHERE ${shape.backupColumn} IS NOT NULL`))) as { total: number }[]
      if (merged[0]?.total) {
        throw new Error(`article body merge cannot be rolled back by migrate:down (${merged[0].total} ${shape.label} rows hold a body backup); restore the pre-migration snapshot instead.`)
      }
    }
    for (const shape of shapes) {
      if (await hasColumn(db, shape.table, shape.searchColumn)) await db.run(sql.raw(`ALTER TABLE ${shape.table} DROP COLUMN ${shape.searchColumn};`))
      if (await hasColumn(db, shape.table, shape.backupColumn)) await db.run(sql.raw(`ALTER TABLE ${shape.table} DROP COLUMN ${shape.backupColumn};`))
    }
    payload.logger.info('article body merge rolled back: no row held a body backup; the added columns were dropped.')
  })
}
