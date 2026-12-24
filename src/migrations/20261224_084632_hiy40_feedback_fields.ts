import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`exhibitions_locales\` ADD \`organizer\` text;`)
  await db.run(sql`ALTER TABLE \`exhibitions_locales\` ADD \`co_organizer\` text;`)
  await db.run(sql`ALTER TABLE \`_exhibitions_v_locales\` ADD \`version_organizer\` text;`)
  await db.run(sql`ALTER TABLE \`_exhibitions_v_locales\` ADD \`version_co_organizer\` text;`)
  await db.run(sql`ALTER TABLE \`publications_locales\` ADD \`publication_place\` text;`)
  await db.run(sql`ALTER TABLE \`_publications_v_locales\` ADD \`version_publication_place\` text;`)
  await db.run(sql`ALTER TABLE \`home_page\` ADD \`brief_year\` text;`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` ADD \`version_brief_year\` text;`)
  await db.run(sql`ALTER TABLE \`about_page_locales\` ADD \`quote_body\` text;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`exhibitions_locales\` DROP COLUMN \`organizer\`;`)
  await db.run(sql`ALTER TABLE \`exhibitions_locales\` DROP COLUMN \`co_organizer\`;`)
  await db.run(sql`ALTER TABLE \`_exhibitions_v_locales\` DROP COLUMN \`version_organizer\`;`)
  await db.run(sql`ALTER TABLE \`_exhibitions_v_locales\` DROP COLUMN \`version_co_organizer\`;`)
  await db.run(sql`ALTER TABLE \`publications_locales\` DROP COLUMN \`publication_place\`;`)
  await db.run(sql`ALTER TABLE \`_publications_v_locales\` DROP COLUMN \`version_publication_place\`;`)
  await db.run(sql`ALTER TABLE \`home_page\` DROP COLUMN \`brief_year\`;`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` DROP COLUMN \`version_brief_year\`;`)
  await db.run(sql`ALTER TABLE \`about_page_locales\` DROP COLUMN \`quote_body\`;`)
}
