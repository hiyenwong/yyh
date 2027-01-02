import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// 生平事件摘要（无正文无摘要时为标题，DC-007）并入正文 + 新增「类型」与搜索文字列（后台反馈 A21/A22，HIY-65；规则与第 19 号 article body merge 同源）：
//   - biography_events: type（存量一律 'biography'，列默认值即总监定案）、body_backup
//   - biography_events_locales: body 并入 summary（摘要段在前接原正文，开头一致不重复）；
//     某语言既无正文内容也无摘要时以标题成文；search_text 取并入后正文的纯文字
//   - _biography_events_v / _biography_events_v_locales: 历史草稿同样处理（version_type / version_body_backup）
// 纪律（DC-003 新旧并存；DC-012 本批不删任何旧栏）：只增列、单事务、先全记录与历史草稿预检、
// 原正文写入 body_backup、原 summary 原样保留。类型列带默认值 'biography'，存量行由 SQLite 回填。
// 回退＝整体快照恢复：有数据时 migrate:down 拒绝；无数据时 down 只删新增列。
//
// 本文件自包含，不引用 src/lib 运行时代码——迁移是冻结的历史，应用代码的后续修改不能改变它
// （src/lib/content/body-merge.ts 是同规则的实现版本，两处行为一致）。
//
// 与 media 署名迁移同款执行环境：Payload 不包事务、单连接，故自行 BEGIN IMMEDIATE 并设 busy_timeout，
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
  const found = (await db.all(sql.raw(
    `SELECT COUNT(*) AS total FROM pragma_table_info('${table}') WHERE name = '${name}'`,
  ))) as { total: number }[]
  return Number(found[0]?.total ?? 0) > 0
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

// --- 冻结的摘要并入正文规则实现（与 src/lib/content/body-merge.ts 一致） ---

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

// 正文里一点内容都没有：只有空白文字与换行。插图等其他节点算内容，不会被摘要或标题顶掉。
function hasNoContent(body: unknown): boolean {
  const empty = (node: unknown): boolean => {
    const children = nodeKey(node, 'children')
    if (Array.isArray(children)) return children.every(empty)
    return ['text', 'linebreak', 'tab'].includes(String(nodeKey(node, 'type'))) && !String(nodeKey(node, 'text') ?? '').trim()
  }
  const root = nodeKey(body, 'root')
  return !root || empty(root)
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
  if (hasNoContent(body)) return plainTextToRichText(summaryText)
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

// 一张内容表 + 它的 locales 表：列名带 prefix（'' 或 'version_'）。
interface Shape {
  label: string
  table: string
  locales: string
  typeColumn: string
  backupColumn: string
  bodyColumn: string
  summaryColumn: string
  titleColumn: string
  searchColumn: string
}

const shapes: Shape[] = [
  { label: 'biography events', table: 'biography_events', locales: 'biography_events_locales', typeColumn: 'type', backupColumn: 'body_backup', bodyColumn: 'body', summaryColumn: 'summary', titleColumn: 'title', searchColumn: 'search_text' },
  { label: 'biography event versions', table: '_biography_events_v', locales: '_biography_events_v_locales', typeColumn: 'version_type', backupColumn: 'version_body_backup', bodyColumn: 'version_body', summaryColumn: 'version_summary', titleColumn: 'version_title', searchColumn: 'version_search_text' },
]

interface RecordUpdate {
  backupStatement?: string
  statements: string[]
}

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  await atomically(db, async () => {
    const conflicts: string[] = []
    const recordUpdates: RecordUpdate[] = []
    const schemaOps: string[] = []
    const summaries: string[] = []

    // 先结构：新旧列并存一个版本；类型列默认值 'biography' 即「存量记录全部归为 biography」。
    for (const shape of shapes) {
      if (!(await hasColumn(db, shape.table, shape.typeColumn))) {
        schemaOps.push(`ALTER TABLE "${shape.table}" ADD "${shape.typeColumn}" text DEFAULT 'biography';`)
      }
      if (!(await hasColumn(db, shape.table, shape.backupColumn))) {
        schemaOps.push(`ALTER TABLE "${shape.table}" ADD "${shape.backupColumn}" text;`)
      }
      if (!(await hasColumn(db, shape.locales, shape.searchColumn))) {
        schemaOps.push(`ALTER TABLE "${shape.locales}" ADD "${shape.searchColumn}" text;`)
      }
    }

    // 再数据：两态（live + 历史草稿）逐语言预检，全部通过才动手；遇损坏 JSON 或未知语言即在
    // ALTER TABLE / UPDATE 之前抛错回滚（fail-closed），不按现网数据写死任何例外。
    for (const shape of shapes) {
      const hasBackup = await hasColumn(db, shape.table, shape.backupColumn)
      const selectBackup = hasBackup ? `"${shape.backupColumn}" AS backup` : 'NULL AS backup'
      const records = (await db.all(sql.raw(
        `SELECT id, ${selectBackup} FROM "${shape.table}" ORDER BY id`,
      ))) as Row[]

      let withSummary = 0
      let withTitle = 0
      let wouldMerge = 0
      let alreadyMarked = 0

      for (const record of records) {
        const recordId = Number(record.id)
        if (record.backup !== null && record.backup !== undefined) {
          alreadyMarked++
          continue
        }
        const locales = (await db.all(sql.raw(
          `SELECT _locale, "${shape.bodyColumn}" AS body, "${shape.summaryColumn}" AS summary, "${shape.titleColumn}" AS title FROM "${shape.locales}" WHERE _parent_id = ${recordId}`,
        ))) as Row[]

        const backup: Record<string, unknown> = {}
        const bodies: string[] = []
        const searches: string[] = []
        for (const locale of locales) {
          const language = String(locale._locale)
          if (language !== 'en' && language !== 'zh') {
            conflicts.push(`${shape.label} row id=${recordId} locale=${language}: unrecognized locale.`)
            continue
          }
          let original: unknown = null
          if (locale.body !== null && locale.body !== undefined) {
            if (typeof locale.body === 'string') {
              try {
                original = JSON.parse(locale.body)
              } catch {
                conflicts.push(`${shape.label} row id=${recordId} locale=${language}: ${shape.bodyColumn} is not valid JSON.`)
                continue
              }
            } else {
              original = locale.body
            }
          }
          backup[language] = original ?? null
          const summary = typeof locale.summary === 'string' ? locale.summary : ''
          if (summary.trim()) withSummary++
          let merged = mergeSummaryIntoBody(summary, original)
          const title = typeof locale.title === 'string' ? locale.title : ''
          if (title.trim() && hasNoContent(merged)) {
            merged = plainTextToRichText(title)
            withTitle++
          }
          const where = `WHERE _parent_id = ${recordId} AND _locale = ${sqlString(language)}`
          if (merged !== original) {
            bodies.push(`UPDATE "${shape.locales}" SET "${shape.bodyColumn}" = ${sqlString(JSON.stringify(merged))} ${where}`)
          }
          searches.push(`UPDATE "${shape.locales}" SET "${shape.searchColumn}" = ${sqlString(plainTextOfRichText(merged).trim())} ${where}`)
        }
        if (conflicts.length) continue
        if (bodies.length) wouldMerge++
        recordUpdates.push({
          backupStatement: bodies.length
            ? `UPDATE "${shape.table}" SET "${shape.backupColumn}" = ${sqlString(JSON.stringify(backup))} WHERE id = ${recordId}`
            : undefined,
          statements: [...bodies, ...searches],
        })
      }

      summaries.push(
        `biography body merge precheck: ${records.length} ${shape.label} rows, ${withSummary} locale rows with a summary, ${withTitle} locale rows take their title, ${wouldMerge} records would merge, ${alreadyMarked} already marked.`,
      )
    }

    if (conflicts.length > 0) {
      throw new Error(`biography body merge preflight stopped before any write (${conflicts.length} conflict(s)):\n${conflicts.join('\n')}`)
    }

    for (const line of summaries) payload.logger.info(line)
    for (const statement of schemaOps) await db.run(sql.raw(statement))
    for (const { statements, backupStatement } of recordUpdates) {
      for (const statement of statements) await db.run(sql.raw(statement))
      if (backupStatement) await db.run(sql.raw(backupStatement))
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
          `biography body merge cannot be rolled back by migrate:down (${total} ${shape.label} rows hold a body backup); restore the pre-migration snapshot instead.`,
        )
      }
    }
    for (const shape of shapes) {
      if (await hasColumn(db, shape.table, shape.backupColumn)) {
        await db.run(sql.raw(`ALTER TABLE "${shape.table}" DROP COLUMN "${shape.backupColumn}";`))
      }
      if (await hasColumn(db, shape.table, shape.typeColumn)) {
        await db.run(sql.raw(`ALTER TABLE "${shape.table}" DROP COLUMN "${shape.typeColumn}";`))
      }
      if (await hasColumn(db, shape.locales, shape.searchColumn)) {
        await db.run(sql.raw(`ALTER TABLE "${shape.locales}" DROP COLUMN "${shape.searchColumn}";`))
      }
    }
    payload.logger.info('biography body merge rolled back: no row held a body backup; the added columns were dropped.')
  })
}
