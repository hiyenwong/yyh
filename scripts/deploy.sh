#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

log() { printf '[deploy] %s\n' "$*"; }
die() { printf '[deploy] ERROR: %s\n' "$*" >&2; exit 1; }
trap 'printf "[deploy] Failed at line %d\n" "$LINENO" >&2' ERR

PULL=false
RUN_CHECKS=false
SKIP_BACKUP=false
SKIP_RESTART=false
SKIP_PRUNE=false
DEPLOY_REF=""
DEPLOYED_SHA=""
PREV_SHA=""
ARTIFACT_PATH=""
ARTIFACT_MANIFEST=""
ARTIFACT_SHA256=""

STAGING_DIR="$ROOT_DIR/.next.staging"
PREV_NEXT_DIR="$ROOT_DIR/.next.prev"
SWAP_IN_PROGRESS=false
SWAPPED_NEXT=false
HAD_PREV_NEXT=false
SNAPSHOT_DIR=""
MIGRATION_RAN=false

cleanup_staging() {
  # Recover .next if interrupted (INT/TERM/HUP) between the two mv operations.
  # Note: SIGKILL or sudden power loss cannot run shell traps and is an inherent
  # single-directory limit (full immutable release-dir isolation belongs to PR #27).
  if [[ "$SWAP_IN_PROGRESS" == true && ! -d "$ROOT_DIR/.next" && -d "$PREV_NEXT_DIR" ]]; then
    printf '[deploy] WARN: Interrupted during .next swap; restoring .next.prev back to .next\n' >&2
    mv "$PREV_NEXT_DIR" "$ROOT_DIR/.next" || true
  fi
  rm -rf "$STAGING_DIR"
}
trap cleanup_staging EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

usage() {
  cat <<'EOF'
Usage: scripts/deploy.sh [options]

Options:
  --pull                     Pull latest code with git (fast-forward only) before deploying
  --ref <SHA>                Fetch origin and check out the given 40-character commit SHA
                             (detached HEAD; mutually exclusive with --pull; the SHA is
                             recorded to data/deployed-sha once the health gate passes)
  --artifact <path>          Deploy a prebuilt .next tarball (.tar.gz) instead of running
                             a local `next build` (requires --artifact-manifest and --artifact-sha256)
  --artifact-manifest <path> JSON manifest accompanying --artifact
  --artifact-sha256 <hex>    Expected 64-character hex SHA-256 of --artifact
  --checks                   Run lint and typecheck before building
  --skip-backup              Skip the pre-deploy SQLite + media snapshot
  --skip-restart             Install, stage/build, backup and migrate without restarting the app
  --skip-prune               Skip pruning of old pre-deploy backups after a healthy deploy
  -h, --help                 Show this help

Environment (loaded from ENV_FILE, or .env.production / .env):
  APP_ENV=production
  CONTENT_SOURCE=payload
  DATABASE_URL=file:./data/yyh.db
  MEDIA_DIR=./data/media
  SITE_URL=https://your-domain.com
  PAYLOAD_SECRET=...          # at least 32 characters
  PREVIEW_SECRET=...          # at least 32 characters

Optional deploy settings:
  ENV_FILE                          # dotenv file to load (default: .env.production, then .env)
  BACKUP_ROOT=./data/backups        # parent dir for pre-deploy snapshots
  BACKUP_KEEP=7                     # pre-deploy snapshots to keep when pruning
  SERVICE_MANAGER=auto              # auto | systemd | pm2 | none
  SERVICE_NAME=yyh                  # systemd unit or pm2 process name
  PORT=3000                         # local listener port used by pm2 and health check
  HEALTH_URL=http://127.0.0.1:${PORT}/api/health   # set empty to disable
  HEALTH_TIMEOUT_SECONDS=30         # max seconds to wait for health check
  HEALTH_ROLLBACK_TIMEOUT_SECONDS=5 # short health probe after rollback restart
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

if [[ -n "$ARTIFACT_PATH" || -n "$ARTIFACT_MANIFEST" || -n "$ARTIFACT_SHA256" ]]; then
  [[ -n "$ARTIFACT_PATH" && -n "$ARTIFACT_MANIFEST" && -n "$ARTIFACT_SHA256" ]] \
    || die "--artifact, --artifact-manifest, and --artifact-sha256 must all be provided together"
  [[ -f "$ARTIFACT_PATH" ]] || die "Artifact tarball not found: $ARTIFACT_PATH"
  [[ -f "$ARTIFACT_MANIFEST" ]] || die "Artifact manifest not found: $ARTIFACT_MANIFEST"
  [[ "$ARTIFACT_SHA256" =~ ^[0-9a-fA-F]{64}$ ]] || die "--artifact-sha256 must be a 64-character hex SHA-256, got: $ARTIFACT_SHA256"
  ARTIFACT_SHA256="$(printf '%s' "$ARTIFACT_SHA256" | tr 'A-F' 'a-f')"
fi

resolve_env_file() {
  if [[ -n "${ENV_FILE:-}" ]]; then
    [[ -f "$ENV_FILE" ]] || die "ENV_FILE not found: $ENV_FILE"
    printf '%s\n' "$ENV_FILE"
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
if [[ ! "$SITE_BASE_PATH" =~ ^$|^(/[A-Za-z0-9._-]+)+$ ]]; then
  die "Invalid SITE_BASE_PATH: $SITE_BASE_PATH"
fi
HEALTH_URL="${HEALTH_URL-http://127.0.0.1:${PORT}${SITE_BASE_PATH}/api/health}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-30}"
[[ "$HEALTH_TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]] || die "HEALTH_TIMEOUT_SECONDS must be a positive integer, got: $HEALTH_TIMEOUT_SECONDS"
HEALTH_ROLLBACK_TIMEOUT_SECONDS="${HEALTH_ROLLBACK_TIMEOUT_SECONDS:-5}"
[[ "$HEALTH_ROLLBACK_TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]] || die "HEALTH_ROLLBACK_TIMEOUT_SECONDS must be a positive integer, got: $HEALTH_ROLLBACK_TIMEOUT_SECONDS"
SERVICE_MANAGER="${SERVICE_MANAGER:-auto}"
SERVICE_NAME="${SERVICE_NAME:-yyh}"
BACKUP_ROOT="${BACKUP_ROOT:-$ROOT_DIR/data/backups}"

command -v pnpm >/dev/null 2>&1 || die "pnpm is required. Activate it with: corepack enable && corepack prepare pnpm@10.31.0 --activate"
command -v curl >/dev/null 2>&1 || die "curl is required for the health check"

NODE_VERSION="$(pnpm exec node -p 'process.versions.node')"
[[ "${NODE_VERSION%%.*}" == "24" ]] || die "Node.js 24 is required (resolved: $NODE_VERSION). Run with pnpm so useNodeVersion is applied."

[[ "$APP_ENV" == "production" ]] || die "APP_ENV must be production"
[[ "$CONTENT_SOURCE" == "payload" ]] || die "CONTENT_SOURCE must be payload in production"
if [[ "${SITE_URL:-}" != https://* ]]; then
  [[ "${SITE_URL:-}" =~ ^http://([0-9]{1,3}\.){3}[0-9]{1,3}(/|$|:) ]] \
    || die "SITE_URL must use HTTPS, or an IP address such as http://203.0.113.10"
fi
PAYLOAD_SECRET="${PAYLOAD_SECRET:-}"
PREVIEW_SECRET="${PREVIEW_SECRET:-}"
[[ "${#PAYLOAD_SECRET}" -ge 32 ]] || die "PAYLOAD_SECRET must contain at least 32 characters"
[[ "${#PREVIEW_SECRET}" -ge 32 ]] || die "PREVIEW_SECRET must contain at least 32 characters"
[[ "$PAYLOAD_SECRET" != "$PREVIEW_SECRET" ]] || die "PAYLOAD_SECRET and PREVIEW_SECRET must be different"
[[ "${DATABASE_URL:-}" == file:?* ]] || die "DATABASE_URL must be a SQLite file URL (e.g. file:./data/yyh.db)"
[[ -n "${MEDIA_DIR:-}" ]] || die "MEDIA_DIR is required"

if [[ "$DATABASE_URL" == file:///* ]]; then
  DB_PATH="${DATABASE_URL#file://}"
elif [[ "$DATABASE_URL" == file://* ]]; then
  die "Remote SQLite hosts are not supported: $DATABASE_URL"
else
  DB_PATH="${DATABASE_URL#file:}"
  [[ "$DB_PATH" == /* ]] || DB_PATH="$ROOT_DIR/$DB_PATH"
fi

MEDIA_PATH="$MEDIA_DIR"
[[ "$MEDIA_PATH" == /* ]] || MEDIA_PATH="$ROOT_DIR/$MEDIA_PATH"

# Capture previous deployed SHA before checkout/pull for honest manual recovery
# guidance only (never triggers automatic git checkout or pnpm install on rollback).
if [[ -f "$ROOT_DIR/data/deployed-sha" ]]; then
  candidate_prev_sha="$(tr -d '[:space:]' < "$ROOT_DIR/data/deployed-sha")"
  if [[ "$candidate_prev_sha" =~ ^[0-9a-fA-F]{40}$ ]]; then
    PREV_SHA="$(printf '%s' "$candidate_prev_sha" | tr 'A-F' 'a-f')"
  fi
fi
if [[ -z "$PREV_SHA" ]] && command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  candidate_prev_sha="$(git rev-parse HEAD 2>/dev/null || true)"
  if [[ "$candidate_prev_sha" =~ ^[0-9a-fA-F]{40}$ ]]; then
    PREV_SHA="$(printf '%s' "$candidate_prev_sha" | tr 'A-F' 'a-f')"
  fi
fi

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

TARGET_SHA="${DEPLOYED_SHA:-}"
if [[ -z "$TARGET_SHA" && -n "$ARTIFACT_PATH" ]]; then
  command -v git >/dev/null 2>&1 || die "git is required to verify artifact gitSha"
  TARGET_SHA="$(git rev-parse HEAD)"
fi

log "Preparing persistent directories"
mkdir -p "$MEDIA_PATH" "$(dirname "$DB_PATH")"

log "Installing dependencies (pnpm install --frozen-lockfile)"
pnpm install --frozen-lockfile

if [[ "$RUN_CHECKS" == true ]]; then
  log "Running lint and typecheck"
  pnpm lint
  pnpm typecheck
fi

if [[ -n "$ARTIFACT_PATH" ]]; then
  log "Staging and verifying prebuilt Next.js artifact into .next.staging"
  pnpm exec node "$ROOT_DIR/scripts/deploy-artifact.ts" verify \
    --tar "$ARTIFACT_PATH" \
    --manifest "$ARTIFACT_MANIFEST" \
    --sha256 "$ARTIFACT_SHA256" \
    --git-sha "$TARGET_SHA" \
    --base-path "$SITE_BASE_PATH" \
    --staging-dir "$STAGING_DIR" \
    --root-dir "$ROOT_DIR"
else
  log "Building Next.js production bundle locally (RAYON_NUM_THREADS=1)"
  RAYON_NUM_THREADS=1 "$ROOT_DIR/node_modules/.bin/next" build
fi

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

if [[ -n "$ARTIFACT_PATH" ]]; then
  log "Swapping verified .next.staging into .next"
  rm -rf "$PREV_NEXT_DIR"
  # Single-directory two-mv swap; guarded against INT/TERM/HUP via SWAP_IN_PROGRESS
  # (SIGKILL/power-loss remains a single-directory limit addressed in PR #27).
  SWAP_IN_PROGRESS=true
  if [[ -d "$ROOT_DIR/.next" ]]; then
    mv "$ROOT_DIR/.next" "$PREV_NEXT_DIR"
    HAD_PREV_NEXT=true
  fi
  if ! mv "$STAGING_DIR" "$ROOT_DIR/.next"; then
    if [[ "$HAD_PREV_NEXT" == true && -d "$PREV_NEXT_DIR" && ! -d "$ROOT_DIR/.next" ]]; then
      mv "$PREV_NEXT_DIR" "$ROOT_DIR/.next" || true
    fi
    SWAP_IN_PROGRESS=false
    die "Failed to move .next.staging into .next"
  fi
  SWAP_IN_PROGRESS=false
  SWAPPED_NEXT=true
fi

if [[ "$SKIP_RESTART" == true ]]; then
  log "Done (restart skipped). Start with: pnpm start --hostname 127.0.0.1 --port $PORT"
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
    pm2 start "$ROOT_DIR/node_modules/next/dist/bin/next" \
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
      log "  pnpm start --hostname 127.0.0.1 --port $PORT"
      ;;
    *)
      printf '[deploy] ERROR: Invalid SERVICE_MANAGER: %s (expected auto, systemd, pm2 or none)\n' "$SERVICE_MANAGER" >&2
      return 1
      ;;
  esac
}

HEALTH_OK=false
HEALTH_CODE=""
HEALTH_BODY=""
CURL_STATUS=""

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

rollback_next_bundle() {
  local reason="$1"
  # Silence ERR trap inside rollback so no intermediate failure swallows
  # symlink/health diagnostics or the honest database migration warning.
  trap - ERR

  local prev_ref="${PREV_SHA:-<previous-sha>}"

  if [[ "$SWAPPED_NEXT" == true && "$HAD_PREV_NEXT" == true && -d "$PREV_NEXT_DIR" ]]; then
    log "Rollback triggered (${reason}): restoring previous .next bundle from .next.prev"
    rm -rf "$ROOT_DIR/.next"
    if ! mv "$PREV_NEXT_DIR" "$ROOT_DIR/.next"; then
      printf '[deploy] ERROR: Failed to restore .next.prev back to .next; manual intervention required\n' >&2
    else
      if pnpm exec node "$ROOT_DIR/scripts/deploy-artifact.ts" check-symlinks \
        --dir "$ROOT_DIR/.next" \
        --root-dir "$ROOT_DIR"; then
        if ! restart_service; then
          printf '[deploy] ERROR: Rollback service restart failed for %s; manual intervention required\n' "$SERVICE_NAME" >&2
        elif [[ "$SERVICE_MANAGER" != "none" && -n "$HEALTH_URL" ]]; then
          log "Running short rollback health probe (${HEALTH_ROLLBACK_TIMEOUT_SECONDS}s) at $HEALTH_URL"
          if probe_health "$HEALTH_ROLLBACK_TIMEOUT_SECONDS"; then
            log "Rollback health probe passed: previous .next bundle is serving healthy responses"
          else
            printf '[deploy] WARN: Rollback restart exited 0, but rollback health probe failed after %ss at %s (last HTTP %s, curl exit %s); previous service health is NOT confirmed\n' \
              "$HEALTH_ROLLBACK_TIMEOUT_SECONDS" "$HEALTH_URL" "${HEALTH_CODE:-<no response>}" "${CURL_STATUS:-<none>}" >&2
          fi
        else
          log "Rollback restart exited 0 (rollback health probe skipped: SERVICE_MANAGER=$SERVICE_MANAGER, HEALTH_URL=${HEALTH_URL:-<empty>})"
        fi
      else
        printf '[deploy] ERROR: Restored .next bundle has broken/dangling symlinks because pnpm install updated node_modules for this release. Previous service health is NOT restored. Re-run CI deploy for previous SHA (%s) or manually run: git checkout %s && pnpm install --frozen-lockfile\n' \
          "$prev_ref" "$prev_ref" >&2
      fi
    fi
  fi

  if [[ "$MIGRATION_RAN" == true ]]; then
    if [[ -n "$SNAPSHOT_DIR" ]]; then
      printf '[deploy] WARN: Database migrations (payload migrate) were NOT automatically rolled back. Manually assess database compatibility against pre-deploy snapshot: %s\n' "$SNAPSHOT_DIR" >&2
    else
      printf '[deploy] WARN: Database migrations (payload migrate) were NOT automatically rolled back. No pre-deploy snapshot was created; manually inspect the database before retrying.\n' >&2
    fi
  fi

  die "$reason"
}

trap - ERR
if ! restart_service; then
  rollback_next_bundle "Initial service restart failed for $SERVICE_NAME ($SERVICE_MANAGER)"
fi
trap 'printf "[deploy] Failed at line %d\n" "$LINENO" >&2' ERR

HEALTH_CONFIRMED=false
if [[ "$SERVICE_MANAGER" != "none" && -n "$HEALTH_URL" ]]; then
  log "Waiting for health check at $HEALTH_URL (requires HTTP 200 with top-level \"status\":\"ok\" JSON)"
  # Probes fail by design while the app warms up, so silence the ERR trap for
  # the retry loop; re-arm it afterwards.
  trap - ERR
  probe_health "$HEALTH_TIMEOUT_SECONDS" || true
  trap 'printf "[deploy] Failed at line %d\n" "$LINENO" >&2' ERR
  if [[ "$HEALTH_OK" != true ]]; then
    rollback_next_bundle "Health check failed after ${HEALTH_TIMEOUT_SECONDS}s: $HEALTH_URL (last HTTP ${HEALTH_CODE:-<no response>}, curl exit ${CURL_STATUS:-<none>}, body: ${HEALTH_BODY:-<empty>})"
  fi
  HEALTH_CONFIRMED=true
  log "Health check passed."
else
  log "Health gate skipped (SERVICE_MANAGER=$SERVICE_MANAGER, HEALTH_URL=${HEALTH_URL:-<empty>})"
  log "Prepare-only deploy: backup pruning and data/deployed-sha recording are skipped."
fi

if [[ "$HEALTH_CONFIRMED" == true && "$SKIP_PRUNE" == false ]]; then
  log "Pruning pre-deploy backups in $BACKUP_ROOT (keep ${BACKUP_KEEP:-7})"
  # payload's CLI parser drops unknown flags, so the separator keeps --keep intact
  if ! pnpm archive:backup prune "$BACKUP_ROOT" -- --keep "${BACKUP_KEEP:-7}"; then
    printf '[deploy] WARN: backup pruning failed (non-fatal, continuing)\n' >&2
  fi
fi

if [[ "$HEALTH_CONFIRMED" == true && -n "$DEPLOYED_SHA" ]]; then
  mkdir -p "$ROOT_DIR/data"
  printf '%s\n' "$DEPLOYED_SHA" > "$ROOT_DIR/data/deployed-sha"
  log "Recorded deployed SHA to data/deployed-sha: $DEPLOYED_SHA"
fi

log "Deployment complete."
