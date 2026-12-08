# YYH Archive

Use Node.js 24.22.3 and pnpm 10.31.0.

Copy `.env.example` to `.env` and supply distinct random values for
`PAYLOAD_SECRET` and `PREVIEW_SECRET`, each at least 32 characters long.
Then install dependencies and apply the SQLite migrations.

```sh
pnpm install --frozen-lockfile
mkdir -p data/media
pnpm payload migrate
```

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in your local environment, then run
`pnpm create:admin`. Start the app with `pnpm dev` and sign in at
`http://localhost:3000/admin`.

```sh
pnpm exec playwright install chromium --only-shell
pnpm test:unit
pnpm test:int
pnpm test:e2e:admin
```

## Backup and restore

Pause editorial writes while taking a backup so the database and media reflect
the same content. The command takes an online SQLite snapshot, copies media,
and records SHA-256 checksums. Store daily snapshots separately from the
live volume and retain seven daily and four weekly copies.

```sh
pnpm archive:backup create /path/to/backups/2026-12-09
pnpm archive:backup restore /path/to/backups/2026-12-09 /path/to/a-new-restore-directory
```

The parent directory must exist. Both commands require a new destination.
Check the restored application with `DATABASE_URL` and `MEDIA_DIR` pointing to
the restored files before switching the live service to them.

## Production traffic

Set `APP_ENV=production`, `CONTENT_SOURCE=payload` and an HTTPS `SITE_URL`.
Run a single application process behind a TLS reverse proxy and keep the
database and media on a persistent volume.

On a private application listener, set `TRUST_REVERSE_PROXY=true` when the
reverse proxy replaces `X-Real-IP` with the client's address on every
request. With the default setting, requests share the direct traffic quota.

## Preview with the Modao export

The CMS-backed site at `/en` and `/zh` displays published records from SQLite.
The prototype preview uses a selection of images from the supplied offline
export and sample bilingual content. It runs only with `APP_ENV=test`.

After configuring `.env` and running `pnpm build`, start both instances in
separate terminals.

```sh
pnpm start --hostname 127.0.0.1 --port 3000
```

```sh
APP_ENV=test CONTENT_SOURCE=fixture SITE_URL=http://127.0.0.1:3001 \
  pnpm start --hostname 127.0.0.1 --port 3001
```

Use `http://127.0.0.1:3000/admin` for editing and
`http://127.0.0.1:3001/zh` for the Chinese prototype preview. Changes in
the CMS appear in the CMS-backed site after publication.
