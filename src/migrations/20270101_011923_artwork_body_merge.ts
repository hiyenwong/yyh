import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// 作品摘要并入正文（后台反馈 A08，HIY-61）：
//   - artworks_locales: body_backup, search_text
//   - _artworks_v_locales: version_body_backup, version_search_text
//
// 本文件自包含（不引用 src/lib 运行时代码），单连接自行设 busy_timeout + BEGIN IMMEDIATE。
// 双态（live artworks_locales + draft _artworks_v_locales）逐语言预检，遇任何冲突或损坏 JSON
// 在 ALTER TABLE / UPDATE 之前即抛错回滚（fail-closed）：
//   - 已有 backup 标记：视为已迁移，跳过正文与备份改写（仅在 search_text 为 NULL 时回填纯文字）
//   - 无摘要（!summary.trim()）：保留原正文与 backup=NULL，仅在 search_text 为 NULL 时回填纯文字
//   - 仅摘要（body 为空，非文字节点如 upload/relationship 视为非空）：summary 转富文本写入 body，备份原 body，写 search_text
//   - body 已包含 summary（去空白包含）：保留原 body，备份原 body，写 search_text
//   - 冲突（summary 非空且 body 非空但不包含 summary）：写入前停止并报人工核对
// 不修改 summary、_status、version__status 或任何其他列。
// 回退保护：任一表存在非空 backup 时 down() 拒绝执行并提示恢复迁移前快照。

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
// upload / relationship / horizontalrule 等非文字节点不算空白，避免误覆盖含图无文的作品简介。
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

// --- 迁移主体 ---

interface Shape {
  label: string
  table: string
  bodyColumn: string
  summaryColumn: string
  backupColumn: string
  searchColumn: string
}

const shapes: readonly Shape[] = [
  { label: 'artworks_locales', table: 'artworks_locales', bodyColumn: 'body', summaryColumn: 'summary', backupColumn: 'body_backup', searchColumn: 'search_text' },
  { label: '_artworks_v_locales', table: '_artworks_v_locales', bodyColumn: 'version_body', summaryColumn: 'version_summary', backupColumn: 'version_body_backup', searchColumn: 'version_search_text' },
]

interface PendingUpdate {
  table: string
  id: number
  sets: string[]
}

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  await atomically(db, async () => {
    const conflicts: string[] = []
    const updates: PendingUpdate[] = []
    const schemaOps: string[] = []
    const summaries: string[] = []

    // Preflight every row of both live and draft locale tables before any ALTER TABLE or UPDATE.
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
        `artwork body merge precheck: ${rows.length} ${shape.label} rows, ${summaryOnly} summary-only, ${containsSummary} body-contains-summary, ${alreadyMarked} already marked.`,
      )
    }

    if (conflicts.length > 0) {
      throw new Error(`artwork body merge preflight stopped before any write (${conflicts.length} conflict(s)):\n${conflicts.join('\n')}`)
    }

    for (const line of summaries) payload.logger.info(line)
    for (const statement of schemaOps) await db.run(sql.raw(statement))
    for (const update of updates) {
      await db.run(sql.raw(`UPDATE "${update.table}" SET ${update.sets.join(', ')} WHERE id = ${update.id}`))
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
          `artwork body merge cannot be rolled back by migrate:down (${total} ${shape.label} rows hold a body backup); restore the pre-migration snapshot instead.`,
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
    payload.logger.info('artwork body merge rolled back: no row held a body backup; the added columns were dropped.')
  })
}
