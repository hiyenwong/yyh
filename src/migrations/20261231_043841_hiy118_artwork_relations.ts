import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`artworks_rels\` ADD \`exhibitions_id\` integer REFERENCES exhibitions(id) ON DELETE cascade;`)
  await db.run(sql`ALTER TABLE \`artworks_rels\` ADD \`publications_id\` integer REFERENCES publications(id) ON DELETE cascade;`)
  await db.run(sql`CREATE INDEX \`artworks_rels_exhibitions_id_idx\` ON \`artworks_rels\` (\`exhibitions_id\`);`)
  await db.run(sql`CREATE INDEX \`artworks_rels_publications_id_idx\` ON \`artworks_rels\` (\`publications_id\`);`)
  await db.run(sql`ALTER TABLE \`_artworks_v_rels\` ADD \`exhibitions_id\` integer REFERENCES exhibitions(id) ON DELETE cascade;`)
  await db.run(sql`ALTER TABLE \`_artworks_v_rels\` ADD \`publications_id\` integer REFERENCES publications(id) ON DELETE cascade;`)
  await db.run(sql`CREATE INDEX \`_artworks_v_rels_exhibitions_id_idx\` ON \`_artworks_v_rels\` (\`exhibitions_id\`);`)
  await db.run(sql`CREATE INDEX \`_artworks_v_rels_publications_id_idx\` ON \`_artworks_v_rels\` (\`publications_id\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`PRAGMA foreign_keys=OFF;`)
  await db.run(sql`CREATE TABLE \`__new_artworks_rels\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`order\` integer,
  	\`parent_id\` integer NOT NULL,
  	\`path\` text NOT NULL,
  	\`taxonomy_terms_id\` integer,
  	\`media_id\` integer,
  	FOREIGN KEY (\`parent_id\`) REFERENCES \`artworks\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`taxonomy_terms_id\`) REFERENCES \`taxonomy_terms\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`media_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`INSERT INTO \`__new_artworks_rels\`("id", "order", "parent_id", "path", "taxonomy_terms_id", "media_id") SELECT "id", "order", "parent_id", "path", "taxonomy_terms_id", "media_id" FROM \`artworks_rels\` WHERE "exhibitions_id" IS NULL AND "publications_id" IS NULL;`)
  await db.run(sql`DROP TABLE \`artworks_rels\`;`)
  await db.run(sql`ALTER TABLE \`__new_artworks_rels\` RENAME TO \`artworks_rels\`;`)
  await db.run(sql`CREATE INDEX \`artworks_rels_order_idx\` ON \`artworks_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`artworks_rels_parent_idx\` ON \`artworks_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`artworks_rels_path_idx\` ON \`artworks_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`artworks_rels_taxonomy_terms_id_idx\` ON \`artworks_rels\` (\`taxonomy_terms_id\`);`)
  await db.run(sql`CREATE INDEX \`artworks_rels_media_id_idx\` ON \`artworks_rels\` (\`media_id\`);`)
  await db.run(sql`CREATE TABLE \`__new__artworks_v_rels\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`order\` integer,
  	\`parent_id\` integer NOT NULL,
  	\`path\` text NOT NULL,
  	\`taxonomy_terms_id\` integer,
  	\`media_id\` integer,
  	FOREIGN KEY (\`parent_id\`) REFERENCES \`_artworks_v\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`taxonomy_terms_id\`) REFERENCES \`taxonomy_terms\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`media_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`INSERT INTO \`__new__artworks_v_rels\`("id", "order", "parent_id", "path", "taxonomy_terms_id", "media_id") SELECT "id", "order", "parent_id", "path", "taxonomy_terms_id", "media_id" FROM \`_artworks_v_rels\` WHERE "exhibitions_id" IS NULL AND "publications_id" IS NULL;`)
  await db.run(sql`DROP TABLE \`_artworks_v_rels\`;`)
  await db.run(sql`ALTER TABLE \`__new__artworks_v_rels\` RENAME TO \`_artworks_v_rels\`;`)
  await db.run(sql`CREATE INDEX \`_artworks_v_rels_order_idx\` ON \`_artworks_v_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`_artworks_v_rels_parent_idx\` ON \`_artworks_v_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_artworks_v_rels_path_idx\` ON \`_artworks_v_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`_artworks_v_rels_taxonomy_terms_id_idx\` ON \`_artworks_v_rels\` (\`taxonomy_terms_id\`);`)
  await db.run(sql`CREATE INDEX \`_artworks_v_rels_media_id_idx\` ON \`_artworks_v_rels\` (\`media_id\`);`)
  await db.run(sql`PRAGMA foreign_keys=ON;`)
}
