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

## Editor assignments (HIY-48)

Admins assign an editor's **Content this editor manages** in the user form:
artworks, exhibitions, articles, publications, biography events, quotes, Home Page,
and About Page. Admins always retain full access. Home Page and About Page are
administrator-only until explicitly assigned; Site Settings and users cannot be
delegated.

The `20261229_164029_editor_content_assignments` migration creates only the
`users_assigned_collections` child table. Existing user rows, passwords, roles and
content are not rewritten, and no editor receives assignments automatically.
After migrating, existing editors can sign in and view published content, but an
admin must check each editor's assignments before that editor can write. Changes
take effect on the next request; the assignment field is not saved into JWTs.

An editor assigned any content or page can upload new images and edit image text.
Replacing files, cropping, focal changes and deleting images remain admin-only.
Artwork editors can create/edit taxonomy terms; only admins delete terms. Quotes
are assigned independently. Denied writes, versions and restores return 403
before resource lookup. Revoked preview links use the existing public 404 page.

Apply the normal backup-before-migrate deployment process below. The migration's
down step drops only the assignment child table, so export/backup assignments
before rollback. Do not deploy or merge HIY-48 until director review, QA and the
PR #5/#17 live-verification gates are closed.

Local preflight and reproduction details: [HIY-48 validation](docs/hiy-48-preflight.md).

## Backup and restore

Pause editorial writes while taking a backup so the database and media reflect
the same content. The command takes an online SQLite snapshot, copies media,
and records SHA-256 checksums. Store daily snapshots separately from the
live volume and retain seven daily and four weekly copies.

```sh
pnpm archive:backup create /path/to/backups/2026-12-09
pnpm archive:backup restore /path/to/backups/2026-12-09 /path/to/a-new-restore-directory
pnpm archive:backup prune /path/to/backups -- --keep 7 --dry-run
```

The parent directory must exist. Both commands require a new destination.
Check the restored application with `DATABASE_URL` and `MEDIA_DIR` pointing to
the restored files before switching the live service to them.

`prune` rotates `pre-deploy-YYYYMMDDTHHMMSSZ` snapshots in place: it keeps the
`--keep N` newest (default 7), verifies each candidate against its manifest
before deleting, protects the newest snapshot unconditionally, and never
removes a snapshot that fails verification. Pass `--dry-run` to only print
what would be deleted. When invoking it through `pnpm archive:backup`, put a
literal `--` before the flags — Payload's CLI parser would otherwise drop
them (the deploy script does this for you). The deploy script runs prune
automatically after a healthy release (override the retention with
`BACKUP_KEEP`, skip with `--skip-prune`).

## Replacing an authenticator (MFA reset)

An enrolled account cannot swap its own authenticator from a signed-in session.
The account is reset and enrolls again at its next sign-in. A reset clears the
secret and the remaining recovery codes and ends every session of that account.

**Another admin exists:** that admin opens the account under **Users** and chooses
**Reset MFA**, after confirming the request with its owner by another channel.

**The only admin changes phone or loses it:**

1. Sign in at `/admin` with the password and one unused recovery code. This shows
   the account and its recovery codes are still in the right hands. Each code
   works once.
2. On the server, as the service account, run the ops CLI from the git checkout.
   Which directory that is depends on the server layout:

   - **Release-directory layout** (`/srv/yyh/releases`, `/srv/yyh/current`):
     the checkout is `/srv/yyh/repo`.
   - **Old in-place layout** (no `/srv/yyh/repo`): the checkout is `/srv/yyh`.

   ```sh
   cd /srv/yyh/repo   # old in-place layout only: cd /srv/yyh
   node --env-file-if-exists=/srv/yyh/.env \
        --env-file-if-exists=/srv/yyh/.env.production \
        node_modules/payload/bin.js run scripts/reset-mfa.ts admin@example.com
   ```

   The two environment files are the ones the systemd service loads, and have
   the same paths in both layouts. Either may be absent, such as
   `.env.production`; leave both options in the command.

   It prints `MFA reset for ...` when it has worked.

3. Sign in again with the password. Scan the new QR code with the new phone and
   store the ten new recovery codes. The old ones no longer work.

Without a usable recovery code, confirm the owner's identity out of band before
running step 2.

## Production traffic

Set `APP_ENV=production`, `CONTENT_SOURCE=payload` and an HTTPS `SITE_URL`
(or an `http://` IP address when the server has no domain). A path on
`SITE_URL` such as `http://203.0.113.10/yyh` serves the site, admin and API
under that subpath via Next.js `basePath`. With a domain, run a single
application process behind a TLS reverse proxy and keep the database and
media on a persistent volume.

On a private application listener, set `TRUST_REVERSE_PROXY=true` when the
reverse proxy replaces `X-Real-IP` with the client's address on every
request. With the default setting, requests share the direct traffic quota.

To build and release on the server, put the production variables in
`.env.production` and run the deploy script from the checkout:

```sh
./scripts/deploy.sh --pull
```

The script validates the production environment, installs locked
dependencies, builds the Next.js bundle, snapshots an existing SQLite database
and media directory into `BACKUP_ROOT`, runs `payload migrate`, restarts the
`yyh` service (`SERVICE_MANAGER=auto|systemd|pm2|none`), and polls
`/api/health`: the gate requires an explicit HTTP 200 plus a JSON body whose
top-level `status` is `ok` (the check also opens the database read-only, so a
missing or damaged file fails the gate). Backup pruning and the
`data/deployed-sha` record run only after the health gate passes; when the
gate is skipped (`SERVICE_MANAGER=none` or empty `HEALTH_URL`) the run is
prepare-only and neither runs.
Use `./scripts/deploy.sh --help` for all flags.

Pin an exact release instead of pulling the branch tip:

```sh
./scripts/deploy.sh --ref 0123456789abcdef0123456789abcdef01234567
```

`--ref` fetches `origin` and checks out the given 40-character commit SHA in
detached HEAD (mutually exclusive with `--pull`), and `--pull` first returns a
detached checkout to `main`.

### Automatic updates from GitHub

`.github/workflows/deploy.yml` runs lint, typecheck, the unit/integration
coverage suite and a production `pnpm build` on every pull request and push to
`main`. Once a push to `main` passes verification, the workflow connects to
the server over SSH and deploys the exact commit that passed verification
(fixed-SHA mechanism): it fetches `origin`, extracts `scripts/deploy.sh` from
the pushed SHA itself (`git show "$DEPLOY_SHA:scripts/deploy.sh"` into an
untracked `.deploy-next.sh`), and runs that copy with `--ref`. Because the
script always comes from the SHA under deployment, a server whose checkout
still has an older deploy script (one that does not understand `--ref`) can
bootstrap itself on the very first run — the old script is never invoked.
Deployments are serialized so two pushes never migrate or restart the service
at the same time.

#### First-deploy bootstrap runbook

Owner: the repository owner (the human operating the production server).

1. One-time server setup: clone the repository into the deploy path (for
   example `/srv/yyh`), add `.env.production` with the production variables,
   and confirm the deploy user can `git fetch origin` with the deploy key.
2. Merge a commit that contains the new deploy chain and push to `main` (or
   trigger **Run workflow** on the commit). The workflow fetches the pushed
   SHA, extracts its deploy script to `scripts/.deploy-next.sh` (untracked,
   next to the real one), and runs `./scripts/.deploy-next.sh --ref <SHA>`,
   which detaches the checkout at that SHA.
3. Verify: `cat data/deployed-sha` on the server prints the deployed SHA and
   `/api/health` returns 200 with `{"status":"ok","database":"ok"}`.
4. Rollback: run the workflow against an older SHA, or check out the previous
   SHA on the server and restart the service manually.

One-time setup:

1. On the server, clone the repository into a dedicated deploy checkout (for
   example `/srv/yyh`), switch it to the release branch and make sure the
   service account can pull over HTTPS or with a read-only GitHub deploy key.
2. Create a dedicated SSH key pair for GitHub Actions and add the public key
   to `~/.ssh/authorized_keys` of the deploy user on the server.
3. In the GitHub repository, open **Settings → Environments → test** (the
   environment used by the workflow) and add the secrets: `DEPLOY_HOST`,
   `DEPLOY_USER`, `DEPLOY_PATH`, `DEPLOY_SSH_KEY` (private key), optional
   `DEPLOY_PORT` (defaults to 22), and optional `DEPLOY_KNOWN_HOSTS` (from
   `ssh-keyscan -p 22 <host>`; scanned at runtime when omitted).

If the release branch is not `main`, update `branches` in the workflow file to
match. You can also trigger a run manually from the **Actions** tab with
**Run workflow**.

## Review the connected site locally

Use `http://127.0.0.1:3000/zh` or `/en` for the public site and
`http://127.0.0.1:3000/admin` for editing. Both use the same SQLite database
and media directory. Publish changes in Payload, then reload the public page.

The public language switch keeps the current route and filters. In Payload,
choose **Interface language / 界面语言** on the login page or in the top bar.
The separate content locale selector chooses which language of the document
you edit. Changing the interface does not change that content locale.

To populate a local development database with the supplied design sample,
configure the local environment and run:

```sh
pnpm import:local-design
pnpm build
pnpm start --hostname 127.0.0.1 --port 3000
```

The importer requires `APP_ENV=development`, `CONTENT_SOURCE=payload` and
a loopback `SITE_URL`. It skips existing records with matching slugs.
Sample data and export images are for local review. Use a separate database
and media directory containing approved records for production.

The independent fixture mode is available for visual and browser tests.
It does not read or write the CMS database.

```sh
APP_ENV=test CONTENT_SOURCE=fixture SITE_URL=http://127.0.0.1:3010 \
  pnpm start --hostname 127.0.0.1 --port 3010
```

### Scheduled backups

Run `pnpm archive:backup scheduled /path/to/backups` from the deployed
application directory. It publishes a verified daily snapshot and the first
verified snapshot of each UTC week, then keeps the newest seven daily and four
weekly snapshots. A retry on the same UTC date reuses the verified snapshot.

Schedule the command on the host with the application service account. For
example, a host with cron can install this line after replacing the paths and
selecting an editorial maintenance window.

```cron
15 3 * * * cd /srv/yyh && /usr/local/bin/pnpm archive:backup scheduled /var/backups/yyh
```

The service account needs read access to the SQLite and media paths and write
access to the dedicated backup root. Keep that root off the live volume.

## Version numbers

`version` in `package.json` is the only place the site version is set. The
build adds the Git commit, and the admin dashboard shows both, for example
`网站版本 v1.0.0 · 7a9cf8d`. The number changes only when a new build is
deployed. Content edits have their own history under each record's
**Versions** tab.

For every release, before merging to `main`:

1. Raise `version`: the last number for fixes, the middle one for new
   features, the first for changes that alter how editors work or need manual
   migration steps.
2. Add a `## x.y.z - YYYY-MM-DD` section at the top of `CHANGELOG.md`. A unit
   test fails when the latest entry and `package.json` differ.
3. After deployment, tag the released commit: `git tag vX.Y.Z` and
   `git push origin vX.Y.Z`.

## Release checks

```sh
pnpm exec playwright install chromium firefox webkit
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm test:performance http://127.0.0.1:3010
```

Coverage enforces 80% for statements, branches, functions and lines in the
business logic. The public browser suite runs in Chromium, Firefox and WebKit.
See the [feature test matrix](docs/test-coverage.md) for the cases and scope.
Lighthouse uses a running production build with the prototype data by default.
The JSON results are written under `test-results/lighthouse`. Pass additional
route paths after the base URL to audit a staging site with approved content.
Navigation audits measure LCP, FCP, TBT and CLS. Field INP requires interaction
data from the deployed site.

See [content intake](docs/content-intake.md) for source decisions and the
material needed to populate the CMS before publication.

## Visual reference

The public site uses the desktop Modao exports in
`desgin/modao_file/1正式页总 png/`. The artwork viewer follows the three
`实际效果` sheets. The timeline shares the visual structure of sheets 10–15,
and exhibition, article and publication details follow sheets 16–18.
On narrow screens the same sections reflow, since the supplied sheets show
the desktop composition. The preview uses assets from the offline export,
while published pages render records and media from the CMS.
