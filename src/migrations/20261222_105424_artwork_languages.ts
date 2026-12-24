import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// The status of an artwork moves from the artwork to each of its languages. Columns are added and
// dropped in place, because rebuilding a table would delete the rows of its child tables.
export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`translation_reviews\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`entry\` text NOT NULL,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`translation_reviews_entry_idx\` ON \`translation_reviews\` (\`entry\`);`)
  await db.run(sql`CREATE INDEX \`translation_reviews_updated_at_idx\` ON \`translation_reviews\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`translation_reviews_created_at_idx\` ON \`translation_reviews\` (\`created_at\`);`)
  await db.run(sql`ALTER TABLE \`artworks\` ADD \`base_locale\` text;`)
  await db.run(sql`ALTER TABLE \`artworks\` ADD \`published_once\` text;`)
  await db.run(sql`ALTER TABLE \`_artworks_v\` ADD \`version_base_locale\` text;`)
  await db.run(sql`ALTER TABLE \`_artworks_v\` ADD \`version_published_once\` text;`)
  await db.run(sql`ALTER TABLE \`artworks_locales\` ADD \`_status\` text DEFAULT 'draft';`)
  await db.run(sql`ALTER TABLE \`_artworks_v_locales\` ADD \`version__status\` text DEFAULT 'draft';`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`translation_reviews_id\` integer REFERENCES translation_reviews(id);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_translation_reviews_id_idx\` ON \`payload_locked_documents_rels\` (\`translation_reviews_id\`);`)

  // Publishing used to require both titles, so a published artwork is published in every language
  // that has one.
  await db.run(sql`UPDATE \`artworks_locales\` SET "_status" = 'published' WHERE TRIM(COALESCE("title", '')) <> ''
    AND EXISTS (SELECT 1 FROM \`artworks\` a WHERE a."id" = \`artworks_locales\`."_parent_id" AND a."_status" = 'published');`)
  await db.run(sql`UPDATE \`_artworks_v_locales\` SET "version__status" = 'published' WHERE TRIM(COALESCE("version_title", '')) <> ''
    AND EXISTS (SELECT 1 FROM \`_artworks_v\` v WHERE v."id" = \`_artworks_v_locales\`."_parent_id" AND v."version__status" = 'published');`)
  // Their addresses are fixed from now on, also when an artwork has been taken down since.
  await db.run(sql`UPDATE \`artworks\` SET "published_once" = 'en,zh' WHERE "_status" = 'published'
    OR EXISTS (SELECT 1 FROM \`_artworks_v\` v WHERE v."parent_id" = \`artworks\`."id" AND v."version__status" = 'published');`)
  await db.run(sql`UPDATE \`_artworks_v\` SET "version_published_once" = (SELECT a."published_once" FROM \`artworks\` a WHERE a."id" = \`_artworks_v\`."parent_id");`)
  // The archive is written in Chinese first. Editors can change this for each artwork.
  await db.run(sql`UPDATE \`artworks\` SET "base_locale" = 'zh';`)
  await db.run(sql`UPDATE \`_artworks_v\` SET "version_base_locale" = 'zh';`)

  // The Chinese page used to show the English text where the Chinese was empty. It no longer does.
  const gaps = await db.all<{ slug: string }>(sql`SELECT a."slug" AS "slug" FROM \`artworks\` a
    JOIN \`artworks_locales\` en ON en."_parent_id" = a."id" AND en."_locale" = 'en'
    LEFT JOIN \`artworks_locales\` zh ON zh."_parent_id" = a."id" AND zh."_locale" = 'zh'
    WHERE a."_status" = 'published' AND TRIM(COALESCE(en."summary", '')) <> '' AND TRIM(COALESCE(zh."summary", '')) = '';`)
  if (gaps.length) {
    payload.logger.warn(`Artworks whose Chinese page showed the English summary and now shows none: ${gaps.map(({ slug }) => slug).join(', ')}`)
  }
  // Rich text can be stored without any words in it. Only a missing Chinese body borrowed the English one.
  const bodyGaps = await db.all<{ slug: string }>(sql`SELECT a."slug" AS "slug" FROM \`artworks\` a
    JOIN \`artworks_locales\` en ON en."_parent_id" = a."id" AND en."_locale" = 'en'
    LEFT JOIN \`artworks_locales\` zh ON zh."_parent_id" = a."id" AND zh."_locale" = 'zh'
    WHERE a."_status" = 'published' AND zh."body" IS NULL
    AND EXISTS (SELECT 1 FROM json_tree(CASE WHEN json_valid(en."body") THEN en."body" END) node WHERE (node.key = 'text' AND TRIM(node.value) <> '')
      OR (node.key = 'type' AND node.value NOT IN ('root', 'paragraph', 'heading', 'quote', 'list', 'listitem', 'link', 'autolink', 'text', 'linebreak', 'tab')));`)
  if (bodyGaps.length) {
    payload.logger.warn(`Artworks whose Chinese page showed the English body and now shows none: ${bodyGaps.map(({ slug }) => slug).join(', ')}`)
  }

  await db.run(sql`DROP INDEX \`artworks__status_idx\`;`)
  await db.run(sql`ALTER TABLE \`artworks\` DROP COLUMN \`_status\`;`)
  await db.run(sql`DROP INDEX \`_artworks_v_version_version__status_idx\`;`)
  await db.run(sql`ALTER TABLE \`_artworks_v\` DROP COLUMN \`version__status\`;`)
  await db.run(sql`CREATE INDEX \`artworks__status_idx\` ON \`artworks_locales\` (\`_status\`,\`_locale\`);`)
  await db.run(sql`CREATE INDEX \`_artworks_v_version_version__status_idx\` ON \`_artworks_v_locales\` (\`version__status\`,\`_locale\`);`)
}

export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  // The earlier version shows a published artwork in both languages, so an artwork published in
  // only one becomes a draft instead of exposing the other.
  await db.run(sql`ALTER TABLE \`artworks\` ADD \`_status\` text DEFAULT 'draft';`)
  await db.run(sql`ALTER TABLE \`_artworks_v\` ADD \`version__status\` text DEFAULT 'draft';`)
  await db.run(sql`UPDATE \`artworks\` SET "_status" = 'published' WHERE (SELECT COUNT(*) FROM \`artworks_locales\` l
    WHERE l."_parent_id" = \`artworks\`."id" AND l."_status" = 'published') = 2;`)
  await db.run(sql`UPDATE \`_artworks_v\` SET "version__status" = 'published' WHERE (SELECT COUNT(*) FROM \`_artworks_v_locales\` l
    WHERE l."_parent_id" = \`_artworks_v\`."id" AND l."version__status" = 'published') = 2;`)
  const single = await db.all<{ slug: string }>(sql`SELECT a."slug" AS "slug" FROM \`artworks\` a WHERE a."_status" = 'draft'
    AND EXISTS (SELECT 1 FROM \`artworks_locales\` l WHERE l."_parent_id" = a."id" AND l."_status" = 'published');`)
  if (single.length) {
    payload.logger.warn(`Artworks published in one language only, now drafts: ${single.map(({ slug }) => slug).join(', ')}`)
  }
  await db.run(sql`DROP INDEX \`artworks__status_idx\`;`)
  await db.run(sql`ALTER TABLE \`artworks_locales\` DROP COLUMN \`_status\`;`)
  await db.run(sql`DROP INDEX \`_artworks_v_version_version__status_idx\`;`)
  await db.run(sql`ALTER TABLE \`_artworks_v_locales\` DROP COLUMN \`version__status\`;`)
  await db.run(sql`CREATE INDEX \`artworks__status_idx\` ON \`artworks\` (\`_status\`);`)
  await db.run(sql`CREATE INDEX \`_artworks_v_version_version__status_idx\` ON \`_artworks_v\` (\`version__status\`);`)
  await db.run(sql`ALTER TABLE \`artworks\` DROP COLUMN \`base_locale\`;`)
  await db.run(sql`ALTER TABLE \`artworks\` DROP COLUMN \`published_once\`;`)
  await db.run(sql`ALTER TABLE \`_artworks_v\` DROP COLUMN \`version_base_locale\`;`)
  await db.run(sql`ALTER TABLE \`_artworks_v\` DROP COLUMN \`version_published_once\`;`)
  await db.run(sql`DROP INDEX \`payload_locked_documents_rels_translation_reviews_id_idx\`;`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` DROP COLUMN \`translation_reviews_id\`;`)
  await db.run(sql`DROP TABLE \`translation_reviews\`;`)
}
