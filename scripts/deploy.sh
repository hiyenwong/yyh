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
  # Canonical absolute path; GNU readlink -f on Linux, fallbacks elsewhere so
  # the scripts stay testable on non-GNU rehearsal hosts.
  if readlink -f / >/dev/null 2>&1; then
    readlink -f "$1"
  elif command -v greadlink >/dev/null 2>&1; then
    greadlink -f "$1"
  else
    python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$1"
  fi
}

PULL=false
RUN_CHECKS=false
SKIP_BACKUP=false
SKIP_RESTART=false
SKIP_PRUNE=false
DEPLOY_REF=""
DEPLOYED_SHA=""

usage() {
  cat <<'EOF'
Usage: scripts/deploy.sh [options]

Builds a release into APP_ROOT/releases/<sha>/ and atomically switches the
APP_ROOT/current symlink to it. Shared state (SQLite DB, media, backups,
deployed-sha marker, .env) lives in APP_ROOT outside the symlink and is never
copied into a release. If the post-switch health gate fails, the symlink is
switched back to the previous release and the service is restarted again.

Options:
  --pull          Pull latest code with git (fast-forward only) before deploying
  --ref <SHA>     Fetch origin and check out the given 40-character commit SHA
                  (detached HEAD; mutually exclusive with --pull; the SHA is
                  recorded to data/deployed-sha once the health gate passes)
  --checks        Run lint and typecheck before building
  --skip-backup   Skip the pre-deploy SQLite + media snapshot
  --skip-restart  Build and stage the release under releases/ and switch the
                  current symlink, but do not restart the service or run the
                  health gate (a later `systemctl restart` activates it)
  --skip-prune    Skip pruning of old releases and pre-deploy backups after a
                  healthy deploy
  -h, --help      Show this help

Environment (loaded from $APP_ROOT/.env, then ENV_FILE, or .env.production /
.env in this checkout; existing environment variables take precedence):
  APP_ENV=production
  CONTENT_SOURCE=payload
  DATABASE_URL=file:/srv/yyh/data/yyh.db   # absolute path recommended so the
  MEDIA_DIR=/srv/yyh/data/media            # DB/media stay shared via the symlink
  SITE_URL=https://your-domain.com
  PAYLOAD_SECRET=...          # at least 32 characters
  PREVIEW_SECRET=...          # at least 32 characters

Optional deploy settings:
  ENV_FILE                    # dotenv file to load (default: $APP_ROOT/.env,
                              # then .env.production, then .env)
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

resolve_env_file() {
  if [[ -n "${ENV_FILE:-}" ]]; then
    [[ -f "$ENV_FILE" ]] || die "ENV_FILE not found: $ENV_FILE"
    printf '%s\n' "$ENV_FILE"
  elif [[ -f "$APP_ROOT/.env" ]]; then
    printf '%s\n' "$APP_ROOT/.env"
  elif [[ -f .env.production ]]; then
    printf '%s\n' ".env.production"
  elif [[ -f .env ]]; then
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
HEALTH_URL="${HEALTH_URL-http://127.0.0.1:${PORT}${SITE_BASE_PATH}/api/health}"
SERVICE_MANAGER="${SERVICE_MANAGER:-auto}"
SERVICE_NAME="${SERVICE_NAME:-yyh}"
RELEASE_KEEP="${RELEASE_KEEP:-3}"
BACKUP_ROOT="${BACKUP_ROOT:-$APP_ROOT/data/backups}"

command -v pnpm >/dev/null 2>&1 || die "pnpm is required. Activate it with: corepack enable && corepack prepare pnpm@10.31.0 --activate"
command -v curl >/dev/null 2>&1 || die "curl is required for the health check"

# rename-over (mv -T) is what makes the symlink switch atomic; it needs GNU mv
# (production is Linux). Rehearsal hosts without it (e.g. macOS) use a
# documented two-step fallback in switch_link.
GNU_MV=false
mv --version >/dev/null 2>&1 && GNU_MV=true

NODE_VERSION="$(pnpm exec node -p 'process.versions.node')"
[[ "${NODE_VERSION%%.*}" == "24" ]] || die "Node.js 24 is required (resolved: $NODE_VERSION). Run with pnpm so useNodeVersion is applied."

[[ "$APP_ENV" == "production" ]] || die "APP_ENV must be production"
[[ "$CONTENT_SOURCE" == "payload" ]] || die "CONTENT_SOURCE must be payload in production"
if [[ "${SITE_URL:-}" != https://* ]]; then
  [[ "${SITE_URL:-}" =~ ^http://([0-9]{1,3}\.){3}[0-9]{1,3}(/|$) ]] \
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
  # $1 = raw path (DATABASE_URL without the file: scheme, or MEDIA_DIR),
  # $2 = name used in error messages.
  local p="$1"
  if [[ "$p" == /* ]]; then
    printf '%s\n' "$p"
    return
  fi
  if [[ -L "$APP_ROOT/current" ]]; then
    # Release layout: the service resolves a relative path against its
    # WorkingDirectory, $APP_ROOT/current — i.e. inside the release symlink.
    # The DB or media would vanish from the app's view on the next switch and
    # be pruned with the old release, so refuse to continue.
    die "$2 is relative ($1); with the $APP_ROOT/current symlink the service resolves it inside a release. Use an absolute path such as $APP_ROOT/data/${2##*.}"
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

RELEASE_NAME="${DEPLOYED_SHA:-$(date -u +%Y%m%dT%H%M%SZ)}"
RELEASE_DIR="$APP_ROOT/releases/$RELEASE_NAME"

log "Preparing persistent directories"
mkdir -p "$MEDIA_PATH" "$(dirname "$DB_PATH")" "$APP_ROOT/releases"

log "Installing dependencies (pnpm install --frozen-lockfile)"
pnpm install --frozen-lockfile

if [[ "$RUN_CHECKS" == true ]]; then
  log "Running lint and typecheck"
  pnpm lint
  pnpm typecheck
fi

log "Building Next.js production bundle"
pnpm build

log "Staging release $RELEASE_DIR"
# Copy the built tree so the release is self-contained and old releases can be
# pruned by simply deleting their directory. Shared state (.env*, data/) and
# VCS metadata never enter a release. Releases are immutable after staging.
# -H preserves hard links within this transfer only; separate releases do not
# share inodes automatically (there is no --link-dest).
rsync -aH --delete \
  --exclude '.git' \
  --exclude 'data' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude 'releases' \
  --exclude 'current' \
  --exclude 'bootstrap-backup' \
  --exclude 'repo' \
  --exclude '.deploy-next.sh' \
  "$ROOT_DIR/" "$RELEASE_DIR/"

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

PREVIOUS_LINK=""
if [[ -L "$APP_ROOT/current" ]]; then
  PREVIOUS_LINK="$(readlink "$APP_ROOT/current")"
fi

switch_link() {
  # Atomic symlink switch: build a new symlink under a temporary name in the
  # same directory, then rename over the old one (rename(2) is atomic), so no
  # intermediate state is ever observable.
  local tmp="$APP_ROOT/.current.tmp.$$"
  ln -sfn "$1" "$tmp"
  if [[ "$GNU_MV" == true ]]; then
    mv -T "$tmp" "$APP_ROOT/current"
  else
    # Non-GNU mv (e.g. a macOS rehearsal host): rename-over a symlink is a
    # single unlink+rename there, so the two-step fallback is equivalent.
    rm -f "$APP_ROOT/current"
    mv "$tmp" "$APP_ROOT/current"
  fi
}

log "Switching $APP_ROOT/current -> ${RELEASE_DIR#"$APP_ROOT"/}"
switch_link "${RELEASE_DIR#"$APP_ROOT"/}"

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
      command -v systemctl >/dev/null 2>&1 || die "systemctl is not available"
      log "Restarting systemd service $SERVICE_NAME"
      restart_systemd
      ;;
    pm2)
      command -v pm2 >/dev/null 2>&1 || die "pm2 is not available"
      log "Reloading pm2 process $SERVICE_NAME"
      restart_pm2
      ;;
    none)
      log "No process manager restarted. Start the app with:"
      log "  cd $APP_ROOT/current && pnpm start --hostname 127.0.0.1 --port $PORT"
      ;;
    *) die "Invalid SERVICE_MANAGER: $SERVICE_MANAGER (expected auto, systemd, pm2 or none)" ;;
  esac
}

HEALTH_CONFIRMED=false
health_probe() {
  # Prints the last probe's HTTP code and body via globals; returns 0 only on
  # HTTP 200 with top-level "status":"ok" JSON. Probes run in a subshell that
  # reports curl's own exit status: a transport failure (e.g. exit 18 with a
  # partial body) must be rejected, never parsed as a success.
  local probe
  probe="$(
    response="$(curl -sS -w $'\n%{http_code}' "$HEALTH_URL" 2>/dev/null)" && status=0 || status=$?
    printf '%s\n__curl_exit__=%s\n' "${response:-}" "$status"
  )"
  CURL_STATUS="${probe##*$'\n__curl_exit__='}"
  HEALTH_BODY="${probe%$'\n'__curl_exit__=*}"
  HEALTH_CODE="${HEALTH_BODY##*$'\n'}"
  HEALTH_BODY="${HEALTH_BODY%"$HEALTH_CODE"}"
  HEALTH_BODY="${HEALTH_BODY%$'\n'}"
  [[ "$CURL_STATUS" == "0" && "$HEALTH_CODE" == "200" ]] \
    && printf '%s' "$HEALTH_BODY" | pnpm exec node -e 'const b = JSON.parse(require("fs").readFileSync(0)); process.exit(b && b.status === "ok" ? 0 : 1)' 2>/dev/null
}

if [[ "$SERVICE_MANAGER" != "none" && -n "$HEALTH_URL" ]]; then
  log "Waiting for health check at $HEALTH_URL (requires HTTP 200 with top-level \"status\":\"ok\" JSON)"
  restart_service
  HEALTH_OK=false
  HEALTH_CODE=""
  HEALTH_BODY=""
  CURL_STATUS=""
  # Probes fail by design while the app warms up, so silence the ERR trap for
  # the retry loop; re-arm it afterwards.
  trap - ERR
  for _ in {1..30}; do
    if health_probe; then
      HEALTH_OK=true
      break
    fi
    sleep 1
  done
  trap 'printf "[deploy] Failed at line %d\n" "$LINENO" >&2' ERR

  if [[ "$HEALTH_OK" != true && -n "$PREVIOUS_LINK" ]]; then
    # Roll back: point the symlink at the previous release and restart, so the
    # production app recovers even though this deploy failed.
    printf '[deploy] ALERT: health gate failed after 30s (last HTTP %s, curl exit %s, body: %s)\n' \
      "${HEALTH_CODE:-<no response>}" "${CURL_STATUS:-<none>}" "${HEALTH_BODY:-<empty>}" >&2
    log "Rolling back: $APP_ROOT/current -> $PREVIOUS_LINK"
    switch_link "$PREVIOUS_LINK"
    trap - ERR
    restart_service || true
    for _ in {1..15}; do
      if health_probe; then
        log "Rollback health check passed; previous release is serving again."
        break
      fi
      sleep 1
    done
    trap 'printf "[deploy] Failed at line %d\n" "$LINENO" >&2' ERR
    rm -rf "$RELEASE_DIR"
    die "Deployment FAILED and was rolled back to $PREVIOUS_LINK; release $RELEASE_NAME removed. Investigate before redeploying."
  fi

  if [[ "$HEALTH_OK" != true ]]; then
    die "Health check failed after 30s: $HEALTH_URL (last HTTP ${HEALTH_CODE:-<no response>}, curl exit ${CURL_STATUS:-<none>}, body: ${HEALTH_BODY:-<empty>})"
  fi
  HEALTH_CONFIRMED=true
  log "Health check passed."
else
  log "Health gate skipped (SERVICE_MANAGER=$SERVICE_MANAGER, HEALTH_URL=${HEALTH_URL:-<empty>})"
  log "Prepare-only deploy: release pruning and data/deployed-sha recording are skipped."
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
