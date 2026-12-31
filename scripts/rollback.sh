#!/usr/bin/env bash
# rollback.sh — HIY-68 step 2: undo scripts/bootstrap.sh and return /srv/yyh
# to the legacy in-place layout.
#
#   1. Stop the service.
#   2. Move the git checkout from <target>/repo back to <target>/ root.
#   3. Copy the initial release's content back to <target>/ root (the exact
#      bits that were running before bootstrap).
#   4. Restore the pre-bootstrap deploy.sh (over the new one in the checkout).
#   5. Restore the pre-bootstrap systemd unit and restart the service.
#   6. Remove the current symlink and the releases/ directory.
#
# Shared state in <target>/data and <target>/.env is never touched.
# Requires the manifest written by bootstrap.sh (<target>/bootstrap-backup/).
set -Eeuo pipefail

TARGET="/srv/yyh"
ASSUME_YES=false
KEEP_RELEASES=false
SKIP_SERVICE=false
UNIT_INSTALLED=false
SERVICE_NAME=""
HEALTH_URL="http://127.0.0.1:3000/yyh/api/health"

log() { printf '[rollback] %s\n' "$*"; }
die() { printf '[rollback] ERROR: %s\n' "$*" >&2; exit 1; }
trap 'printf "[rollback] Failed at line %d\n" "$LINENO" >&2' ERR

usage() {
  cat <<'EOF'
Usage: scripts/rollback.sh [options]

Options:
  --target <dir>   App root to roll back (default: /srv/yyh).
  --yes            Do not ask for confirmation.
  --skip-service   Never call systemctl or restore a host unit (rehearsal).
  --keep-releases  Keep <target>/releases/ after rollback for forensics
                   (default: delete it).
  --health-url <u> Health endpoint to verify after restart
                   (default: http://127.0.0.1:3000/yyh/api/health; empty to skip).
  -h, --help       Show this help.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) [[ $# -ge 2 ]] || die "--target requires a directory"; TARGET="$2"; shift ;;
    --yes) ASSUME_YES=true ;;
    --skip-service) SKIP_SERVICE=true ;;
    --keep-releases) KEEP_RELEASES=true ;;
    --health-url) [[ $# -ge 2 ]] || die "--health-url requires a URL"; HEALTH_URL="$2"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (use --help)" ;;
  esac
  shift
done

command -v rsync >/dev/null 2>&1 || die "rsync is required (install with: yum install -y rsync)"

# Do not allow a sourced manifest to change the requested isolation boundary.
readonly REQUESTED_TARGET="$TARGET"
readonly REQUESTED_SKIP_SERVICE="$SKIP_SERVICE"
MANIFEST="$TARGET/bootstrap-backup/manifest"
[[ -f "$MANIFEST" ]] || die "No bootstrap manifest at $MANIFEST; this host was not bootstrapped (or backup was removed)"
# shellcheck disable=SC1090
source "$MANIFEST"
[[ -n "${INITIAL_RELEASE:-}" ]] || die "Manifest at $MANIFEST has no INITIAL_RELEASE"
TARGET="$REQUESTED_TARGET"
SERVICE_NAME="${SERVICE_NAME:-yyh}"
MANAGE_SERVICE=false
if [[ "$REQUESTED_SKIP_SERVICE" == false && "$UNIT_INSTALLED" == true && "$TARGET" == /srv/yyh ]]; then
  MANAGE_SERVICE=true
else
  HEALTH_URL=""
  log "Service isolation enabled: no systemctl calls, host unit writes or health probes."
fi
RELEASE_DIR="$TARGET/releases/$INITIAL_RELEASE"
[[ -d "$RELEASE_DIR" ]] || die "Initial release $RELEASE_DIR is missing; cannot restore the pre-bootstrap bits"

cat <<EOF
[rollback] This will revert $TARGET to the legacy in-place layout:
[rollback]   - stop $SERVICE_NAME
[rollback]   - move $TARGET/repo back to $TARGET/
[rollback]   - copy $RELEASE_DIR content back to $TARGET/
[rollback]   - restore deploy.sh and the systemd unit saved by bootstrap
[rollback]   - remove $TARGET/current $( [[ "$KEEP_RELEASES" == true ]] && echo '(releases/ kept)' || echo 'and $TARGET/releases/' )
[rollback] Shared state in $TARGET/data and $TARGET/.env is NOT touched.
EOF
if [[ "$ASSUME_YES" != true ]]; then
  printf '[rollback] Type "rollback" to continue: '
  read -r reply
  [[ "$reply" == "rollback" ]] || { log "Aborted."; exit 1; }
fi

# --- 1. Stop the service (the running process holds $TARGET/current as its cwd).
if [[ "$MANAGE_SERVICE" == true ]] && command -v systemctl >/dev/null 2>&1 && systemctl cat "$SERVICE_NAME.service" >/dev/null 2>&1; then
  log "Stopping $SERVICE_NAME"
  systemctl stop "$SERVICE_NAME" || true
fi

# --- 2. Move the git checkout back to the target root.
log "Moving $TARGET/repo back to $TARGET/"
rsync -a "$TARGET/repo/" "$TARGET/"
rm -rf "$TARGET/repo"

# --- 3. Restore the pre-bootstrap file tree from the initial release.
log "Restoring release content from $RELEASE_DIR/"
rsync -a "$RELEASE_DIR/" "$TARGET/"

# --- 4. Restore the pre-bootstrap deploy.sh.
if [[ -f "$TARGET/bootstrap-backup/deploy.sh.orig" ]]; then
  log "Restoring pre-bootstrap scripts/deploy.sh"
  cp "$TARGET/bootstrap-backup/deploy.sh.orig" "$TARGET/scripts/deploy.sh"
  chmod +x "$TARGET/scripts/deploy.sh"
fi

# --- 5. Remove the symlink layout.
rm -f "$TARGET/current"
if [[ "$KEEP_RELEASES" != true ]]; then
  log "Removing $TARGET/releases/"
  rm -rf "$TARGET/releases"
fi

# --- 6. Restore the pre-bootstrap unit and restart.
if [[ "$MANAGE_SERVICE" == true && -f "$TARGET/bootstrap-backup/yyh.service.orig" ]]; then
  log "Restoring pre-bootstrap unit file"
  cp "$TARGET/bootstrap-backup/yyh.service.orig" "/etc/systemd/system/$SERVICE_NAME.service"
  systemctl daemon-reload
  systemctl restart "$SERVICE_NAME"
elif [[ "$MANAGE_SERVICE" == true ]]; then
  log "No saved unit file; starting the app manually may be required:"
  log "  cd $TARGET && pnpm start --hostname 127.0.0.1 --port 3000"
fi

if [[ -n "$HEALTH_URL" ]] && command -v curl >/dev/null 2>&1; then
  log "Waiting for health check at $HEALTH_URL"
  ok=false
  for _ in {1..30}; do
    if curl -fsS "$HEALTH_URL" 2>/dev/null | grep -q '"status":"ok"'; then
      ok=true
      break
    fi
    sleep 1
  done
  [[ "$ok" == true ]] || die "Health check failed after rollback; the app is DOWN. Investigate: journalctl -u $SERVICE_NAME -n 100 --no-pager"
  log "Health check passed."
fi

log "Rollback complete. $TARGET is back on the legacy in-place layout."
log "bootstrap-backup/ is kept for audit; delete it when the new layout is retried."
cat <<'EOF'

[rollback] IMPORTANT (CI gap): the server is back on the legacy layout, but if
[rollback] main already contains the release-symlink deploy.yml (cd $DEPLOY_PATH/repo),
[rollback] the next CI deploy will fail at the ssh step until you EITHER:
[rollback]   1. re-run bootstrap (scripts/bootstrap.sh --install-unit ...) to restore
[rollback]      the repo/ layout, OR
[rollback]   2. revert PR #27 on main so deploy.yml points at $DEPLOY_PATH again.
[rollback] Pick one now and record which in the ops ticket; production keeps running
[rollback] either way, but the deploy queue stays red until this is resolved.
EOF
