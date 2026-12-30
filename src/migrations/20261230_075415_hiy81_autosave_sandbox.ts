import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`autosave_sandbox\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`title\` text,
  	\`note\` text,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE INDEX \`autosave_sandbox_updated_at_idx\` ON \`autosave_sandbox\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`autosave_sandbox_created_at_idx\` ON \`autosave_sandbox\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`autosave_sandbox_locales\` (
  	\`_status\` text DEFAULT 'draft',
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`_locale\` text NOT NULL,
  	\`_parent_id\` integer NOT NULL,
  	FOREIGN KEY (\`_parent_id\`) REFERENCES \`autosave_sandbox\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`autosave_sandbox__status_idx\` ON \`autosave_sandbox_locales\` (\`_status\`,\`_locale\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`autosave_sandbox_locales_locale_parent_id_unique\` ON \`autosave_sandbox_locales\` (\`_locale\`,\`_parent_id\`);`)
  await db.run(sql`CREATE INDEX \`autosave_sandbox_locales_parent_id_idx\` ON \`autosave_sandbox_locales\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`_autosave_sandbox_v\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`parent_id\` integer,
  	\`version_title\` text,
  	\`version_note\` text,
  	\`version_updated_at\` text,
  	\`version_created_at\` text,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`snapshot\` integer,
  	\`published_locale\` text,
  	\`latest\` integer,
  	\`autosave\` integer,
  	FOREIGN KEY (\`parent_id\`) REFERENCES \`autosave_sandbox\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_parent_idx\` ON \`_autosave_sandbox_v\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_version_version_updated_at_idx\` ON \`_autosave_sandbox_v\` (\`version_updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_version_version_created_at_idx\` ON \`_autosave_sandbox_v\` (\`version_created_at\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_created_at_idx\` ON \`_autosave_sandbox_v\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_updated_at_idx\` ON \`_autosave_sandbox_v\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_snapshot_idx\` ON \`_autosave_sandbox_v\` (\`snapshot\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_published_locale_idx\` ON \`_autosave_sandbox_v\` (\`published_locale\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_latest_idx\` ON \`_autosave_sandbox_v\` (\`latest\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_autosave_idx\` ON \`_autosave_sandbox_v\` (\`autosave\`);`)
  await db.run(sql`CREATE TABLE \`_autosave_sandbox_v_locales\` (
  	\`version__status\` text DEFAULT 'draft',
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`_locale\` text NOT NULL,
  	\`_parent_id\` integer NOT NULL,
  	FOREIGN KEY (\`_parent_id\`) REFERENCES \`_autosave_sandbox_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_version_version__status_idx\` ON \`_autosave_sandbox_v_locales\` (\`version__status\`,\`_locale\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`_autosave_sandbox_v_locales_locale_parent_id_unique\` ON \`_autosave_sandbox_v_locales\` (\`_locale\`,\`_parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_autosave_sandbox_v_locales_parent_id_idx\` ON \`_autosave_sandbox_v_locales\` (\`_parent_id\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE \`autosave_sandbox\`;`)
  await db.run(sql`DROP TABLE \`autosave_sandbox_locales\`;`)
  await db.run(sql`DROP TABLE \`_autosave_sandbox_v\`;`)
  await db.run(sql`DROP TABLE \`_autosave_sandbox_v_locales\`;`)
}
