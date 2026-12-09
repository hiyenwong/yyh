import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`home_page\` ADD \`featured_portrait_id\` integer REFERENCES media(id);`)
  await db.run(sql`CREATE INDEX \`home_page_featured_portrait_idx\` ON \`home_page\` (\`featured_portrait_id\`);`)
  await db.run(sql`ALTER TABLE \`home_page_rels\` ADD \`artworks_id\` integer REFERENCES artworks(id);`)
  await db.run(sql`CREATE INDEX \`home_page_rels_artworks_id_idx\` ON \`home_page_rels\` (\`artworks_id\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DELETE FROM home_page_rels WHERE path = 'featuredWorks';`)
  await db.run(sql`DROP INDEX home_page_rels_artworks_id_idx;`)
  await db.run(sql`ALTER TABLE home_page_rels DROP COLUMN artworks_id;`)
  await db.run(sql`DROP INDEX home_page_featured_portrait_idx;`)
  await db.run(sql`ALTER TABLE home_page DROP COLUMN featured_portrait_id;`)
}
