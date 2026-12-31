import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// Add and drop columns in place so SQLite table rebuilds never wipe home_page child tables.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`home_page\` ADD \`studio_wechat_id\` text;`)
  await db.run(sql`ALTER TABLE \`home_page\` ADD \`studio_wechat_qr_id\` integer REFERENCES media(id) ON DELETE set null;`)
  await db.run(sql`CREATE INDEX \`home_page_studio_wechat_qr_idx\` ON \`home_page\` (\`studio_wechat_qr_id\`);`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` ADD \`version_studio_wechat_id\` text;`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` ADD \`version_studio_wechat_qr_id\` integer REFERENCES media(id) ON DELETE set null;`)
  await db.run(sql`CREATE INDEX \`_home_page_v_version_version_studio_wechat_qr_idx\` ON \`_home_page_v\` (\`version_studio_wechat_qr_id\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP INDEX \`home_page_studio_wechat_qr_idx\`;`)
  await db.run(sql`ALTER TABLE \`home_page\` DROP COLUMN \`studio_wechat_qr_id\`;`)
  await db.run(sql`ALTER TABLE \`home_page\` DROP COLUMN \`studio_wechat_id\`;`)
  await db.run(sql`DROP INDEX \`_home_page_v_version_version_studio_wechat_qr_idx\`;`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` DROP COLUMN \`version_studio_wechat_qr_id\`;`)
  await db.run(sql`ALTER TABLE \`_home_page_v\` DROP COLUMN \`version_studio_wechat_id\`;`)
}
