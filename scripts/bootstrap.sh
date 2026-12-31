#!/usr/bin/env bash
# bootstrap.sh — HIY-68 step 2: convert a legacy in-place /srv/yyh checkout
# into the release-symlink layout:
#
#   /srv/yyh/repo             git checkout used for builds (moved from /srv/yyh)
#   /srv/yyh/releases/<sha>   self-contained copy of the currently running build
#   /srv/yyh/current          symlink -> releases/<sha> (switched atomically)
#   /srv/yyh/data             untouched (SQLite, media, backups, deployed-sha)
#   /srv/yyh/.env             untouched (shared via the unit's EnvironmentFile)
#   /srv/yyh/bootstrap-backup/  old deploy.sh, old unit file, manifest (for rollback.sh)
#
# Rehearse first on a copy of the directory:
#   rsync -aH /srv/yyh/ /srv/yyh-sandbox/
#   ./scripts/bootstrap.sh --target /srv/yyh-sandbox          # full rehearsal, no unit install
#   ./scripts/bootstrap.sh --dry-run                          # print the plan only
# Real run (installs the new systemd unit and restarts the service):
#   ./scripts/bootstrap.sh --install-unit --unit-file ./deploy/yyh.service
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="/srv/yyh"
DRY_RUN=false
INSTALL_UNIT=false
UNIT_FILE=""
SERVICE_NAME="yyh"

log() { printf '[bootstrap] %s\n' "$*"; }
die() { printf '[bootstrap] ERROR: %s\n' "$*" >&2; exit 1; }
trap 'printf "[bootstrap] Failed at line %d\n" "$LINENO" >&2' ERR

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

read_env_var() {
  # Safely read a key from a dotenv file without executing shell code or
  # printing unrelated keys/secrets. Supports optional leading whitespace,
  # optional "export ", optional single/double quotes, unquoted inline '#'
  # comments, CRLF endings, and last-line-wins semantics.
  local env_file="$1"
  local target_key="$2"
  local found=""
  local line key val rest

  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    if [[ -z "$line" || "$line" == \#* ]]; then
      continue
    fi
    if [[ "$line" =~ ^export[[:space:]]+(.*)$ ]]; then
      line="${BASH_REMATCH[1]}"
    fi
    if [[ "$line" != *=* ]]; then
      continue
    fi
    key="${line%%=*}"
    val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    if [[ "$key" != "$target_key" ]]; then
      continue
    fi

    val="${val#"${val%%[![:space:]]*}"}"
    if [[ "$val" == \'* ]]; then
      rest="${val#\'}"
      if [[ "$rest" == *\'* ]]; then
        val="${rest%%\'*}"
      else
        val="$rest"
      fi
    elif [[ "$val" == \"* ]]; then
      rest="${val#\"}"
      if [[ "$rest" == *\"* ]]; then
        val="${rest%%\"*}"
      else
        val="$rest"
      fi
    else
      val="${val%%#*}"
      val="${val%"${val##*[![:space:]]}"}"
    fi
    found="$val"
  done < "$env_file"

  printf '%s\n' "$found"
}

usage() {
  cat <<'EOF'
Usage: scripts/bootstrap.sh [options]

Options:
  --target <dir>     App root to convert (default: /srv/yyh). Point this at a
                     rehearsal copy (e.g. /srv/yyh-sandbox) to drill safely.
  --dry-run          Print every step without executing anything.
  --install-unit     Install the new systemd unit (default: only print what
                     would be installed). Only meaningful for the real run.
  --unit-file <path> Unit template to install (default: deploy/yyh.service
                     next to this script's checkout).
  --service <name>   Systemd unit name (default: yyh).
  -h, --help         Show this help.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) [[ $# -ge 2 ]] || die "--target requires a directory"; TARGET="$2"; shift ;;
    --dry-run) DRY_RUN=true ;;
    --install-unit) INSTALL_UNIT=true ;;
    --unit-file) [[ $# -ge 2 ]] || die "--unit-file requires a path"; UNIT_FILE="$2"; shift ;;
    --service) [[ $# -ge 2 ]] || die "--service requires a name"; SERVICE_NAME="$2"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (use --help)" ;;
  esac
  shift
done

run() {
  if [[ "$DRY_RUN" == true ]]; then
    printf '[bootstrap] DRY-RUN: %s\n' "$*"
  else
    log "Running: $*"
    "$@"
  fi
}

command -v rsync >/dev/null 2>&1 || die "rsync is required (install with: yum install -y rsync)"
# Rehearsals never inspect, install or restart a host service.
if [[ "$INSTALL_UNIT" == true ]]; then
  [[ "$TARGET" == /srv/yyh ]] || die "--install-unit is only allowed for --target /srv/yyh"
fi

[[ -d "$TARGET" ]] || die "Target directory not found: $TARGET"
[[ -f "$TARGET/scripts/deploy.sh" ]] || die "$TARGET does not look like the app root (no scripts/deploy.sh)"
[[ -d "$TARGET/data" ]] || die "$TARGET has no data/ directory; refusing to convert an unknown layout"
TARGET_REAL="$(readlink_f "$TARGET" 2>/dev/null || true)"
[[ -n "$TARGET_REAL" ]] || die "Unable to resolve target directory: $TARGET"

# rename-over (mv -T) needs GNU mv for an atomic symlink switch; production is
# Linux, rehearsal hosts without GNU mv use the documented fallback below.
GNU_MV=false
mv --version >/dev/null 2>&1 && GNU_MV=true

if [[ -z "$UNIT_FILE" ]]; then
  candidate="$(cd "$SCRIPT_DIR/.." && pwd)/deploy/yyh.service"
  [[ -f "$candidate" ]] && UNIT_FILE="$candidate"
fi

CURRENT_SHA=""
if [[ -f "$TARGET/data/deployed-sha" ]]; then
  CURRENT_SHA="$(tr -d '[:space:]' < "$TARGET/data/deployed-sha")"
fi
if [[ ! "$CURRENT_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  if [[ -d "$TARGET/.git" && "$DRY_RUN" == false ]]; then
    CURRENT_SHA="$(git -C "$TARGET" rev-parse HEAD 2>/dev/null || true)"
  elif [[ -d "$TARGET/.git" ]]; then
    CURRENT_SHA="<git HEAD of $TARGET>"
  fi
fi
[[ "$CURRENT_SHA" =~ ^[0-9a-f]{40}$ || "$DRY_RUN" == true ]] \
  || die "Cannot determine the current 40-char SHA (data/deployed-sha missing and git HEAD unavailable)"

log "Target: $TARGET"
log "Current release SHA: $CURRENT_SHA"
log "Layout after bootstrap:"
log "  $TARGET/repo              (git checkout, moved)"
log "  $TARGET/releases/$CURRENT_SHA"
log "  $TARGET/current -> releases/$CURRENT_SHA"
log "  $TARGET/data, $TARGET/.env  (untouched, shared)"

# --- 0. Pre-flight: the shared .env must use absolute paths once the app runs
# from /srv/yyh/current, otherwise ./data/yyh.db would resolve inside the
# release symlink (acceptance criterion #1), and BACKUP_ROOT must stay outside
# repo/, releases/, and current/.
SHARED_ENV=""
if [[ -n "${ENV_FILE:-}" ]]; then
  [[ -f "$ENV_FILE" ]] || die "Shared env file not found: $ENV_FILE"
  SHARED_ENV="$ENV_FILE"
elif [[ -f "$TARGET/.env.production" ]]; then
  SHARED_ENV="$TARGET/.env.production"
elif [[ -f "$TARGET/.env" ]]; then
  SHARED_ENV="$TARGET/.env"
fi

if [[ "$INSTALL_UNIT" == true && "$DRY_RUN" == false ]]; then
  [[ -n "$SHARED_ENV" && -f "$SHARED_ENV" ]] || die "Shared env file not found: $TARGET/.env"
  grep -qE '^DATABASE_URL=file:/' "$SHARED_ENV" \
    || die "$SHARED_ENV must set an absolute DATABASE_URL before the unit switch"
  grep -qE '^MEDIA_DIR=/' "$SHARED_ENV" \
    || die "$SHARED_ENV must set an absolute MEDIA_DIR before the unit switch"
fi

RAW_BACKUP_ROOT="${BACKUP_ROOT:-}"
if [[ -z "$RAW_BACKUP_ROOT" && -n "$SHARED_ENV" && -f "$SHARED_ENV" ]]; then
  RAW_BACKUP_ROOT="$(read_env_var "$SHARED_ENV" "BACKUP_ROOT")"
fi

if [[ -n "$RAW_BACKUP_ROOT" ]]; then
  [[ "$RAW_BACKUP_ROOT" == /* ]] \
    || die "BACKUP_ROOT is relative ($RAW_BACKUP_ROOT); use an absolute path such as $TARGET_REAL/data/backups"
  BACKUP_RESOLVED="$(readlink_f "$RAW_BACKUP_ROOT" 2>/dev/null || true)"
  [[ -n "$BACKUP_RESOLVED" ]] \
    || die "BACKUP_ROOT could not be resolved ($RAW_BACKUP_ROOT); use an absolute path such as $TARGET_REAL/data/backups"
  if is_forbidden_backup_path "$RAW_BACKUP_ROOT" "$TARGET_REAL" \
    || is_forbidden_backup_path "$BACKUP_RESOLVED" "$TARGET_REAL" \
    || { [[ "${TARGET%/}" != "$TARGET_REAL" ]] && { is_forbidden_backup_path "$RAW_BACKUP_ROOT" "$TARGET" || is_forbidden_backup_path "$BACKUP_RESOLVED" "$TARGET"; }; }; then
    die "BACKUP_ROOT resolves inside repo/releases/current ($RAW_BACKUP_ROOT -> $BACKUP_RESOLVED); it must point at shared storage such as $TARGET_REAL/data/backups"
  fi
fi

# --- 1. Snapshot marker: keep what rollback.sh needs to restore.
run mkdir -p "$TARGET/bootstrap-backup"
if [[ -f "$TARGET/scripts/deploy.sh" ]]; then
  run cp "$TARGET/scripts/deploy.sh" "$TARGET/bootstrap-backup/deploy.sh.orig"
fi
if [[ "$INSTALL_UNIT" == true ]] && command -v systemctl >/dev/null 2>&1 && systemctl cat "$SERVICE_NAME.service" >/dev/null 2>&1; then
  if [[ "$DRY_RUN" == true ]]; then
    printf '[bootstrap] DRY-RUN: systemctl cat %s > %s/bootstrap-backup/yyh.service.orig\n' "$SERVICE_NAME" "$TARGET"
  else
    log "Saving current unit file to $TARGET/bootstrap-backup/yyh.service.orig"
    systemctl cat "$SERVICE_NAME.service" > "$TARGET/bootstrap-backup/yyh.service.orig"
  fi
else
  log "No unit saved (service installation not requested or no existing unit)."
fi

# --- 2. Stage the first release: an exact copy of the currently running tree.
# Releases are immutable after staging. -H preserves hard links within each
# transfer only; separate releases/repo do not automatically share inodes.
run mkdir -p "$TARGET/releases"
run rsync -aH --delete \
  --exclude '.next.staging' \
  --exclude '.next.prev' \
  --exclude '.git' \
  --exclude 'data' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude 'releases' \
  --exclude 'current' \
  --exclude 'bootstrap-backup' \
  --exclude 'repo' \
  "$TARGET/" "$TARGET/releases/$CURRENT_SHA/"

# --- 3. Move the git checkout into <target>/repo.
run mkdir -p "$TARGET/repo"
run rsync -aH \
  --exclude '.next' \
  --exclude '.next.staging' \
  --exclude '.next.prev' \
  --exclude '.git' \
  --exclude 'data' \
  --include '/.env.example' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude 'releases' \
  --exclude 'current' \
  --exclude 'bootstrap-backup' \
  --exclude 'repo' \
  "$TARGET/" "$TARGET/repo/"
run rsync -aH "$TARGET/.git/" "$TARGET/repo/.git/"

if [[ "$DRY_RUN" == false ]]; then
  log "Verifying the moved checkout"
  moved_sha="$(git -C "$TARGET/repo" rev-parse HEAD 2>/dev/null || true)"
  [[ "$moved_sha" == "$CURRENT_SHA" ]] \
    || die "git HEAD of $TARGET/repo ($moved_sha) does not match expected $CURRENT_SHA"
  [[ -z "$(git -C "$TARGET/repo" status --porcelain --untracked-files=no)" ]] \
    || die "$TARGET/repo has uncommitted tracked changes after the move"
fi

# --- 4. Remove the old in-place files from the target root, keeping only
# shared state and the new layout directories.
if [[ "$DRY_RUN" == true ]]; then
  printf '[bootstrap] DRY-RUN: remove everything under %s except: data releases current repo bootstrap-backup .env*\n' "$TARGET"
else
  log "Cleaning legacy in-place files from $TARGET root"
  find "$TARGET" -mindepth 1 -maxdepth 1 \
    ! -name 'data' \
    ! -name 'releases' \
    ! -name 'repo' \
    ! -name 'bootstrap-backup' \
    ! -name '.env' \
    ! \( -name '.env.*' ! -name '.env.example' \) \
    -exec rm -rf {} +
fi

# --- 5. Switch the current symlink atomically (same rename-over pattern as deploy.sh).
if [[ "$DRY_RUN" == true ]]; then
  printf '[bootstrap] DRY-RUN: ln -sfn releases/%s %s/.current.tmp && rename over %s/current\n' \
    "$CURRENT_SHA" "$TARGET" "$TARGET"
else
  log "Switching $TARGET/current -> releases/$CURRENT_SHA"
  ln -sfn "releases/$CURRENT_SHA" "$TARGET/.current.tmp"
  if [[ "$GNU_MV" == true ]]; then
    mv -T "$TARGET/.current.tmp" "$TARGET/current"
  else
    # Single rename(2) on local rehearsal hosts without GNU mv.
    python3 -c 'import os,sys; os.replace(sys.argv[1], sys.argv[2])' "$TARGET/.current.tmp" "$TARGET/current"
  fi
fi

# --- 6. Record the bootstrap manifest (rollback.sh reads this).
if [[ "$DRY_RUN" == true ]]; then
  printf '[bootstrap] DRY-RUN: write %s/bootstrap-backup/manifest (INITIAL_RELEASE=%s TARGET=%s)\n' \
    "$TARGET" "$CURRENT_SHA" "$TARGET"
else
  cat > "$TARGET/bootstrap-backup/manifest" <<EOF
INITIAL_RELEASE=$CURRENT_SHA
TARGET=$TARGET
SERVICE_NAME=$SERVICE_NAME
# Written before unit replacement so partial installation can be rolled back.
UNIT_INSTALLED=$INSTALL_UNIT
BOOTSTRAP_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
  printf '%s\n' "$CURRENT_SHA" > "$TARGET/data/deployed-sha"
fi

# --- 7. Install the new unit (real run only, explicit opt-in).
if [[ "$INSTALL_UNIT" == true ]]; then
  [[ -n "$UNIT_FILE" && -f "$UNIT_FILE" ]] || die "--install-unit requires a readable --unit-file"
  if [[ "$DRY_RUN" == true ]]; then
    printf '[bootstrap] DRY-RUN: cp %s /etc/systemd/system/%s.service && systemctl daemon-reload && systemctl restart %s\n' \
      "$UNIT_FILE" "$SERVICE_NAME" "$SERVICE_NAME"
  else
    log "Installing $UNIT_FILE as /etc/systemd/system/$SERVICE_NAME.service"
    cp "$UNIT_FILE" "/etc/systemd/system/$SERVICE_NAME.service"
    systemctl daemon-reload
    systemctl restart "$SERVICE_NAME"
  fi
else
  log "Unit install skipped (use --install-unit for the real run)."
  if [[ -n "$UNIT_FILE" ]]; then
    log "The unit to install: $UNIT_FILE"
  else
    log "No unit template found next to this script; pass --unit-file."
  fi
fi

if [[ "$DRY_RUN" == true ]]; then
  log "Dry run finished; no changes were made."
  exit 0
fi

cat <<EOF

[bootstrap] Bootstrap complete. Verify before considering it done:
  ls -la $TARGET                      # expect: current -> releases/$CURRENT_SHA, repo/, data/, .env
  readlink -f $TARGET/current
  systemctl show -p WorkingDirectory -p EnvironmentFiles $SERVICE_NAME
  curl -fsS http://127.0.0.1:3000/yyh/api/health   # expect {"status":"ok",...,"database":"ok"}
  journalctl -u $SERVICE_NAME -n 50 --no-pager

If anything is wrong, run: $SCRIPT_DIR/rollback.sh --target $TARGET
EOF
