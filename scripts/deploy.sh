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

usage() {
  cat <<'EOF'
Usage: scripts/deploy.sh [options]

Options:
  --pull          Pull latest code with git (fast-forward only) before deploying
  --checks        Run lint and typecheck before building
  --skip-backup   Skip the pre-deploy SQLite + media snapshot
  --skip-restart  Install, backup, migrate and build without restarting the app
  -h, --help      Show this help

Environment (loaded from ENV_FILE, or .env.production / .env):
  APP_ENV=production
  CONTENT_SOURCE=payload
  DATABASE_URL=file:./data/yyh.db
  MEDIA_DIR=./data/media
  SITE_URL=https://your-domain.com
  PAYLOAD_SECRET=...          # at least 32 characters
  PREVIEW_SECRET=...          # at least 32 characters

Optional deploy settings:
  ENV_FILE                    # dotenv file to load (default: .env.production, then .env)
  BACKUP_ROOT=./data/backups  # parent dir for pre-deploy snapshots
  SERVICE_MANAGER=auto        # auto | systemd | pm2 | none
  SERVICE_NAME=yyh            # systemd unit or pm2 process name
  PORT=3000                   # local listener port used by pm2 and health check
  HEALTH_URL=http://127.0.0.1:${PORT}/api/health   # set empty to disable
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pull) PULL=true ;;
    --checks) RUN_CHECKS=true ;;
    --skip-backup) SKIP_BACKUP=true ;;
    --skip-restart) SKIP_RESTART=true ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (use --help)" ;;
  esac
  shift
done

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
HEALTH_URL="${HEALTH_URL-http://127.0.0.1:${PORT}${SITE_BASE_PATH}/api/health}"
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
  [[ "${SITE_URL:-}" =~ ^http://([0-9]{1,3}\.){3}[0-9]{1,3}(/|$) ]] \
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

if [[ "$PULL" == true ]]; then
  command -v git >/dev/null 2>&1 || die "git is required for --pull"
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "Not a git repository"
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || die "Working tree has uncommitted changes; commit or stash them first"
  log "Pulling latest code (fast-forward only)"
  git pull --ff-only
fi

log "Preparing persistent directories"
mkdir -p "$MEDIA_PATH" "$(dirname "$DB_PATH")"

log "Installing dependencies (pnpm install --frozen-lockfile)"
pnpm install --frozen-lockfile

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

if [[ "$RUN_CHECKS" == true ]]; then
  log "Running lint and typecheck"
  pnpm lint
  pnpm typecheck
fi

log "Building Next.js production bundle"
pnpm build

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
    log "  pnpm start --hostname 127.0.0.1 --port $PORT"
    ;;
  *) die "Invalid SERVICE_MANAGER: $SERVICE_MANAGER (expected auto, systemd, pm2 or none)" ;;
esac

if [[ "$SERVICE_MANAGER" != "none" && -n "$HEALTH_URL" ]]; then
  log "Waiting for health check at $HEALTH_URL"
  for _ in {1..30}; do
    if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
      log "Health check passed. Deployment complete."
      exit 0
    fi
    sleep 1
  done
  die "Health check failed after 30s: $HEALTH_URL"
fi

log "Deployment complete."
