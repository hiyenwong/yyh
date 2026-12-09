import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`about_page_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`media_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`about_page\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`media_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`about_page_rels_order_idx\` ON \`about_page_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`about_page_rels_parent_idx\` ON \`about_page_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`about_page_rels_path_idx\` ON \`about_page_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`about_page_rels_media_id_idx\` ON \`about_page_rels\` (\`media_id\`);`)
  await db.run(sql`ALTER TABLE \`media_locales\` ADD \`gallery_section\` text;`)
  await db.run(sql`ALTER TABLE \`artworks\` ADD \`display_order\` numeric;`)
  await db.run(sql`ALTER TABLE \`_artworks_v\` ADD \`version_display_order\` numeric;`)
  await db.run(sql`ALTER TABLE \`site_settings\` ADD \`studio_logo_id\` integer REFERENCES media(id);`)
  await db.run(sql`CREATE INDEX \`site_settings_studio_logo_idx\` ON \`site_settings\` (\`studio_logo_id\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE \`about_page_rels\`;`)
  await db.run(sql`PRAGMA foreign_keys=OFF;`)
  await db.run(sql`CREATE TABLE \`__new_site_settings\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`studio_email\` text,
    \`seo_image_id\` integer,
    \`updated_at\` text,
    \`created_at\` text,
    FOREIGN KEY (\`seo_image_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`INSERT INTO \`__new_site_settings\`("id", "studio_email", "seo_image_id", "updated_at", "created_at") SELECT "id", "studio_email", "seo_image_id", "updated_at", "created_at" FROM \`site_settings\`;`)
  await db.run(sql`DROP TABLE \`site_settings\`;`)
  await db.run(sql`ALTER TABLE \`__new_site_settings\` RENAME TO \`site_settings\`;`)
  await db.run(sql`PRAGMA foreign_keys=ON;`)
  await db.run(sql`CREATE INDEX \`site_settings_seo_seo_image_idx\` ON \`site_settings\` (\`seo_image_id\`);`)
  await db.run(sql`ALTER TABLE \`media_locales\` DROP COLUMN \`gallery_section\`;`)
  await db.run(sql`ALTER TABLE \`artworks\` DROP COLUMN \`display_order\`;`)
  await db.run(sql`ALTER TABLE \`_artworks_v\` DROP COLUMN \`version_display_order\`;`)
}
