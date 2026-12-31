#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Application root: the directory that owns data/, releases/ and the current
# symlink. When this checkout lives at <APP_ROOT>/repo (the release-symlink
# layout created by scripts/bootstrap.sh) the app root is its parent; when the
# checkout is itself the app root (legacy in-place layout) they are the same.
if [[ "$(basename "$ROOT_DIR")" == "repo" ]]; then
  APP_ROOT="${APP_ROOT:-$(cd "$ROOT_DIR/.." && pwd)}"
else
  APP_ROOT="${APP_ROOT:-$ROOT_DIR}"
fi

log() { printf '[deploy] %s\n' "$*"; }
die() { printf '[deploy] ERROR: %s\n' "$*" >&2; exit 1; }
trap 'printf "[deploy] Failed at line %d\n" "$LINENO" >&2' ERR

readlink_f() {
  # GNU -m resolves even missing shared-state parents; -f may return an empty
  # value for those paths, which must never bypass the release boundary gate.
  local out=""
  out="$(readlink -m -- "$1" 2>/dev/null || true)"
  if [[ -n "$out" ]]; then
    printf '%s\n' "$out"
    return 0
  fi
  out="$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$1" 2>/dev/null || true)"
  [[ -n "$out" ]] || return 1
  printf '%s\n' "$out"
}

PULL=false
RUN_CHECKS=false
SKIP_BACKUP=false
SKIP_RESTART=false
SKIP_PRUNE=false
DEPLOY_REF=""
DEPLOYED_SHA=""
ARTIFACT_PATH=""
ARTIFACT_MANIFEST=""
ARTIFACT_SHA256=""
STAGING_RELEASE_DIR=""
RELEASE_DIR=""
RELEASE_PUBLISHED=false
RELEASE_OWNED=false
STAGING_OWNED=false
RELEASE_ACTIVATED=false
SNAPSHOT_DIR=""
MIGRATION_RAN=false

cleanup_release() {
  local status=$?
  trap - EXIT
  [[ "$STAGING_OWNED" != true ]] || rm -rf "$STAGING_RELEASE_DIR"
  rm -f "$APP_ROOT/.current.tmp.$$"
  # Also inspect current: a signal can arrive after rename but before the flag.
  if [[ "$RELEASE_OWNED" == true && "$RELEASE_ACTIVATED" != true && -d "$RELEASE_DIR" ]]; then
    if [[ "$(readlink_f "$APP_ROOT/current" 2>/dev/null || true)" != "$(readlink_f "$RELEASE_DIR")" ]]; then
      rm -rf "$RELEASE_DIR"
    fi
  fi
  return "$status"
}
trap cleanup_release EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

usage() {
  cat <<'EOF'
Usage: scripts/deploy.sh [options]

Assembles a verified CI artifact into APP_ROOT/releases/<sha>/ and switches the
APP_ROOT/current symlink to it. Shared state (SQLite DB, media, backups,
deployed-sha marker, .env) lives in APP_ROOT outside the symlink and is never
copied into a release. Host next build is disabled; artifact inputs are required.
If the restart or post-switch health gate fails, the symlink is
switched back to the previous release and the service is restarted again.

Options:
  --pull          Pull latest code with git (fast-forward only) before deploying
  --ref <SHA>     Fetch origin and check out the given 40-character commit SHA
                  (detached HEAD; mutually exclusive with --pull; the SHA is
                  recorded to data/deployed-sha once the health gate passes)
  --artifact <path>          Required prebuilt .next tarball from CI
  --artifact-manifest <path> Required JSON manifest accompanying the artifact
  --artifact-sha256 <hex>    Required 64-character artifact SHA-256
  --checks        Run lint and typecheck before assembling the release
  --skip-backup   Skip the pre-deploy SQLite + media snapshot
  --skip-restart  Assemble and stage the release under releases/ and switch the
                  current symlink, but do not restart the service or run the
                  health gate (a later `systemctl restart` activates it)
  --skip-prune    Skip pruning of old releases and pre-deploy backups after a
                  healthy deploy
  -h, --help      Show this help

Environment (ENV_FILE -> $APP_ROOT/.env.production -> $APP_ROOT/.env;
existing environment variables take precedence):
  APP_ENV=production
  CONTENT_SOURCE=payload
  DATABASE_URL=file:/srv/yyh/data/yyh.db   # absolute path recommended so the
  MEDIA_DIR=/srv/yyh/data/media            # DB/media stay shared via the symlink
  SITE_URL=https://your-domain.com
  PAYLOAD_SECRET=...          # at least 32 characters
  PREVIEW_SECRET=...          # at least 32 characters

Optional deploy settings:
  ENV_FILE                    # explicit dotenv file; otherwise shared
                              # $APP_ROOT/.env.production, then $APP_ROOT/.env
  APP_ROOT                    # default: parent dir when the checkout is named
                              # "repo", otherwise the checkout dir itself
  RELEASE_KEEP=3              # releases to keep when pruning (current and the
                              # release rolled back from are never pruned)
  BACKUP_ROOT=$APP_ROOT/data/backups
                              # parent dir for pre-deploy snapshots
  BACKUP_KEEP=7               # pre-deploy snapshots to keep when pruning
  SERVICE_MANAGER=auto        # auto | systemd | pm2 | none
  SERVICE_NAME=yyh            # systemd unit or pm2 process name
  PORT=3000                   # local listener port used by pm2 and health check
  HEALTH_URL=http://127.0.0.1:${PORT}/api/health   # set empty to disable
  HEALTH_TIMEOUT_SECONDS=30
  HEALTH_ROLLBACK_TIMEOUT_SECONDS=15
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pull) PULL=true ;;
    --ref)
      [[ $# -ge 2 ]] || die "--ref requires a 40-character commit SHA"
      DEPLOY_REF="$2"
      shift
      ;;
    --artifact)
      [[ $# -ge 2 ]] || die "--artifact requires a tarball path"
      ARTIFACT_PATH="$2"
      shift
      ;;
    --artifact-manifest)
      [[ $# -ge 2 ]] || die "--artifact-manifest requires a manifest path"
      ARTIFACT_MANIFEST="$2"
      shift
      ;;
    --artifact-sha256)
      [[ $# -ge 2 ]] || die "--artifact-sha256 requires a 64-character hex SHA-256"
      ARTIFACT_SHA256="$2"
      shift
      ;;
    --checks) RUN_CHECKS=true ;;
    --skip-backup) SKIP_BACKUP=true ;;
    --skip-restart) SKIP_RESTART=true ;;
    --skip-prune) SKIP_PRUNE=true ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (use --help)" ;;
  esac
  shift
done

if [[ -n "$DEPLOY_REF" ]]; then
  [[ "$DEPLOY_REF" =~ ^[0-9a-fA-F]{40}$ ]] || die "--ref must be a full 40-character hex SHA, got: $DEPLOY_REF"
  [[ "$PULL" == false ]] || die "--ref and --pull are mutually exclusive"
  DEPLOY_REF="$(printf '%s' "$DEPLOY_REF" | tr 'A-F' 'a-f')"
fi

command -v rsync >/dev/null 2>&1 || die "rsync is required to stage releases (install with: yum install -y rsync)"
RAW_APP_ROOT="${APP_ROOT%/}"
ROOT_DIR="$(readlink_f "$ROOT_DIR")"
APP_ROOT="$(readlink_f "$APP_ROOT")"
cd "$ROOT_DIR"


[[ -n "$ARTIFACT_PATH" && -n "$ARTIFACT_MANIFEST" && -n "$ARTIFACT_SHA256" ]] \
    || die "--artifact, --artifact-manifest, and --artifact-sha256 must all be provided together"
[[ -f "$ARTIFACT_PATH" ]] || die "Artifact tarball not found: $ARTIFACT_PATH"
[[ -f "$ARTIFACT_MANIFEST" ]] || die "Artifact manifest not found: $ARTIFACT_MANIFEST"
[[ "$ARTIFACT_SHA256" =~ ^[0-9a-fA-F]{64}$ ]] || die "--artifact-sha256 must be a 64-character hex SHA-256, got: $ARTIFACT_SHA256"
ARTIFACT_SHA256="$(printf '%s' "$ARTIFACT_SHA256" | tr 'A-F' 'a-f')"
command -v pnpm >/dev/null 2>&1 || die "pnpm is required"
command -v curl >/dev/null 2>&1 || die "curl is required"

resolve_env_file() {
  if [[ -n "${ENV_FILE:-}" ]]; then
    [[ -f "$ENV_FILE" ]] || die "ENV_FILE not found: $ENV_FILE"
    printf '%s\n' "$ENV_FILE"
  elif [[ -f "$APP_ROOT/.env.production" ]]; then
    printf '%s\n' "$APP_ROOT/.env.production"
  elif [[ -f "$APP_ROOT/.env" ]]; then
    printf '%s\n' "$APP_ROOT/.env"
  elif [[ "$APP_ROOT" == "$ROOT_DIR" && -f .env.production ]]; then
    printf '%s\n' ".env.production"
  elif [[ "$APP_ROOT" == "$ROOT_DIR" && -f .env ]]; then
    printf '%s\n' ".env"
  fi
}

ENV_PATH="$(resolve_env_file)"
if [[ -n "$ENV_PATH" ]]; then
  log "Loading environment from $ENV_PATH (existing environment variables take precedence)"
  while IFS= read -r -d '' entry; do
    [[ -n "$entry" ]] && export "$entry"
  done < <(pnpm exec node -e '
    const fs = require("node:fs")
    const { parseEnv } = require("node:util")
    for (const [key, value] of Object.entries(parseEnv(fs.readFileSync(process.argv[1], "utf8")))) {
      if (process.env[key] === undefined) process.stdout.write(`${key}=${value}\0`)
    }
  ' "$ENV_PATH")
else
  log "No dotenv file found; using current process environment"
fi

export NODE_ENV=production
export APP_ENV="${APP_ENV:-production}"
export CONTENT_SOURCE="${CONTENT_SOURCE:-payload}"
PORT="${PORT:-3000}"
SITE_BASE_PATH="$(pnpm exec node -e 'const u = new URL(process.argv[1]); process.stdout.write(process.env.BASE_PATH ?? (u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "")))' "${SITE_URL:-http://localhost:3000}")"
if [[ ! "$SITE_BASE_PATH" =~ ^$|^(/[A-Za-z0-9._-]+)+$ || "$SITE_BASE_PATH" =~ (^|/)\.\.?(/|$) ]]; then
  die "Invalid SITE_BASE_PATH: $SITE_BASE_PATH"
fi
HEALTH_URL="${HEALTH_URL-http://127.0.0.1:${PORT}${SITE_BASE_PATH}/api/health}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-30}"
[[ "$HEALTH_TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]] || die "HEALTH_TIMEOUT_SECONDS must be a positive integer, got: $HEALTH_TIMEOUT_SECONDS"
HEALTH_ROLLBACK_TIMEOUT_SECONDS="${HEALTH_ROLLBACK_TIMEOUT_SECONDS:-15}"
[[ "$HEALTH_ROLLBACK_TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]] || die "HEALTH_ROLLBACK_TIMEOUT_SECONDS must be a positive integer, got: $HEALTH_ROLLBACK_TIMEOUT_SECONDS"
SERVICE_MANAGER="${SERVICE_MANAGER:-auto}"
SERVICE_NAME="${SERVICE_NAME:-yyh}"
RELEASE_KEEP="${RELEASE_KEEP:-3}"
BACKUP_ROOT="${BACKUP_ROOT:-$APP_ROOT/data/backups}"

command -v pnpm >/dev/null 2>&1 || die "pnpm is required. Activate it with: corepack enable && corepack prepare pnpm@10.31.0 --activate"
command -v curl >/dev/null 2>&1 || die "curl is required for the health check"

# rename-over (mv -T) is what makes the symlink switch atomic; it needs GNU mv
# (production is Linux). Rehearsal hosts without it (e.g. macOS) use a
# documented single-rename fallback in switch_link.
GNU_MV=false
mv --version >/dev/null 2>&1 && GNU_MV=true

NODE_VERSION="$(pnpm exec node -p 'process.versions.node')"
[[ "${NODE_VERSION%%.*}" == "24" ]] || die "Node.js 24 is required (resolved: $NODE_VERSION). Run with pnpm so useNodeVersion is applied."

[[ "$APP_ENV" == "production" ]] || die "APP_ENV must be production"
[[ "$CONTENT_SOURCE" == "payload" ]] || die "CONTENT_SOURCE must be payload in production"
if [[ "${SITE_URL:-}" != https://* ]]; then
  [[ "${SITE_URL:-}" =~ ^http://([0-9]{1,3}\.){3}[0-9]{1,3}(:[0-9]+)?(/|$) ]] \
    || die "SITE_URL must use HTTPS, or an IP address such as http://203.0.113.10"
fi
PAYLOAD_SECRET="${PAYLOAD_SECRET:-}"
PREVIEW_SECRET="${PREVIEW_SECRET:-}"
[[ "${#PAYLOAD_SECRET}" -ge 32 ]] || die "PAYLOAD_SECRET must contain at least 32 characters"
[[ "${#PREVIEW_SECRET}" -ge 32 ]] || die "PREVIEW_SECRET must contain at least 32 characters"
[[ "$PAYLOAD_SECRET" != "$PREVIEW_SECRET" ]] || die "PAYLOAD_SECRET and PREVIEW_SECRET must be different"
[[ "${DATABASE_URL:-}" == file:?* ]] || die "DATABASE_URL must be a SQLite file URL (e.g. file:/srv/yyh/data/yyh.db)"
[[ -n "${MEDIA_DIR:-}" ]] || die "MEDIA_DIR is required"

resolve_shared_path() {
  # $1 = raw path (DATABASE_URL without the file: scheme, MEDIA_DIR, or BACKUP_ROOT),
  # $2 = name used in error messages.
  local p="$1"
  if [[ "$p" == /* ]]; then
    printf '%s\n' "$p"
    return
  fi
  if [[ -L "$APP_ROOT/current" || "$APP_ROOT" != "$ROOT_DIR" ]]; then
    local example="$APP_ROOT/data/${2##*.}"
    case "$2" in
      DATABASE_URL) example="$APP_ROOT/data/yyh.db" ;;
      MEDIA_DIR) example="$APP_ROOT/data/media" ;;
      BACKUP_ROOT) example="$APP_ROOT/data/backups" ;;
    esac
    # Release layout: the service resolves a relative path against its
    # WorkingDirectory, $APP_ROOT/current — i.e. inside the release symlink,
    # and deploy.sh runs from $APP_ROOT/repo. Shared state would land inside
    # a release or repo directory, so refuse to continue.
    die "$2 is relative ($1); with the $APP_ROOT/current symlink it resolves inside a release or repo directory. Use an absolute path such as $example"
  fi
  printf '%s\n' "$APP_ROOT/$p"
}

if [[ "$DATABASE_URL" == file:///* ]]; then
  DB_PATH="$(resolve_shared_path "${DATABASE_URL#file://}" "DATABASE_URL")"
elif [[ "$DATABASE_URL" == file://* ]]; then
  die "Remote SQLite hosts are not supported: $DATABASE_URL"
else
  DB_PATH="$(resolve_shared_path "${DATABASE_URL#file:}" "DATABASE_URL")"
fi

MEDIA_PATH="$(resolve_shared_path "$MEDIA_DIR" "MEDIA_DIR")"

# Acceptance gate: shared state must live outside the release symlink. A
# database or media dir resolved inside releases/ or current/ would be cut off
# from the rest of the app on the next switch and pruned with old releases.
case "$(readlink_f "$DB_PATH")" in
  "$APP_ROOT"/releases/*|"$APP_ROOT"/current/*) \
    die "DATABASE_URL resolves inside a release directory ($DB_PATH); it must point at shared storage such as $APP_ROOT/data/yyh.db" ;;
esac
case "$(readlink_f "$MEDIA_PATH")" in
  "$APP_ROOT"/releases/*|"$APP_ROOT"/current/*) \
    die "MEDIA_DIR resolves inside a release directory ($MEDIA_PATH); it must point at shared storage such as $APP_ROOT/data/media" ;;
esac

BACKUP_PATH="$(resolve_shared_path "$BACKUP_ROOT" "BACKUP_ROOT")"
BACKUP_RESOLVED="$(readlink_f "$BACKUP_PATH" 2>/dev/null || true)"
[[ -n "$BACKUP_RESOLVED" ]] \
  || die "BACKUP_ROOT could not be resolved ($BACKUP_PATH); it must point at shared storage such as $APP_ROOT/data/backups"

is_forbidden_backup_path() {
  local candidate="$1"
  local root="${2%/}"
  case "$candidate" in
    "$root/repo"|"$root/repo"/*|"$root/releases"|"$root/releases"/*|"$root/current"|"$root/current"/*)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

if is_forbidden_backup_path "$BACKUP_PATH" "$APP_ROOT" \
  || is_forbidden_backup_path "$BACKUP_RESOLVED" "$APP_ROOT" \
  || { [[ -n "$RAW_APP_ROOT" && "$RAW_APP_ROOT" != "$APP_ROOT" ]] && { is_forbidden_backup_path "$BACKUP_PATH" "$RAW_APP_ROOT" || is_forbidden_backup_path "$BACKUP_RESOLVED" "$RAW_APP_ROOT"; }; }; then
  die "BACKUP_ROOT resolves inside repo/releases/current ($BACKUP_PATH -> $BACKUP_RESOLVED); it must point at shared storage such as $APP_ROOT/data/backups"
fi
BACKUP_ROOT="$BACKUP_PATH"

if [[ -n "$DEPLOY_REF" ]]; then
  command -v git >/dev/null 2>&1 || die "git is required for --ref"
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "Not a git repository"
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || die "Working tree has uncommitted changes; commit or stash them first"
  log "Fetching origin and checking out $DEPLOY_REF (detached HEAD)"
  git fetch origin
  git checkout --detach "$DEPLOY_REF" >/dev/null
  DEPLOYED_SHA="$DEPLOY_REF"
elif [[ "$PULL" == true ]]; then
  command -v git >/dev/null 2>&1 || die "git is required for --pull"
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "Not a git repository"
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || die "Working tree has uncommitted changes; commit or stash them first"
  if [[ -z "$(git symbolic-ref --short -q HEAD || true)" ]]; then
    log "Currently on a detached HEAD; switching back to main before pulling"
    git checkout main
  fi
  log "Pulling latest code (fast-forward only)"
  git pull --ff-only
  DEPLOYED_SHA="$(git rev-parse HEAD)"
fi

TARGET_SHA="${DEPLOYED_SHA:-$(git rev-parse HEAD)}"
RELEASE_NAME="${DEPLOYED_SHA:-$TARGET_SHA}"
RELEASE_DIR="$APP_ROOT/releases/$RELEASE_NAME"
if [[ -e "$RELEASE_DIR" || -L "$RELEASE_DIR" ]]; then
  RELEASE_NAME="${RELEASE_NAME}-$(date -u +%Y%m%dT%H%M%SZ)-$$"
  RELEASE_DIR="$APP_ROOT/releases/$RELEASE_NAME"
fi
[[ ! -e "$RELEASE_DIR" && ! -L "$RELEASE_DIR" ]] || die "Release destination already exists: $RELEASE_DIR"
STAGING_RELEASE_DIR="$APP_ROOT/releases/.staging-${RELEASE_NAME}.$$"
[[ ! -e "$STAGING_RELEASE_DIR" && ! -L "$STAGING_RELEASE_DIR" ]] || die "Staging destination already exists"
RELEASE_OWNED=true
STAGING_OWNED=true

log "Preparing persistent directories"
mkdir -p "$MEDIA_PATH" "$(dirname "$DB_PATH")" "$APP_ROOT/releases"
log "Installing dependencies (pnpm install --frozen-lockfile)"
pnpm install --frozen-lockfile
if [[ "$RUN_CHECKS" == true ]]; then
  pnpm lint
  pnpm typecheck
fi

# Releases are immutable after assembly. -H only preserves hard links within
# this transfer; no --link-dest or cross-release inode sharing is assumed.
# Never copy an old repo build or shared state into the new release.
log "Assembling temporary release $STAGING_RELEASE_DIR"
rsync -aH --delete \
  --exclude '.git' --exclude 'data' --exclude '.env' --exclude '.env.*' \
  --exclude 'releases' --exclude 'current' --exclude 'bootstrap-backup' \
  --exclude 'repo' --exclude '.deploy-next.sh' \
  --exclude '.next' --exclude '.next.staging' --exclude '.next.prev' \
  "$ROOT_DIR/" "$STAGING_RELEASE_DIR/"

log "Verifying CI artifact against the new release's own dependencies"
pnpm exec node "$ROOT_DIR/scripts/deploy-artifact.ts" verify \
  --tar "$ARTIFACT_PATH" --manifest "$ARTIFACT_MANIFEST" \
  --sha256 "$ARTIFACT_SHA256" --git-sha "$TARGET_SHA" \
  --base-path "$SITE_BASE_PATH" \
  --staging-dir "$STAGING_RELEASE_DIR/.next" --root-dir "$STAGING_RELEASE_DIR"

if [[ -f "$DB_PATH" && "$SKIP_BACKUP" == false ]]; then
  log "Creating pre-deploy backup"
  mkdir -p "$BACKUP_ROOT"
  SNAPSHOT_DIR="$BACKUP_ROOT/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ)"
  pnpm archive:backup create "$SNAPSHOT_DIR"
  log "Backup saved to $SNAPSHOT_DIR"
elif [[ ! -f "$DB_PATH" ]]; then
  log "No existing database at $DB_PATH; skipping pre-deploy backup"
fi

log "Applying database migrations (payload migrate)"
pnpm payload migrate
MIGRATION_RAN=true

log "Publishing verified release $RELEASE_DIR"
mv "$STAGING_RELEASE_DIR" "$RELEASE_DIR"
RELEASE_PUBLISHED=true
pnpm exec node "$ROOT_DIR/scripts/deploy-artifact.ts" check-symlinks \
  --dir "$RELEASE_DIR/.next" --root-dir "$RELEASE_DIR"

PREVIOUS_LINK=""
if [[ -L "$APP_ROOT/current" ]]; then
  PREVIOUS_LINK="$(readlink "$APP_ROOT/current")"
fi

switch_link() {
  # Atomic symlink switch: build a new symlink under a temporary name in the
  # same directory, then rename over the old one (rename(2) is atomic), so no
  # intermediate state is ever observable.
  local tmp="$APP_ROOT/.current.tmp.$$"
  ln -sfn "$1" "$tmp" || return 1
  if [[ "$GNU_MV" == true ]]; then
    mv -T "$tmp" "$APP_ROOT/current"
  else
    # Local rehearsal hosts without GNU mv still need a single rename(2),
    # never unlink current first: a signal in that gap would lose the link.
    python3 -c 'import os,sys; os.replace(sys.argv[1], sys.argv[2])' "$tmp" "$APP_ROOT/current"
  fi
}

log "Switching $APP_ROOT/current -> ${RELEASE_DIR#"$APP_ROOT"/}"
switch_link "${RELEASE_DIR#"$APP_ROOT"/}"
RELEASE_ACTIVATED=true

if [[ "$SKIP_RESTART" == true ]]; then
  log "Done (restart skipped). The symlink now points at the new release;"
  log "activate it with: systemctl restart $SERVICE_NAME"
  exit 0
fi

restart_systemd() {
  if [[ "$(id -u)" -eq 0 ]]; then
    systemctl restart "$SERVICE_NAME"
  else
    sudo systemctl restart "$SERVICE_NAME"
  fi
}

restart_pm2() {
  if pm2 describe "$SERVICE_NAME" >/dev/null 2>&1; then
    pm2 reload "$SERVICE_NAME" --update-env
  else
    pm2 start "$APP_ROOT/current/node_modules/next/dist/bin/next" \
      --name "$SERVICE_NAME" -- start --hostname 127.0.0.1 --port "$PORT"
  fi
}

if [[ "$SERVICE_MANAGER" == "auto" ]]; then
  if command -v systemctl >/dev/null 2>&1 && systemctl cat "$SERVICE_NAME.service" >/dev/null 2>&1; then
    SERVICE_MANAGER="systemd"
  elif command -v pm2 >/dev/null 2>&1 && pm2 describe "$SERVICE_NAME" >/dev/null 2>&1; then
    SERVICE_MANAGER="pm2"
  else
    SERVICE_MANAGER="none"
  fi
fi

restart_service() {
  case "$SERVICE_MANAGER" in
    systemd)
      if ! command -v systemctl >/dev/null 2>&1; then
        printf '[deploy] ERROR: systemctl is not available\n' >&2
        return 1
      fi
      log "Restarting systemd service $SERVICE_NAME"
      restart_systemd
      ;;
    pm2)
      if ! command -v pm2 >/dev/null 2>&1; then
        printf '[deploy] ERROR: pm2 is not available\n' >&2
        return 1
      fi
      log "Reloading pm2 process $SERVICE_NAME"
      restart_pm2
      ;;
    none)
      log "No process manager restarted. Start the app with:"
      log "  cd $APP_ROOT/current && pnpm start --hostname 127.0.0.1 --port $PORT"
      ;;
    *)
      printf '[deploy] ERROR: Invalid SERVICE_MANAGER: %s (expected auto, systemd, pm2 or none)\n' "$SERVICE_MANAGER" >&2
      return 1
      ;;
  esac
}

HEALTH_CONFIRMED=false
probe_health() {
  local timeout_seconds="$1"
  HEALTH_OK=false
  HEALTH_CODE=""
  HEALTH_BODY=""
  CURL_STATUS=""
  local attempt probe response status
  for ((attempt = 1; attempt <= timeout_seconds; attempt++)); do
    # Probe in a subshell that reports curl's own exit status: a transport
    # failure (e.g. exit 18 with a partial body) must be rejected, never
    # parsed as a success. Explicit connect/max timeouts prevent a single hung
    # request from blowing past the configured probe window.
    probe="$(
      response="$(curl -sS --connect-timeout 2 --max-time 5 -w $'\n%{http_code}' "$HEALTH_URL" 2>/dev/null)" && status=0 || status=$?
      printf '%s\n__curl_exit__=%s\n' "${response:-}" "$status"
    )"
    CURL_STATUS="${probe##*$'\n__curl_exit__='}"
    HEALTH_BODY="${probe%$'\n'__curl_exit__=*}"
    HEALTH_CODE="${HEALTH_BODY##*$'\n'}"
    HEALTH_BODY="${HEALTH_BODY%"$HEALTH_CODE"}"
    HEALTH_BODY="${HEALTH_BODY%$'\n'}"
    if [[ "$CURL_STATUS" == "0" && "$HEALTH_CODE" == "200" ]] \
      && printf '%s' "$HEALTH_BODY" | pnpm exec node -e 'const b = JSON.parse(require("fs").readFileSync(0)); process.exit(b && b.status === "ok" ? 0 : 1)' 2>/dev/null; then
      HEALTH_OK=true
      return 0
    fi
    if (( attempt < timeout_seconds )); then
      sleep 1
    fi
  done
  return 1
}

rollback_release() {
  local reason="$1"
  trap - ERR
  set +e # Best-effort recovery must reach migration diagnostics even on errors.
  if [[ -n "$PREVIOUS_LINK" && "$(readlink_f "$APP_ROOT/$PREVIOUS_LINK")" != "$(readlink_f "$RELEASE_DIR")" ]]; then
    log "Rolling back: $APP_ROOT/current -> $PREVIOUS_LINK"
    if switch_link "$PREVIOUS_LINK"; then
      local previous_dir
      previous_dir="$(readlink_f "$APP_ROOT/current")"
      if [[ -d "$previous_dir/.next" ]] && ! pnpm exec node "$ROOT_DIR/scripts/deploy-artifact.ts" check-symlinks \
        --dir "$previous_dir/.next" --root-dir "$previous_dir"; then
        printf '[deploy] WARN: Previous release symlink verification failed; rollback health NOT confirmed\n' >&2
      elif ! restart_service; then
        printf '[deploy] WARN: Rollback service restart failed; rollback health NOT confirmed\n' >&2
      elif [[ "$SERVICE_MANAGER" != none && -n "$HEALTH_URL" ]]; then
        if probe_health "$HEALTH_ROLLBACK_TIMEOUT_SECONDS"; then
          log "Rollback health probe passed: previous release is serving again."
        else
          printf '[deploy] WARN: Rollback health probe failed; previous service health is NOT confirmed (HTTP %s, curl exit %s)\n' \
            "${HEALTH_CODE:-<none>}" "${CURL_STATUS:-<none>}" >&2
        fi
      else
        log "Rollback health probe skipped; previous service health is NOT confirmed."
      fi
      # Only delete our failed release after current has safely moved away.
      RELEASE_ACTIVATED=false
      rm -rf "$RELEASE_DIR"
    else
      printf '[deploy] WARN: Failed to restore current; rollback health NOT confirmed\n' >&2
    fi
  else
    printf '[deploy] WARN: No distinct previous release; recovery requires manual intervention\n' >&2
  fi
  if [[ "$MIGRATION_RAN" == true ]]; then
    if [[ -n "$SNAPSHOT_DIR" ]]; then
      printf '[deploy] WARN: Database migrations (payload migrate) were NOT automatically rolled back. Assess compatibility against pre-deploy snapshot: %s\n' "$SNAPSHOT_DIR" >&2
    else
      printf '[deploy] WARN: Database migrations (payload migrate) were NOT automatically rolled back. No pre-deploy snapshot was created; manually inspect the database.\n' >&2
    fi
  fi
  die "$reason"
}

trap - ERR
if ! restart_service; then
  rollback_release "Initial service restart failed for $SERVICE_NAME ($SERVICE_MANAGER)"
fi
trap 'printf "[deploy] Failed at line %d\n" "$LINENO" >&2' ERR
if [[ "$SERVICE_MANAGER" != none && -n "$HEALTH_URL" ]]; then
  log "Waiting for health check at $HEALTH_URL"
  trap - ERR
  probe_health "$HEALTH_TIMEOUT_SECONDS" || true
  trap 'printf "[deploy] Failed at line %d\n" "$LINENO" >&2' ERR
  if [[ "$HEALTH_OK" != true ]]; then
    rollback_release "Health check failed after ${HEALTH_TIMEOUT_SECONDS}s (HTTP ${HEALTH_CODE:-<none>}, curl exit ${CURL_STATUS:-<none>})"
  fi
  HEALTH_CONFIRMED=true
  log "Health check passed."
else
  log "Health gate skipped: release pruning and deployed-sha recording are skipped."
fi

if [[ "$HEALTH_CONFIRMED" == true && "$SKIP_PRUNE" == false ]]; then
  log "Pruning releases in $APP_ROOT/releases (keep $RELEASE_KEEP)"
  PROTECTED_CURRENT="$(readlink_f "$APP_ROOT/current" || true)"
  PROTECTED_PREVIOUS=""
  if [[ -n "$PREVIOUS_LINK" ]]; then
    PROTECTED_PREVIOUS="$(readlink_f "$APP_ROOT/$PREVIOUS_LINK" 2>/dev/null || true)"
  fi
  kept=0
  # Newest first by mtime; names are SHAs or UTC timestamps so mtime order is
  # the deploy order.
  while IFS= read -r dir; do
    [[ -d "$dir" ]] || continue
    kept=$((kept + 1))
    if [[ "$kept" -le "$RELEASE_KEEP" ]]; then
      continue
    fi
    resolved="$(readlink_f "$dir")"
    if [[ "$resolved" == "$PROTECTED_CURRENT" || "$resolved" == "$PROTECTED_PREVIOUS" ]]; then
      continue
    fi
    log "Removing old release: $dir"
    rm -rf "$dir"
  done < <(ls -1dt "$APP_ROOT/releases"/*/ 2>/dev/null || true)

  log "Pruning pre-deploy backups in $BACKUP_ROOT (keep ${BACKUP_KEEP:-7})"
  # payload's CLI parser drops unknown flags, so the separator keeps --keep intact
  if ! pnpm archive:backup prune "$BACKUP_ROOT" -- --keep "${BACKUP_KEEP:-7}"; then
    printf '[deploy] WARN: backup pruning failed (non-fatal, continuing)\n' >&2
  fi
fi

if [[ "$HEALTH_CONFIRMED" == true && -n "$DEPLOYED_SHA" ]]; then
  mkdir -p "$APP_ROOT/data"
  printf '%s\n' "$DEPLOYED_SHA" > "$APP_ROOT/data/deployed-sha"
  log "Recorded deployed SHA to $APP_ROOT/data/deployed-sha: $DEPLOYED_SHA"
fi

log "Deployment complete. current -> $(readlink "$APP_ROOT/current")"
