import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// Payload generates these changes by rebuilding site_settings, home_page and _home_page_v.
// Dropping a table inside the migration transaction also deletes the rows of its child
// tables, so the columns are added and dropped in place instead.
export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`home_page\` ADD \`studio_logo_id\` integer REFERENCES media(id) ON DELETE set null;`)
  await db.run(sql`ALTER TABLE \`home_page\` ADD \`studio_email\` text;`)
  await db.run(sql`CREATE INDEX \`home_page_studio_logo_idx\` ON \`home_page\` (\`studio_logo_id\`);`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` ADD \`version_studio_logo_id\` integer REFERENCES media(id) ON DELETE set null;`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` ADD \`version_studio_email\` text;`)
  await db.run(sql`CREATE INDEX \`_home_page_v_version_version_studio_logo_idx\` ON \`_home_page_v\` (\`version_studio_logo_id\`);`)

  // The studio logo and email move from the site settings to the home page. Saved versions
  // receive them too, so that restoring one does not remove the studio section.
  await db.run(sql`INSERT INTO \`home_page\` ("_status", "updated_at", "created_at")
    SELECT 'published', "updated_at", "created_at" FROM \`site_settings\`
    WHERE ("studio_logo_id" IS NOT NULL OR "studio_email" IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM \`home_page\`) LIMIT 1;`)
  await db.run(sql`UPDATE \`home_page\` SET
    "studio_logo_id" = (SELECT "studio_logo_id" FROM \`site_settings\` LIMIT 1),
    "studio_email" = (SELECT "studio_email" FROM \`site_settings\` LIMIT 1);`)
  await db.run(sql`UPDATE \`_home_page_v\` SET
    "version_studio_logo_id" = (SELECT "studio_logo_id" FROM \`site_settings\` LIMIT 1),
    "version_studio_email" = (SELECT "studio_email" FROM \`site_settings\` LIMIT 1);`)
  await db.run(sql`DROP INDEX \`site_settings_studio_logo_idx\`;`)
  await db.run(sql`ALTER TABLE \`site_settings\` DROP COLUMN \`studio_logo_id\`;`)
  await db.run(sql`ALTER TABLE \`site_settings\` DROP COLUMN \`studio_email\`;`)

  // One list of works becomes one list per home page group. A work with several of these
  // genres was shown in each group and stays there, so the public page does not change. The
  // admin asks editors to choose one group the next time they save.
  const several = await db.all<{ id: number }>(sql`SELECT r."artworks_id" AS "id" FROM \`home_page_rels\` r
    JOIN \`artworks_rels\` g ON g."parent_id" = r."artworks_id" AND g."path" = 'genre'
    JOIN \`taxonomy_terms\` t ON t."id" = g."taxonomy_terms_id" AND t."slug" IN ('figure', 'abstract', 'landscape')
    WHERE r."path" = 'featuredWorks' GROUP BY r."artworks_id" HAVING COUNT(DISTINCT t."slug") > 1;`)
  if (several.length) {
    payload.logger.warn(`Home page works in more than one group (keep each in one group at the next save): ${several.map(({ id }) => id).join(', ')}`)
  }
  await db.run(sql`INSERT INTO \`home_page_rels\` ("order", "parent_id", "path", "artworks_id")
    SELECT DISTINCT r."order", r."parent_id", t."slug" || 'Works', r."artworks_id" FROM \`home_page_rels\` r
    JOIN \`artworks_rels\` g ON g."parent_id" = r."artworks_id" AND g."path" = 'genre'
    JOIN \`taxonomy_terms\` t ON t."id" = g."taxonomy_terms_id" AND t."slug" IN ('figure', 'abstract', 'landscape')
    WHERE r."path" = 'featuredWorks';`)
  await db.run(sql`UPDATE \`home_page_rels\` SET "path" = 'otherWorks' WHERE "path" = 'featuredWorks' AND NOT EXISTS (
    SELECT 1 FROM \`artworks_rels\` g JOIN \`taxonomy_terms\` t ON t."id" = g."taxonomy_terms_id"
    WHERE g."path" = 'genre' AND g."parent_id" = \`home_page_rels\`."artworks_id" AND t."slug" IN ('figure', 'abstract', 'landscape'));`)
  await db.run(sql`DELETE FROM \`home_page_rels\` WHERE "path" = 'featuredWorks';`)
  await db.run(sql`INSERT INTO \`_home_page_v_rels\` ("order", "parent_id", "path", "artworks_id")
    SELECT DISTINCT r."order", r."parent_id", 'version.' || t."slug" || 'Works', r."artworks_id" FROM \`_home_page_v_rels\` r
    JOIN \`artworks_rels\` g ON g."parent_id" = r."artworks_id" AND g."path" = 'genre'
    JOIN \`taxonomy_terms\` t ON t."id" = g."taxonomy_terms_id" AND t."slug" IN ('figure', 'abstract', 'landscape')
    WHERE r."path" = 'version.featuredWorks';`)
  await db.run(sql`UPDATE \`_home_page_v_rels\` SET "path" = 'version.otherWorks' WHERE "path" = 'version.featuredWorks' AND NOT EXISTS (
    SELECT 1 FROM \`artworks_rels\` g JOIN \`taxonomy_terms\` t ON t."id" = g."taxonomy_terms_id"
    WHERE g."path" = 'genre' AND g."parent_id" = \`_home_page_v_rels\`."artworks_id" AND t."slug" IN ('figure', 'abstract', 'landscape'));`)
  await db.run(sql`DELETE FROM \`_home_page_v_rels\` WHERE "path" = 'version.featuredWorks';`)

  const full = await db.all<{ path: string; total: number }>(sql`SELECT "path", COUNT(*) AS "total" FROM \`home_page_rels\`
    GROUP BY "path" HAVING COUNT(*) > CASE "path"
      WHEN 'figureWorks' THEN 4 WHEN 'abstractWorks' THEN 5 WHEN 'landscapeWorks' THEN 5 WHEN 'otherWorks' THEN 4
      WHEN 'featuredExhibitions' THEN 9 WHEN 'quotes' THEN 11 ELSE 1000000 END;`)
  if (full.length) {
    payload.logger.warn(`Home page lists with more items than the page can show (remove the extra ones before the next save): ${full.map(({ path, total }) => `${path} ${total}`).join(', ')}`)
  }
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // The earlier page groups one list by genre, so only the order within each group matters.
  // A work kept in several groups returns to the list once.
  await db.run(sql`DELETE FROM \`home_page_rels\` WHERE "path" IN ('figureWorks', 'abstractWorks', 'landscapeWorks', 'otherWorks') AND EXISTS (
    SELECT 1 FROM \`home_page_rels\` f WHERE f."parent_id" = \`home_page_rels\`."parent_id" AND f."artworks_id" = \`home_page_rels\`."artworks_id"
    AND f."path" IN ('figureWorks', 'abstractWorks', 'landscapeWorks', 'otherWorks') AND f."id" < \`home_page_rels\`."id");`)
  await db.run(sql`DELETE FROM \`_home_page_v_rels\` WHERE "path" IN ('version.figureWorks', 'version.abstractWorks', 'version.landscapeWorks', 'version.otherWorks') AND EXISTS (
    SELECT 1 FROM \`_home_page_v_rels\` f WHERE f."parent_id" = \`_home_page_v_rels\`."parent_id" AND f."artworks_id" = \`_home_page_v_rels\`."artworks_id"
    AND f."path" IN ('version.figureWorks', 'version.abstractWorks', 'version.landscapeWorks', 'version.otherWorks') AND f."id" < \`_home_page_v_rels\`."id");`)
  await db.run(sql`UPDATE \`home_page_rels\` SET
    "order" = "order" + CASE "path" WHEN 'figureWorks' THEN 0 WHEN 'abstractWorks' THEN 1000 WHEN 'landscapeWorks' THEN 2000 ELSE 3000 END,
    "path" = 'featuredWorks' WHERE "path" IN ('figureWorks', 'abstractWorks', 'landscapeWorks', 'otherWorks');`)
  await db.run(sql`UPDATE \`_home_page_v_rels\` SET
    "order" = "order" + CASE "path" WHEN 'version.figureWorks' THEN 0 WHEN 'version.abstractWorks' THEN 1000 WHEN 'version.landscapeWorks' THEN 2000 ELSE 3000 END,
    "path" = 'version.featuredWorks' WHERE "path" IN ('version.figureWorks', 'version.abstractWorks', 'version.landscapeWorks', 'version.otherWorks');`)

  await db.run(sql`ALTER TABLE \`site_settings\` ADD \`studio_email\` text;`)
  await db.run(sql`ALTER TABLE \`site_settings\` ADD \`studio_logo_id\` integer REFERENCES media(id) ON DELETE set null;`)
  await db.run(sql`CREATE INDEX \`site_settings_studio_logo_idx\` ON \`site_settings\` (\`studio_logo_id\`);`)
  await db.run(sql`INSERT INTO \`site_settings\` ("updated_at", "created_at") SELECT "updated_at", "created_at" FROM \`home_page\`
    WHERE ("studio_logo_id" IS NOT NULL OR "studio_email" IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM \`site_settings\`) LIMIT 1;`)
  await db.run(sql`UPDATE \`site_settings\` SET
    "studio_logo_id" = (SELECT "studio_logo_id" FROM \`home_page\` LIMIT 1),
    "studio_email" = (SELECT "studio_email" FROM \`home_page\` LIMIT 1);`)
  await db.run(sql`DROP INDEX \`home_page_studio_logo_idx\`;`)
  await db.run(sql`ALTER TABLE \`home_page\` DROP COLUMN \`studio_logo_id\`;`)
  await db.run(sql`ALTER TABLE \`home_page\` DROP COLUMN \`studio_email\`;`)
  await db.run(sql`DROP INDEX \`_home_page_v_version_version_studio_logo_idx\`;`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` DROP COLUMN \`version_studio_logo_id\`;`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` DROP COLUMN \`version_studio_email\`;`)
}
