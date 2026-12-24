import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// Table names, and the text visitors see for each type of content.
const tables = {
  exhibitions: ['summary', 'body', 'venue', 'city', 'country', 'curators'],
  articles: ['summary', 'body', 'author', 'source'],
  publications: ['summary', 'body', 'authors', 'publisher', 'contents_text', 'bibliography'],
  biography_events: ['summary', 'body'],
}
const names = Object.keys(tables) as (keyof typeof tables)[]

// Rich text can be stored without any words in it.
function hasText(column: string, isRichText: boolean): string {
  if (!isRichText) return `TRIM(COALESCE(${column}, '')) <> ''`
  return `EXISTS (SELECT 1 FROM json_tree(CASE WHEN json_valid(${column}) THEN ${column} END) node WHERE (node.key = 'text' AND TRIM(node.value) <> '')
    OR (node.key = 'type' AND node.value NOT IN ('root', 'paragraph', 'heading', 'quote', 'list', 'listitem', 'link', 'autolink', 'text', 'linebreak', 'tab')))`
}

// The page used to show the text of the other language where an article had none of its own. Such
// a page would now hold only a title, so that language becomes a draft.
function hasOwnContent(table: string, locales: string, prefix: string, current = locales): string {
  if (table !== 'articles') return 'TRUE'
  const filled = (row: string) => `(${hasText(`${row}."${prefix}summary"`, false)} OR ${hasText(`${row}."${prefix}body"`, true)})`
  return `(${filled(current)} OR NOT EXISTS (SELECT 1 FROM ${locales} other
    WHERE other."_parent_id" = ${current}."_parent_id" AND other."_locale" <> ${current}."_locale" AND ${filled('other')}))`
}

// The status moves from each record to each of its languages, as it did for artworks. Columns are
// added and dropped in place, because rebuilding a table would delete the rows of its child tables.
export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  const run = (statement: string) => db.run(sql.raw(statement))
  for (const table of names) {
    const versions = `_${table}_v`
    await run(`ALTER TABLE ${table} ADD base_locale text;`)
    await run(`ALTER TABLE ${table} ADD published_once text;`)
    await run(`ALTER TABLE ${versions} ADD version_base_locale text;`)
    await run(`ALTER TABLE ${versions} ADD version_published_once text;`)
    await run(`ALTER TABLE ${table}_locales ADD _status text DEFAULT 'draft';`)
    await run(`ALTER TABLE ${versions}_locales ADD version__status text DEFAULT 'draft';`)

    // Publishing used to require both titles, so a published record is published in every language
    // that has one.
    await run(`UPDATE ${table}_locales SET _status = 'published' WHERE ${hasText('title', false)} AND ${hasOwnContent(table, `${table}_locales`, '')}
      AND EXISTS (SELECT 1 FROM ${table} a WHERE a.id = ${table}_locales._parent_id AND a._status = 'published');`)
    await run(`UPDATE ${versions}_locales SET version__status = 'published' WHERE ${hasText('version_title', false)} AND ${hasOwnContent(table, `${versions}_locales`, 'version_')}
      AND EXISTS (SELECT 1 FROM ${versions} v WHERE v.id = ${versions}_locales._parent_id AND v.version__status = 'published');`)
    // Their addresses are fixed from now on, also when a record has been taken down since.
    await run(`UPDATE ${table} SET published_once = 'en,zh' WHERE _status = 'published'
      OR EXISTS (SELECT 1 FROM ${versions} v WHERE v.parent_id = ${table}.id AND v.version__status = 'published');`)
    await run(`UPDATE ${versions} SET version_published_once = (SELECT a.published_once FROM ${table} a WHERE a.id = ${versions}.parent_id);`)
    // The archive is written in Chinese first. Editors can change this for each record.
    await run(`UPDATE ${table} SET base_locale = 'zh';`)
    await run(`UPDATE ${versions} SET version_base_locale = 'zh';`)

    const hidden = await db.all<{ slug: string; locale: string }>(sql.raw(`SELECT a.slug AS slug, l._locale AS locale FROM ${table} a
      JOIN ${table}_locales l ON l._parent_id = a.id WHERE a._status = 'published' AND l._status = 'draft' ORDER BY a.slug, l._locale;`))
    if (hidden.length) {
      payload.logger.warn(`${table} without text of their own in one language, now drafts in it: ${hidden.map(({ locale, slug }) => `${slug} (${locale})`).join(', ')}`)
    }
    // The Chinese page used to show the English text where the Chinese was empty. It no longer does.
    for (const column of tables[table]) {
      const gaps = await db.all<{ slug: string }>(sql.raw(`SELECT a.slug AS slug FROM ${table} a
        JOIN ${table}_locales en ON en._parent_id = a.id AND en._locale = 'en'
        JOIN ${table}_locales zh ON zh._parent_id = a.id AND zh._locale = 'zh'
        WHERE zh._status = 'published' AND ${hasText(`en."${column}"`, column === 'body')} AND ${column === 'body' ? 'zh.body IS NULL' : `NOT ${hasText(`zh."${column}"`, false)}`} ORDER BY a.slug;`))
      if (gaps.length) {
        payload.logger.warn(`${table} whose Chinese page showed the English ${column} and now shows none: ${gaps.map(({ slug }) => slug).join(', ')}`)
      }
    }

    await run(`DROP INDEX ${table}__status_idx;`)
    await run(`ALTER TABLE ${table} DROP COLUMN _status;`)
    await run(`DROP INDEX ${versions}_version_version__status_idx;`)
    await run(`ALTER TABLE ${versions} DROP COLUMN version__status;`)
    await run(`CREATE INDEX ${table}__status_idx ON ${table}_locales (_status, _locale);`)
    await run(`CREATE INDEX ${versions}_version_version__status_idx ON ${versions}_locales (version__status, _locale);`)
  }
}

// Published in both languages, or an article that the migration itself hid in one language because
// it had only a title there.
function wasPublic(table: string, records: string, prefix: string): string {
  const count = (condition: string) => `(SELECT COUNT(*) FROM ${records}_locales l WHERE l._parent_id = ${records}.id AND (${condition}))`
  const published = `l.${prefix}_status = 'published'`
  const hidden = `${hasText(`l.${prefix}title`, false)} AND NOT ${hasOwnContent(table, `${records}_locales`, prefix, 'l')}`
  return `${count(published)} = 2 OR (${records}.${prefix}published_once = 'en,zh' AND ${count(published)} = 1 AND ${count(`${published} OR (${hidden})`)} = 2)`
}

export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  const run = (statement: string) => db.run(sql.raw(statement))
  for (const table of names) {
    const versions = `_${table}_v`
    // The earlier version shows a published record in both languages, so one published in only one
    // becomes a draft instead of exposing the other.
    await run(`ALTER TABLE ${table} ADD _status text DEFAULT 'draft';`)
    await run(`ALTER TABLE ${versions} ADD version__status text DEFAULT 'draft';`)
    await run(`UPDATE ${table} SET _status = 'published' WHERE ${wasPublic(table, table, '')};`)
    await run(`UPDATE ${versions} SET version__status = 'published' WHERE ${wasPublic(table, versions, 'version_')};`)
    const single = await db.all<{ slug: string }>(sql.raw(`SELECT a.slug AS slug FROM ${table} a WHERE a._status = 'draft'
      AND EXISTS (SELECT 1 FROM ${table}_locales l WHERE l._parent_id = a.id AND l._status = 'published') ORDER BY a.slug;`))
    if (single.length) {
      payload.logger.warn(`${table} published in one language only, now drafts: ${single.map(({ slug }) => slug).join(', ')}`)
    }
    await run(`DELETE FROM translation_reviews WHERE entry LIKE '${table === 'biography_events' ? 'biographyEvents' : table}:%';`)
    await run(`DROP INDEX ${table}__status_idx;`)
    await run(`ALTER TABLE ${table}_locales DROP COLUMN _status;`)
    await run(`DROP INDEX ${versions}_version_version__status_idx;`)
    await run(`ALTER TABLE ${versions}_locales DROP COLUMN version__status;`)
    await run(`CREATE INDEX ${table}__status_idx ON ${table} (_status);`)
    await run(`CREATE INDEX ${versions}_version_version__status_idx ON ${versions} (version__status);`)
    await run(`ALTER TABLE ${table} DROP COLUMN base_locale;`)
    await run(`ALTER TABLE ${table} DROP COLUMN published_once;`)
    await run(`ALTER TABLE ${versions} DROP COLUMN version_base_locale;`)
    await run(`ALTER TABLE ${versions} DROP COLUMN version_published_once;`)
  }
}
