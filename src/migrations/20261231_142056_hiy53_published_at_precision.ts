import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// HIY-53 日期精度（articles & publications）：只增 4 列、不回填（旧记录精度保持 NULL，按完整日期 day 对待）。
//   - articles.published_at_precision
//   - _articles_v.version_published_at_precision
//   - publications.published_at_precision
//   - _publications_v.version_published_at_precision
//
// ⚠️ 回退警告（HARD REQ §7.8）：回退迁移会丢弃精度列，只知道年份的记录会重新显示为 1 月 1 日，
// 只知道年月的记录会重新显示为当月 1 日。执行 migrate:down 之前，必须先导出所有
// published_at_precision / version_published_at_precision 非空的记录（或做好整库备份）。
// 有任何非空精度数据时，down() 会拒绝执行并提示先导出/恢复迁移前快照；仅当 4 张表均无非空精度值时才删列。
//
// 本文件自包含，不引用 src/lib 运行时代码；Payload 不包事务且单连接，故自行设 busy_timeout + BEGIN IMMEDIATE。

type Db = MigrateUpArgs['db']

const busyMilliseconds = 10_000

const targets = [
  { label: 'articles', table: 'articles', column: 'published_at_precision' },
  { label: 'article versions', table: '_articles_v', column: 'version_published_at_precision' },
  { label: 'publications', table: 'publications', column: 'published_at_precision' },
  { label: 'publication versions', table: '_publications_v', column: 'version_published_at_precision' },
] as const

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

async function hasColumn(db: Db, table: string, column: string): Promise<boolean> {
  const found = (await db.all(sql.raw(
    `SELECT COUNT(*) AS total FROM pragma_table_info('${table}') WHERE name = '${column}'`,
  ))) as { total: number }[]
  return (found[0]?.total ?? 0) > 0
}

async function countRows(db: Db, query: string): Promise<number> {
  const found = (await db.all(sql.raw(query))) as { total: number }[]
  return Number(found[0]?.total ?? 0)
}

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  await atomically(db, async () => {
    for (const target of targets) {
      const total = await countRows(db, `SELECT COUNT(*) AS total FROM "${target.table}"`)
      const alreadyHasColumn = await hasColumn(db, target.table, target.column)
      const withPrecision = alreadyHasColumn
        ? await countRows(db, `SELECT COUNT(*) AS total FROM "${target.table}" WHERE "${target.column}" IS NOT NULL`)
        : 0
      payload.logger.info(
        `hiy53 date precision precheck: ${total} ${target.label} rows, ${withPrecision} already have precision.`,
      )
      if (!alreadyHasColumn) {
        await db.run(sql.raw(`ALTER TABLE "${target.table}" ADD "${target.column}" text;`))
      }
    }
  })
}

export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  await atomically(db, async () => {
    // HARD REQ §7.8: Rolling back drops precision and reverts year-only dates to Jan 1.
    // Refuse rollback whenever any row holds non-null precision; export those records or restore snapshot first.
    for (const target of targets) {
      if (!(await hasColumn(db, target.table, target.column))) continue
      const populated = await countRows(
        db,
        `SELECT COUNT(*) AS total FROM "${target.table}" WHERE "${target.column}" IS NOT NULL`,
      )
      if (populated > 0) {
        throw new Error(
          `hiy53 date precision cannot be rolled back by migrate:down (${populated} ${target.label} rows hold a non-null ${target.column}); export precision records and restore the pre-migration snapshot instead.`,
        )
      }
    }
    for (const target of targets) {
      if (await hasColumn(db, target.table, target.column)) {
        await db.run(sql.raw(`ALTER TABLE "${target.table}" DROP COLUMN "${target.column}";`))
      }
    }
    payload.logger.info(
      'hiy53 date precision rolled back: no row held a non-null precision; the 4 added columns were dropped.',
    )
  })
}
